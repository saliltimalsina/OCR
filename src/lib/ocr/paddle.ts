'use client';

/**
 * PaddleOCR (PP-OCR) in the browser, via ONNX Runtime Web.
 *
 * Why try it: Tesseract reads crisp images and does not read phone photos of thermal
 * receipts — measured across 16 preprocessing and orientation combinations, 0-1 of 4
 * fields every time. The vision model reads them correctly but the free tier turned out to
 * allow about 20 requests for the whole project, so it can't be the everyday path.
 *
 * PP-OCR is the third option: a detection-plus-recognition pipeline trained on real-world
 * photographs rather than scanned pages, running client-side on ONNX Runtime Web. Free,
 * unlimited, no key — the same properties that made Tesseract attractive, but with models
 * built for this input.
 *
 * Whether it is actually better here is a measurement, not an assumption. `/debug/ocr`
 * runs it head to head against Tesseract, and that decides whether the full integration
 * (vendoring the models off Baidu's CDN, worker wiring) is worth building.
 */

import type { OcrLine } from '@/lib/rules/types';

/** Recognition score below which a line is noise rather than text. */
const SCORE_FLOOR = 0.3;

export interface PaddleResult {
  lines: OcrLine[];
  /** Mean recognition score across kept lines, 0-1. */
  confidence: number;
  text: string;
  ms: number;
  backend: string;
}

/**
 * PP-OCR returns polygon points as `[x, y]` tuples, not `{x, y}` objects.
 *
 * Getting this wrong made every bounding box `NaN`, which made every candidate score `NaN`,
 * which silently failed every `score >= floor` comparison — so the total could never be
 * accepted no matter what was on the page. PAN and date still worked, purely because their
 * acceptance path checks confidence rather than score. A quiet, total failure that looked
 * like a partial success.
 */
type Point = [number, number];
type Item = { poly: Point[]; text: string; score: number };

type Engine = { predict: (input: unknown) => Promise<unknown> };

/**
 * Model family.
 *
 * `tiny` is 6.2 MB of models against `mobile`'s 21 MB, which matters a great deal on
 * Nepali mobile data — the whole first-scan download is the difference between something a
 * phone tolerates and something it doesn't. Whether the accuracy holds is measured in
 * `/debug/ocr`, not assumed.
 */
export type PaddleModels = 'tiny' | 'mobile';

const MODEL_SETS: Record<PaddleModels, { version: string; det: string; rec: string }> = {
  tiny: { version: 'PP-OCRv6', det: 'PP-OCRv6_tiny_det', rec: 'PP-OCRv6_tiny_rec' },
  mobile: { version: 'PP-OCRv5', det: 'PP-OCRv5_mobile_det', rec: 'PP-OCRv5_mobile_rec' },
};

const engines = new Map<PaddleModels, Promise<Engine>>();

/**
 * Whether an engine has already been built this session.
 *
 * The waiting screen needs this to tell the truth. PP-OCR's first run fetches its runtime
 * and models from a CDN, which is the longest unmeasurable pause in the whole read — worth
 * saying "this happens once" about. Every run after that only pays for inference, and
 * repeating the first-run line then would be a claim the user can see is false.
 */
export function isPaddleWarm(models: PaddleModels = 'tiny'): boolean {
  return engines.has(models);
}

/**
 * Load and initialise once.
 *
 * Deliberately lazy: the wasm runtime and the models are several megabytes, and most
 * sessions never scan a bill.
 */
function engine(models: PaddleModels): Promise<Engine> {
  const existing = engines.get(models);
  if (existing) return existing;

  const created = (async () => {
    const { PaddleOCR } = await import('@paddleocr/paddleocr-js');
    const set = MODEL_SETS[models];
    const instance = await PaddleOCR.create({
      lang: 'en',
      ocrVersion: set.version,
      textDetectionModelName: set.det,
      textRecognitionModelName: set.rec,
      // Off the main thread — detection plus recognition is seconds of compute.
      worker: true,
      initialize: true,
      // Self-hosted runtime. Left unset the library falls back to a CDN, which would
      // break offline use and leak the fact that a bill is being scanned.
      /**
       * KNOWN LIMITATION: this fetches the ONNX runtime and the PP-OCR models from CDNs
       * (jsDelivr and Baidu) on first use.
       *
       * Self-hosting them was attempted and does not currently work: onnxruntime-web 1.27
       * resolves to its WebGPU (`jsep`) binary regardless of `backend: 'wasm'`, and the
       * library's prebuilt worker bundle has that path compiled in where no bundler alias
       * can reach it. Serving the jsep binary instead would mean a 27 MB download.
       *
       * So this trades the offline guarantee — which Tesseract does keep — for a large,
       * measured accuracy gain on real photographs. `docs/extraction-rework.md` records the
       * routes out: pin an older onnxruntime-web, or use a wrapper that doesn't ship a
       * prebuilt worker.
       */
      ortOptions: { backend: 'wasm' },
    });
    return instance as unknown as Engine;
  })();

  engines.set(models, created);
  return created;
}

/** Axis-aligned bounds of a detection polygon, normalised to the image. */
function boundsOf(poly: Point[], width: number, height: number) {
  const xs = poly.map(([x]) => x);
  const ys = poly.map(([, y]) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return {
    x: Math.max(0, x / width),
    y: Math.max(0, y / height),
    w: Math.min(1, (Math.max(...xs) - x) / width),
    h: Math.min(1, (Math.max(...ys) - y) / height),
  };
}

/**
 * Convert PP-OCR's detected regions into the line shape the rules engine expects.
 *
 * PP-OCR returns independent text regions rather than reading-ordered lines, so they are
 * sorted top-to-bottom then left-to-right. Label-to-value proximity depends on that order,
 * and unsorted regions would break it.
 */
function toLines(items: Item[], width: number, height: number): OcrLine[] {
  return items
    .filter(
      (item) =>
        item.text.trim().length > 0 &&
        item.score >= SCORE_FLOOR &&
        // A malformed polygon would produce NaN bounds, and NaN silently loses every
        // numeric comparison downstream rather than failing loudly.
        Array.isArray(item.poly) &&
        item.poly.length >= 3 &&
        item.poly.every((pt) => Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1])),
    )
    .map((item) => ({
      text: item.text.trim(),
      bbox: boundsOf(item.poly, width, height),
      confidence: item.score,
      // One region is one token group; word boxes would need per-character output PP-OCR
      // doesn't expose, so crops fall back to the region.
      words: undefined,
    }))
    .sort((a, b) => (Math.abs(a.bbox.y - b.bbox.y) > 0.01 ? a.bbox.y - b.bbox.y : a.bbox.x - b.bbox.x));
}

export async function recogniseWithPaddle(
  image: Blob,
  models: PaddleModels = 'tiny',
): Promise<PaddleResult> {
  const started = performance.now();
  const instance = await engine(models);

  const bitmap = await createImageBitmap(image);
  try {
    const raw = await instance.predict(bitmap);

    // `predict` returns an array for batch input and a single result otherwise.
    const result = (Array.isArray(raw) ? raw[0] : raw) as {
      image?: { width: number; height: number };
      items?: Item[];
      runtime?: { detProvider?: string };
    };

    const width = result.image?.width ?? bitmap.width;
    const height = result.image?.height ?? bitmap.height;
    const items = result.items ?? [];
    const lines = toLines(items, width, height);

    const confidence = lines.length
      ? lines.reduce((sum, l) => sum + (l.confidence ?? 0), 0) / lines.length
      : 0;

    return {
      lines,
      confidence,
      text: lines.map((l) => l.text).join('\n'),
      ms: Math.round(performance.now() - started),
      backend: result.runtime?.detProvider ?? 'unknown',
    };
  } finally {
    bitmap.close();
  }
}

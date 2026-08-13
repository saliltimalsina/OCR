/**
 * OCR via Tesseract.js.
 *
 * Runs entirely in the browser, which is the deciding property: it costs nothing at
 * any user count because the work happens on the user's device. Tesseract is weaker
 * than a hosted vision model on thermal print, but the fields we need — PAN, bill
 * number, date, total — are printed in Latin digits on nearly every till receipt,
 * and the 13% check in `rules/vat` tells us when it got the total right. So accuracy
 * is measurable rather than hoped for.
 *
 * Tesseract already runs its own worker, so the main thread stays responsive without
 * us wrapping it in a second one. The wasm and traineddata are cached by the browser
 * after the first run.
 */

import type { OcrLine } from '@/lib/rules/types';

/**
 * Latin only, by default.
 *
 * This was `eng+nep`, and measurement showed the Nepali pack actively hurting: on a
 * real Bhat-Bhateni receipt — whose text is entirely Latin — Tesseract fitted
 * Devanagari glyphs to compression noise (`3 mE दि |`, `र १ 5`) and confidence dropped.
 *
 * Every field the portal wants is printed in Latin digits, so `eng` is the right
 * default. `eng+nep` is tried as a second pass only when the Latin read comes back
 * thin, which is when Nepali labels might actually be the thing on the page.
 */
export const LANGS_LATIN = 'eng';
export const LANGS_BOTH = 'eng+nep';

/**
 * Serve Tesseract's runtime from our own origin.
 *
 * Left to its defaults, tesseract.js pulls the worker, the wasm core and the
 * language data from the jsDelivr CDN — around 15 MB on a cold start. That would
 * break three promises this product makes: that it works offline, that nothing about
 * your scanning leaves the device, and that it is cheap to use on Nepali mobile data.
 *
 * `scripts/vendor-tesseract.mjs` copies these out of node_modules at build time, so
 * they are reproducible and never committed. See that file for the size reasoning.
 */
const ASSET_BASE = '/tesseract';

/**
 * OCR engine mode. LSTM-only: the legacy engine is irrelevant for printed receipts,
 * the core build is smaller, and it is what lets us ship the `_best_int` language
 * data — which is both smaller and more accurate than the `fast` model.
 */
const LSTM_ONLY_OEM = 1;

export type Progress = { status: string; ratio: number };

export interface RecogniseResult {
  lines: OcrLine[];
  /** Mean word confidence, 0-1. Reported, never trusted on its own. */
  confidence: number;
  text: string;
  ms: number;
}

type TesseractModule = typeof import('tesseract.js');

let modulePromise: Promise<TesseractModule> | null = null;

/** Loaded on demand — the wasm bundle is large and most sessions never scan. */
function loadTesseract(): Promise<TesseractModule> {
  modulePromise ??= import('tesseract.js');
  return modulePromise;
}

/** Warm the bundle during idle time, e.g. while the camera sheet is open. */
export function prewarm(): void {
  if (typeof window === 'undefined') return;
  void loadTesseract();
}

interface RawWord {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

interface RawLine {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  words?: RawWord[];
}

/**
 * Convert Tesseract's pixel boxes into the normalised 0-1 boxes the rules engine
 * and the crop UI expect, so nothing downstream depends on the capture resolution.
 */
function toOcrLines(rawLines: RawLine[], width: number, height: number): OcrLine[] {
  const normalise = (b: RawWord['bbox']) => ({
    x: b.x0 / width,
    y: b.y0 / height,
    w: (b.x1 - b.x0) / width,
    h: (b.y1 - b.y0) / height,
  });

  return rawLines
    .map((line) => ({
      text: line.text.trim(),
      bbox: normalise(line.bbox),
      confidence: line.confidence / 100,
      words: (line.words ?? [])
        .filter((word) => word.text.trim().length > 0)
        .map((word) => ({
          text: word.text.trim(),
          bbox: normalise(word.bbox),
          confidence: word.confidence / 100,
        })),
    }))
    .filter((line) => line.text.length > 0 && line.bbox.h > 0);
}

/**
 * Read a bill image.
 *
 * `onProgress` is wired to a determinate bar rather than a spinner — this takes
 * five to fifteen seconds on a mid-range phone, and an indeterminate spinner for
 * that long reads as a hang.
 */
/**
 * Page segmentation mode.
 *
 * Tesseract's default (3, fully automatic) assumes a page with columns and figures. A
 * receipt is one narrow column of lines, and telling it so stops the layout analyser
 * inventing structure that isn't there.
 *
 *   4 — single column of variable-sized text
 *   6 — single uniform block
 */
export const PSM_SINGLE_COLUMN = '4';

/**
 * Automatic layout analysis — Tesseract's default, and the right choice for the read.
 *
 * PSM 6 (one uniform block) found more raw text on a degraded photo, but it changed line
 * segmentation enough to break label-to-value proximity: on a clean receipt the taxable
 * and VAT lines stopped pairing with their labels and the 13% check went from proving the
 * total to proving nothing. It gained nothing on the hard photo either, so it traded a
 * working case for no benefit.
 */
export const PSM_AUTO = '3';

export async function recognise(
  image: Blob,
  size: { width: number; height: number },
  onProgress?: (progress: Progress) => void,
  langs: string = LANGS_LATIN,
  psm: string = PSM_AUTO,
): Promise<RecogniseResult> {
  const started = performance.now();
  const Tesseract = await loadTesseract();

  // The second argument is the OCR engine mode: 1 is LSTM-only, which is what makes
  // the smaller core and the `_best_int` language data usable.
  const worker = await Tesseract.createWorker(langs, LSTM_ONLY_OEM, {
    workerPath: `${ASSET_BASE}/worker.min.js`,
    corePath: `${ASSET_BASE}/core`,
    langPath: `${ASSET_BASE}/lang`,
    // The vendored data is gzipped, which is how it ships in the package.
    gzip: true,
    logger: (message) => {
      if (typeof message.progress === 'number') {
        onProgress?.({ status: message.status, ratio: message.progress });
      }
    },
  });

  try {
    await worker.setParameters({ tessedit_pageseg_mode: psm as never });
    const { data } = await worker.recognize(image, {}, { blocks: true });

    // Tesseract 7 nests lines under blocks/paragraphs; older shapes expose
    // `data.lines` directly. Handle both rather than pinning to one version.
    const withBlocks = data as unknown as {
      lines?: RawLine[];
      blocks?: Array<{ paragraphs?: Array<{ lines?: RawLine[] }> }>;
    };

    const rawLines: RawLine[] =
      withBlocks.lines ??
      (withBlocks.blocks ?? []).flatMap(
        (block) => (block.paragraphs ?? []).flatMap((para) => para.lines ?? []),
      );

    return {
      lines: toOcrLines(rawLines, size.width, size.height),
      confidence: (data.confidence ?? 0) / 100,
      text: data.text ?? '',
      ms: Math.round(performance.now() - started),
    };
  } finally {
    // Always terminate — a leaked worker holds tens of megabytes of wasm heap.
    await worker.terminate();
  }
}

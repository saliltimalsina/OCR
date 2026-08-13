'use client';

/**
 * Read a bill: find it in the photo, work out which way up, then read it properly.
 *
 * Every step here answers a measured failure on a real Bhat-Bhateni receipt — creased,
 * WhatsApp-compressed, shot at an angle on a dark table — that the first implementation
 * could not read at all. `/debug/ocr` is the harness the numbers came from.
 *
 *  1. **Crop to the bill.** It filled ~40% of the frame, so most of the resolution was
 *     table, and any global contrast adjustment was dominated by wood rather than paper.
 *     This was worth more than every other change combined.
 *  2. **Detect orientation, and not by field count.** All four rotations yielded one
 *     field, so a field-count score kept the wrong one. OCR *confidence* separated them
 *     cleanly — 65% at the correct 270° against 41-56% elsewhere.
 *  3. **Upscale the crop, then binarise locally.** Thermal print needs ~20px x-height,
 *     and receipts are grey-on-grey with uneven lighting, so a global threshold drops
 *     whole regions.
 *  4. **Latin only.** With `nep` loaded, Tesseract fitted Devanagari to compression noise
 *     (`3 mE दि |`, `र १ 5`) and confidence fell. Every field the portal wants is in
 *     Latin digits.
 */

import { extractFields, type ExtractionResult } from '@/lib/rules/extract';
import { prepareImage, type Rotation } from '@/lib/image/prepare';
import { mapBoxToFrame, prepareForOcr } from '@/lib/image/ocr-prep';
import type { Box } from '@/lib/image/document';
import type { OcrLine } from '@/lib/rules/types';
import {
  LANGS_LATIN, PSM_AUTO, PSM_SINGLE_COLUMN, recognise, type Progress,
} from './recognise';
import { isPaddleWarm, recogniseWithPaddle } from './paddle';

export interface ReadResult {
  extraction: ExtractionResult;
  rotation: Rotation;
  /** Upright, storage-sized image, when the winning rotation wasn't 0°. */
  corrected?: { blob: Blob; width: number; height: number };
  fieldsFound: number;
  /** Whether the bill was located and cropped, for the bench and for diagnosis. */
  cropped: boolean;
  /** Which on-device engine produced the values. */
  engine: 'paddle' | 'tesseract';
  probes: Array<{ rotation: Rotation; confidence: number; lines: number; score: number }>;
}

/** The four the portal asks for — the only fields worth reporting as "found". */
export type FoundField = 'sellerPan' | 'billNo' | 'billDateAd' | 'total';

export type ReadProgress = Progress & {
  phase: 'orientation' | 'reading';
  /** 0-1 across the whole read, so the bar never reaches 100% twice. */
  overall: number;
  /**
   * Text regions this pass actually found, normalised against the **rotated full frame**
   * (`mapBoxToFrame` puts them there, same as the field boxes).
   *
   * Carried on the progress event so the waiting screen can show the read happening on the
   * user's own photo. Every box here is a region an engine genuinely returned — the view
   * staggers the *painting* of a batch, and nothing more.
   */
  lines?: Box[];
  /**
   * The winning rotation, sent once orientation is settled.
   *
   * The stored photo is not rotated until `replaceImage` runs *after* the read, so a view
   * drawing `lines` over it has to rotate the photo itself or every box lands wrong.
   */
  rotation?: Rotation;
  /** Which of the four programme fields have landed so far. */
  found?: FoundField[];
};

/** The probe phase is cheap; give it a third of the visible progress. */
const PROBE_SHARE = 0.35;

/**
 * Where Tesseract's leg ends, and so where PP-OCR's silent one begins.
 *
 * Tesseract reports continuously, so it gets the wide band; PP-OCR cannot report at all, so
 * it gets the tail. The old split was the other way round and left a frozen third of the bar
 * at 32% covering PP-OCR's cold start.
 */
const TESSERACT_END = 0.85;

function foundIn(extraction: ExtractionResult): FoundField[] {
  const { billNo, sellerPan, billDateAd, total } = extraction.fields;
  return (
    [
      ['sellerPan', sellerPan], ['billNo', billNo],
      ['billDateAd', billDateAd], ['total', total],
    ] as const
  )
    .filter(([, value]) => value !== null)
    .map(([name]) => name);
}

/** Probes run small and unbinarised — enough to score, fast enough to do four times. */
const PROBE_EDGE = 1100;

const ROTATIONS: Rotation[] = [0, 90, 180, 270];

function fieldCount(extraction: ExtractionResult): number {
  const { billNo, sellerPan, billDateAd, total } = extraction.fields;
  return [billNo, sellerPan, billDateAd, total].filter((v) => v !== null).length;
}

/**
 * Confidence weighted by how much text was found.
 *
 * Confidence alone is unreliable — one lucky word can score 90% — so it is scaled by line
 * count, saturating at 12 so a long receipt doesn't simply outvote a short one.
 */
const probeScore = (confidence: number, lines: number) => confidence * Math.min(lines, 12);

async function detectOrientation(
  file: Blob,
  onProgress?: (progress: ReadProgress) => void,
): Promise<{ best: Rotation; probes: ReadResult['probes']; boxes: Box[] }> {
  const probes: ReadResult['probes'] = [];
  /** The winning probe's own regions, kept so the caller can show what was found. */
  const boxesFor = new Map<Rotation, Box[]>();

  for (const [index, rotation] of ROTATIONS.entries()) {
    const probe = await prepareForOcr(file, {
      rotation,
      targetEdge: PROBE_EDGE,
      binarise: false,
    });

    const result = await recognise(
      probe.blob,
      { width: probe.width, height: probe.height },
      (progress) =>
        onProgress?.({
          ...progress,
          phase: 'orientation',
          overall: ((index + progress.ratio) / ROTATIONS.length) * PROBE_SHARE,
        }),
      LANGS_LATIN,
      // PSM 4 for probing: it separates orientations most sharply. On the reference
      // receipt the wrong way up scored 84% confidence over 2 lines while the right way
      // up scored 60% over 16 — a gap the confidence×lines score reads unambiguously.
      PSM_SINGLE_COLUMN,
    );

    // Mapped home per probe, because each rotation is cropped separately and a box only
    // means anything against the frame it was measured in.
    boxesFor.set(rotation, result.lines.map((line) => mapBoxToFrame(line.bbox, probe.crop)));

    probes.push({
      rotation,
      confidence: result.confidence,
      lines: result.lines.length,
      score: probeScore(result.confidence, result.lines.length),
    });
  }

  const best = probes.reduce((winner, p) => (p.score > winner.score ? p : winner));
  return { best: best.rotation, probes, boxes: boxesFor.get(best.rotation) ?? [] };
}

export async function readBill(
  file: Blob,
  onProgress?: (progress: ReadProgress) => void,
): Promise<ReadResult> {
  const { best: rotation, probes, boxes: probeBoxes } = await detectOrientation(file, onProgress);

  // Orientation settled. This is the first moment there is anything true to show: which way
  // up the bill is, and where its text sits. Both go out together so the waiting screen can
  // right the photo and light up the regions in one step.
  onProgress?.({
    status: 'oriented',
    ratio: 1,
    phase: 'reading',
    overall: PROBE_SHARE,
    rotation,
    lines: probeBoxes,
  });

  const forOcr = await prepareForOcr(file, { rotation });

  /**
   * Run both engines and keep whichever read better.
   *
   * They fail differently, and bills are not consistent — which makes picking one a bet
   * that the next bill resembles the last. Measured on the same photo, crop and rotation:
   *
   *                    real phone photo      clean printed receipt
   *   Tesseract        0/4 · 60% conf        4/4 · 13% proved
   *   PP-OCRv6 tiny    2/4 · 89% conf        3/4
   *
   * PP-OCR reads photographs — it returned "VATNo:300142084" where Tesseract returned
   * "WEL COKF 710 GRIAY SHOPFING". Tesseract reads crisp print, where its whole-line output
   * keeps labels attached to values and the 13% relation resolves.
   *
   * Both are free and run on the device, so there is nothing to save by choosing. Run both,
   * score by fields found with a proved total counting extra, and keep the winner.
   */
  const attempts: Array<{ engine: ReadResult['engine']; extraction: ExtractionResult }> = [];

  /**
   * Run an engine, and report what it saw.
   *
   * Every pass ends by emitting its regions and the programme fields that landed, so the
   * bar is never the only thing moving — the evidence accumulates on screen as it is found,
   * which is the difference between a wait that looks alive and one that looks hung.
   */
  const consider = async (
    engine: ReadResult['engine'],
    at: number,
    read: () => Promise<OcrLine[]>,
  ) => {
    try {
      const lines = await read();
      const extraction = extractFields(lines);
      attempts.push({ engine, extraction });
      onProgress?.({
        status: engine,
        ratio: 1,
        phase: 'reading',
        overall: at,
        lines: lines.map((line) => mapBoxToFrame(line.bbox, forOcr.crop)),
        found: foundIn(extraction),
      });
    } catch {
      // One engine failing is why there are two.
    }
  };

  /*
    Tesseract first, then PP-OCR — an ordering chosen for what the user can see, because it
    costs the result nothing (the winner is picked by score below, not by who ran first).

    PP-OCR is the one leg of the read that cannot report anything: it fetches its runtime and
    models from a CDN on first use and then runs a single opaque wasm call. Running it first
    put that silence a third of the way along the bar, where a measured cold start left the
    bar sitting on 32% for five seconds — the exact shape people read as a hang. Tesseract
    reports continuously, so leading with it means the bar moves through the bulk of the read
    and the unavoidable silence lands in the tail, where a pause reads as "finishing".
  */
  await consider('tesseract', TESSERACT_END, async () => {
    const result = await recognise(
      forOcr.blob,
      { width: forOcr.width, height: forOcr.height },
      (progress) =>
        onProgress?.({
          ...progress,
          phase: 'reading',
          overall: PROBE_SHARE + progress.ratio * (TESSERACT_END - PROBE_SHARE),
        }),
      LANGS_LATIN,
      PSM_AUTO,
    );
    return result.lines;
  });

  await consider('paddle', 1, async () => {
    // Announced by status rather than measured, and the view says which wait this is instead
    // of freezing the bar. The two are told apart because only one is a one-off: a cold start
    // pays for a multi-megabyte download, a warm one only for inference, and claiming "this
    // happens once" on the fifth scan would be visibly untrue.
    onProgress?.({
      status: isPaddleWarm() ? 'paddle-reading' : 'paddle-loading',
      ratio: 0,
      phase: 'reading',
      overall: TESSERACT_END,
    });
    const paddle = await recogniseWithPaddle(forOcr.blob);
    return paddle.lines;
  });

  // A proved total is worth more than a field count: it is the only value anything can
  // vouch for, so a read that proves it wins even with one field fewer.
  const rank = (a: { extraction: ExtractionResult }) =>
    fieldCount(a.extraction) + (a.extraction.amountsProved ? 1.5 : 0);

  /**
   * Ties go to PP-OCR, stated rather than implied.
   *
   * This used to fall out of execution order — `>` keeps the incumbent, and PP-OCR happened
   * to run first — which meant reordering the two passes for the sake of the progress bar
   * would have silently flipped which engine wins an equal-scoring read. The preference is a
   * measured one (PP-OCR reads photographs better; see the table above), so it belongs in the
   * comparison where changing the run order cannot disturb it.
   */
  const preference: ReadResult['engine'][] = ['paddle', 'tesseract'];
  const beats = (a: typeof attempts[number], b: typeof attempts[number]) =>
    rank(a) === rank(b)
      ? preference.indexOf(a.engine) < preference.indexOf(b.engine)
      : rank(a) > rank(b);

  const best = attempts.reduce<typeof attempts[number] | null>(
    (winner, a) => (winner === null || beats(a, winner) ? a : winner),
    null,
  );

  const extraction = best?.extraction ?? extractFields([]);
  const engine: ReadResult['engine'] = best?.engine ?? 'tesseract';

  // Field boxes are measured on the cropped, binarised image. The user keeps the plain
  // photo, so the boxes have to be mapped home or every crop preview would point at the
  // wrong place.
  const remap = (box: Box | undefined) => (box ? mapBoxToFrame(box, forOcr.crop) : undefined);

  const mapped: ExtractionResult = {
    ...extraction,
    boxes: {
      billNo: remap(extraction.boxes.billNo),
      sellerPan: remap(extraction.boxes.sellerPan),
      billDateAd: remap(extraction.boxes.billDateAd),
      total: remap(extraction.boxes.total),
    },
  };

  // Store the upright image at storage size, so the photo reads the right way round and
  // the mapped boxes line up with it.
  const corrected =
    rotation === 0 ? undefined : await prepareImage(file, { rotation });

  return {
    extraction: mapped,
    rotation,
    corrected: corrected && {
      blob: corrected.blob,
      width: corrected.width,
      height: corrected.height,
    },
    fieldsFound: fieldCount(mapped),
    cropped: forOcr.crop !== null,
    engine,
    probes,
  };
}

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
import { recogniseWithPaddle } from './paddle';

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

export type ReadProgress = Progress & {
  phase: 'orientation' | 'reading';
  /** 0-1 across the whole read, so the bar never reaches 100% twice. */
  overall: number;
};

/** The probe phase is cheap; give it a third of the visible progress. */
const PROBE_SHARE = 0.35;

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
): Promise<{ best: Rotation; probes: ReadResult['probes'] }> {
  const probes: ReadResult['probes'] = [];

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

    probes.push({
      rotation,
      confidence: result.confidence,
      lines: result.lines.length,
      score: probeScore(result.confidence, result.lines.length),
    });
  }

  const best = probes.reduce((winner, p) => (p.score > winner.score ? p : winner));
  return { best: best.rotation, probes };
}

export async function readBill(
  file: Blob,
  onProgress?: (progress: ReadProgress) => void,
): Promise<ReadResult> {
  const { best: rotation, probes } = await detectOrientation(file, onProgress);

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

  const consider = async (engine: ReadResult['engine'], read: () => Promise<OcrLine[]>) => {
    try {
      attempts.push({ engine, extraction: extractFields(await read()) });
    } catch {
      // One engine failing is why there are two.
    }
  };

  await consider('paddle', async () => {
    onProgress?.({ status: 'reading', ratio: 0.15, phase: 'reading', overall: PROBE_SHARE });
    const paddle = await recogniseWithPaddle(forOcr.blob);
    return paddle.lines;
  });

  await consider('tesseract', async () => {
    const result = await recognise(
      forOcr.blob,
      { width: forOcr.width, height: forOcr.height },
      (progress) =>
        onProgress?.({
          ...progress,
          phase: 'reading',
          overall: PROBE_SHARE + 0.5 * (1 - PROBE_SHARE) + progress.ratio * 0.5 * (1 - PROBE_SHARE),
        }),
      LANGS_LATIN,
      PSM_AUTO,
    );
    return result.lines;
  });

  // A proved total is worth more than a field count: it is the only value anything can
  // vouch for, so a read that proves it wins even with one field fewer.
  const rank = (a: { extraction: ExtractionResult }) =>
    fieldCount(a.extraction) + (a.extraction.amountsProved ? 1.5 : 0);

  const best = attempts.reduce<typeof attempts[number] | null>(
    (winner, a) => (winner === null || rank(a) > rank(winner) ? a : winner),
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

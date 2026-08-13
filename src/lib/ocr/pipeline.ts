'use client';

/**
 * Read one saved bill and write the result back. The single reading path in the app.
 *
 * This was inline in the review screen, which was fine while a review screen was the only
 * place a bill got read. Bulk upload made it the second caller, and a duplicated pipeline is
 * how two screens quietly drift into disagreeing about what a bill says — the same photo
 * reading differently depending on the door it came through would be indefensible. So the
 * order of operations, the fallbacks and the trust rules live here, once.
 *
 * The order is deliberate and each step earned its place:
 *
 *   1. The vision model reads, and every value it returns quotes the bill line it came from.
 *   2. PP-OCR reads the same photo *in parallel* — an independent instrument, free, on-device.
 *      Where the two agree, a value is vouched for by something other than its own author.
 *   3. If the model is unavailable, rate-limited or came back thin, the device read stands
 *      on its own.
 *
 * Nothing here throws for a bad read. A bill that cannot be read is a bill the user types,
 * and the photo was saved before any of this began.
 */

import { readBill, type ReadProgress } from '@/lib/ocr/readBill';
import { assistedRead, AssistFailure, isAssistAvailable } from '@/lib/ocr/assist';
import { applyExtraction, getImage, replaceImage } from '@/lib/store/bills';
import { crossCheck, mergeAgreement } from '@/lib/rules/crosscheck';
import type { BillRecord } from '@/lib/store/db';

/** Why a read ended the way it did. Drives what the user is told, which differs sharply. */
export type ReadOutcome =
  /** Enough fields landed. */
  | 'ok'
  /** The printed form read but its values are in pen. Type them; do not retake the photo. */
  | 'handwritten'
  /** Nothing usable came back. Retaking the photo may genuinely help. */
  | 'unreadable';

export interface PipelineResult {
  bill: BillRecord | undefined;
  outcome: ReadOutcome;
  /** Set when the model was tried and refused, so the caller can say why. */
  assistFailure?: AssistFailure;
  /** Which reader produced the values that were kept. */
  source: 'vlm' | 'ocr';
}

export interface PipelineOptions {
  /** Progress for the on-device leg, which is the slow one worth reporting. */
  onProgress?: (progress: ReadProgress) => void;
  /** Checked between steps so a navigation away stops the work. */
  isCancelled?: () => boolean;
}

/** How many fields must land before a read counts as having worked. */
const MIN_USEFUL_FIELDS = 2;

const fieldCount = (bill: BillRecord | undefined) =>
  bill
    ? [bill.sellerPan, bill.billNo, bill.billDateAd, bill.total].filter(
        (value) => value !== null && value !== undefined,
      ).length
    : 0;

export async function readAndApply(
  billId: string,
  options: PipelineOptions = {},
): Promise<PipelineResult> {
  const { onProgress, isCancelled = () => false } = options;

  const image = await getImage(billId);
  if (!image || isCancelled()) {
    return { bill: undefined, outcome: 'unreadable', source: 'ocr' };
  }

  let saved: BillRecord | undefined;
  let outcome: ReadOutcome = 'ok';
  let assistFailure: AssistFailure | undefined;
  let source: PipelineResult['source'] = 'ocr';

  if (await isAssistAvailable()) {
    try {
      if (isCancelled()) return { bill: undefined, outcome: 'ok', source: 'vlm' };
      onProgress?.({ status: 'model', ratio: 0.5, phase: 'reading', overall: 0.5 });

      /**
       * Both readers at once, and the device read is the *verifier*.
       *
       * The model's remaining failure mode is a single wobbling digit — a PAN of
       * `300142094` where the paper says `...084` — which is unfalsifiable from the response
       * alone and would reach the government's form as fact. Sampling the same model twice
       * does not catch it: shared prompt, shared image, shared bias, so it agrees with itself
       * on mistakes as readily as on successes.
       *
       * The device read costs no requests and finishes inside the model call, so the
       * verification is free in both money and time.
       */
      const [model, device] = await Promise.all([
        assistedRead(image.blob),
        // A failed device read must never cost a good model read.
        readBill(image.blob).catch(() => null),
      ]);

      if (isCancelled()) return { bill: undefined, outcome: 'ok', source: 'vlm' };

      saved = await applyExtraction(billId, model.fields, device?.extraction.boxes ?? {}, 'vlm', {
        // Either instrument vouching is enough: the server's evidence gate proves the value
        // is on the bill, the device engine proves a second reader saw the same characters.
        // Neither subsumes the other, and a handwritten bill only ever gets the first.
        agreed: mergeAgreement(model.agreed, crossCheck(model.fields, device?.extraction.fields)),
        // Only the model reads item tables — PP-OCR returns regions with no column structure,
        // so there is nothing to pair a name with an amount by.
        items: model.items,
        suggestedCategory: model.suggestedCategory,
      });
      source = 'vlm';

      if (fieldCount(saved) >= MIN_USEFUL_FIELDS) {
        // The model is the only reader that can see a pen at all, so its word settles
        // handwriting even when it read the values perfectly well.
        outcome = model.handwritten ? 'handwritten' : 'ok';
        return { bill: saved, outcome, source };
      }
    } catch (cause) {
      // Contained on purpose. A free tier *will* return 429, and the right answer then is to
      // read on the device, not to abandon the bill.
      assistFailure = cause instanceof AssistFailure ? cause : new AssistFailure('failed');
    }
  }

  if (isCancelled()) return { bill: saved, outcome, assistFailure, source };

  // The device read, either as the only option or because the model came back too thin.
  const read = await readBill(image.blob, (progress) => {
    if (!isCancelled()) onProgress?.(progress);
  });
  if (isCancelled()) return { bill: saved, outcome, assistFailure, source };

  // Persist the orientation that actually read, so crop previews line up and the user is
  // shown an upright photo.
  if (read.corrected) await replaceImage(billId, read.corrected);

  saved = await applyExtraction(billId, read.extraction.fields, read.extraction.boxes, 'ocr');
  source = 'ocr';

  outcome =
    fieldCount(saved) >= MIN_USEFUL_FIELDS
      ? 'ok'
      : read.extraction.handwritten
        ? 'handwritten'
        : 'unreadable';

  return { bill: saved, outcome, assistFailure, source };
}

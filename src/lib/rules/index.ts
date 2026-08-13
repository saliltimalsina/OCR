/**
 * Rules engine — pure logic, no I/O, no framework.
 *
 * This is the piece that decides whether the product is correct, and the piece
 * that would survive a rewrite to native. Everything here is unit-tested.
 *
 * See docs/ocr-spec.md for the reasoning behind each stage.
 */

export * from './types';
export * from './numerals';
export * from './money';
export * from './bs-date';
export * from './pan';
export * from './vat';
export * from './eligibility';
export * from './fingerprint';
export * from './extract';

import { checkEligibility } from './eligibility';
import { proveTotal } from './vat';
import { isValidPan } from './pan';
import type {
  BillContext, BillFields, ConfidenceBand, EligibilityResult, VatProof,
} from './types';

export interface Assessment {
  band: ConfidenceBand;
  proof: VatProof;
  eligibility: EligibilityResult;
  /** Fields the correction UI should highlight. Empty on a green read. */
  needsReview: Array<keyof BillFields>;
}

/**
 * Combine proof and eligibility into the band that drives the correction UI.
 *
 * green — the 13% relation held, PAN and date parsed, bill is eligible.
 *         One-tap confirm; do not make the user re-verify every field.
 * amber — usable but unproved, or something needs a look.
 * red   — a required field is missing entirely. Manual entry, photo on screen.
 */
export function assess(fields: BillFields, context: BillContext): Assessment {
  const proof = proveTotal(fields);
  const eligibility = checkEligibility({ ...fields, total: proof.total }, context);

  const needsReview: Array<keyof BillFields> = [];
  if (!isValidPan(fields.sellerPan)) needsReview.push('sellerPan');
  if (!fields.billNo) needsReview.push('billNo');
  if (!fields.billDateAd) needsReview.push('billDateAd');
  if (!proof.proved) needsReview.push('total');

  const missingRequired =
    !fields.sellerPan || !fields.billNo || !fields.billDateAd || proof.total === null;

  let band: ConfidenceBand;
  if (missingRequired) band = 'red';
  else if (proof.proved && eligibility.eligible) band = 'green';
  else band = 'amber';

  return { band, proof, eligibility, needsReview };
}

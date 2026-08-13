/**
 * The 13% prover.
 *
 * Nepal VAT is a fixed 13%, so where a bill prints the breakdown the numbers
 * verify each other:
 *
 *     vat   ≈ taxable × 0.13   (±1.00)
 *     total ≈ taxable + vat    (±1.00)
 *
 * The portal's form only asks for a single total, so this does not *derive*
 * submitted fields — it **proves the total was read correctly**. That is still
 * the most valuable signal in the system, because the odds of three
 * independently mis-read numbers satisfying the relation to within a rupee are
 * very low. It gives certainty without trusting an OCR engine's or a model's
 * self-reported confidence, which is unreliable.
 */

import { toPaisa } from './numerals';
import type { VatProof } from './types';

export const VAT_RATE = 0.13;

/** Rounding slack, in rupees. Nepali bills round to the rupee routinely. */
export const TOLERANCE = 1.0;

interface Input {
  taxable?: number | null;
  vat?: number | null;
  total?: number | null;
}

const isNum = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0;

/**
 * Check — and where possible complete — a taxable/VAT/total triple.
 *
 * `proved` is only true when at least two independent values were present and
 * the relation held. A lone total is usable but unproved: `proved` is false and
 * `deviation` is null, which the caller should surface as amber, not red.
 */
export function proveTotal(input: Input): VatProof {
  const from: VatProof['from'] = [];
  if (isNum(input.taxable)) from.push('taxable');
  if (isNum(input.vat)) from.push('vat');
  if (isNum(input.total)) from.push('total');

  let taxable = isNum(input.taxable) ? input.taxable : null;
  let vat = isNum(input.vat) ? input.vat : null;
  let total = isNum(input.total) ? input.total : null;

  if (from.length === 0) {
    return {
      proved: false, taxable: null, vat: null, total: null,
      from, deviation: null, note: 'No amounts found.',
    };
  }

  // Complete the triple from whichever two we have. With only one value there is
  // nothing to check against, so we fill the others but claim no proof.
  if (taxable === null && vat !== null && total !== null) taxable = total - vat;
  else if (vat === null && taxable !== null && total !== null) vat = total - taxable;
  else if (total === null && taxable !== null && vat !== null) total = taxable + vat;
  else if (from.length === 1) {
    if (total !== null) { taxable = total / (1 + VAT_RATE); vat = total - taxable; }
    else if (taxable !== null) { vat = taxable * VAT_RATE; total = taxable + vat; }
    else if (vat !== null) { taxable = vat / VAT_RATE; total = taxable + vat; }
  }

  taxable = taxable === null ? null : toPaisa(taxable);
  vat = vat === null ? null : toPaisa(vat);
  total = total === null ? null : toPaisa(total);

  if (from.length === 1) {
    return {
      proved: false, taxable, vat, total, from, deviation: null,
      note: `Only ${from[0]} was found, so the relation could not be checked.`,
    };
  }

  const ratioDev = Math.abs(vat! - taxable! * VAT_RATE);
  const sumDev = Math.abs(total! - (taxable! + vat!));
  const deviation = toPaisa(Math.max(ratioDev, sumDev));
  const proved = ratioDev <= TOLERANCE && sumDev <= TOLERANCE;

  return {
    proved, taxable, vat, total, from, deviation,
    note: proved
      ? `13% relation holds within Rs ${deviation.toFixed(2)}.`
      : `13% relation fails by Rs ${deviation.toFixed(2)} — the read is wrong.`,
  };
}

/**
 * Search a set of candidate amounts for the assignment that satisfies the 13%
 * relation. This is what replaces per-merchant templates: bills have no fixed
 * layout, so rather than knowing where the total lives, we find the numbers that
 * can only be a valid VAT triple.
 *
 * Bounded by design — candidate sets are small (typically ≤5 each), so the search
 * is a few hundred comparisons at worst.
 */
export function solveFromCandidates(
  taxables: number[],
  vats: number[],
  totals: number[],
): VatProof | null {
  let best: VatProof | null = null;

  for (const t of taxables) {
    for (const v of vats) {
      for (const g of totals) {
        const proof = proveTotal({ taxable: t, vat: v, total: g });
        if (!proof.proved) continue;
        // Prefer the tightest fit; ties break toward the larger total, which on a
        // receipt is nearly always the grand total rather than a line item.
        if (
          best === null ||
          proof.deviation! < best.deviation! ||
          (proof.deviation === best.deviation && proof.total! > best.total!)
        ) {
          best = proof;
        }
      }
    }
  }

  return best;
}

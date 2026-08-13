import type { BillFields } from './types';

/**
 * Compare two independent readings of the same bill, field by field.
 *
 * This is the answer to the model's last real failure mode. A vision model does not garble
 * output — it returns a confident, plausible, wrong number, and on a creased thermal receipt
 * it returned a PAN of `300142094` where the paper says `...084`. Nothing in that response
 * marks it as wrong, and a wrong PAN goes to the government's form as fact.
 *
 * Sampling the model twice does not solve it: both reads share a prompt, an image and a bias,
 * so they agree on their mistakes about as readily as on their successes. What does solve it
 * is a second *instrument*. PP-OCR is a different architecture trained on different data, it
 * runs on the device for free, and it read that PAN correctly. Where the two engines agree,
 * something other than the value's own author has vouched for it.
 *
 * Comparison is deliberately loose on formatting and strict on content: `INV-727` and
 * `inv 727` are the same bill number read twice by different code, while `...084` and `...094`
 * are not the same PAN.
 */
export function crossCheck(
  model: BillFields,
  device: BillFields | undefined,
): Partial<Record<keyof BillFields, boolean>> {
  if (!device) return {};

  const norm = (value: unknown) => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  const same = (a: unknown, b: unknown): boolean => {
    if (a === null || b === null || a === undefined || b === undefined) return false;
    if (a instanceof Date && b instanceof Date) {
      // Same calendar day. The two readers resolve Bikram Sambat through the same lookup
      // table, so a real agreement is exact; anything else is a genuine disagreement.
      return a.getTime() === b.getTime();
    }
    if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 0.01;
    const left = norm(a);
    return left.length > 0 && left === norm(b);
  };

  return {
    sellerPan: same(model.sellerPan, device.sellerPan),
    billNo: same(model.billNo, device.billNo),
    billDateAd: same(model.billDateAd, device.billDateAd),
    total: same(model.total, device.total),
    taxable: same(model.taxable, device.taxable),
    vat: same(model.vat, device.vat),
  };
}

/**
 * A field is vouched for when *either* instrument vouches for it.
 *
 * The server's evidence gate and the device engine check different things — one proves the
 * value appears on the bill in the line the model quoted, the other proves a second reader saw
 * the same characters — so neither subsumes the other and requiring both would throw away
 * good values. A bill the device engine cannot read at all (handwriting) still gets its trust
 * from the gate, which is the case that matters most.
 */
export function mergeAgreement(
  ...sources: Array<Partial<Record<keyof BillFields, boolean>>>
): Partial<Record<keyof BillFields, boolean>> {
  const merged: Partial<Record<keyof BillFields, boolean>> = {};
  for (const source of sources) {
    for (const [key, value] of Object.entries(source) as Array<[keyof BillFields, boolean]>) {
      merged[key] = merged[key] === true || value === true;
    }
  }
  return merged;
}

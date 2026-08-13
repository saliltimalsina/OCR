import { describe, expect, it } from 'vitest';
import { crossCheck, mergeAgreement } from './crosscheck';
import type { BillFields } from './types';

const fields = (over: Partial<BillFields> = {}): BillFields => ({
  sellerPan: null, billNo: null, billDateAd: null,
  total: null, taxable: null, vat: null, sellerName: null,
  ...over,
});

describe('cross-engine verification', () => {
  it('confirms a PAN two different engines read the same way', () => {
    const agreed = crossCheck(
      fields({ sellerPan: '300142084' }),
      fields({ sellerPan: '300142084' }),
    );
    expect(agreed.sellerPan).toBe(true);
  });

  it('refuses to confirm the one digit the model actually got wrong', () => {
    // Measured: flash-lite returned ...094 on a creased receipt; PP-OCR read ...084.
    const agreed = crossCheck(
      fields({ sellerPan: '300142094' }),
      fields({ sellerPan: '300142084' }),
    );
    expect(agreed.sellerPan).toBe(false);
  });

  it('ignores formatting differences in a bill number', () => {
    const agreed = crossCheck(fields({ billNo: 'SI70766-PAT-083/84' }), fields({ billNo: 'si70766 pat 08384' }));
    expect(agreed.billNo).toBe(true);
  });

  it('does not treat two absent values as agreement', () => {
    // Both engines finding nothing is not evidence, and would otherwise mark an empty
    // field as confirmed.
    expect(crossCheck(fields(), fields()).total).toBe(false);
  });

  it('confirms a total both engines agree on to the paisa', () => {
    expect(crossCheck(fields({ total: 1034 }), fields({ total: 1034.004 })).total).toBe(true);
    expect(crossCheck(fields({ total: 1034 }), fields({ total: 1043 })).total).toBe(false);
  });

  it('compares dates by the day, not the millisecond', () => {
    const day = new Date(2026, 6, 9);
    expect(crossCheck(fields({ billDateAd: day }), fields({ billDateAd: new Date(2026, 6, 9) })).billDateAd).toBe(true);
    expect(crossCheck(fields({ billDateAd: day }), fields({ billDateAd: new Date(2026, 6, 10) })).billDateAd).toBe(false);
  });

  it('vouches for nothing when the device engine could not read at all', () => {
    // A handwritten bill: PP-OCR returns nothing, and that must not be read as disagreement
    // strong enough to discard the model's values.
    expect(crossCheck(fields({ total: 5400 }), undefined)).toEqual({});
  });
});

describe('merging what vouched for a field', () => {
  it('accepts either instrument', () => {
    // The gate proved the value is on the bill; the device engine never saw it. That is
    // still a vouched-for value — this is the handwritten case.
    expect(mergeAgreement({ total: true }, { total: false }).total).toBe(true);
    expect(mergeAgreement({ total: false }, { total: true }).total).toBe(true);
  });

  it('stays false when neither vouched', () => {
    expect(mergeAgreement({ sellerPan: false }, { sellerPan: false }).sellerPan).toBe(false);
  });

  it('keeps fields only one source mentions', () => {
    expect(mergeAgreement({ billNo: true }, {})).toEqual({ billNo: true });
  });
});

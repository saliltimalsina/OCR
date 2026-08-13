import { describe, expect, it } from 'vitest';
import {
  checkEligibility, detectExcludedCategory, isIneligible, isInProgramme, MINIMUM_TOTAL,
} from './eligibility';
import type { BillContext, BillFields } from './types';

/** A bill that should pass everything. Modelled on the real coupon we have. */
const goodBill: BillFields = {
  billNo: '727',
  sellerPan: '136692342',
  billDateAd: new Date(2026, 7, 8),
  total: 5400,
};

const cash: BillContext = { paymentMethod: 'cash', now: new Date(2026, 7, 10) };

const codes = (b: BillFields, c: BillContext) =>
  checkEligibility(b, c).reasons.map((r) => r.code);

describe('the happy path', () => {
  it('accepts a valid cash bill', () => {
    const result = checkEligibility(goodBill, cash);
    expect(result.eligible).toBe(true);
    expect(result.reasons).toHaveLength(0);
  });
});

describe('payment method gate — safety critical', () => {
  it('blocks electronic payments outright', () => {
    const result = checkEligibility(goodBill, { ...cash, paymentMethod: 'electronic' });
    expect(result.eligible).toBe(false);
    expect(result.reasons.map((r) => r.code)).toEqual(['ELECTRONIC_AUTO_ENROLLED']);
  });

  it('is the only reason when the bill would otherwise have qualified', () => {
    const result = checkEligibility(goodBill, { ...cash, paymentMethod: 'electronic' });
    expect(result.reasons.map((r) => r.code)).toEqual(['ELECTRONIC_AUTO_ENROLLED']);
  });

  it('does not mask a programme rule that also applies', () => {
    // An electricity bill is outside the programme however it was paid. Saying
    // "your wallet already enrolled it" would be plainly wrong, so rule (c) is
    // reported too — and first, because it is the more important fact.
    const result = checkEligibility(goodBill, {
      ...cash, paymentMethod: 'electronic', category: 'excludedElectricity',
    });
    const codes = result.reasons.map((r) => r.code);
    expect(codes).toContain('RULE_C_EXCLUDED_CATEGORY');
    expect(codes.indexOf('RULE_C_EXCLUDED_CATEGORY'))
      .toBeLessThan(codes.indexOf('ELECTRONIC_AUTO_ENROLLED'));
  });

  it('tells the user where to actually find their coupon', () => {
    const [reason] = checkEligibility(goodBill, { ...cash, paymentMethod: 'electronic' }).reasons;
    expect(reason.en).toMatch(/bank or wallet/i);
    expect(reason.ne).toContain('वालेट');
  });
});

describe('rule (d) — seller PAN', () => {
  it('blocks a bill with no PAN', () => {
    expect(codes({ ...goodBill, sellerPan: null }, cash)).toContain('RULE_D_NO_PAN');
  });

  it('blocks a PAN that is not nine digits', () => {
    expect(codes({ ...goodBill, sellerPan: '12345' }, cash)).toContain('INVALID_PAN');
  });
});

describe('minimum amount', () => {
  it(`blocks bills under Rs ${MINIMUM_TOTAL}`, () => {
    expect(codes({ ...goodBill, total: 99 }, cash)).toContain('BELOW_MINIMUM');
  });

  it('accepts exactly the minimum', () => {
    expect(checkEligibility({ ...goodBill, total: 100 }, cash).eligible).toBe(true);
  });

  it('accepts the Rs 250 bill that won ten lakh', () => {
    expect(checkEligibility({ ...goodBill, total: 250 }, cash).eligible).toBe(true);
  });
});

describe('dates', () => {
  it('blocks a future bill date', () => {
    expect(codes({ ...goodBill, billDateAd: new Date(2026, 8, 1) }, cash))
      .toContain('FUTURE_DATE');
  });

  it('blocks a bill from a previous fiscal year', () => {
    // Ashad 2083 falls in FY 2082-83; the bill in `cash` context is FY 2083-84.
    expect(codes({ ...goodBill, billDateAd: new Date(2026, 5, 15) }, cash))
      .toContain('OUTSIDE_FISCAL_YEAR');
  });

  it('accepts a bill from earlier in the same fiscal year', () => {
    // Shrawan 2083 started mid-July 2026.
    expect(checkEligibility({ ...goodBill, billDateAd: new Date(2026, 6, 20) }, cash).eligible)
      .toBe(true);
  });
});

describe('rule (c) — excluded categories', () => {
  it('blocks an electricity bill', () => {
    expect(codes(goodBill, { ...cash, category: 'excludedElectricity' }))
      .toContain('RULE_C_EXCLUDED_CATEGORY');
  });

  it('blocks telecom, transport and airline invoices', () => {
    for (const category of ['excludedTelecom', 'excludedTransport', 'excludedAirline'] as const) {
      expect(codes(goodBill, { ...cash, category })).toContain('RULE_C_EXCLUDED_CATEGORY');
    }
  });

  it('allows ordinary retail categories', () => {
    for (const category of ['groceries', 'food', 'shopping', 'health'] as const) {
      expect(checkEligibility(goodBill, { ...cash, category }).eligible).toBe(true);
    }
  });
});

describe('rules (a) and (b)', () => {
  it('blocks business purchases', () => {
    expect(codes(goodBill, { ...cash, purpose: 'business' })).toContain('RULE_A_BUSINESS');
  });

  it('blocks invoices issued to a government body', () => {
    expect(codes(goodBill, { ...cash, recipient: 'government' })).toContain('RULE_B_GOVERNMENT');
  });
});

describe('merchant name → excluded category', () => {
  it('catches the obvious utilities and carriers', () => {
    expect(detectExcludedCategory('Nepal Electricity Authority')).toBe('excludedElectricity');
    expect(detectExcludedCategory('नेपाल विद्युत प्राधिकरण')).toBe('excludedElectricity');
    expect(detectExcludedCategory('Nepal Telecom')).toBe('excludedTelecom');
    expect(detectExcludedCategory('Ncell Axiata')).toBe('excludedTelecom');
    expect(detectExcludedCategory('WorldLink Communications')).toBe('excludedTelecom');
    expect(detectExcludedCategory('Buddha Air Pvt Ltd')).toBe('excludedAirline');
  });

  it('leaves ordinary merchants alone', () => {
    expect(detectExcludedCategory('Bhat-Bhateni Supermarket')).toBeNull();
    expect(detectExcludedCategory('Himalayan Java')).toBeNull();
    expect(detectExcludedCategory('Shivkrishna General Store')).toBeNull();
    expect(detectExcludedCategory(null)).toBeNull();
  });

  it('does not exclude a shop merely for having "air" inside a word', () => {
    expect(detectExcludedCategory('Fair Deal Traders')).toBeNull();
    expect(detectExcludedCategory('Hair Studio Thamel')).toBeNull();
  });
});

describe('in the programme vs merely not manually enrollable', () => {
  it('treats a QR-paid ordinary bill as in the programme', () => {
    // Enrolled by the wallet rather than by us — the coupon can still be pasted here.
    const result = checkEligibility(goodBill, { ...cash, paymentMethod: 'electronic' });
    expect(result.eligible).toBe(false);
    expect(isInProgramme(result)).toBe(true);
  });

  it('treats an electricity bill as outside the programme, cash or not', () => {
    for (const paymentMethod of ['cash', 'electronic'] as const) {
      const result = checkEligibility(goodBill, {
        ...cash, paymentMethod, category: 'excludedElectricity',
      });
      expect(isInProgramme(result), paymentMethod).toBe(false);
    }
  });

  it('treats a cash bill that passes every rule as in the programme', () => {
    expect(isInProgramme(checkEligibility(goodBill, cash))).toBe(true);
  });
});

describe('ineligible vs unreadable', () => {
  it('treats a rule failure as ineligible', () => {
    const result = checkEligibility(goodBill, { ...cash, category: 'excludedElectricity' });
    expect(isIneligible(result)).toBe(true);
  });

  it('does not treat a missing field as ineligible', () => {
    // "We couldn't read this" must never be styled as "this doesn't qualify".
    const result = checkEligibility({ ...goodBill, total: null }, cash);
    expect(result.eligible).toBe(false);
    expect(isIneligible(result)).toBe(false);
  });
});

describe('bilingual messages', () => {
  it('gives every reason both languages, non-empty', () => {
    const result = checkEligibility(
      { billNo: null, sellerPan: null, billDateAd: null, total: 50 },
      cash,
    );
    expect(result.reasons.length).toBeGreaterThan(0);
    for (const r of result.reasons) {
      expect(r.en.trim().length).toBeGreaterThan(0);
      expect(r.ne.trim().length).toBeGreaterThan(0);
      // A Nepali string that contains no Devanagari is an untranslated stub.
      expect(r.ne).toMatch(/[ऀ-ॿ]/);
      // ...and ASCII digits inside an otherwise Devanagari sentence are a
      // half-localised string. Numerals must match the script around them.
      expect(r.ne, r.code).not.toMatch(/[0-9]/);
    }
  });
});

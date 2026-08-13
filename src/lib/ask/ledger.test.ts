import { describe, expect, it } from 'vitest';
import { buildLedger, figuresIn } from './ledger';
import type { BillRecord, CouponRecord } from '@/lib/store/db';

const NOW = new Date(2026, 7, 12); // 12 Aug 2026
const AUGUST = new Date(2026, 7, 3).getTime();
const JULY = new Date(2026, 6, 20).getTime();

function bill(over: Partial<BillRecord> = {}): BillRecord {
  return {
    id: 'b1', createdAt: AUGUST, updatedAt: AUGUST, status: 'eligible',
    paymentMethod: 'cash', purpose: 'personal', recipient: 'individual',
    billNo: 'SI70766-PAT-083/84', sellerPan: '609876543', billDateAd: AUGUST,
    total: 1034, taxable: null, vat: null, sellerName: 'Bhat-Bhateni',
    category: 'groceries', items: [], itemsSum: null, itemsProved: false,
    categoryTyped: false, boxes: {}, needsReview: [], band: 'green', trust: {},
    source: 'vlm', fingerprint: null, imageId: null,
    ...over,
  };
}

const coupon = (over: Partial<CouponRecord> = {}): CouponRecord => ({
  id: 'c1', billId: 'b1', couponNo: '123456789012', fiscalYear: '2083-84',
  createdAt: AUGUST, ...over,
});

describe('the ledger as the privacy boundary', () => {
  it('carries no identifier that could enroll a bill or name a person', () => {
    const serialised = JSON.stringify(
      buildLedger([bill()], [coupon()], NOW),
    );

    // The four values the portal's form asks for are exactly what must not travel.
    expect(serialised).not.toContain('609876543');
    expect(serialised).not.toContain('SI70766');
    expect(serialised).not.toContain('123456789012');
    expect(serialised).not.toContain('b1');

    // What the questions actually need does travel.
    expect(serialised).toContain('Bhat-Bhateni');
    expect(serialised).toContain('groceries');
  });
});

describe('the ledger as the arithmetic', () => {
  it('splits spending by month without moving money between them', () => {
    const ledger = buildLedger(
      [bill({ total: 1034 }), bill({ id: 'b2', billDateAd: JULY, total: 500 })],
      [],
      NOW,
    );

    expect(ledger.spend.thisMonth).toBe(1034);
    expect(ledger.spend.lastMonth).toBe(500);
    expect(ledger.spend.allTime).toBe(1534);
    expect(ledger.months.map((m) => m.month)).toEqual(['2026-08', '2026-07']);
  });

  it('keeps an undated bill in the all-time total and out of every month', () => {
    // A bill whose date could not be read is real spending. Filing it under "now" would
    // move money into a month on the strength of a failed read.
    const ledger = buildLedger([bill({ total: 1034 }), bill({ id: 'b2', billDateAd: null, total: 700 })], [], NOW);

    expect(ledger.spend.allTime).toBe(1734);
    expect(ledger.spend.thisMonth).toBe(1034);
    expect(ledger.months).toHaveLength(1);
  });

  it('counts only VAT that was actually printed', () => {
    // Most receipts here print no VAT line. Deriving it would answer a VAT question with
    // a number no bill contains.
    const ledger = buildLedger(
      [bill({ vat: 119 }), bill({ id: 'b2', vat: null })],
      [],
      NOW,
    );

    expect(ledger.vat.printedAllTime).toBe(119);
    expect(ledger.vat.billsWithPrintedVat).toBe(1);
  });

  it('ranks merchants by spend and folds different casings together', () => {
    const ledger = buildLedger(
      [
        bill({ sellerName: 'Bhat-Bhateni', total: 1034 }),
        bill({ id: 'b2', sellerName: 'BHAT-BHATENI', total: 500 }),
        bill({ id: 'b3', sellerName: 'Namaste Store', total: 2000 }),
      ],
      [],
      NOW,
    );

    expect(ledger.merchants[0]).toMatchObject({ name: 'Namaste Store', spend: 2000, bills: 1 });
    expect(ledger.merchants[1]).toMatchObject({ spend: 1534, bills: 2 });
  });

  it('rolls items up by their printed name and drops adjustments', () => {
    const line = (name: string, amount: number) => ({
      name, guessedName: null, qty: null, rate: null, amount, category: null,
    });
    const ledger = buildLedger(
      [
        bill({ items: [line('GODREJ EXPE', 228), line('Discount', -50)] }),
        bill({ id: 'b2', items: [line('godrej expe', 114)] }),
      ],
      [],
      NOW,
    );

    expect(ledger.items).toHaveLength(1);
    expect(ledger.items[0]).toMatchObject({ times: 2, spend: 342 });
  });

  it('counts what the user can act on', () => {
    const ledger = buildLedger(
      [
        bill({ status: 'eligible' }),
        bill({ id: 'b2', status: 'needsReview', total: null }),
        bill({ id: 'b3', status: 'ineligible' }),
      ],
      [coupon(), coupon({ id: 'c2', wonDrawId: 'draw-1' })],
      NOW,
    );

    expect(ledger.counts).toMatchObject({
      bills: 3, billsWithTotal: 2, awaitingEnrollment: 1, ineligible: 1,
      needsReview: 1, coupons: 2, wins: 1,
    });
  });
});

describe('figuresIn', () => {
  it('finds every number, however deeply nested', () => {
    const found = figuresIn({ a: 1034, b: [{ c: 500 }], d: 'text', e: null });
    expect([...found].sort((x, y) => x - y)).toEqual([500, 1034]);
  });

  it('is what lets an answer be checked against the ledger', () => {
    const ledger = buildLedger([bill({ total: 1034 })], [], NOW);
    const known = figuresIn(ledger);

    expect(known.has(1034)).toBe(true);
    // The figure a model would produce if it added up bills it had not been given.
    expect(known.has(4520)).toBe(false);
  });
});

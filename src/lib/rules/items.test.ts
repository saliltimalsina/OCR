import { describe, expect, it } from 'vitest';
import { isAdjustment, proveFromItems, usableItems } from './items';
import type { BillItem } from './types';

const item = (name: string, amount: number, over: Partial<BillItem> = {}): BillItem => ({
  name, guessedName: null, qty: null, rate: null, amount, category: null, ...over,
});

/** The real Bhat-Bhateni receipt. It closes exactly, by hand. */
const bhatBhateni = [
  item('GODREJ EXPE', 228, { qty: 4, rate: 57 }),
  item('CATHY ROLL', 200, { qty: 2, rate: 100 }),
  item('STREAX PRO', 606, { qty: 1, rate: 606 }),
];

describe('items as a proof of the total', () => {
  it('proves the total on a real receipt', () => {
    const proof = proveFromItems(bhatBhateni, 1034);
    expect(proof).not.toBeNull();
    expect(proof!.sum).toBe(1034);
    expect(proof!.proved).toBe(true);
    expect(proof!.gap).toBeNull();
    expect(proof!.counted).toBe(3);
  });

  it('proves a single-item receipt', () => {
    expect(proveFromItems([item('KUKUZAI BAB', 1189)], 1189)?.proved).toBe(true);
  });

  it('refuses a total the items do not reach, and names the gap', () => {
    // A missed line is the usual cause, so the shortfall is the useful part.
    const proof = proveFromItems([item('GODREJ EXPE', 228), item('CATHY ROLL', 200)], 1034);
    expect(proof!.proved).toBe(false);
    expect(proof!.gap).toBe(606);
  });

  it('tolerates rounding but not a misread digit', () => {
    expect(proveFromItems(bhatBhateni, 1035.5)?.proved).toBe(true);
    // A single-digit error in the rupees column is at least 1.00 and usually far more.
    expect(proveFromItems(bhatBhateni, 1043)?.proved).toBe(false);
  });

  it('subtracts a discount rather than adding it', () => {
    // Counting a discount as a purchase makes a perfectly good bill fail to add up.
    const withDiscount = [...bhatBhateni, item('Discount', 34)];
    const proof = proveFromItems(withDiscount, 1000);
    expect(proof!.sum).toBe(1000);
    expect(proof!.proved).toBe(true);
  });

  it('recognises adjustment lines in both scripts', () => {
    expect(isAdjustment(item('Round Off', 0.4))).toBe(true);
    expect(isAdjustment(item('छुट', 50))).toBe(true);
    expect(isAdjustment(item('GODREJ EXPE', 228))).toBe(false);
  });

  it('says nothing when there is nothing to say', () => {
    expect(proveFromItems([], 1034)).toBeNull();
    expect(proveFromItems(bhatBhateni, null)).toBeNull();
  });
});

describe('structural filtering', () => {
  it('drops a row whose amount exceeds the bill total', () => {
    // That is a misread total that wandered into the item table.
    const rows = usableItems([item('GODREJ EXPE', 228), item('Net Amount', 1034)], 1034);
    expect(rows.map((r) => r.name)).toEqual(['GODREJ EXPE', 'Net Amount']);
    expect(usableItems([item('TOTAL', 5000)], 1034)).toEqual([]);
  });

  it('drops nameless rows', () => {
    expect(usableItems([item('  ', 100)], 1034)).toEqual([]);
  });

  it('keeps a named row whose amount column is blank', () => {
    // The handwritten optical invoice lists `Essinox` with no figure beside it, because two
    // items share one amount. It is still a purchase; it just cannot be part of the proof.
    const rows = usableItems([item('Noor Eyewear', 5400), item('Essinox', 0)], 5400);
    expect(rows.map((r) => r.name)).toEqual(['Noor Eyewear', 'Essinox']);
    expect(proveFromItems(rows, 5400)?.proved).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { fixDigitRuns, parseAmount, toAscii, toDevanagari } from './numerals';

describe('Devanagari numerals', () => {
  it('normalises a published winners-list coupon number to ASCII', () => {
    expect(toAscii('००७३१५२५४४९३')).toBe('007315254493');
  });

  it('renders a coupon number back into Devanagari for the Nepali UI', () => {
    expect(toDevanagari('023862257927')).toBe('०२३८६२२५७९२७');
  });

  it('round-trips', () => {
    expect(toAscii(toDevanagari('9840171882'))).toBe('9840171882');
  });

  it('leaves Devanagari prose alone', () => {
    expect(toAscii('बिल नं')).toBe('बिल नं');
  });

  it('handles the mixed numerals the portal itself produces', () => {
    // The coupon page renders ASCII, the winners list renders Devanagari.
    expect(toAscii('०२३८६2257927')).toBe('023862257927');
  });
});

describe('OCR confusion repair', () => {
  it('repairs digit-ish runs', () => {
    expect(fixDigitRuns('l3669Z342')).toBe('136692342');
  });

  it('leaves words alone', () => {
    expect(fixDigitRuns('Soaltee Bakery')).toBe('Soaltee Bakery');
    expect(fixDigitRuns('Bhat-Bhateni')).toBe('Bhat-Bhateni');
  });

  it('does not corrupt a short mixed token that is mostly letters', () => {
    expect(fixDigitRuns('INV2')).toBe('INV2');
  });
});

describe('parseAmount', () => {
  it('reads a Western-grouped amount with paisa', () => {
    expect(parseAmount('4,280.00')).toBe(4280);
  });

  it('reads Nepali lakh grouping', () => {
    expect(parseAmount('1,00,000')).toBe(100000);
  });

  it('strips currency marks in both scripts', () => {
    expect(parseAmount('Rs. 4,280')).toBe(4280);
    expect(parseAmount('रु ४,२८०')).toBe(4280);
    expect(parseAmount('NPR 5,400.00')).toBe(5400);
  });

  it('treats a trailing 1-2 digit group as paisa regardless of separator', () => {
    // Thermal printers swap , and . routinely.
    expect(parseAmount('1.234,56')).toBeCloseTo(1234.56, 2);
    expect(parseAmount('1,234.56')).toBeCloseTo(1234.56, 2);
  });

  it('treats a trailing 3-digit group as thousands', () => {
    expect(parseAmount('32,450')).toBe(32450);
  });

  it('handles space separators', () => {
    expect(parseAmount('32 450')).toBe(32450);
  });

  it('returns null when there is no digit content', () => {
    expect(parseAmount('जम्मा')).toBeNull();
    expect(parseAmount('---')).toBeNull();
  });
});

describe('amounts are matched whole', () => {
  /**
   * Regression. The amount pattern led with its grouped form, so a plain four-digit amount
   * was cut in half — `1034.00` matched as `103` and `4.00`, and `103` was offered to the
   * user as the bill total. Every unseparated amount over 999 was affected, which is most
   * real bills.
   */
  const AMOUNT_RE = /(?<!\d)\d+(?:,\d{2,3})*(?:\.\d{1,2})?(?!\d)/g;
  const matches = (s: string) => s.match(AMOUNT_RE) ?? [];

  it('keeps a four-digit amount intact', () => {
    expect(matches('1034.00')).toEqual(['1034.00']);
    expect(parseAmount(matches('Net Amount 1034.00')[0] ?? '')).toBe(1034);
  });

  it('still handles Western and South Asian grouping', () => {
    expect(matches('4,520.00')).toEqual(['4,520.00']);
    expect(matches('1,00,000')).toEqual(['1,00,000']);
  });

  it('does not slice an amount out of a phone number', () => {
    expect(matches('9840171882')).toEqual(['9840171882']);
  });

  it('keeps an item row as separate columns, not one merged amount', () => {
    // Quantity, rate, amount. Treating the space as a thousands separator would invent
    // `2 100.00` — an amount of 2100 that appears nowhere on the bill.
    expect(matches('2 100.00 200.00')).toEqual(['2', '100.00', '200.00']);
  });
});

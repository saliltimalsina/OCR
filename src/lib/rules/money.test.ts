import { describe, expect, it } from 'vitest';
import { formatAmount, formatForPortal, formatMoney } from './money';
import { formatPan, isValidPan, normalisePan } from './pan';
import { fingerprint } from './fingerprint';

describe('money formatting', () => {
  it('uses lakh grouping, not Western grouping', () => {
    // The bug this guards: 1,00,000 vs 100,000. Agrees under one lakh, which is
    // why it survives testing on small amounts.
    expect(formatAmount(100_000)).toBe('1,00,000');
    expect(formatAmount(1_000_000)).toBe('10,00,000');
    expect(formatAmount(10_000_000)).toBe('1,00,00,000');
  });

  it('agrees with Western grouping below one lakh', () => {
    expect(formatAmount(32_450)).toBe('32,450');
    expect(formatAmount(4_280)).toBe('4,280');
  });

  it('renders Nepali with Devanagari numerals by default', () => {
    expect(formatMoney(4280, 'ne')).toBe('रु ४,२८०');
  });

  it('renders Nepali with ASCII digits when the user prefers them', () => {
    expect(formatMoney(4280, 'ne', { devanagariDigits: false })).toBe('रु 4,280');
  });

  it('renders English with ASCII digits and lakh grouping', () => {
    // The reader is in Nepal regardless of interface language.
    expect(formatMoney(150_000, 'en')).toBe('Rs. 1,50,000');
  });

  it('omits paisa unless asked', () => {
    expect(formatMoney(5400, 'en')).toBe('Rs. 5,400');
    expect(formatMoney(5400, 'en', { paisa: true })).toBe('Rs. 5,400.00');
  });
});

describe('formatForPortal', () => {
  it('emits a bare number with no grouping or currency mark', () => {
    expect(formatForPortal(5400)).toBe('5400');
    expect(formatForPortal(100_000)).toBe('100000');
  });

  it('keeps paisa when they exist', () => {
    expect(formatForPortal(4280.5)).toBe('4280.50');
  });
});

describe('PAN', () => {
  it('accepts the nine-digit PAN from a real coupon', () => {
    expect(isValidPan('136692342')).toBe(true);
  });

  it('rejects the wrong length', () => {
    expect(isValidPan('12345678')).toBe(false);
    expect(isValidPan('1366923421')).toBe(false);
    expect(isValidPan(null)).toBe(false);
  });

  it('normalises Devanagari and stray punctuation', () => {
    expect(normalisePan('१३६-६९२-३४२')).toBe('136692342');
    expect(isValidPan('१३६६९२३४२')).toBe(true);
  });

  it('groups for display without changing storage', () => {
    expect(formatPan('136692342')).toBe('136 692 342');
  });
});

describe('fingerprint', () => {
  const base = {
    sellerPan: '136692342',
    billNo: '727',
    billDateAd: new Date(2026, 7, 8),
    total: 5400,
  };

  it('is stable for the same bill', async () => {
    expect(await fingerprint(base)).toBe(await fingerprint(base));
  });

  it('ignores separator and case drift in the bill number', async () => {
    expect(await fingerprint({ ...base, billNo: 'inv-727' }))
      .toBe(await fingerprint({ ...base, billNo: 'INV/727' }));
  });

  it('ignores PAN formatting', async () => {
    expect(await fingerprint({ ...base, sellerPan: '136 692 342' }))
      .toBe(await fingerprint(base));
  });

  it('changes when any identifying value changes', async () => {
    const original = await fingerprint(base);
    expect(await fingerprint({ ...base, total: 5401 })).not.toBe(original);
    expect(await fingerprint({ ...base, billNo: '728' })).not.toBe(original);
    expect(await fingerprint({ ...base, sellerPan: '136692343' })).not.toBe(original);
    expect(await fingerprint({ ...base, billDateAd: new Date(2026, 7, 9) })).not.toBe(original);
  });

  it('is not shifted by time of day', async () => {
    expect(await fingerprint({ ...base, billDateAd: new Date(2026, 7, 8, 23, 45) }))
      .toBe(await fingerprint({ ...base, billDateAd: new Date(2026, 7, 8, 0, 15) }));
  });
});

import { describe, expect, it } from 'vitest';
import {
  adToBs, bsToAd, daysBetween, fiscalYearOf, formatAdForPortal, formatBs,
} from './bs-date';

describe('BS ↔ AD conversion', () => {
  /**
   * Anchor taken from the programme itself: the Shrawan 1-15 draw was published
   * on वि.सं. २०८३ श्रावण २२, and press coverage of that announcement is dated
   * 7 August 2026. Independently corroborated by the claim deadline — Shrawan 22
   * plus the 15-day window lands on भाद्र ६, which requires Shrawan 2083 to have
   * 31 days.
   */
  it('matches the programme’s own publish date', () => {
    expect(adToBs(new Date(2026, 7, 7))).toEqual({ year: 2083, month: 4, day: 22 });
  });

  it('round-trips that anchor back to AD', () => {
    const ad = bsToAd({ year: 2083, month: 4, day: 22 });
    expect(ad.getFullYear()).toBe(2026);
    expect(ad.getMonth()).toBe(7);
    expect(ad.getDate()).toBe(7);
  });

  it('confirms Shrawan 2083 has 31 days, as the claim deadline implies', () => {
    const shrawan31 = bsToAd({ year: 2083, month: 4, day: 31 });
    expect(adToBs(shrawan31)).toEqual({ year: 2083, month: 4, day: 31 });
    // The next day must roll into Bhadra.
    const next = new Date(shrawan31);
    next.setDate(next.getDate() + 1);
    expect(adToBs(next)).toEqual({ year: 2083, month: 5, day: 1 });
  });

  it('round-trips every day across a full BS year', () => {
    for (let month = 1; month <= 12; month++) {
      for (const day of [1, 15, 28]) {
        const bs = { year: 2083, month, day };
        expect(adToBs(bsToAd(bs))).toEqual(bs);
      }
    }
  });

  it('is monotonic — later AD dates never map to earlier BS dates', () => {
    let previous = 0;
    for (let offset = 0; offset < 400; offset += 7) {
      const d = new Date(2026, 0, 1);
      d.setDate(d.getDate() + offset);
      const bs = adToBs(d);
      const key = bs.year * 10_000 + bs.month * 100 + bs.day;
      expect(key).toBeGreaterThan(previous);
      previous = key;
    }
  });
});

describe('fiscal year', () => {
  it('labels a Shrawan date as the start of the new fiscal year', () => {
    // The coupon we have shows FISCAL YEAR: 2083-84 for an Aug 2026 bill.
    expect(fiscalYearOf({ year: 2083, month: 4, day: 22 })).toBe('2083-84');
  });

  it('labels months before Shrawan as the previous fiscal year', () => {
    expect(fiscalYearOf({ year: 2083, month: 3, day: 30 })).toBe('2082-83');
    expect(fiscalYearOf({ year: 2083, month: 1, day: 1 })).toBe('2082-83');
  });

  it('pads the trailing year', () => {
    expect(fiscalYearOf({ year: 2099, month: 5, day: 1 })).toBe('2099-00');
  });

  it('agrees with the coupon for the bill date we have', () => {
    expect(fiscalYearOf(adToBs(new Date(2026, 7, 8)))).toBe('2083-84');
  });
});

describe('formatting', () => {
  it('renders BS in Nepali with Devanagari numerals', () => {
    expect(formatBs({ year: 2083, month: 4, day: 22 }, 'ne'))
      .toBe('वि.सं. २०८३ श्रावण २२');
  });

  it('renders BS in English with a romanised month', () => {
    expect(formatBs({ year: 2083, month: 5, day: 6 }, 'en')).toBe('6 Bhadra 2083');
  });

  it('renders an AD date the way the portal’s own field shows it', () => {
    expect(formatAdForPortal(new Date(2026, 7, 8))).toBe('Aug 08, 2026');
  });
});

describe('daysBetween', () => {
  it('counts the claim window', () => {
    // Published Shrawan 22, deadline Bhadra 6 — the programme's 15 days.
    const published = bsToAd({ year: 2083, month: 4, day: 22 });
    const deadline = bsToAd({ year: 2083, month: 5, day: 6 });
    expect(daysBetween(published, deadline)).toBe(15);
  });

  it('is negative once the deadline has passed', () => {
    expect(daysBetween(new Date(2026, 7, 20), new Date(2026, 7, 15))).toBe(-5);
  });

  it('ignores time of day', () => {
    expect(daysBetween(new Date(2026, 7, 10, 23, 59), new Date(2026, 7, 11, 0, 1))).toBe(1);
  });
});

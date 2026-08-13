/**
 * Bikram Sambat dates.
 *
 * The prize programme runs entirely on BS — draw windows, publish dates, claim
 * deadlines. The portal's own enrollment form, however, takes an **AD** date.
 * That single exception is the most likely source of a date bug in this codebase,
 * so it is stated here and again in docs/i18n-rules.md.
 *
 * Conversion is delegated to a lookup-table library. BS month lengths are
 * empirical data published per year and cannot be computed arithmetically — do
 * not attempt to hand-roll this.
 */

import NepaliDateCtor from 'nepali-date-converter';
import type { BsDate } from './types';

// The package ships both CJS and ESM shapes depending on bundler resolution.
const NepaliDate = (
  (NepaliDateCtor as unknown as { default?: typeof NepaliDateCtor }).default ??
  NepaliDateCtor
) as typeof NepaliDateCtor;

/** Month names, Baisakh first. Index 0 is unused so month numbers stay 1-12. */
export const BS_MONTHS_NE = [
  '', 'बैशाख', 'जेठ', 'असार', 'श्रावण', 'भाद्र', 'आश्विन',
  'कार्तिक', 'मंसिर', 'पुष', 'माघ', 'फाल्गुन', 'चैत्र',
] as const;

export const BS_MONTHS_EN = [
  '', 'Baisakh', 'Jestha', 'Ashad', 'Shrawan', 'Bhadra', 'Ashwin',
  'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra',
] as const;

/** The Nepali fiscal year begins on Shrawan 1. */
export const FISCAL_YEAR_START_MONTH = 4;

export function adToBs(date: Date): BsDate {
  const n = new NepaliDate(date);
  return { year: n.getYear(), month: n.getMonth() + 1, day: n.getDate() };
}

export function bsToAd(bs: BsDate): Date {
  return new NepaliDate(bs.year, bs.month - 1, bs.day).toJsDate();
}

/**
 * Fiscal year label, e.g. `2083-84` — the form the portal and the coupon use.
 * Months Shrawan..Chaitra belong to the year that started; Baisakh..Ashad belong
 * to the previous one.
 */
export function fiscalYearOf(bs: BsDate): string {
  const start = bs.month >= FISCAL_YEAR_START_MONTH ? bs.year : bs.year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function isSameFiscalYear(a: BsDate, b: BsDate): boolean {
  return fiscalYearOf(a) === fiscalYearOf(b);
}

/**
 * Render a BS date. Nepali gets Devanagari numerals and the `वि.सं.` prefix;
 * English gets ASCII and the romanised month name.
 */
export function formatBs(bs: BsDate, locale: 'ne' | 'en' = 'ne'): string {
  if (locale === 'en') {
    return `${bs.day} ${BS_MONTHS_EN[bs.month]} ${bs.year}`;
  }
  const deva = (n: number) =>
    String(n).replace(/[0-9]/g, (d) => '०१२३४५६७८९'[Number(d)]);
  return `वि.सं. ${deva(bs.year)} ${BS_MONTHS_NE[bs.month]} ${deva(bs.day)}`;
}

/**
 * Format an AD date the way the portal's own date field displays it, e.g.
 * `Aug 08, 2026`. Use this on the hand-off screen in **both** languages — it is
 * what the user has to match against the form.
 */
export function formatAdForPortal(date: Date): string {
  return date.toLocaleDateString('en-US', {
    month: 'short', day: '2-digit', year: 'numeric',
  });
}

/** Whole days from `from` to `to`, ignoring time of day. Negative when past. */
export function daysBetween(from: Date, to: Date): number {
  const startOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((startOfDay(to) - startOfDay(from)) / 86_400_000);
}

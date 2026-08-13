/**
 * Money formatting.
 *
 * The trap here is digit grouping. Nepali uses the South Asian system:
 *
 *     Western          Nepali
 *     100,000     →    1,00,000     (one lakh)
 *   1,000,000     →   10,00,000     (ten lakh)
 *  10,000,000     →  1,00,00,000    (one crore)
 *
 * Under one lakh the two systems agree, which is exactly why a hand-rolled
 * formatter passes testing on small amounts and then breaks on the first large
 * bill. Always go through Intl.
 */

import { toDevanagari } from './numerals';

export type Locale = 'ne' | 'en';

interface Options {
  /** Devanagari numerals. Only meaningful for `ne`. Defaults to true there. */
  devanagariDigits?: boolean;
  /** Show paisa. Off by default — bills are overwhelmingly whole rupees. */
  paisa?: boolean;
}

/**
 * Format an amount for display.
 *
 * `ne` → `रु १,००,०००`   ·   `en` → `Rs. 1,00,000`
 *
 * Note that English also uses lakh grouping: the reader is in Nepal regardless of
 * interface language, and the printed bill they are checking against groups this
 * way.
 */
export function formatMoney(
  value: number,
  locale: Locale = 'ne',
  options: Options = {},
): string {
  const { devanagariDigits = locale === 'ne', paisa = false } = options;

  // `en-IN` and `ne-NP` share the South Asian grouping rules. We ask for the
  // Nepali locale but force ASCII digits, then convert separately — some ICU
  // builds return Devanagari digits for `ne-NP` and some do not, and we need that
  // decision to be ours rather than the runtime's.
  const digits = new Intl.NumberFormat('ne-NP-u-nu-latn', {
    minimumFractionDigits: paisa ? 2 : 0,
    maximumFractionDigits: paisa ? 2 : 0,
  }).format(value);

  const body = devanagariDigits ? toDevanagari(digits) : digits;
  return locale === 'ne' ? `रु ${body}` : `Rs. ${body}`;
}

/** Plain grouped number, no currency mark. For table cells and inputs. */
export function formatAmount(value: number, devanagariDigits = false): string {
  const digits = new Intl.NumberFormat('ne-NP-u-nu-latn', {
    maximumFractionDigits: 2,
  }).format(value);
  return devanagariDigits ? toDevanagari(digits) : digits;
}

/**
 * The exact string to paste into the portal's BILLED TOTAL AMOUNT field.
 * No grouping, no currency mark, no Devanagari — just the number.
 */
export function formatForPortal(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

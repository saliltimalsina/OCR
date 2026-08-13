/**
 * Numeral handling.
 *
 * Rule: canonical storage is always ASCII. Devanagari numerals are a rendering
 * choice only. Both ingest points need normalising — the user's coupon entry and
 * the scraped winners list — because the portal itself is inconsistent: the
 * generated coupon renders ASCII while the published winners list renders
 * Devanagari.
 */

const DEVANAGARI = '०१२३४५६७८९';

/** Devanagari digits → ASCII. Safe to run on any string, including prose. */
export function toAscii(input: string): string {
  return input.replace(/[०-९]/g, (d) => String(DEVANAGARI.indexOf(d)));
}

/** ASCII digits → Devanagari. For rendering in the Nepali UI only. */
export function toDevanagari(input: string): string {
  return input.replace(/[0-9]/g, (d) => DEVANAGARI[Number(d)]);
}

/**
 * Common OCR misreads, digit context only.
 *
 * Deliberately NOT applied to prose — "Soaltee" would become "5oaltee". Callers
 * must only pass runs that are already mostly digits; `fixDigitRuns` enforces that.
 */
const CONFUSIONS: Record<string, string> = {
  O: '0', o: '0', Q: '0', D: '0',
  l: '1', I: '1', '|': '1', i: '1', '!': '1',
  Z: '2', z: '2',
  S: '5', s: '5',
  G: '6', b: '6',
  T: '7',
  B: '8',
  g: '9', q: '9',
};

/** A run is "digit-ish" when at least this fraction of its characters are digits. */
const DIGIT_RUN_THRESHOLD = 0.5;

/**
 * Repair OCR confusions inside runs that are already mostly digits, leaving
 * words alone.
 */
export function fixDigitRuns(input: string): string {
  return toAscii(input).replace(/[A-Za-z0-9|!]{2,}/g, (run) => {
    const digits = (run.match(/[0-9]/g) ?? []).length;
    if (digits / run.length < DIGIT_RUN_THRESHOLD) return run;
    return run.replace(/[A-Za-z|!]/g, (ch) => CONFUSIONS[ch] ?? ch);
  });
}

/**
 * Parse a printed amount into a number.
 *
 * Thermal printers routinely swap `,` and `.`, so we don't trust either as
 * inherently decimal. Instead: the last separator is the decimal point when the
 * trailing group is 1-2 digits; otherwise every separator is a thousands marker.
 * This handles both Western (1,234.56) and Nepali (1,00,000) grouping.
 *
 * Returns null when there is no digit content at all.
 */
export function parseAmount(input: string): number | null {
  const cleaned = toAscii(input)
    .replace(/[^\d.,\s]/g, '')  // drop Rs, रु, NPR, /-, etc.
    .trim();

  if (!/\d/.test(cleaned)) return null;

  const separators = [...cleaned.matchAll(/[.,\s]+/g)];
  if (separators.length === 0) return Number(cleaned);

  const last = separators[separators.length - 1];
  const tail = cleaned.slice(last.index! + last[0].length);

  // A 1-2 digit tail at the very end means that separator was a decimal point.
  const isDecimal = /^\d{1,2}$/.test(tail);

  const whole = (isDecimal ? cleaned.slice(0, last.index!) : cleaned).replace(/[.,\s]/g, '');
  if (!whole) return null;

  const value = Number(isDecimal ? `${whole}.${tail}` : whole);
  return Number.isFinite(value) ? value : null;
}

/** Round to paisa. Avoids float noise leaking into stored values. */
export function toPaisa(value: number): number {
  return Math.round(value * 100) / 100;
}

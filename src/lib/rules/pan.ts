/**
 * Seller PAN (स्थायी लेखा नम्बर).
 *
 * Exactly nine digits — confirmed against a real coupon (136692342). Rule (d) of
 * the programme excludes any purchase from a seller without a PAN, so this is
 * both a format check and an eligibility gate.
 */

import { fixDigitRuns, toAscii } from './numerals';

export const PAN_LENGTH = 9;

/** Strip everything but digits, repairing common OCR confusions first. */
export function normalisePan(raw: string): string {
  return fixDigitRuns(raw).replace(/\D/g, '');
}

export function isValidPan(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return new RegExp(`^\\d{${PAN_LENGTH}}$`).test(normalisePan(raw));
}

/**
 * Pull PAN candidates out of a line of text.
 *
 * Word-bounded so a 9-digit run inside a longer number is not mistaken for a PAN
 * — invoice numbers and phone numbers both produce long digit runs.
 */
export function findPanCandidates(text: string): string[] {
  const normalised = fixDigitRuns(toAscii(text));
  const matches = normalised.match(new RegExp(`(?<!\\d)\\d{${PAN_LENGTH}}(?!\\d)`, 'g'));
  return matches ? [...new Set(matches)] : [];
}

/** Group as `136 692 342` for legibility. Storage stays unformatted. */
export function formatPan(pan: string): string {
  const digits = normalisePan(pan);
  if (digits.length !== PAN_LENGTH) return pan;
  return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
}

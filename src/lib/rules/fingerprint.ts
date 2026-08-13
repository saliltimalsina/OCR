/**
 * Duplicate detection.
 *
 * Two reasons this matters. The obvious one: people scan the same bill twice by
 * accident. The important one: the portal treats duplicate enrollment as a rule
 * violation with stated legal consequences, so catching it locally protects the
 * user, not just our data.
 *
 * Surfaced as "you already saved this one" with a link to the existing record —
 * never as an error.
 */

import { normalisePan } from './pan';

/** Strip separators and case so `INV-727` and `inv/727` collide as intended. */
function normaliseBillNo(billNo: string): string {
  return billNo.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Local date, not ISO — `toISOString` would shift the day across timezones. */
function localDateKey(date: Date): string {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${m}-${d}`;
}

export interface FingerprintInput {
  sellerPan: string;
  billNo: string;
  billDateAd: Date;
  total: number;
}

/**
 * Stable identity for a bill: `sha256(pan | billNo | date | total)`.
 *
 * Uses Web Crypto, which is available both in the browser and in the Node runtime
 * on Vercel, so the same function can run client-side before a save and
 * server-side at enrollment.
 */
export async function fingerprint(input: FingerprintInput): Promise<string> {
  const parts = [
    normalisePan(input.sellerPan),
    normaliseBillNo(input.billNo),
    localDateKey(input.billDateAd),
    input.total.toFixed(2),
  ];

  const bytes = new TextEncoder().encode(parts.join('|'));
  const digest = await crypto.subtle.digest('SHA-256', bytes);

  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

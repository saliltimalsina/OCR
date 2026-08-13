import type { BillItem } from './types';

/**
 * Do the printed items add up to the printed total?
 *
 * This is the second arithmetic proof in the app and, on the bills people actually photograph,
 * the more useful of the two. A Bhat-Bhateni receipt closes exactly —
 * `228 + 200 + 606 = 1034` against a printed `Net Amount 1034.00` — and three misread amounts
 * essentially never sum to a fourth misread amount. So agreement here is evidence about the
 * *total*, not merely about the items.
 *
 * It also fires where the 13% relation cannot. Both real Bhat-Bhateni bills are *abbreviated*
 * tax invoices: they print no taxable line and no VAT line at all, so `proveTotal` has nothing
 * to work with and the strongest existing verifier never runs. The item table is right there.
 */

/**
 * How far off the sum may be and still count.
 *
 * Two rupees, not one. Per-line VAT rounding and a round-off line can each move the total by a
 * few paisa in either direction, and a check that fails on a legitimate bill is worse than no
 * check — the user learns to ignore it. Wide enough to survive rounding, far too narrow to let
 * a misread digit through: the smallest single-digit error in a rupees column is 1.00, and the
 * errors this is built to catch are tens or hundreds.
 */
const TOLERANCE = 2;

/**
 * Lines that are not purchases.
 *
 * A discount, a round-off or a delivery charge is printed in the same column as the items but
 * changes the total rather than contributing to it, so counting them as items makes the
 * arithmetic fail on a perfectly good bill. Matched loosely because these labels are printed
 * every possible way.
 *
 * Two patterns, one per script, because `\b` is defined against ASCII word characters: `छ` is
 * not one of them, so `\bछुट\b` never matches the word it was written for. Devanagari terms are
 * matched as plain substrings instead — there is no boundary to assert.
 */
const ADJUSTMENT_LATIN_RE = /\b(discount|disc|round|off|savings?|redeem|coupon)\b/i;
const ADJUSTMENT_DEVA_RE = /छुट|फिर्ता|कट्टी/;

export interface ItemsProof {
  /** Sum of the item amounts, adjustments excluded. */
  sum: number;
  /** True when the sum matches the printed total within tolerance. */
  proved: boolean;
  /**
   * Signed difference (`total - sum`) when it does not match, else null.
   *
   * Kept and surfaced rather than swallowed: a gap almost always means a line was missed while
   * reading, and "Rs 206 unaccounted" is a question the user can answer by looking at the
   * paper. A silent mismatch teaches nothing.
   */
  gap: number | null;
  /** How many lines were counted, after adjustments were set aside. */
  counted: number;
}

/** Is this line a purchase, or something that modifies the bill? */
export function isAdjustment(item: BillItem): boolean {
  const matches = (text: string) =>
    ADJUSTMENT_LATIN_RE.test(text) || ADJUSTMENT_DEVA_RE.test(text);
  return matches(item.name) || matches(item.guessedName ?? '');
}

export function proveFromItems(items: BillItem[], total: number | null): ItemsProof | null {
  if (items.length === 0 || total === null || !Number.isFinite(total)) return null;

  const purchases = items.filter(
    (item) => !isAdjustment(item) && Number.isFinite(item.amount) && item.amount > 0,
  );
  if (purchases.length === 0) return null;

  // Adjustments are applied rather than ignored: a discount line genuinely reduces the total,
  // so a bill that prints one still closes once it is subtracted.
  const adjustments = items
    .filter((item) => isAdjustment(item) && Number.isFinite(item.amount))
    .reduce((sum, item) => sum + Math.abs(item.amount), 0);

  const raw = purchases.reduce((sum, item) => sum + item.amount, 0);
  const sum = Math.round((raw - adjustments) * 100) / 100;
  const gap = Math.round((total - sum) * 100) / 100;
  const proved = Math.abs(gap) <= TOLERANCE;

  return { sum, proved, gap: proved ? null : gap, counted: purchases.length };
}

/**
 * Drop rows that cannot be a line item.
 *
 * A row whose amount exceeds the bill total is a misread total that wandered into the table, and
 * a row with no name is not a row.
 *
 * A named row with **no** amount is kept, though — which is a correction to an earlier version
 * of this that dropped it. The handwritten optical invoice lists `Essinox` on a line whose amount
 * column is blank, because the two items share one figure. That is still a thing the person
 * bought and the archive should say so. It simply cannot take part in the arithmetic, and
 * `proveFromItems` already ignores it by only summing positive amounts.
 */
export function usableItems(items: BillItem[], total: number | null): BillItem[] {
  return items.filter((item) => {
    if (item.name.trim().length === 0) return false;
    if (!Number.isFinite(item.amount) || item.amount < 0) return false;
    if (total !== null && item.amount > total + TOLERANCE) return false;
    return true;
  });
}

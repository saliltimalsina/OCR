/**
 * Draw schedule.
 *
 * Results are announced on the 1st and 16th of each month, and winners then have
 * 15 days to claim. Both numbers come from the published programme rules.
 */

export const CLAIM_WINDOW_DAYS = 15;

/** The next announcement date at or after `from`. */
export function nextDrawDate(from: Date = new Date()): Date {
  const day = from.getDate();
  if (day < 16) return new Date(from.getFullYear(), from.getMonth(), 16);
  return new Date(from.getFullYear(), from.getMonth() + 1, 1);
}

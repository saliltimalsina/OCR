/**
 * Status presentation, in one place so no two screens disagree about what a bill's
 * state looks like or is called.
 *
 * The colour rule that matters: **ineligible is grey, not red.** Crimson already
 * means "prize" in this system, and letting it also mean "error" weakens both.
 * Amber is for things wanting attention; gold is a win.
 */

import type { Key } from '@/lib/i18n/dict';
import type { BillStatus } from './db';

export const STATUS_LABEL: Record<BillStatus, Key> = {
  captured: 'statusNeedsReview',
  needsReview: 'statusNeedsReview',
  eligible: 'statusEligible',
  autoEnrolled: 'statusAutoEnrolled',
  ineligible: 'statusArchived',
  enrolled: 'statusEnrolled',
  won: 'statusWon',
};

export const STATUS_STYLE: Record<BillStatus, string> = {
  captured: 'bg-warn-bg text-warn-fg',
  needsReview: 'bg-warn-bg text-warn-fg',
  eligible: 'bg-ok-bg text-ok-fg',
  autoEnrolled: 'bg-blue-50 text-blue-600',
  ineligible: 'bg-off-bg text-off-fg',
  enrolled: 'bg-blue-50 text-blue-600',
  won: 'bg-prize-bg text-prize-fg',
};

/** Filters offered on the bills list, in the order they appear. */
export const STATUS_FILTERS: Array<{ id: BillStatus | 'all'; label: Key }> = [
  { id: 'all', label: 'filterAll' },
  { id: 'needsReview', label: 'statusNeedsReview' },
  { id: 'eligible', label: 'statusEligible' },
  { id: 'enrolled', label: 'statusEnrolled' },
  { id: 'autoEnrolled', label: 'statusAutoEnrolled' },
  { id: 'ineligible', label: 'statusArchived' },
];

/** Treat `captured` as `needsReview` for filtering — the user sees no difference. */
export function matchesFilter(status: BillStatus, filter: BillStatus | 'all'): boolean {
  if (filter === 'all') return true;
  if (filter === 'needsReview') return status === 'needsReview' || status === 'captured';
  return status === filter;
}

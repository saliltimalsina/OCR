'use client';

import { useI18n } from '@/lib/i18n/provider';
import type { Key } from '@/lib/i18n/dict';

/**
 * Three compact chips: icon tile, value, label.
 *
 * Was a full-width three-column card of its own. Beside a display-size hero figure
 * that gave two objects the same weight on the same row, and the stats are support
 * for the hero rather than a peer of it — so they are now chips that sit alongside
 * it, which is also what the reference draws.
 *
 * The sublabels ("All time", "Issued") went with the resizing. At chip scale they
 * were a third line of type carrying almost nothing; the labels already say what
 * each number counts.
 */
const STATS: Array<{
  pick: (counts: Counts) => number;
  label: Key;
  tile: string;
  icon: React.ReactNode;
}> = [
  {
    pick: (c) => c.totalBills,
    label: 'totalBills',
    tile: 'bg-crimson-50 text-crimson-500',
    icon: (
      <>
        <rect x="4.5" y="3.5" width="15" height="17" rx="2.5" />
        <path d="M8.5 9h7M8.5 13h7M8.5 17h4" strokeLinecap="round" />
      </>
    ),
  },
  {
    pick: (c) => c.couponsIssued,
    label: 'prizeCoupons',
    tile: 'bg-ok-bg text-ok-fg',
    icon: (
      <>
        <path d="M3.5 8.5h17v3a2 2 0 0 0 0 4v3h-17v-3a2 2 0 0 0 0-4z" strokeLinejoin="round" />
        <path d="M9 12.5h6" strokeLinecap="round" />
      </>
    ),
  },
  {
    pick: (c) => c.awaitingEnrollment,
    label: 'awaitingEnrollment',
    tile: 'bg-prize-bg text-prize-fg',
    icon: (
      <>
        <path d="M8 4h8v5a4 4 0 0 1-8 0z" strokeLinejoin="round" />
        <path d="M8 5.5H5.5V8a3 3 0 0 0 3 3M16 5.5h2.5V8a3 3 0 0 1-3 3" strokeLinecap="round" />
        <path d="M12 13v4M8.5 20h7" strokeLinecap="round" />
      </>
    ),
  },
];

interface Counts {
  totalBills: number;
  couponsIssued: number;
  awaitingEnrollment: number;
}

export function StatsRow(counts: Counts) {
  const { t, num } = useI18n();

  return (
    /*
      One row from `sm` up, wrapping to a stack only on a phone.

      `flex-wrap` alone was wrong: beside the hero the three chips broke 2-then-1, which
      reads as a layout fault rather than as a deliberate stack. The labels are the thing
      that has to give, so they are `nowrap` and the chips size to their content.
    */
    <dl className="flex flex-wrap gap-2.5 sm:flex-nowrap">
      {STATS.map((stat) => (
        <div
          key={stat.label}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-control border border-paper-200 bg-paper-0 px-3 py-2.5 shadow-low sm:flex-none"
        >
          <span className={`grid size-8 shrink-0 place-items-center rounded-control ${stat.tile}`}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
                 className="size-4" aria-hidden="true">
              {stat.icon}
            </svg>
          </span>
          <div className="min-w-0">
            <dd className="tabular text-lg leading-none font-bold text-ink-900">
              {num(stat.pick(counts))}
            </dd>
            <dt className="mt-1 text-sm leading-tight whitespace-nowrap text-ink-500">
              {t(stat.label)}
            </dt>
          </div>
        </div>
      ))}
    </dl>
  );
}

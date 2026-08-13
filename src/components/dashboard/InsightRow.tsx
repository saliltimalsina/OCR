'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n/provider';
import type { Summary } from '@/lib/store/summary';

/**
 * One observed fact about the month, or nothing at all.
 *
 * The rule this card exists under: it renders only when `summary.insight` is non-null,
 * and that is only true when the same category has real spending in **both** this month
 * and last. An insight is the one figure on a dashboard that a user cannot check against
 * anything else on screen, so it either states something measured or it is absent. A
 * hardcoded "Food spending is 18% higher" is a lie with an arrow next to it.
 */
export function InsightRow({ insight }: { insight: Summary['insight'] }) {
  const { t, num } = useI18n();
  if (!insight) return null;

  const { key, percent, up } = insight;

  return (
    <Link
      href="/analysis"
      className="flex items-center gap-3.5 rounded-card border border-card-edge bg-paper-0 p-4 shadow-mid transition-colors hover:bg-paper-50"
    >
      <span
        aria-hidden="true"
        className={`grid size-10 shrink-0 place-items-center rounded-pill ${
          up ? 'bg-warn-bg text-warn-fg' : 'bg-ok-bg text-ok-fg'
        }`}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
             className="size-4.5">
          {up ? (
            <path d="M12 19V5M6 11l6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />
          ) : (
            <path d="M12 5v14M6 13l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          )}
        </svg>
      </span>

      <p className="min-w-0 flex-1 text-sm leading-snug text-ink-700">
        {t(key)}{' '}
        <span className={`tabular font-bold ${up ? 'text-warn-fg' : 'text-ok-fg'}`}>
          {num(percent)}% {t(up ? 'spendMore' : 'spendLess')}
        </span>{' '}
        {t('thanLastMonth')}
      </p>

      <span className="shrink-0 text-sm font-semibold text-crimson-500">
        {t('seeWhy')}
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75"
             className="ml-1 inline-block size-3.5 align-[-0.1em]" aria-hidden="true">
          <path d="M2.5 8h11M9.5 4l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </Link>
  );
}

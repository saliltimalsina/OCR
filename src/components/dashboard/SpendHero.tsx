'use client';

import { useI18n } from '@/lib/i18n/provider';

/**
 * The hero: greeting, month spend at display scale, and the change on last month.
 *
 * The label moved *above* the figure. Underneath, it was a caption explaining a
 * number the eye had already moved past; above, it is the thing that tells you what
 * you are about to read.
 *
 * The temple backdrop is gone. It was placeholder geometry that worked while the hero
 * owned the full column width; now that the stat chips sit beside it the hero is about
 * half as wide, and the silhouettes landed directly on top of the money figure. A
 * decorative placeholder does not get to obscure the page's primary number.
 */
export function SpendHero({
  name,
  spent,
  /** Last month's total, or `null` when there is no last month to compare to. */
  spentLastMonth,
}: {
  name: string;
  spent: number;
  spentLastMonth?: number | null;
}) {
  const { t, money } = useI18n();
  const firstName = name.trim().split(/\s+/)[0];

  return (
    <section className="pt-2">
      <p className="text-lg font-semibold text-ink-700">
        {t('greeting')}
        {firstName && <>, <span lang="en">{firstName}</span></>}{' '}
        <span aria-hidden="true">👋</span>
      </p>

      <p className="mt-3 text-ink-500">{t('spentThisMonth')}</p>

      {/*
        Money uses lakh grouping via Intl and tabular figures so the digits don't shift
        width between renders. Scales down on narrow screens — at 7xl a lakh-plus figure
        overflows a 390px viewport — and `nowrap` because the figure now shares its row
        with the stat chips, which was enough to break "रु १८,१९९" across two lines.
      */}
      <p className="money-hero mt-0.5 text-[2.75rem] font-bold whitespace-nowrap text-ink-900 sm:text-6xl 2xl:text-7xl">
        {money(spent)}
      </p>

      <ChangeLine spent={spent} previous={spentLastMonth ?? null} />
    </section>
  );
}

/**
 * "↑ 12% — Rs 3,480 more than last month."
 *
 * Two rules this follows:
 *
 * - **It disappears rather than guesses.** No bills last month means no comparison
 *   exists; a percentage against zero is a fabricated statistic, and an unchanged
 *   month has nothing to report.
 * - **The colour is amber, not crimson.** The reference draws this in red, but red
 *   here is the prize programme's and nothing else's (`design/tokens.css`), and
 *   spending more than last month is not an error either. Amber is the token for
 *   "worth your attention", which is exactly what this is. Green marks a month that
 *   came in under the last one.
 */
function ChangeLine({ spent, previous }: { spent: number; previous: number | null }) {
  const { t, money, num } = useI18n();

  if (previous === null || previous <= 0 || spent === previous) return null;

  const difference = spent - previous;
  const up = difference > 0;
  const percent = Math.round((Math.abs(difference) / previous) * 100);

  return (
    <p className="mt-2.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
      <span
        className={`tabular font-bold ${up ? 'text-warn-fg' : 'text-ok-fg'}`}
      >
        <span aria-hidden="true">{up ? '↑' : '↓'}</span> {num(percent)}%
      </span>
      <span className="tabular text-ink-500">
        {money(Math.abs(difference))} {t(up ? 'vsLastMonth' : 'vsLastMonthLess')}
      </span>
    </p>
  );
}

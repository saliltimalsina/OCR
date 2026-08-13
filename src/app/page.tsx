'use client';

import { AppShell } from '@/components/AppShell';
import { AskBill } from '@/components/dashboard/AskBill';
import { InsightRow } from '@/components/dashboard/InsightRow';
import { RecentBills } from '@/components/dashboard/RecentBills';
import { RewardSummary } from '@/components/dashboard/RewardCard';
import { SpendStatus } from '@/components/dashboard/SpendStatus';
import { SpendHero } from '@/components/dashboard/SpendHero';
import { StatsRow } from '@/components/dashboard/StatsRow';
import { EmptyState, LinkButton, Notice } from '@/components/ui';
import { useI18n } from '@/lib/i18n/provider';
import { useBills, useCoupons, useProfileRecord } from '@/lib/store/hooks';
import { useSummary } from '@/lib/store/summary';
import { nextDrawDate } from '@/lib/draws';

/**
 * Dashboard.
 *
 * Two compositions, one set of components:
 *
 * - **xl and up** — fixed left rail, a centre column carrying the hero and bill
 *   workspace, and a right rail for the prize card, spending and Ask Bill.
 * - **below xl** — the rail is hidden (a vertical nav column stacked above the
 *   content would push everything below the fold) and replaced by a compact header
 *   plus a bottom tab bar. The blocks then reorder so the prize card sits directly
 *   under the hero, where it matters most on a phone.
 *
 * The reorder works by making each column a `contents` box on mobile, so its children
 * become direct flex items of `main` and `order-*` can interleave them.
 */
export default function HomePage() {
  const { t } = useI18n();
  const { data: bills, loading, error } = useBills();
  const { data: coupons } = useCoupons();
  const { data: profile } = useProfileRecord();
  const summary = useSummary(bills, coupons);

  if (error) {
    return (
      <AppShell current="/">
        <main className="px-5 pt-6 pb-32 lg:px-8">
          <Notice tone="warn" title={t('errorTitle')}>{t('storageUnavailable')}</Notice>
        </main>
      </AppShell>
    );
  }

  // A brand-new install shouldn't be a wall of zeroes — it should be an invitation.
  if (!loading && !summary.hasAnyData) {
    return (
      <AppShell current="/">
        <main className="px-5 pt-6 pb-32 lg:px-8">
          <div className="mx-auto max-w-lg rounded-card border border-paper-200 bg-paper-0 shadow-low">
            <EmptyState
              title={t('noBillsYet')}
              hint={t('noBillsHint')}
              action={<LinkButton href="/scan">{t('scanCta')}</LinkButton>}
            />
          </div>
        </main>
      </AppShell>
    );
  }

  return (
    <AppShell current="/">
      {/*
        Columns stay top-aligned, and the emptiness is solved by the page rather than by
        stretching a card.
        Stretching was tried first and was worse: the bill list grew to the rail's height and
        the slack became a void *inside* a card, which reads as broken where an empty page
        below the content merely reads as the end of the page. What actually fixed it was
        pinning the footer to the bottom of the viewport (see AppShell) and giving the list a
        real closing action, so the column ends deliberately.
      */}
      <main className="flex flex-col gap-6 px-5 pt-6 pb-32 lg:px-8 xl:grid xl:grid-cols-[minmax(0,1fr)_23rem] xl:items-start xl:gap-6 xl:px-8 xl:pt-0 xl:pb-10 2xl:grid-cols-[minmax(0,1fr)_27rem] 2xl:gap-8 2xl:px-10">
        <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-7">
          {/*
            Hero and stats share a row from xl, with the chips baseline-aligned to the
            foot of the money figure — the reference's arrangement, and the reason the
            stats became chips rather than a full-width card.

            The wrapper is `contents` below xl for the same reason the columns are: the
            prize card belongs between them on a phone, and only direct flex children of
            `main` can be interleaved by `order-*`.
          */}
          <div className="contents xl:flex xl:items-end xl:justify-between xl:gap-8">
            <div className="order-1 min-w-0">
              <SpendHero
                name={profile?.name ?? ''}
                spent={summary.spentThisMonth}
                spentLastMonth={summary.spentLastMonth}
              />
            </div>
            <div className="order-3 min-w-0 xl:pb-2">
              <StatsRow
                totalBills={summary.totalBills}
                couponsIssued={summary.couponsIssued}
                awaitingEnrollment={summary.awaitingEnrollment}
              />
            </div>
          </div>
          <div className="order-4 min-w-0">
            <RecentBills bills={(bills ?? []).slice(0, 5)} loading={loading} />
          </div>
        </div>

        {/*
          Two orderings, because the two layouts want different things.

          On a phone every block is a direct child of `main`, and the prize card belongs
          at `order-2` — directly under the hero, because it is the one thing here with a
          deadline. In the desktop rail the pace card leads instead, as the reference has
          it, so each block carries an `xl:order-*` that overrides the mobile sequence.
          Without those overrides the rail inherits the phone order and opens on the prize
          card.
        */}
        <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-6">
          <div className="order-5 min-w-0 xl:order-1">
            <SpendStatus
              categories={summary.categories}
              total={summary.spentThisMonth}
              dailyCumulative={summary.dailyCumulative}
              daysInMonth={summary.daysInMonth}
              dayOfMonth={summary.dayOfMonth}
              lastMonthCumulative={summary.lastMonthCumulative}
              daysInLastMonth={summary.daysInLastMonth}
              spentLastMonthToDate={summary.spentLastMonthToDate}
              pace={summary.pace}
            />
          </div>
          <div className="order-2 min-w-0 xl:order-2">
            <RewardSummary
              eligibleCount={summary.awaitingEnrollment + summary.couponsIssued}
              nextDraw={nextDrawDate()}
            />
          </div>
          {/* Renders nothing until there are two months to compare. */}
          <div className="order-6 min-w-0 empty:hidden xl:order-3">
            <InsightRow insight={summary.insight} />
          </div>
          <div className="order-7 min-w-0 xl:order-4">
            <AskBill bills={bills ?? []} coupons={coupons ?? []} />
          </div>
        </div>
      </main>
    </AppShell>
  );
}

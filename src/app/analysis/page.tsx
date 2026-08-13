'use client';

import { AppShell, PageBody, PageHeading } from '@/components/AppShell';
import { Card, EmptyState, LinkButton, LoadingState, Notice } from '@/components/ui';
import { useI18n } from '@/lib/i18n/provider';
import { useBills, useCoupons } from '@/lib/store/hooks';
import { useSummary } from '@/lib/store/summary';
import { SpendDonut } from '@/components/dashboard/SpendDonut';
import { SpendStatus } from '@/components/dashboard/SpendStatus';
import { Purchases } from '@/components/analysis/Purchases';

/**
 * Spending analysis.
 *
 * This is where the dashboard's "see why" link lands, so it has to be able to answer the
 * question that link asks: the category split, the pace against last month, and the one
 * observed movement that prompted the link in the first place. All three come from
 * `useSummary`, which already computed them — the page simply wasn't rendering them, and
 * ended up with less analytical depth than a corner of the dashboard.
 */
export default function AnalysisPage() {
  const { t, num } = useI18n();
  const { data: bills, loading, error } = useBills();
  const { data: coupons } = useCoupons();
  const summary = useSummary(bills, coupons);

  /*
    The observed movement, as a sentence.

    Non-null only when the same category has real spending in *both* months, so it states
    a measured fact or nothing — the rule `InsightRow` was built under, and the reason a
    hardcoded insight would be a lie with a chart next to it.
  */
  const insight = summary.insight
    ? `${t(summary.insight.key)} ${num(summary.insight.percent)}% ${
      t(summary.insight.up ? 'spendMore' : 'spendLess')
    } ${t('thanLastMonth')}`
    : undefined;

  if (error) {
    return (
      <AppShell current="/analysis">
        <PageBody>
          <PageHeading title={t('navAnalysis')} />
          {/* A storage failure is not an empty archive. This used to drop `error` on the
              floor and fall through to "go scan a bill" — the wrong message, for the
              wrong reason, on a device that has bills it cannot read. */}
          <Notice tone="warn" title={t('errorTitle')}>{t('storageUnavailable')}</Notice>
        </PageBody>
      </AppShell>
    );
  }

  return (
    <AppShell current="/analysis">
      <PageBody>
        {/* No subtitle. It was `thisMonthSpending`, which is also SpendDonut's own <h2> —
            the identical phrase twice, in the first two lines of content. */}
        <PageHeading title={t('navAnalysis')} />

        {loading ? (
          <Card><LoadingState /></Card>
        ) : /*
              Gated on whether there is *any* history, not on this month's categories.

              `summary.categories` is scoped to the current calendar month, so a returning
              user with a full archive and nothing scanned yet this month was told "you
              haven't scanned any bills" directly above a Purchases list proving otherwise.
              It also preempted SpendDonut's own, more accurate "no categories yet" state,
              which never got to run. `hasAnyData` is the flag the dashboard already uses
              for this exact question.
            */
          !summary.hasAnyData ? (
            <Card>
              <EmptyState
                title={t('noBillsYet')}
                hint={t('noBillsHint')}
                action={<LinkButton href="/scan">{t('scanCta')}</LinkButton>}
              />
            </Card>
          ) : (
            /*
              Two columns from xl, the same proportions as the dashboard.

              Everything was pinned to `max-w-xl` inside a full-width container, which left
              a column of dead space beside a page the dashboard fills at the same width.
              The split follows the dashboard's: the subject in the main column, the pace
              card in the rail.
            */
            <div className="flex flex-col gap-6 xl:grid xl:grid-cols-[minmax(0,1fr)_23rem] xl:items-start 2xl:grid-cols-[minmax(0,1fr)_27rem] 2xl:gap-8">
              <div className="flex min-w-0 flex-col gap-6">
                <SpendDonut
                  categories={summary.categories}
                  total={summary.spentThisMonth}
                  insight={insight}
                  insightHref={null}
                />

                {/* The donut says which kinds of thing the money went on; this says what
                    the things were. */}
                <Purchases bills={bills ?? []} />
              </div>

              <div className="min-w-0">
                {/* Pace verdict, day meter, trend against last month, category strip. It
                    lived only on the dashboard, fed by the same `useSummary` this page
                    already calls — which is what made the page named "Analysis" the
                    thinner of the two. */}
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
                  detailsHref={null}
                />
              </div>
            </div>
          )}
      </PageBody>
    </AppShell>
  );
}

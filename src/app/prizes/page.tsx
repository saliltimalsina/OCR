'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AppShell, PageBody, PageHeading } from '@/components/AppShell';
import {
  Button, Card, EmptyState, LinkButton, LoadingState, Notice, SectionLabel,
} from '@/components/ui';
import { CouponBackdrop, RewardCard, RewardSummary } from '@/components/dashboard/RewardCard';
import { useI18n } from '@/lib/i18n/provider';
import { useBills, useCoupons } from '@/lib/store/hooks';
import { useSummary } from '@/lib/store/summary';
import { nextDrawDate } from '@/lib/draws';
import { checkForWins, getLastChecked, listDraws } from '@/lib/winners/match';
import { adToBs, daysBetween, formatAdForPortal, formatBs } from '@/lib/rules/bs-date';
import { toDevanagari } from '@/lib/rules/numerals';
import type { DrawRecord } from '@/lib/store/db';
import type { Key } from '@/lib/i18n/dict';

const CLAIM_ITEMS: Key[] = ['claimItem1', 'claimItem2', 'claimItem3', 'claimItem4'];

/**
 * Coupon wallet.
 *
 * On the web we cannot rely on a push notification reaching iOS, so this screen has
 * to carry the urgency itself: a win takes over the top of the page with the days
 * remaining, rather than sitting as a badge on a tab.
 */
export default function PrizesPage() {
  const { t, locale, num } = useI18n();
  const { data: coupons, loading } = useCoupons();
  const { data: bills } = useBills();

  const [checking, setChecking] = useState(false);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draws, setDraws] = useState<DrawRecord[] | null>(null);

  useEffect(() => {
    getLastChecked().then(setCheckedAt).catch(() => setCheckedAt(null));
  }, []);

  // The draw history is already stored on the device by every check — it just had
  // nowhere on screen to appear, which is the one section a lottery-style page is
  // expected to have.
  useEffect(() => {
    listDraws().then(setDraws).catch(() => setDraws([]));
  }, [checkedAt]);

  const check = async () => {
    setChecking(true);
    setError(null);
    try {
      const result = await checkForWins();
      setCheckedAt(result.checkedAt);
    } catch (cause) {
      // A broken feed must never read as "you didn't win" — say the check failed.
      setError(cause instanceof Error ? cause.message : t('errorTitle'));
    } finally {
      setChecking(false);
    }
  };

  const summary = useSummary(bills, coupons);
  const wins = (coupons ?? []).filter((coupon) => coupon.wonDrawId && !coupon.claimed);
  const billFor = (billId: string) => (bills ?? []).find((bill) => bill.id === billId);

  return (
    <AppShell current="/prizes">
      <PageBody>
        <PageHeading title={t('prizesTitle')} />

        {/*
          Two columns from xl, the dashboard's proportions.

          Every block used to be a full-width card except the programme card, which was
          pinned to `max-w-xl` — so on a wide screen the page alternated between a narrow
          card and a full-width one, with dead space beside the narrow one. The wallet and
          the draws take the main column; the programme card takes the rail, which is also
          where it stops being a 1000px-wide slab of crimson.
        */}
        <div className="flex flex-col gap-6 xl:grid xl:grid-cols-[minmax(0,1fr)_23rem] xl:items-start 2xl:grid-cols-[minmax(0,1fr)_27rem] 2xl:gap-8">
          {/*
            `contents` below xl, the same device the dashboard uses and for the same reason:
            on a phone there is one column, and the programme card belongs directly under a
            win rather than at the foot of the page behind the draw history. Only direct flex
            children can be reordered, so the column wrappers dissolve until the grid exists.
          */}
          <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-6">
            {wins.map((coupon) => {
              const daysRemaining =
                coupon.claimBy === undefined ? null : daysBetween(new Date(), new Date(coupon.claimBy));
              const expired = daysRemaining !== null && daysRemaining < 0;

              return (
                <section
                  key={coupon.id}
                  className="relative order-1 overflow-hidden rounded-card bg-crimson-500 p-6 text-white shadow-high"
                >
                  <CouponBackdrop />

                  <div className="relative">
                    <p className="label opacity-90">{t('prizesTitle')}</p>
                    <h2 className="mt-2 pr-4 text-3xl font-bold sm:pr-28">{t('youWon')}</h2>

                    <p className="tabular mt-4 text-3xl font-bold tracking-wider">
                      {locale === 'ne' ? toDevanagari(coupon.couponNo) : coupon.couponNo}
                    </p>

                    {coupon.claimBy !== undefined && (
                      <p className="mt-4">
                        <span className="text-white/85">{t('claimBy')}: </span>
                        <span className="font-bold">
                          {formatBs(adToBs(new Date(coupon.claimBy)), locale)}
                        </span>
                        {!expired && daysRemaining !== null && (
                          <span className="tabular ml-2 rounded-pill bg-crimson-panel px-2.5 py-1 text-sm font-bold">
                            {num(daysRemaining)} {t('daysLeft')}
                          </span>
                        )}
                      </p>
                    )}

                    {expired && <p className="mt-2 font-semibold">{t('claimExpired')}</p>}

                    {/* Tokens, not one-off values: `rounded-control` from the radius scale and
                        `crimson-panel` for the fill, which is the named version of the
                        `bg-white/15` that used to be written inline here. */}
                    <div className="mt-5 rounded-control bg-crimson-panel p-4">
                      <p className="font-semibold">{t('claimSteps')}</p>
                      {/* A numbered sequence, because that is what this is. It rendered as a
                          literal `·` bullet list on the one screen in the app where an actual
                          ordered set of steps exists. */}
                      <ol className="mt-3 space-y-2 text-sm text-white/90">
                        {CLAIM_ITEMS.map((item, index) => (
                          <li key={item} className="flex items-start gap-2.5">
                            {/* Outlined rather than filled: these sit *on* `crimson-panel`, so a
                                second white alpha over it would barely separate from it. */}
                            <span
                              aria-hidden="true"
                              className="tabular mt-px grid size-5 shrink-0 place-items-center rounded-pill border border-white/50 text-xs font-bold text-white"
                            >
                              {num(index + 1)}
                            </span>
                            {t(item)}
                          </li>
                        ))}
                      </ol>
                      <p className="mt-3 text-sm text-white/90">{t('claimWhere')}</p>
                      <p className="mt-1 text-sm text-white/90">{t('claimTaxNote')}</p>
                    </div>

                    {/* An underlined white text link, the way RewardCard solved "a link on
                        crimson" one component away. A white `secondary` button — a paper
                        surface with a paper border — sat on the solid crimson and clashed
                        with it. */}
                    <Link
                      href={`/bills/${coupon.billId}`}
                      className="mt-6 inline-flex items-center gap-2 font-semibold underline decoration-white/40 decoration-1 underline-offset-4 transition-colors hover:decoration-white"
                    >
                      {t('billDetail')}
                      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75"
                           className="size-3.5" aria-hidden="true">
                        <path d="M2.5 8h11M9.5 4l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </Link>
                  </div>
                </section>
              );
            })}

            <Card className="order-3 min-w-0 p-5">
              {/* A real header. The card led with "Last checked" as its only heading, so the
                  section that performs the page's one action was titled by its own metadata. */}
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-lg font-bold tracking-tight text-ink-900">
                    {t('checkResultsTitle')}
                  </h2>
                  {/* Stated once. `noWinYetHint` rendered here as a bare line *and* inside the
                      notice a few lines below — the same sentence twice in one card. */}
                  <p className="mt-1 text-sm text-ink-500">{t('noWinYetHint')}</p>
                  <div className="mt-3">
                    <SectionLabel>{t('lastChecked')}</SectionLabel>
                    <p className="tabular text-sm text-ink-500">
                      {checkedAt
                        ? formatBs(adToBs(new Date(checkedAt)), locale)
                        : t('neverChecked')}
                    </p>
                  </div>
                </div>
                {/* Primary. This is the prize programme's one real action on the prize
                    programme's own page, and it was styled like a cancel button. */}
                <Button variant="primary" busy={checking} onClick={check}>
                  {checking ? t('checkingDraws') : t('checkDraws')}
                </Button>
              </div>

              {error && (
                <div className="mt-4">
                  {/* Retry in the notice, via its own `action` slot — the user had to scroll
                      back up to the button to try again. */}
                  <Notice
                    tone="warn"
                    title={t('errorTitle')}
                    action={
                      <Button variant="secondary" busy={checking} onClick={check}>
                        {t('retry')}
                      </Button>
                    }
                  >
                    {error}
                  </Notice>
                </div>
              )}

              {!error && wins.length === 0 && (coupons?.length ?? 0) > 0 && (
                <div className="mt-4">
                  <Notice tone="neutral" title={t('noWinYet')} />
                </div>
              )}
            </Card>

            <section className="order-4 min-w-0">
              <h2 className="mb-3 text-xl font-bold tracking-tight text-ink-900">
                {t('couponsHeld')}
              </h2>

              <Card className="overflow-hidden">
                {loading ? (
                  <LoadingState />
                ) : (coupons?.length ?? 0) === 0 ? (
                  <EmptyState
                    title={t('noCoupons')}
                    hint={t('noCouponsHint')}
                    action={<LinkButton href="/scan">{t('scanCta')}</LinkButton>}
                  />
                ) : (
                  coupons!.map((coupon) => {
                    const bill = billFor(coupon.billId);
                    return (
                      <Link
                        key={coupon.id}
                        href={`/bills/${coupon.billId}`}
                        className="flex items-center gap-4 border-b border-paper-200 px-5 py-4 transition-colors last:border-b-0 hover:bg-paper-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-crimson-500"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="tabular font-semibold tracking-wide text-ink-900">
                            {locale === 'ne' ? toDevanagari(coupon.couponNo) : coupon.couponNo}
                          </p>
                          <p lang="en" className="truncate text-sm text-ink-500">
                            {bill?.sellerName ?? '—'}
                            {coupon.fiscalYear ? ` · ${coupon.fiscalYear}` : ''}
                          </p>
                        </div>
                        {coupon.wonDrawId && (
                          <span className="label rounded-pill bg-prize-bg px-2.5 py-1 text-prize-fg">
                            {t('statusWon')}
                          </span>
                        )}
                      </Link>
                    );
                  })
                )}
              </Card>
            </section>

            <div className="order-5 min-w-0">
              <PastDraws draws={draws} />
            </div>
          </div>

          {/*
            The programme card, in the rail.

            The full crimson panel belongs on this page rather than on the dashboard — this
            is the page whose subject *is* the programme, so it can carry the accent at full
            strength; the dashboard shows `RewardSummary` instead.

            It used to be suppressed entirely while a win was on screen, which meant winning
            erased "when is the next draw" — a content gap, not a styling choice. It now
            drops to its quieter dashboard form instead, so two full-strength crimson panels
            never stack while the facts stay on screen.
          */}
          <div className="order-2 min-w-0">
            {wins.length > 0 ? (
              <RewardSummary
                eligibleCount={summary.awaitingEnrollment + summary.couponsIssued}
                nextDraw={nextDrawDate()}
                showLink={false}
              />
            ) : (
              <RewardCard
                eligibleCount={summary.awaitingEnrollment + summary.couponsIssued}
                nextDraw={nextDrawDate()}
                showLink={false}
              />
            )}
          </div>
        </div>
      </PageBody>
    </AppShell>
  );
}

/**
 * The published draws, newest first.
 *
 * `listDraws()` has always returned the full history — every results check writes it to
 * the device — and no screen read it. On a lottery-style page this is the section a
 * person goes looking for to see whether a draw they were waiting on has happened at all.
 */
function PastDraws({ draws }: { draws: DrawRecord[] | null }) {
  const { t, locale, num } = useI18n();

  return (
    <section>
      <h2 className="mb-1 text-xl font-bold tracking-tight text-ink-900">
        {t('pastDraws')}
      </h2>
      <p className="mb-3 text-sm text-ink-500">{t('pastDrawsHint')}</p>

      <Card className="overflow-hidden">
        {draws === null ? (
          <LoadingState />
        ) : draws.length === 0 ? (
          <EmptyState title={t('pastDrawsNone')} hint={t('pastDrawsNoneHint')} />
        ) : (
          <ul>
            {draws.map((draw) => (
              <li
                key={draw.id}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-paper-200 px-5 py-4 last:border-b-0"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-ink-900">
                    {draw.publishedAt
                      ? formatBs(adToBs(new Date(draw.publishedAt)), locale)
                      : formatAdForPortal(new Date(draw.fetchedAt))}
                  </p>
                  <p className="tabular text-sm text-ink-500">
                    {draw.fiscalYear && <span>{draw.fiscalYear}</span>}
                    {draw.fiscalYear && draw.claimBy ? ' · ' : ''}
                    {draw.claimBy
                      ? `${t('claimBy')} ${formatBs(adToBs(new Date(draw.claimBy)), locale)}`
                      : ''}
                  </p>
                </div>
                <p className="tabular shrink-0 text-sm text-ink-500">
                  {num(draw.winners.length)} {t('drawWinners')}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}

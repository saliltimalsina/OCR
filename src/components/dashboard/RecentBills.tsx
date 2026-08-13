'use client';

import Link from 'next/link';
import { BillTimeline } from '@/components/dashboard/BillTimeline';
import { Card, EmptyState, LinkButton } from '@/components/ui';
import { useI18n } from '@/lib/i18n/provider';
import type { BillRecord } from '@/lib/store/db';

/**
 * The dashboard's activity feed.
 *
 * No card around it any more. The rows now sit directly on the page ground with a
 * rule under the heading, as in the reference — a card was drawing a box around the
 * one thing on the page that is the page's actual subject, and the box did nothing
 * except add an edge. The empty and loading states keep the card, because those
 * genuinely are a panel with a message in it.
 */
export function RecentBills({
  bills,
  loading,
}: {
  bills: BillRecord[];
  loading: boolean;
}) {
  const { t } = useI18n();

  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between border-b border-paper-200 pb-3">
        <h2 className="text-xl font-bold tracking-tight text-ink-900">{t('recentBills')}</h2>
        <Link
          href="/bills"
          className="text-sm font-semibold text-crimson-500 transition-colors hover:text-crimson-600"
        >
          {/* An arrow as markup, not as an escape sequence in a text node — JSX does not
              interpret `→`, so the dashboard was printing the six characters. */}
          {t('seeAll')}
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75"
               className="inline-block size-3.5 align-[-0.1em]" aria-hidden="true">
            <path d="M2.5 8h11M9.5 4l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Link>
      </div>

      {loading ? (
        <Card><EmptyState title={t('loading')} /></Card>
      ) : bills.length === 0 ? (
        <Card>
          <EmptyState
            title={t('noBillsYet')}
            hint={t('noBillsHint')}
            action={<LinkButton href="/scan">{t('scanCta')}</LinkButton>}
          />
        </Card>
      ) : (
        <>
          <BillTimeline bills={bills} />

          {/*
            A short list still needs to end deliberately rather than just stop, so the
            column closes on the two things worth doing next: read the rest, or add the
            next one. Centred under the rail, as the reference has it.
          */}
          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-6 gap-y-3 border-t border-paper-200 pt-5">
            <Link
              href="/bills"
              className="text-sm font-semibold text-ink-700 transition-colors hover:text-ink-900"
            >
              {t('viewAllTransactions')}
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75"
                   className="ml-1 inline-block size-3.5 align-[-0.1em]" aria-hidden="true">
                <path d="M8 2.5v11M4 9.5l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Link>
            <LinkButton variant="secondary" href="/scan">{t('scanCta')}</LinkButton>
          </div>
        </>
      )}
    </section>
  );
}

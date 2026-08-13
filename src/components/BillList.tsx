'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n/provider';
import { adToBs, BS_MONTHS_EN, BS_MONTHS_NE, daysBetween } from '@/lib/rules/bs-date';
import { STATUS_LABEL, STATUS_STYLE } from '@/lib/store/status';
import type { BillRecord } from '@/lib/store/db';

/** Initials from a merchant name, for the placeholder logo tile. */
function initials(name: string | null): string {
  if (!name) return '??';
  return name
    .split(/[\s-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('') || '??';
}

const TILE_TINTS = [
  'bg-ok-bg text-ok-fg',
  'bg-warn-bg text-warn-fg',
  'bg-blue-50 text-blue-600',
  'bg-crimson-50 text-crimson-500',
];

/**
 * A tint per merchant, not per row.
 *
 * This used to be `index % 4`, so a shop's colour changed every time the list was
 * filtered, searched or reordered — the one thing a colour must not do is move. Keyed on
 * the merchant name, a tile is the same colour everywhere the shop appears, which is the
 * only way the tint earns its place at all. Bills with no name fall back to their id, so
 * they stay stable too rather than all collapsing onto one tint.
 */
function tintFor(bill: BillRecord): string {
  const seed = (bill.sellerName ?? bill.id).toUpperCase();
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) % 9973;
  return TILE_TINTS[hash % TILE_TINTS.length];
}

/**
 * Relative for the last two days, then a Bikram Sambat day and month — every date
 * in this programme is BS. AD appears only on the enrollment hand-off, where the
 * portal's form demands it.
 */
function whenLabel(epoch: number | null, locale: 'ne' | 'en'): string {
  if (epoch === null) return '—';
  const date = new Date(epoch);
  const days = daysBetween(date, new Date());
  if (days === 0) return locale === 'ne' ? 'आज' : 'Today';
  if (days === 1) return locale === 'ne' ? 'हिजो' : 'Yesterday';

  const bs = adToBs(date);
  return locale === 'ne'
    ? `${BS_MONTHS_NE[bs.month]} ${String(bs.day).replace(/\d/g, (d) => '०१२३४५६७८९'[Number(d)])}`
    : `${bs.day} ${BS_MONTHS_EN[bs.month]}`;
}

export function StatusPill({ status }: { status: BillRecord['status'] }) {
  const { t } = useI18n();
  return (
    <span
      className={`label inline-flex shrink-0 items-center rounded-pill px-2.5 py-1 ${STATUS_STYLE[status]}`}
    >
      {t(STATUS_LABEL[status])}
    </span>
  );
}

export function BillList({ bills }: { bills: BillRecord[] }) {
  const { locale, money, t } = useI18n();

  return (
    <>
      {bills.map((bill) => (
        <Link
          key={bill.id}
          href={`/bills/${bill.id}`}
          className="flex items-center gap-4 border-b border-paper-200 px-4 py-4 transition-colors last:border-b-0 hover:bg-paper-50 sm:px-5"
        >
          <span
            lang="en"
            aria-hidden="true"
            className={`grid size-10 shrink-0 place-items-center rounded-pill text-xs font-bold ${tintFor(bill)}`}
          >
            {initials(bill.sellerName)}
          </span>

          <div className="min-w-0 flex-1">
            {/* Merchant names stay Latin in the Nepali UI — transcribed from the
                printed bill, not translated. */}
            {bill.sellerName ? (
              <p lang="en" className="truncate font-semibold text-ink-900">
                {bill.sellerName}
              </p>
            ) : (
              <p className="truncate font-semibold text-ink-400">{t('unnamedMerchant')}</p>
            )}
            <p className="tabular truncate text-sm text-ink-500">
              {whenLabel(bill.billDateAd, locale)}
              <span className="sm:hidden">
                {' · '}
                {bill.total === null ? '—' : money(bill.total)}
              </span>
            </p>
          </div>

          <p className="tabular hidden shrink-0 text-right font-semibold whitespace-nowrap text-ink-900 sm:block">
            {bill.total === null ? '—' : money(bill.total)}
          </p>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <StatusPill status={bill.status} />
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                 className="size-4 text-ink-400" aria-hidden="true">
              <path d="m9.5 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
        </Link>
      ))}
    </>
  );
}

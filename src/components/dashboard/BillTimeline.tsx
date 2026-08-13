'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n/provider';
import { adToBs, BS_MONTHS_EN, BS_MONTHS_NE, daysBetween } from '@/lib/rules/bs-date';
import { StatusPill } from '@/components/BillList';
import type { Key, Locale } from '@/lib/i18n/dict';
import type { BillRecord } from '@/lib/store/db';
import type { Category } from '@/lib/rules/types';

/**
 * Recent bills as a dated timeline.
 *
 * The list on `/bills` is a table of records you go to in order to find one. This is
 * the dashboard's version of the same data and it answers a different question —
 * "what has been happening" — so it groups by day and runs a rail down the left,
 * which is what the reference draws.
 *
 * **There is deliberately no time of day.** The reference shows `10:42 AM` against
 * each row; we do not know it. A bill carries a printed date, not a clock time, and
 * the only timestamp we hold is when the photo was scanned — which is a different
 * fact, often days later, and printing it in that column would present it as the
 * moment of purchase.
 *
 * `/bills` is untouched: it still renders `BillList`.
 */

const CATEGORY_LABEL: Record<Category, Key> = {
  groceries: 'billCatGroceries',
  food: 'billCatFood',
  shopping: 'billCatShopping',
  health: 'billCatHealth',
  household: 'billCatOther',
  other: 'billCatOther',
  excludedTelecom: 'billCatUtilities',
  excludedElectricity: 'billCatUtilities',
  excludedTransport: 'billCatUtilities',
  excludedAirline: 'billCatUtilities',
};

/** Local calendar day, so bills group the way the reader's own day boundary runs. */
function dayKey(epoch: number | null): string {
  if (epoch === null) return 'undated';
  const date = new Date(epoch);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/**
 * "Today · Shrawan 25", falling back to the Bikram Sambat date alone once "today"
 * and "yesterday" stop being useful. Dates in this programme are BS; AD appears only
 * on the enrollment hand-off, where the portal's form demands it.
 */
function groupLabel(epoch: number | null, locale: Locale, t: (key: Key) => string): string {
  if (epoch === null) return t('undated');

  const date = new Date(epoch);
  const bs = adToBs(date);
  const deva = (n: number) => String(n).replace(/[0-9]/g, (d) => '०१२३४५६७८९'[Number(d)]);
  const bsLabel =
    locale === 'ne'
      ? `${BS_MONTHS_NE[bs.month]} ${deva(bs.day)}`
      : `${bs.day} ${BS_MONTHS_EN[bs.month]}`;

  const days = daysBetween(date, new Date());
  if (days === 0) return `${t('today')} · ${bsLabel}`;
  if (days === 1) return `${t('yesterday')} · ${bsLabel}`;
  return bsLabel;
}

interface Group {
  /** Unique per run, so React can tell two runs of the same day apart. */
  key: string;
  /** The day itself, for comparing consecutive bills. */
  day: string;
  epoch: number | null;
  bills: BillRecord[];
}

/**
 * Preserves the caller's ordering; it only collects consecutive same-day runs.
 *
 * Because runs are consecutive rather than gathered, one day can legitimately open more
 * than one group — the list arrives ordered by when the bill was *added*, not by the date
 * printed on it, so two bills from the same day with a different day's bill between them
 * are two runs. The day alone therefore is not a unique React key, and using it as one
 * produced a duplicate-key warning (and React reconciling two distinct sections as one).
 * The run's position disambiguates it.
 */
function groupByDay(bills: BillRecord[]): Group[] {
  const groups: Group[] = [];
  for (const bill of bills) {
    const day = dayKey(bill.billDateAd);
    const last = groups[groups.length - 1];
    if (last?.day === day) last.bills.push(bill);
    else groups.push({ key: `${day}#${groups.length}`, day, epoch: bill.billDateAd, bills: [bill] });
  }
  return groups;
}

export function BillTimeline({ bills }: { bills: BillRecord[] }) {
  const { t, locale, money } = useI18n();
  const groups = groupByDay(bills);

  // Only the single most recent row gets the filled marker, so "newest" stays a
  // property of one row rather than a gradient the reader has to rank.
  const newestId = bills[0]?.id;

  return (
    <div>
      {groups.map((group) => (
        <section key={group.key}>
          <h3 className="label mt-5 mb-1 text-ink-400 first:mt-0">
            {groupLabel(group.epoch, locale, t)}
          </h3>

          {group.bills.map((bill) => (
            <Link
              key={bill.id}
              href={`/bills/${bill.id}`}
              className="group flex items-center gap-3 rounded-control py-3 pr-2 transition-colors hover:bg-paper-50 sm:gap-4"
            >
              {/*
                The rail. Drawn as a border on the marker's column rather than as an
                absolutely-positioned line, so it cannot drift out of alignment when a
                row wraps to two lines on a narrow screen.
              */}
              <span
                aria-hidden="true"
                className="relative flex w-4 shrink-0 justify-center self-stretch"
              >
                <span className="w-px bg-paper-200" />
                <span
                  className={`absolute top-1/2 size-2.5 -translate-y-1/2 rounded-pill ring-4 ring-paper-100 group-hover:ring-paper-50 ${
                    bill.id === newestId ? 'bg-crimson-500' : 'bg-paper-300'
                  }`}
                />
              </span>

              {/*
                Merchant, category and status on one line, as the reference has it —
                stacking them made every row two lines tall for no gain. It wraps rather
                than truncates on a phone, where one line genuinely does not fit.
              */}
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                {/* Merchant names stay Latin in the Nepali UI — transcribed from the
                    printed bill, not translated. */}
                {bill.sellerName ? (
                  <p lang="en" className="truncate font-semibold text-ink-900">
                    {bill.sellerName}
                  </p>
                ) : (
                  <p className="truncate font-semibold text-ink-400">{t('unnamedMerchant')}</p>
                )}
                <p className="truncate text-sm text-ink-500">
                  {bill.category ? t(CATEGORY_LABEL[bill.category]) : t('billCatOther')}
                </p>
                <StatusPill status={bill.status} />
              </div>

              <p className="tabular shrink-0 text-right font-semibold whitespace-nowrap text-ink-900">
                {bill.total === null ? '—' : money(bill.total)}
              </p>

              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                   className="size-4 shrink-0 text-ink-400" aria-hidden="true">
                <path d="m9.5 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Link>
          ))}
        </section>
      ))}
    </div>
  );
}

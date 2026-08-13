'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Card, EmptyState, SearchField, SectionLabel } from '@/components/ui';
import { useI18n } from '@/lib/i18n/provider';
import { isAdjustment } from '@/lib/rules/items';
import { adToBs, BS_MONTHS_EN, BS_MONTHS_NE } from '@/lib/rules/bs-date';
import { toDevanagari } from '@/lib/rules/numerals';
import type { BillRecord } from '@/lib/store/db';
import type { BillItem } from '@/lib/rules/types';

/**
 * Everything bought, across every bill.
 *
 * The per-bill list on the review and detail screens answers "what was on this receipt". This
 * answers the question people actually have — *what have I been buying* — which needs the item
 * tables flattened out of the bills and put in one place, newest first, with the shop and date
 * attached so a line means something on its own.
 *
 * Two views of the same data, because they answer different questions: a roll-up of what the
 * money went on, and the raw list for looking something up. Both filter from one box.
 */

interface Purchase extends BillItem {
  billId: string;
  seller: string | null;
  when: number | null;
}

function flatten(bills: BillRecord[]): Purchase[] {
  return bills
    .flatMap((bill) =>
      (bill.items ?? [])
        // Discounts and round-offs are not things anybody bought.
        .filter((item) => !isAdjustment(item))
        .map((item) => ({
          ...item,
          billId: bill.id,
          seller: bill.sellerName,
          when: bill.billDateAd,
        })),
    )
    .sort((a, b) => (b.when ?? 0) - (a.when ?? 0));
}

/**
 * Group repeat purchases by name.
 *
 * Keyed on the printed name rather than the guessed one: the print is what the shop actually
 * put on the paper, so it is stable, while a guess can differ between two reads of the same
 * product and would split one line into two.
 */
function rollUp(purchases: Purchase[]) {
  const groups = new Map<string, { name: string; guessedName: string | null; times: number; total: number }>();

  for (const purchase of purchases) {
    // A blank amount column contributes nothing to spending, so it has no place in a
    // "most spent on" list — it appeared there as `Rs 0`, which reads as a bug.
    if (purchase.amount <= 0) continue;
    const key = purchase.name.trim().toUpperCase();
    const existing = groups.get(key);
    if (existing) {
      existing.times += 1;
      existing.total += purchase.amount;
      existing.guessedName ??= purchase.guessedName;
    } else {
      groups.set(key, {
        name: purchase.name,
        guessedName: purchase.guessedName,
        times: 1,
        total: purchase.amount,
      });
    }
  }

  return [...groups.values()].sort((a, b) => b.total - a.total);
}

/**
 * Break the flat list into months.
 *
 * This spans every bill ever scanned, so past a few dozen lines an ungrouped run reads as
 * a dump rather than a record. Bikram Sambat months, because every date in this app is BS
 * — the one exception is the portal hand-off. Undated purchases collect at the end rather
 * than being dropped or sorted into a month they were never in.
 */
interface Month { key: string; month: string; label: string; items: Purchase[] }

function byMonth(purchases: Purchase[], locale: 'ne' | 'en', undatedLabel: string): Month[] {
  const months: Month[] = [];

  for (const purchase of purchases) {
    const month = purchase.when === null
      ? 'undated'
      : (() => {
        const bs = adToBs(new Date(purchase.when!));
        return `${bs.year}-${bs.month}`;
      })();

    let group = months.at(-1);
    // The list is already newest-first, so a run of one month is contiguous and the last
    // group is the only one a purchase can possibly join. The React key still carries the
    // run's position rather than the month alone — grouping consecutive runs cannot promise
    // one group per month, and a repeated key makes React treat two sections as one.
    if (!group || group.month !== month) {
      group = {
        key: `${month}#${months.length}`,
        month,
        label: monthLabel(purchase.when, locale, undatedLabel),
        items: [],
      };
      months.push(group);
    }
    group.items.push(purchase);
  }

  return months;
}

function monthLabel(when: number | null, locale: 'ne' | 'en', undatedLabel: string): string {
  if (when === null) return undatedLabel;
  const bs = adToBs(new Date(when));
  return locale === 'ne'
    ? `${BS_MONTHS_NE[bs.month]} ${toDevanagari(String(bs.year))}`
    : `${BS_MONTHS_EN[bs.month]} ${bs.year}`;
}

export function Purchases({ bills }: { bills: BillRecord[] }) {
  const { t, money, date, num, locale } = useI18n();
  const [query, setQuery] = useState('');

  const all = useMemo(() => flatten(bills), [bills]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return all;
    // Both the printed name and the guess are searchable: someone looking for "hair colour"
    // will never think to type `GODREJ EXPE`, which is the whole reason the guess is stored.
    return all.filter(
      (purchase) =>
        purchase.name.toLowerCase().includes(needle) ||
        (purchase.guessedName ?? '').toLowerCase().includes(needle) ||
        (purchase.seller ?? '').toLowerCase().includes(needle),
    );
  }, [all, query]);

  const top = useMemo(() => rollUp(filtered).slice(0, 6), [filtered]);
  const months = useMemo(
    () => byMonth(filtered, locale, t('undated')),
    [filtered, locale, t],
  );

  if (all.length === 0) {
    return (
      <Card>
        <EmptyState title={t('purchasesNone')} hint={t('purchasesNoneHint')} />
      </Card>
    );
  }

  return (
    <section>
      <SectionLabel>{t('purchasesTitle')}</SectionLabel>

      <SearchField
        label={t('purchasesSearch')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />

      {/* Shown from one row up. The roll-up used to vanish entirely below two distinct
          products, taking its framing with it, so a genuine "you have bought one thing"
          looked like a section that had failed to render. */}
      {top.length > 0 && (
        <Card className="mt-4 p-5">
          <p className="mb-3 font-semibold text-ink-900">{t('purchasesTop')}</p>
          <ul className="space-y-2.5">
            {top.map((group) => (
              <li key={group.name} className="flex items-baseline gap-3">
                <div className="min-w-0 flex-1">
                  <p lang="en" className="truncate font-semibold text-ink-900">
                    {group.guessedName ?? group.name}
                  </p>
                  {group.times > 1 && (
                    <p className="text-sm text-ink-500">
                      {num(group.times)}× {t('purchasesTimes')}
                    </p>
                  )}
                </div>
                <span className="tabular shrink-0 font-semibold text-ink-900">
                  {money(group.total)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="mt-4 overflow-hidden">
        {filtered.length === 0 ? (
          <EmptyState title={t('purchasesNoMatch')} />
        ) : (
          months.map((month) => (
            <div key={month.key}>
              {/* Month headers, because this list runs across every bill ever scanned and
                  an ungrouped run of a few hundred lines is a dump. On the inset surface,
                  so a header reads as a divider in the card rather than as another row.
                  Not sticky: the card clips its own overflow, which makes it the sticky
                  containing block and the position a no-op. */}
              <h3 className="label border-b border-paper-200 bg-paper-inset px-5 py-2 text-ink-500">
                {month.label}
              </h3>
              <ul>
                {month.items.map((purchase, index) => (
                  <li key={`${purchase.billId}-${purchase.name}-${index}`}>
                    {/* Every line links back to the bill it came from — an item without its
                        receipt is a number with no way to check it. */}
                    <Link
                      href={`/bills/${purchase.billId}`}
                      className="flex items-baseline gap-3 border-b border-paper-200 px-5 py-3.5 transition-colors last:border-b-0 hover:bg-paper-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-crimson-500"
                    >
                      <div className="min-w-0 flex-1">
                        <p lang="en" className="truncate font-semibold text-ink-900">{purchase.name}</p>
                        <p className="truncate text-sm text-ink-500">
                          {purchase.guessedName && <span lang="en">{purchase.guessedName} · </span>}
                          {purchase.seller && <span lang="en">{purchase.seller}</span>}
                          {purchase.seller && purchase.when !== null ? ' · ' : ''}
                          {purchase.when !== null && date(new Date(purchase.when))}
                        </p>
                      </div>
                      {purchase.qty !== null && (
                        <span className="tabular shrink-0 text-sm text-ink-400">×{purchase.qty}</span>
                      )}
                      <span className="tabular shrink-0 font-semibold text-ink-900">
                        {purchase.amount > 0 ? money(purchase.amount) : '—'}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </Card>
    </section>
  );
}

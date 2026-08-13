'use client';

import { Notice } from '@/components/ui';
import { useI18n } from '@/lib/i18n/provider';
import { isAdjustment } from '@/lib/rules/items';
import type { BillItem } from '@/lib/rules/types';

/**
 * What was bought, below the four fields that go to the portal and collapsed by default.
 *
 * Deliberately subordinate. The programme needs a PAN, a bill number, a date and a total; items
 * are for the archive and for the arithmetic. Putting them above or beside those four would
 * make the screen longer and the hand-off slower in exchange for nothing the portal wants.
 *
 * What earns their place on this screen is the sum. When the printed lines add up to the printed
 * total, that is independent arithmetic proof of the money field — and it is the *only* proof
 * available on an abbreviated tax invoice, which prints no VAT breakdown for the 13% check to
 * work with.
 */
export function ItemList({
  items,
  sum,
  proved,
  total,
  money,
}: {
  items: BillItem[];
  sum: number | null;
  proved: boolean;
  total: number | null;
  money: (value: number) => string;
}) {
  const { t } = useI18n();

  if (items.length === 0) return null;

  const gap = sum !== null && total !== null ? Math.round((total - sum) * 100) / 100 : null;
  const anyGuess = items.some((item) => item.guessedName);

  return (
    <details className="group mt-6">
      <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold text-ink-700 [&::-webkit-details-marker]:hidden">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75"
             className="size-4 shrink-0 text-ink-400 transition-transform group-open:rotate-90"
             aria-hidden="true">
          <path d="M6 3.5 10.5 8 6 12.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {t('itemsTitle')}
        <span className="tabular font-normal text-ink-500">
          {items.length} {t('itemsCount')}
          {sum !== null ? ` · ${money(sum)}` : ''}
        </span>
      </summary>

      <div className="mt-3 overflow-hidden rounded-control bg-paper-inset">
        <ul>
          {items.map((item, index) => (
            <li
              key={`${item.name}-${index}`}
              className="flex items-baseline gap-3 border-b border-paper-200 px-4 py-3 last:border-b-0"
            >
              <div className="min-w-0 flex-1">
                {/* The printed name is the record; the expansion sits under it in a quieter
                    voice so it can never be mistaken for what the paper says. */}
                <p lang="en" className="truncate font-semibold text-ink-900">{item.name}</p>
                {item.guessedName && (
                  <p lang="en" className="truncate text-sm text-ink-500">{item.guessedName}</p>
                )}
              </div>

              {item.qty !== null && (
                <span className="tabular shrink-0 text-sm text-ink-400">×{item.qty}</span>
              )}
              <span
                className={`tabular shrink-0 font-semibold ${
                  isAdjustment(item) ? 'text-ok-fg' : 'text-ink-900'
                }`}
              >
                {item.amount <= 0
                  ? '—'
                  : isAdjustment(item) ? `−${money(item.amount)}` : money(item.amount)}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {anyGuess && <p className="mt-2 text-xs text-ink-400">{t('itemsGuessNote')}</p>}

      <div className="mt-3">
        {proved ? (
          <Notice tone="good">{t('itemsProved')}</Notice>
        ) : gap !== null && gap !== 0 ? (
          /* The gap is named rather than hidden. "Rs 206 unaccounted" is something the user can
             check against the paper in seconds; "these do not add up" is not. */
          <Notice tone="warn">
            {t('itemsGap')}{' '}
            <span className="tabular whitespace-nowrap">
              {money(Math.abs(gap))}
            </span>
          </Notice>
        ) : null}
      </div>
    </details>
  );
}

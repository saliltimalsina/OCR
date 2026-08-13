'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import type { Key } from '@/lib/i18n/dict';

/**
 * Spending by category.
 *
 * Chart decisions worth knowing:
 *
 * - Colours are assigned in fixed order and never cycled. Slice order matters
 *   because red↔amber is the tightest pair under deuteranopia and amber↔green is
 *   far worse — green must never sit beside amber. Both light and dark palettes
 *   were checked with a validator rather than by eye.
 * - Every slice is directly labelled with its name and value in the legend. That
 *   is the secondary encoding that makes identity independent of colour, and it is
 *   what relieves the one contrast warning on the amber step.
 * - A 2px surface-coloured gap separates adjacent segments, so two similar hues
 *   never share an edge.
 * - Hover gives a tooltip with the share of total. An SVG chart on a page is
 *   interactive by default; a static one is a missed affordance.
 */

const RADIUS = 54;
const STROKE = 22;
const GAP = 2; // in user units, matching the 2px surface spacer
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export interface Slice { key: Key; amount: number; colour: string }
type Arc = Slice & { length: number; offset: number };

/**
 * Turn amounts into arc lengths and start offsets.
 *
 * Each arc is shortened by GAP so adjacent segments never share an edge — with two
 * hues as close as red and amber, that spacer is doing real work.
 */
function toArcs(slices: Slice[], total: number): Arc[] {
  const share = (s: Slice) => (s.amount / total) * CIRCUMFERENCE;
  return slices.map((slice, i) => ({
    ...slice,
    length: Math.max(share(slice) - GAP, 1),
    offset: slices.slice(0, i).reduce((sum, s) => sum + share(s), 0),
  }));
}

export function SpendDonut({
  categories,
  total,
  /** The one-line observation under the chart. Off until it's computed from real
   *  history rather than asserted — a hardcoded insight is just a lie with a chart
   *  next to it. */
  insight,
  /**
   * Where the insight leads. `null` on `/analysis` itself, where the row is the
   * explanation the dashboard's "see why" link was promising — a link back to the page
   * the reader is already on is a dead end.
   */
  insightHref = '/analysis',
}: {
  categories: Slice[];
  total: number;
  insight?: string;
  insightHref?: string | null;
}) {
  const { t, money, num } = useI18n();
  const [active, setActive] = useState<number | null>(null);
  const titleId = useId();

  const arcs = toArcs(categories, total);
  const shown = active === null ? null : arcs[active];

  /**
   * Nothing to slice yet.
   *
   * With no categories the chart rendered an empty 144px SVG with the total floating in the
   * middle of it, inside a card tall enough for a full donut — which reads as a chart that
   * failed to load rather than a month with one uncategorised bill. A complete ring in a
   * neutral tone keeps the shape the design calls for and states the actual situation.
   */
  if (arcs.length === 0) {
    return (
      <section className="rounded-card border border-card-edge bg-paper-0 p-5 shadow-mid">
        <h2 className="text-lg font-bold tracking-tight text-ink-900">
          {t('thisMonthSpending')}
        </h2>
        <div className="mt-4 flex flex-wrap items-center gap-5">
          <div className="relative shrink-0">
            <svg viewBox="0 0 140 140" className="size-28 -rotate-90" aria-hidden="true">
              <circle
                cx="70" cy="70" r={RADIUS}
                fill="none"
                stroke="var(--color-paper-200)"
                strokeWidth={STROKE}
              />
            </svg>
            <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
              <div>
                <p className="text-xs text-ink-400">{t('totalSpend')}</p>
                <p className="tabular text-base font-bold text-ink-900">{money(total)}</p>
              </div>
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-ink-700">{t('noCategoriesYet')}</p>
            <p className="mt-1 text-sm text-ink-500">{t('noCategoriesHint')}</p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-card border border-card-edge bg-paper-0 p-5 shadow-mid">
      <h2 id={titleId} className="text-lg font-bold tracking-tight text-ink-900">
        {t('thisMonthSpending')}
      </h2>

      <div className="mt-4 flex flex-wrap items-center gap-6">
        <div className="relative shrink-0">
          <svg viewBox="0 0 140 140" className="size-36 -rotate-90" role="img"
               aria-labelledby={titleId}>
            {arcs.map((arc, i) => (
              <circle
                key={arc.key}
                cx="70" cy="70" r={RADIUS}
                fill="none"
                stroke={arc.colour}
                strokeWidth={active === i ? STROKE + 4 : STROKE}
                strokeDasharray={`${arc.length} ${CIRCUMFERENCE - arc.length}`}
                strokeDashoffset={-arc.offset}
                className="cursor-pointer transition-[stroke-width] duration-150"
                onMouseEnter={() => setActive(i)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                tabIndex={0}
              />
            ))}
          </svg>

          {/* Centre reads the hovered slice, falling back to the total. */}
          <div className="pointer-events-none absolute inset-0 grid place-items-center rotate-0 text-center">
            <div>
              <p className="text-xs text-ink-400">
                {shown ? t(shown.key) : t('totalSpend')}
              </p>
              <p className="tabular text-lg leading-tight font-bold text-ink-900">
                {money(shown ? shown.amount : total)}
              </p>
              {shown && (
                <p className="tabular text-xs text-ink-500">
                  {num(Math.round((shown.amount / total) * 100))}%
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Legend: name and value for every slice, so colour is never the only cue. */}
        <dl className="min-w-40 flex-1 space-y-2.5">
          {arcs.map((arc, i) => (
            <div
              key={arc.key}
              className={`flex items-center gap-2.5 rounded-md px-1 py-0.5 transition-colors ${
                active === i ? 'bg-paper-50' : ''
              }`}
              onMouseEnter={() => setActive(i)}
              onMouseLeave={() => setActive(null)}
            >
              <span
                aria-hidden="true"
                className="size-2.5 shrink-0 rounded-pill"
                style={{ background: arc.colour }}
              />
              <dt className="flex-1 text-sm text-ink-700">{t(arc.key)}</dt>
              <dd className="tabular text-sm font-semibold text-ink-900">
                {money(arc.amount)}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {insight && <InsightSlot insight={insight} href={insightHref} />}
    </section>
  );
}

/**
 * The one-line observation under the chart — a link where it leads somewhere, a plain
 * inset row where it doesn't.
 */
function InsightSlot({ insight, href }: { insight: string; href: string | null }) {
  const body = (
    <>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
           className="size-4.5 shrink-0 text-warn-fg" aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 8v4l2.5 2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <p className="flex-1 text-sm text-ink-700">{insight}</p>
      {href && (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
             className="size-4 shrink-0 text-ink-400" aria-hidden="true">
          <path d="m9.5 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </>
  );

  /* `rounded-control`, not `rounded-xl`: this is a control-sized inset row, and the radius
     scale exists so a chip, a control and a card do not all share one silhouette. */
  const shape = 'mt-5 flex items-center gap-3 rounded-control bg-paper-inset px-4 py-3';

  return href ? (
    <Link href={href} className={`${shape} transition-colors hover:bg-paper-200`}>
      {body}
    </Link>
  ) : (
    <div className={shape}>{body}</div>
  );
}

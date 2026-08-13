'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import type { Key } from '@/lib/i18n/dict';
import type { Summary } from '@/lib/store/summary';
import type { Slice } from '@/components/dashboard/SpendDonut';

/**
 * Spending pace: a verdict, the money behind it, and the month drawn against the
 * one before it.
 *
 * The card answers three questions in descending order of urgency — am I running
 * hot, by how much, and where did it go. Everything is computed from real bills.
 *
 * Two honesty rules carried over and tightened:
 *
 * 1. Every comparison here is *like for like*. The figures beside the verdict use
 *    `spentLastMonthToDate` — last month measured to the same date — never the
 *    finished month's total. Twelve days against a full month is the easiest lie a
 *    spending dashboard can tell, and it always flatters.
 * 2. Nothing is shown that cannot be computed. With one month of data the pill, the
 *    delta line and the comparison series all disappear rather than degrade into a
 *    neutral-sounding claim.
 *
 * The comparison series is drawn to last month's final day rather than stopping at
 * today: the point of the ghost line is to show where this month is heading against
 * a month that already landed.
 */

const PACE_STYLE: Record<
  NonNullable<Summary['pace']>,
  { label: Key; text: string; fill: string; pill: string; stroke: string }
> = {
  // Amber, not crimson. Crimson is the prize programme's and nothing else's
  // (design/tokens.css), and a heavy month is not an error — it is worth a look.
  heavy: {
    label: 'paceHeavy',
    text: 'text-warn-fg',
    fill: 'bg-warn-fg',
    pill: 'bg-warn-bg text-warn-fg',
    stroke: 'var(--color-warn-fg)',
  },
  normal: {
    label: 'paceNormal',
    text: 'text-ink-700',
    fill: 'bg-ink-400',
    pill: 'bg-off-bg text-ink-700',
    stroke: 'var(--color-ink-500)',
  },
  light: {
    label: 'paceLight',
    text: 'text-ok-fg',
    fill: 'bg-ok-fg',
    pill: 'bg-ok-bg text-ok-fg',
    stroke: 'var(--color-ok-fg)',
  },
};

export function SpendStatus({
  categories,
  total,
  dailyCumulative,
  daysInMonth,
  dayOfMonth,
  lastMonthCumulative,
  daysInLastMonth,
  spentLastMonthToDate,
  pace,
  /**
   * Where "view details" leads. `null` on `/analysis` itself, where the link would point
   * at the page the reader is already on.
   */
  detailsHref = '/analysis',
}: {
  categories: Slice[];
  total: number;
  dailyCumulative: number[];
  daysInMonth: number;
  dayOfMonth: number;
  lastMonthCumulative: number[];
  daysInLastMonth: number;
  spentLastMonthToDate: number | null;
  pace: Summary['pace'];
  detailsHref?: string | null;
}) {
  const { t, money, num } = useI18n();
  const style = pace ? PACE_STYLE[pace] : null;

  // Like-for-like against the same date last month. A zero base has no percentage —
  // "up ∞%" from nothing is not a measurement.
  const delta = spentLastMonthToDate === null ? null : total - spentLastMonthToDate;
  const percent =
    spentLastMonthToDate !== null && spentLastMonthToDate > 0 && delta !== null
      ? Math.round(Math.abs(delta) / spentLastMonthToDate * 100)
      : null;
  const down = delta !== null && delta < 0;
  const daysLeft = Math.max(daysInMonth - dayOfMonth, 0);

  const hasPrevious = lastMonthCumulative.length >= 2;

  return (
    <section className="@container rounded-card border border-card-edge bg-paper-0 p-5 shadow-mid">
      {/*
        The heading carries the legend. It used to sit on its own row above the chart,
        which spent a whole line on two words and a pair of rules.
      */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        {/* `.label` and not a tracked utility: it removes both the uppercasing and
            the letter-spacing under html[lang="ne"], because tracking Devanagari
            breaks conjuncts (design/tokens.css). */}
        <h2 className="label text-ink-500">{t('spendStatus')}</h2>
        {hasPrevious && (
          <div className="flex items-center gap-3 text-xs text-ink-500">
            <span className="flex items-center gap-1.5">
              <svg viewBox="0 0 18 2" className="h-0.5 w-4" aria-hidden="true">
                <line x1="0" y1="1" x2="18" y2="1"
                      stroke={style?.stroke ?? 'var(--color-ink-500)'} strokeWidth="2" />
              </svg>
              {t('paceSeriesThis')}
            </span>
            <span className="flex items-center gap-1.5">
              <svg viewBox="0 0 18 2" className="h-0.5 w-4" aria-hidden="true">
                <line x1="0" y1="1" x2="18" y2="1"
                      stroke="var(--color-ink-400)" strokeWidth="2" strokeDasharray="3 3" />
              </svg>
              {t('paceSeriesLast')}
            </span>
          </div>
        )}
      </div>

      <div className="mt-2 flex flex-col gap-3 @[30rem]:flex-row @[30rem]:items-start @[30rem]:gap-6">
        {/* Verdict and the money behind it */}
        <div className="min-w-0 @[30rem]:flex-1">
          {style ? (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
              <p className={`text-3xl leading-none font-bold ${style.text}`}>
                {t(style.label)}
              </p>
              {/*
                The pill carries the percentage and the arrow carries its direction; the
                line below states the same movement in rupees and in words. It used to
                repeat "below last month" here as well, which is the third time on one
                card.
              */}
              {percent !== null && (
                <span
                  className={`tabular inline-flex items-center gap-1 rounded-chip px-2 py-1 text-xs font-medium ${style.pill}`}
                >
                  <ArrowIcon down={down} className="size-3 shrink-0" />
                  {num(percent)}%
                </span>
              )}
            </div>
          ) : (
            <p className="text-sm leading-snug text-ink-500">{t('paceUnknown')}</p>
          )}

          <p className="mt-2.5 flex flex-wrap items-baseline gap-x-2">
            <span className="tabular text-2xl font-bold text-ink-900">{money(total)}</span>
            <span className="text-sm text-ink-500">{t('spentSoFar')}</span>
          </p>

          {delta !== null && delta !== 0 && (
            <p className="mt-1 text-sm leading-snug text-ink-500">
              <span className={`tabular font-medium ${style?.text ?? 'text-ink-500'}`}>
                {money(Math.abs(delta))}
              </span>{' '}
              {t(down ? 'lessThisTime' : 'moreThisTime')}
            </p>
          )}
        </div>

        <PaceChart
          current={dailyCumulative}
          previous={lastMonthCumulative}
          daysInMonth={daysInMonth}
          daysInLastMonth={daysInLastMonth}
          stroke={style?.stroke ?? 'var(--color-ink-500)'}
        />
      </div>

      <DayMeter
        dayOfMonth={dayOfMonth}
        daysInMonth={daysInMonth}
        daysLeft={daysLeft}
        fill={style?.fill ?? 'bg-ink-400'}
      />

      <CategoryStrip categories={categories} total={total} detailsHref={detailsHref} />
    </section>
  );
}

/* ------------------------------------------------------------------ chart -- */

/** Round a maximum up to a readable axis top (1, 2, 2.5, 5 × 10ⁿ). */
function niceCeil(value: number): number {
  if (value <= 0) return 1;
  const magnitude = Math.pow(10, Math.floor(Math.log10(value)));
  const scaled = value / magnitude;
  const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 2.5 ? 2.5 : scaled <= 5 ? 5 : 10;
  return step * magnitude;
}

/**
 * Cumulative spend this month, over last month's finished curve.
 *
 * One y-axis for both series — they are the same measure in the same unit, so a
 * second scale would be a dual-axis chart, which is the fastest way to make two
 * unrelated shapes look like they track each other.
 *
 * Both series are drawn from a zero baseline rather than the series minimum: an
 * autoscaled floor turns a gentle month into a cliff. The comparison series is
 * neutral grey and dashed rather than a second hue — it is a reference, not a
 * competing category, and colouring it would imply an identity it does not have.
 */
function PaceChart({
  current,
  previous,
  daysInMonth,
  daysInLastMonth,
  stroke,
}: {
  current: number[];
  previous: number[];
  daysInMonth: number;
  daysInLastMonth: number;
  stroke: string;
}) {
  const gradientId = useId();
  const { t, money, num } = useI18n();
  const [hoverDay, setHoverDay] = useState<number | null>(null);

  const peak = Math.max(...current, ...previous, 0);
  // A single point is not a line, and a flat zero month has no shape to show.
  if (current.length < 2 || peak <= 0) return null;

  const width = 340;
  // Shallower than it was. The shape of a cumulative curve survives compression far
  // better than a spiky series would, so the height was the cheapest space on the card.
  const height = 112;
  const padLeft = 4;
  const padRight = 52;
  const padTop = 14;
  const padBottom = 20;

  const days = Math.max(daysInMonth, daysInLastMonth);
  const yMax = niceCeil(peak);
  const xFor = (index: number) =>
    padLeft + (index / (days - 1)) * (width - padLeft - padRight);
  const yFor = (value: number) =>
    height - padBottom - (value / yMax) * (height - padTop - padBottom);

  const path = (values: number[]) =>
    values.map((v, i) => `${xFor(i).toFixed(1)},${yFor(v).toFixed(1)}`).join(' ');

  const currentEnd = { x: xFor(current.length - 1), y: yFor(current[current.length - 1]) };
  const hasPrevious = previous.length >= 2;

  const ticks = [0, yMax / 2, yMax];
  const baseline = height - padBottom;

  // Nearest day under the pointer, resolved against the whole plot width so the
  // hit target is the chart rather than the 2px line.
  const onMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / rect.width;
    const plotStart = padLeft / width;
    const plotEnd = (width - padRight) / width;
    const within = (ratio - plotStart) / (plotEnd - plotStart);
    const day = Math.round(within * (days - 1));
    setHoverDay(day >= 0 && day < days ? day : null);
  };

  const hoverCurrent = hoverDay !== null ? current[hoverDay] : undefined;
  const hoverPrevious = hoverDay !== null ? previous[hoverDay] : undefined;
  const showTooltip =
    hoverDay !== null && (hoverCurrent !== undefined || hoverPrevious !== undefined);

  return (
    /* The legend for these two series lives on the card's heading row — identity is
       never colour alone, but it does not need a row of its own. */
    <div className="min-w-0 @[30rem]:w-[19rem] @[30rem]:shrink-0">
      <div
        className="relative touch-pan-y"
        onPointerMove={onMove}
        onPointerLeave={() => setHoverDay(null)}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto w-full overflow-visible"
          role="img"
          aria-label={`${t('paceSeriesThis')} ${money(current[current.length - 1])}`}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={stroke} stopOpacity=".20" />
              <stop offset="100%" stopColor={stroke} stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Recessive grid: dashed, behind the marks, labelled on the right. */}
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={padLeft} y1={yFor(tick)} x2={width - padRight} y2={yFor(tick)}
                stroke="var(--color-paper-200)"
                strokeWidth="1"
                strokeDasharray={tick === 0 ? undefined : '3 4'}
              />
              <text
                x={width - padRight + 8}
                y={yFor(tick)}
                dominantBaseline="middle"
                className="fill-ink-400 text-[11px] tabular"
              >
                {money(tick)}
              </text>
            </g>
          ))}

          {hasPrevious && (
            <polyline
              points={path(previous)}
              fill="none"
              stroke="var(--color-ink-400)"
              strokeWidth="2"
              strokeDasharray="3 4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          <polygon
            points={`${path(current)} ${currentEnd.x.toFixed(1)},${baseline} ${padLeft},${baseline}`}
            fill={`url(#${gradientId})`}
          />
          <polyline
            points={path(current)}
            fill="none"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {hasPrevious && (
            <circle
              cx={xFor(previous.length - 1)}
              cy={yFor(previous[previous.length - 1])}
              r="3.5"
              fill="var(--color-ink-400)"
              stroke="var(--color-paper-0)"
              strokeWidth="2"
            />
          )}
          {/* Today. The ring is the card fill, so the dot sits on the line
              rather than in front of it. */}
          <circle
            cx={currentEnd.x} cy={currentEnd.y} r="4"
            fill={stroke} stroke="var(--color-paper-0)" strokeWidth="2"
          />

          {hoverDay !== null && (
            <line
              x1={xFor(hoverDay)} y1={padTop - 6} x2={xFor(hoverDay)} y2={baseline}
              stroke="var(--color-ink-400)"
              strokeWidth="1"
            />
          )}
        </svg>

        {showTooltip && (
          <div
            className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-control border border-paper-200 bg-paper-0 px-2.5 py-1.5 text-xs shadow-mid"
            style={{ left: `${(xFor(hoverDay) / width) * 100}%` }}
          >
            <p className="tabular font-medium text-ink-900">
              {t('dayWord')} {num(hoverDay + 1)}
            </p>
            {hoverCurrent !== undefined && (
              <p className="tabular mt-0.5 whitespace-nowrap text-ink-500">
                {t('paceSeriesThis')} · {money(hoverCurrent)}
              </p>
            )}
            {hoverPrevious !== undefined && (
              <p className="tabular mt-0.5 whitespace-nowrap text-ink-500">
                {t('paceSeriesLast')} · {money(hoverPrevious)}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- day meter -- */

/**
 * One tick per day of the month, filled to today.
 *
 * This is the missing half of the figure above: "Rs 18,199" means nothing without how
 * much of the month it covers.
 *
 * It was an inset panel with a calendar tile and three lines of type — "Day 12 / 31",
 * "12 days elapsed" and "19 days remaining" are one fact stated three times, and the
 * meter underneath draws it a fourth. Now: the meter, and one line reading the two ends
 * of it. No figure was dropped; the elapsed count is what "Day 12 / 31" already says.
 */
function DayMeter({
  dayOfMonth,
  daysInMonth,
  daysLeft,
  fill,
}: {
  dayOfMonth: number;
  daysInMonth: number;
  daysLeft: number;
  fill: string;
}) {
  const { t, num } = useI18n();

  return (
    <div className="mt-4">
      <div className="flex gap-[3px]" aria-hidden="true">
        {Array.from({ length: daysInMonth }, (_, index) => (
          <span
            key={index}
            className={`h-2.5 flex-1 rounded-[2px] ${
              index < dayOfMonth ? fill : 'bg-paper-300/40'
            }`}
          />
        ))}
      </div>
      <p className="tabular mt-1.5 flex justify-between gap-3 text-xs text-ink-500">
        <span>
          {t('dayWord')} {num(dayOfMonth)} / {num(daysInMonth)}
        </span>
        <span>
          {num(daysLeft)} {t('daysRemaining')}
        </span>
      </p>
    </div>
  );
}

/* --------------------------------------------------------------- categories -- */

/**
 * The category split: a proportional bar, then the two that carry it.
 *
 * Colours come from `CATEGORY_SLOTS` in fixed order and are never cycled — the order
 * keeps amber↔green and purple↔blue apart, and reordering it without re-running the
 * palette validator quietly breaks colour-blind legibility.
 *
 * The percentage and amount are set in ink, not in the category's colour. Two of these
 * hues sit below 3:1 on the card, so as text they would be unreadable for exactly the
 * readers the palette order was chosen to protect; the swatch and the bar segment carry
 * identity instead, and every segment is named in text.
 *
 * The 36px glyph tiles are gone. They cost two lines of height per category and a
 * hand-drawn icon each, to say what the name beside them already said — and a swatch
 * ties the row to its segment in the bar, which an icon never did. Name, share and
 * amount all survive, on one line each.
 */
function CategoryStrip({
  categories,
  total,
  detailsHref,
}: {
  categories: Slice[];
  total: number;
  detailsHref: string | null;
}) {
  const { t, money, num } = useI18n();
  if (categories.length === 0) return null;

  const leading = categories.slice(0, 2);

  return (
    <div className="mt-4 border-t border-paper-200 pt-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="label text-ink-500">{t('topCategories')}</h3>
        {detailsHref && (
          <Link
            href={detailsHref}
            className="text-xs font-medium text-crimson-500 transition-colors hover:text-crimson-600"
          >
            {t('viewDetails')}
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75"
                 className="ml-1 inline-block size-3 align-[-0.05em]" aria-hidden="true">
              <path d="M2.5 8h11M9.5 4l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Link>
        )}
      </div>

      <div
        role="img"
        aria-label={categories.map((c) => `${t(c.key)} ${money(c.amount)}`).join(', ')}
        className="mt-2.5 flex h-2 gap-0.5 overflow-hidden rounded-chip"
      >
        {categories.map((slice) => (
          <span
            key={slice.key}
            style={{
              background: slice.colour,
              // Proportional, but never thinner than a visible sliver — a 1% category
              // drawn at 1% is a rounding artefact, not a segment.
              flex: `${slice.amount} 1 0`,
              minWidth: '0.5rem',
            }}
          />
        ))}
      </div>

      <dl className="mt-2.5 space-y-1.5">
        {leading.map((slice) => {
          const share = total > 0 ? Math.round((slice.amount / total) * 100) : 0;
          return (
            <div key={slice.key} className="flex items-center gap-2 text-sm">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-pill"
                style={{ background: slice.colour }}
              />
              <dt className="min-w-0 flex-1 truncate text-ink-700">{t(slice.key)}</dt>
              <dd className="tabular shrink-0 text-ink-400">{num(share)}%</dd>
              <dd className="tabular w-20 shrink-0 text-right font-medium text-ink-900">
                {money(slice.amount)}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

/* -------------------------------------------------------------------- icons -- */


function ArrowIcon({ down, className }: { down: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d={down ? 'M8 2.5v11M4 9.5l4 4 4-4' : 'M8 13.5v-11M4 6.5l4-4 4 4'}
        stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
      />
    </svg>
  );
}







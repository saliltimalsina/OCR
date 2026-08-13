'use client';

/**
 * Dashboard figures, derived from real records.
 *
 * Two honesty rules baked in here:
 *
 * 1. Spending only counts what was scanned, so it is labelled as such and is never
 *    the page's single anchoring number.
 * 2. Category totals come from real bills. A category with no bills doesn't appear
 *    at all rather than showing a zero slice, which would misrepresent the data as
 *    complete.
 */

import { useMemo } from 'react';
import type { Key } from '@/lib/i18n/dict';
import type { BillRecord, CouponRecord } from './db';
import type { Category } from '@/lib/rules/types';

/**
 * Category → palette slot. Order is fixed and never cycled, and it is also the slice
 * order in the donut.
 *
 * The order is not cosmetic. Validated with the palette checker at five slots:
 * amber↔green is nearly indistinguishable under protanopia and purple↔blue under
 * normal vision, so the sequence keeps both pairs apart. Reordering these without
 * re-running the validator will quietly break colour-blind legibility.
 */
const CATEGORY_SLOTS: Array<{ key: Key; colour: string; matches: Category[] }> = [
  { key: 'catFood', colour: '#C8102E', matches: ['food'] },
  { key: 'catGroceries', colour: '#E08A00', matches: ['groceries'] },
  { key: 'catShopping', colour: '#3366CC', matches: ['shopping'] },
  {
    // Recurring bills get their own slice rather than being buried in "Other".
    // They are kept deliberately — they never enter the prize draw, but they are
    // the most useful thing in the archive month to month.
    key: 'catUtilities',
    colour: '#4F9E27',
    matches: [
      'excludedElectricity', 'excludedTelecom', 'excludedTransport', 'excludedAirline',
    ],
  },
  { key: 'catOther', colour: '#8A5CC4', matches: ['health', 'household', 'other'] },
];

export interface Summary {
  spentThisMonth: number;
  /**
   * Last calendar month's total, for the hero's change line.
   *
   * `null` when there is nothing recorded for last month — which is not the same as
   * zero. A fresh install has no comparison to make, and "up 100%" against an absent
   * month is a fabricated statistic. The hero hides the line rather than inventing one.
   */
  spentLastMonth: number | null;
  totalBills: number;
  couponsIssued: number;
  wins: number;
  /** Bills confirmed eligible but not yet enrolled — the actionable number. */
  awaitingEnrollment: number;
  categories: Array<{ key: Key; amount: number; colour: string }>;
  hasAnyData: boolean;

  /**
   * Running total for each day of the current month, day 1 first, ending at today.
   * Cumulative rather than per-day: the question the chart answers is "how far into
   * the month's money am I", which a spiky daily series does not show.
   */
  dailyCumulative: number[];
  daysInMonth: number;
  /** Today's date within the month, so the chart can say how far through it is. */
  dayOfMonth: number;

  /**
   * The same running total for the whole of last month, day 1 to its last day.
   *
   * Drawn behind this month's line as the comparison series. It runs the full month
   * rather than stopping at today, because the point of the ghost is to show where
   * this month is heading against a month that already finished. Empty when there is
   * no last month — an absent comparison draws nothing rather than a flat zero line,
   * which would read as "last month you spent nothing".
   */
  lastMonthCumulative: number[];
  daysInLastMonth: number;

  /**
   * Last month's spend up to the *same day of the month*, or `null`.
   *
   * This is the like-for-like figure, and it is deliberately not `spentLastMonth`:
   * comparing 12 days against a full 31-day month is the single easiest way for a
   * dashboard to tell a flattering lie. `pace` above answers a different question
   * (projected to a full month) and the two are not interchangeable.
   */
  spentLastMonthToDate: number | null;

  /**
   * Whether this month is running heavy against last month, once projected to a full
   * month. `null` when there is no last month — a pace with nothing to be fast
   * relative to is not a measurement.
   */
  pace: 'heavy' | 'normal' | 'light' | null;

  /**
   * The single biggest category movement against last month, or `null`.
   *
   * Null until there genuinely are two months of data with the same category in both.
   * This is the one figure on the dashboard that would be trivial to fake and
   * impossible for a user to check, so it states nothing until it can state a fact.
   */
  insight: { key: Key; percent: number; up: boolean } | null;
}

/** Below this, a month-on-month move is noise and not worth a sentence. */
const INSIGHT_FLOOR_PERCENT = 10;
/** How far off last month's pace this month runs before it is called heavy or light. */
const PACE_BAND = 0.15;

/** `offset` of 0 is the current calendar month, -1 the one before it. */
function isMonthOffset(epoch: number | null, now: Date, offset: number): boolean {
  if (epoch === null) return false;
  const date = new Date(epoch);
  // Constructed via the Date rollover so December → January crosses the year correctly.
  const target = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return (
    date.getFullYear() === target.getFullYear() && date.getMonth() === target.getMonth()
  );
}

export function useSummary(
  bills: BillRecord[] | undefined,
  coupons: CouponRecord[] | undefined,
): Summary {
  return useMemo(() => {
    const rows = bills ?? [];
    const now = new Date();

    const thisMonth = rows.filter((bill) => isMonthOffset(bill.billDateAd, now, 0));
    const spentThisMonth = thisMonth.reduce((sum, bill) => sum + (bill.total ?? 0), 0);

    const lastMonth = rows.filter((bill) => isMonthOffset(bill.billDateAd, now, -1));
    const spentLastMonth = lastMonth.length
      ? lastMonth.reduce((sum, bill) => sum + (bill.total ?? 0), 0)
      : null;

    const totalFor = (rowsIn: BillRecord[], slot: (typeof CATEGORY_SLOTS)[number]) =>
      rowsIn
        .filter((bill) => bill.category !== null && slot.matches.includes(bill.category))
        .reduce((sum, bill) => sum + (bill.total ?? 0), 0);

    const categories = CATEGORY_SLOTS.map((slot) => ({
      key: slot.key,
      colour: slot.colour,
      amount: totalFor(thisMonth, slot),
    })).filter((slot) => slot.amount > 0);

    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const dayOfMonth = now.getDate();

    // One bucket per elapsed day, then accumulated. Days with no bills carry the
    // previous total forward, which is what makes the line flat rather than absent.
    const perDay = new Array<number>(dayOfMonth).fill(0);
    for (const bill of thisMonth) {
      if (bill.billDateAd === null) continue;
      const day = new Date(bill.billDateAd).getDate();
      if (day >= 1 && day <= dayOfMonth) perDay[day - 1] += bill.total ?? 0;
    }
    // Summed per point rather than carried in an accumulator across the map: the React
    // Compiler rejects reassigning an outer binding during render, and at most 31 points
    // the repeated addition costs nothing.
    const dailyCumulative = perDay.map((_, index) =>
      perDay.slice(0, index + 1).reduce((sum, amount) => sum + amount, 0),
    );

    // The same shape for last month, run to its own final day. Day 0 of the Date
    // rollover gives the previous month's length, December → January included.
    const daysInLastMonth = new Date(now.getFullYear(), now.getMonth(), 0).getDate();
    const perDayLast = new Array<number>(daysInLastMonth).fill(0);
    for (const bill of lastMonth) {
      if (bill.billDateAd === null) continue;
      const day = new Date(bill.billDateAd).getDate();
      if (day >= 1 && day <= daysInLastMonth) perDayLast[day - 1] += bill.total ?? 0;
    }
    const lastMonthCumulative = lastMonth.length
      ? perDayLast.map((_, index) =>
          perDayLast.slice(0, index + 1).reduce((sum, amount) => sum + amount, 0),
        )
      : [];

    /*
      Like-for-like: last month's running total on the same date. Clamped to the
      shorter month so the 31st compared against a 30-day month reads that month's
      final day instead of falling off the end and comparing against nothing.
    */
    const spentLastMonthToDate = lastMonthCumulative.length
      ? (lastMonthCumulative[Math.min(dayOfMonth, daysInLastMonth) - 1] ?? null)
      : null;

    // Projected to a full month, so a comparison on the 8th is not automatically "light".
    const projected = (spentThisMonth / dayOfMonth) * daysInMonth;
    const ratio = spentLastMonth && spentLastMonth > 0 ? projected / spentLastMonth : null;
    const pace =
      ratio === null
        ? null
        : ratio >= 1 + PACE_BAND
          ? 'heavy'
          : ratio <= 1 - PACE_BAND
            ? 'light'
            : 'normal';

    let insight: Summary['insight'] = null;
    if (spentLastMonth !== null) {
      for (const slot of CATEGORY_SLOTS) {
        const current = totalFor(thisMonth, slot);
        const previous = totalFor(lastMonth, slot);
        // Both months need real spending in the category, or the percentage is
        // measuring an absence rather than a change.
        if (previous <= 0 || current <= 0) continue;
        const change = ((current - previous) / previous) * 100;
        if (Math.abs(change) < INSIGHT_FLOOR_PERCENT) continue;
        if (insight && Math.abs(change) <= insight.percent) continue;
        insight = { key: slot.key, percent: Math.round(Math.abs(change)), up: change > 0 };
      }
    }

    return {
      spentThisMonth,
      spentLastMonth,
      totalBills: rows.length,
      couponsIssued: (coupons ?? []).length,
      wins: (coupons ?? []).filter((coupon) => coupon.wonDrawId).length,
      awaitingEnrollment: rows.filter((bill) => bill.status === 'eligible').length,
      categories,
      hasAnyData: rows.length > 0,
      dailyCumulative,
      daysInMonth,
      dayOfMonth,
      lastMonthCumulative,
      daysInLastMonth,
      spentLastMonthToDate,
      pace,
      insight,
    };
  }, [bills, coupons]);
}

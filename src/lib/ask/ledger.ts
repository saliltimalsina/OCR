/**
 * What Ask Bill is allowed to know.
 *
 * Two jobs, and they pull in the same direction.
 *
 * **The arithmetic happens here, not in the model.** Every figure a question could want —
 * this month's spend, the per-category split, the merchant totals, the VAT actually printed
 * on the bills — is summed on the device from the stored records. The model's job is to pick
 * the right number out of this object and say it in a sentence. Asked to add up forty bills
 * itself, a model produces a confident total that is quietly wrong, which is the same failure
 * mode the extraction pipeline spends its whole evidence gate defending against.
 *
 * **It is also the privacy boundary.** This app has no server and no account; the one thing
 * that leaves the device is whatever goes into this object. So identity is left out by
 * construction rather than by remembering to strip it: no PAN, no bill numbers, no coupon
 * numbers, no name, mobile or address, and no bill IDs. What travels is shop names, dates,
 * amounts and categories — enough to answer "where does my money go", and not enough to
 * enroll a bill or identify the person who bought it.
 *
 * Pure and dependency-light on purpose: it is the part worth testing exhaustively.
 */

import { adToBs, fiscalYearOf, formatBs } from '@/lib/rules/bs-date';
import { isAdjustment } from '@/lib/rules/items';
import type { BillRecord, CouponRecord } from '@/lib/store/db';

/** How much history travels. Enough to answer a year-shaped question, bounded so the payload is. */
const RECENT_BILLS = 40;
const TOP_MERCHANTS = 25;
const TOP_ITEMS = 40;
const MONTHS = 13;

export interface LedgerMonth {
  /** AD month key, `YYYY-MM`. Sortable, unambiguous. */
  month: string;
  /** The same month as the app displays it — Bikram Sambat, which is what the user thinks in. */
  bs: string;
  spend: number;
  bills: number;
}

export interface Ledger {
  currency: 'NPR';
  today: string;
  todayBs: string;
  fiscalYear: string;
  counts: {
    bills: number;
    /** Bills with a total on them. The rest cannot contribute to any spending figure. */
    billsWithTotal: number;
    coupons: number;
    wins: number;
    awaitingEnrollment: number;
    /** Outside the programme by its own rules. Still real spending. */
    ineligible: number;
    /** Read but not confirmed — the reason a total may be missing. */
    needsReview: number;
  };
  spend: { allTime: number; thisMonth: number; lastMonth: number };
  /** VAT as *printed on the bills*, not derived. Null-free: bills without a VAT line don't count. */
  vat: { printedAllTime: number; printedThisMonth: number; billsWithPrintedVat: number };
  months: LedgerMonth[];
  categories: Array<{ category: string; spend: number; bills: number }>;
  merchants: Array<{ name: string; spend: number; bills: number; lastVisit: string | null }>;
  items: Array<{ name: string; guessedName: string | null; times: number; spend: number }>;
  recent: Array<{
    date: string | null;
    bs: string | null;
    merchant: string | null;
    category: string | null;
    total: number | null;
    printedVat: number | null;
    status: string;
    payment: string;
    items: number;
  }>;
}

function monthKey(epoch: number): string {
  const date = new Date(epoch);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/** Two decimal places. Floating-point drift in a figure a person will read is just noise. */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function bsMonthLabel(epoch: number): string {
  const bs = adToBs(new Date(epoch));
  return `${formatBs(bs, 'en').split(' ').slice(1).join(' ')}`;
}

export function buildLedger(
  bills: BillRecord[],
  coupons: CouponRecord[],
  now: Date = new Date(),
): Ledger {
  /*
    Dated bills only, for anything time-shaped.
    A bill whose date could not be read is real spending but belongs to no month, and quietly
    filing it under "now" would move money between months on the strength of a failed read.
    It still counts in `allTime` and in the merchant and category totals.
  */
  const dated = bills.filter((bill) => bill.billDateAd !== null);
  const thisMonth = monthKey(now.getTime());
  const previous = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lastMonth = monthKey(previous.getTime());

  const spendIn = (key: string) =>
    round(
      dated
        .filter((bill) => monthKey(bill.billDateAd!) === key)
        .reduce((sum, bill) => sum + (bill.total ?? 0), 0),
    );

  // ---- months, newest first
  const byMonth = new Map<string, { spend: number; bills: number; epoch: number }>();
  for (const bill of dated) {
    const key = monthKey(bill.billDateAd!);
    const entry = byMonth.get(key) ?? { spend: 0, bills: 0, epoch: bill.billDateAd! };
    entry.spend += bill.total ?? 0;
    entry.bills += 1;
    byMonth.set(key, entry);
  }
  const months: LedgerMonth[] = [...byMonth.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, MONTHS)
    .map(([month, entry]) => ({
      month,
      bs: bsMonthLabel(entry.epoch),
      spend: round(entry.spend),
      bills: entry.bills,
    }));

  // ---- categories
  const byCategory = new Map<string, { spend: number; bills: number }>();
  for (const bill of bills) {
    const key = bill.category ?? 'uncategorised';
    const entry = byCategory.get(key) ?? { spend: 0, bills: 0 };
    entry.spend += bill.total ?? 0;
    entry.bills += 1;
    byCategory.set(key, entry);
  }

  // ---- merchants
  const byMerchant = new Map<string, { name: string; spend: number; bills: number; last: number | null }>();
  for (const bill of bills) {
    const name = bill.sellerName?.trim();
    if (!name) continue;
    const key = name.toUpperCase();
    const entry = byMerchant.get(key) ?? { name, spend: 0, bills: 0, last: null };
    entry.spend += bill.total ?? 0;
    entry.bills += 1;
    if (bill.billDateAd !== null && (entry.last === null || bill.billDateAd > entry.last)) {
      entry.last = bill.billDateAd;
    }
    byMerchant.set(key, entry);
  }

  // ---- items, rolled up by their printed name
  //
  // Keyed on the print rather than the guess, for the same reason the Purchases screen is:
  // the print is what the shop put on the paper and is stable, while a guessed expansion can
  // differ between two reads of the same product and would split one line into two.
  const byItem = new Map<string, { name: string; guessedName: string | null; times: number; spend: number }>();
  for (const bill of bills) {
    for (const item of bill.items ?? []) {
      if (isAdjustment(item) || item.amount <= 0) continue;
      const key = item.name.trim().toUpperCase();
      if (!key) continue;
      const entry = byItem.get(key) ?? {
        name: item.name.trim(), guessedName: item.guessedName, times: 0, spend: 0,
      };
      entry.times += 1;
      entry.spend += item.amount;
      entry.guessedName ??= item.guessedName;
      byItem.set(key, entry);
    }
  }

  const printedVat = (rows: BillRecord[]) =>
    round(rows.reduce((sum, bill) => sum + (bill.vat ?? 0), 0));

  return {
    currency: 'NPR',
    today: now.toISOString().slice(0, 10),
    todayBs: formatBs(adToBs(now), 'en'),
    fiscalYear: fiscalYearOf(adToBs(now)),

    counts: {
      bills: bills.length,
      billsWithTotal: bills.filter((bill) => bill.total !== null).length,
      coupons: coupons.length,
      wins: coupons.filter((coupon) => coupon.wonDrawId).length,
      awaitingEnrollment: bills.filter((bill) => bill.status === 'eligible').length,
      ineligible: bills.filter((bill) => bill.status === 'ineligible').length,
      needsReview: bills.filter((bill) => bill.status === 'needsReview').length,
    },

    spend: {
      allTime: round(bills.reduce((sum, bill) => sum + (bill.total ?? 0), 0)),
      thisMonth: spendIn(thisMonth),
      lastMonth: spendIn(lastMonth),
    },

    vat: {
      printedAllTime: printedVat(bills),
      printedThisMonth: printedVat(dated.filter((bill) => monthKey(bill.billDateAd!) === thisMonth)),
      billsWithPrintedVat: bills.filter((bill) => bill.vat !== null).length,
    },

    months,

    categories: [...byCategory.entries()]
      .map(([category, entry]) => ({ category, spend: round(entry.spend), bills: entry.bills }))
      .sort((a, b) => b.spend - a.spend),

    merchants: [...byMerchant.values()]
      .sort((a, b) => b.spend - a.spend)
      .slice(0, TOP_MERCHANTS)
      .map((entry) => ({
        name: entry.name,
        spend: round(entry.spend),
        bills: entry.bills,
        lastVisit: entry.last === null ? null : new Date(entry.last).toISOString().slice(0, 10),
      })),

    items: [...byItem.values()]
      .sort((a, b) => b.spend - a.spend)
      .slice(0, TOP_ITEMS)
      .map((entry) => ({ ...entry, spend: round(entry.spend) })),

    recent: [...bills]
      .sort((a, b) => (b.billDateAd ?? b.createdAt) - (a.billDateAd ?? a.createdAt))
      .slice(0, RECENT_BILLS)
      .map((bill) => ({
        date: bill.billDateAd === null ? null : new Date(bill.billDateAd).toISOString().slice(0, 10),
        bs: bill.billDateAd === null ? null : formatBs(adToBs(new Date(bill.billDateAd)), 'en'),
        merchant: bill.sellerName,
        category: bill.category,
        total: bill.total,
        printedVat: bill.vat,
        status: bill.status,
        payment: bill.paymentMethod,
        items: (bill.items ?? []).length,
      })),
  };
}

/**
 * Every number in the ledger, for checking an answer against it.
 *
 * The server uses this as a light version of the extraction pipeline's evidence gate: a figure
 * the model quotes that appears nowhere in the ledger was not read, it was produced, and the
 * user is told so rather than shown it as fact.
 */
export function figuresIn(value: unknown, into: Set<number> = new Set()): Set<number> {
  if (typeof value === 'number' && Number.isFinite(value)) {
    into.add(round(value));
  } else if (Array.isArray(value)) {
    for (const entry of value) figuresIn(entry, into);
  } else if (value !== null && typeof value === 'object') {
    for (const entry of Object.values(value)) figuresIn(entry, into);
  }
  return into;
}

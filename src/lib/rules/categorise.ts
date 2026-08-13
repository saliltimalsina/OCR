import { detectExcludedCategory } from './eligibility';
import { isAdjustment } from './items';
import type { BillItem, Category } from './types';

/**
 * Decide a bill's category, in order of how much each source can be trusted.
 *
 * The ordering is not stylistic. `category` is load-bearing for eligibility: the Rule C
 * exclusions — telecom, electricity, transport, airline — make `checkEligibility` refuse the
 * bill outright. A wrongly guessed `excludedTransport` silently locks someone out of a prize
 * they were entitled to, which is a far worse outcome than a wrong slice on a donut.
 *
 * Hence the hard rule enforced below: **only the deterministic merchant-name patterns may ever
 * produce a Rule C exclusion.** A remembered preference, an item vote or a model suggestion can
 * set `groceries` or `health` freely — those are cosmetic — but they can never set a category
 * that blocks enrollment. Anything trying to is discarded and the ladder continues.
 */

/** The categories that stop a bill entering the programme. */
const EXCLUDED: Category[] = [
  'excludedTelecom',
  'excludedElectricity',
  'excludedTransport',
  'excludedAirline',
];

export function isExcludedCategory(category: Category | null | undefined): boolean {
  return category !== null && category !== undefined && EXCLUDED.includes(category);
}

/** Only rung 2 may return an exclusion; every softer rung is filtered through this. */
const cosmeticOnly = (category: Category | null): Category | null =>
  isExcludedCategory(category) ? null : category;

export interface CategoriseInput {
  /** What the user typed, if they did. Beats everything. */
  typed?: Category | null;
  sellerName?: string | null;
  /** The seller's PAN — a stable key for remembering what this shop was called last time. */
  sellerPan?: string | null;
  items?: BillItem[];
  /** The model's own suggestion for the bill as a whole. */
  suggested?: Category | null;
  /**
   * Previously categorised bills, used as memory. Local records only; no request, no model.
   */
  history?: Array<{ sellerPan: string | null; category: Category | null }>;
}

export interface CategoryDecision {
  category: Category | null;
  /** Which rung decided it — shown to the user and used in tests. */
  source: 'typed' | 'merchant-rule' | 'remembered' | 'items' | 'model' | 'none';
}

/**
 * Which category do this bill's items point at, weighted by money?
 *
 * By amount, not by count. A receipt with one Rs 606 hair product and two Rs 100 snacks is a
 * shopping trip, not a food run — counting rows would call it food, which is the common case
 * on a real supermarket bill rather than an edge case.
 */
export function categoryFromItems(items: BillItem[]): Category | null {
  const totals = new Map<Category, number>();

  for (const item of items) {
    if (isAdjustment(item)) continue;
    const category = cosmeticOnly(item.category);
    if (!category || !Number.isFinite(item.amount) || item.amount <= 0) continue;
    totals.set(category, (totals.get(category) ?? 0) + item.amount);
  }

  let best: Category | null = null;
  let bestAmount = 0;
  for (const [category, amount] of totals) {
    if (amount > bestAmount) {
      best = category;
      bestAmount = amount;
    }
  }
  return best;
}

/**
 * What was this seller called last time?
 *
 * The PAN is the key rather than the name, because the name is OCR output and varies between
 * reads while the PAN is nine digits validated against a format. This rung does most of the
 * real work in practice and costs nothing: once someone categorises Bhat-Bhateni, every later
 * Bhat-Bhateni bill inherits it, and accuracy improves as the archive grows.
 */
export function rememberedCategory(
  pan: string | null | undefined,
  history: CategoriseInput['history'],
): Category | null {
  if (!pan || !history) return null;

  const counts = new Map<Category, number>();
  for (const row of history) {
    if (row.sellerPan !== pan) continue;
    const category = cosmeticOnly(row.category);
    if (!category) continue;
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }

  let best: Category | null = null;
  let bestCount = 0;
  for (const [category, count] of counts) {
    if (count > bestCount) {
      best = category;
      bestCount = count;
    }
  }
  return best;
}

export function categorise(input: CategoriseInput): CategoryDecision {
  // 1. The human. Never overwritten by a re-read, as with every other field.
  if (input.typed) return { category: input.typed, source: 'typed' };

  // 2. The only rung permitted to exclude a bill from the programme.
  const byMerchant = detectExcludedCategory(input.sellerName);
  if (byMerchant) return { category: byMerchant, source: 'merchant-rule' };

  // 3. This shop, last time.
  const remembered = rememberedCategory(input.sellerPan, input.history);
  if (remembered) return { category: remembered, source: 'remembered' };

  // 4. What the basket is mostly made of, by value.
  const byItems = categoryFromItems(input.items ?? []);
  if (byItems) return { category: byItems, source: 'items' };

  // 5. The model's read of the shop. A shop name is a much better signal than a product name
  //    truncated to eleven characters, so this is a seller-level guess by design.
  const suggested = cosmeticOnly(input.suggested ?? null);
  if (suggested) return { category: suggested, source: 'model' };

  // 6. Nothing vouched for a category. The dashboard already has a state for this.
  return { category: null, source: 'none' };
}

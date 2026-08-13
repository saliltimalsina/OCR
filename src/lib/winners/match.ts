'use client';

/**
 * Match held coupons against published winners.
 *
 * All of this runs on the device. The feed is a plain list of winning coupon
 * numbers; the coupons live in IndexedDB. Nothing about a user's holdings is ever
 * sent anywhere, which is both the privacy story and the reason there's no database
 * to run.
 */

import { db } from '@/lib/store/db';
import type { DrawRecord } from '@/lib/store/db';
import { bsToAd } from '@/lib/rules/bs-date';
import { toAscii } from '@/lib/rules/numerals';

const LAST_CHECKED_KEY = 'winners.lastChecked';

export interface WinnersFeed {
  fetchedAt: string;
  draws: Array<{
    id: string;
    category: string;
    fiscalYear: string | null;
    periodFrom: string | null;
    periodTo: string | null;
    publishedAtBs: string | null;
    claimByBs: string | null;
    winners: string[];
  }>;
  allWinners: string[];
}

export interface MatchResult {
  /** Coupons of the user's that appear in the feed. */
  hits: Array<{ couponNo: string; billId: string; drawId: string; claimBy: number | null }>;
  checkedAt: number;
  drawCount: number;
}

const BS_MONTHS = [
  'बैशाख', 'जेठ', 'असार', 'श्रावण', 'भाद्र', 'आश्विन',
  'कार्तिक', 'मंसिर', 'पुष', 'माघ', 'फाल्गुन', 'चैत्र',
];

/** Month aliases the portal uses interchangeably with the canonical names. */
const BS_ALIASES: Record<string, string> = {
  साउन: 'श्रावण', भदौ: 'भाद्र', असोज: 'आश्विन',
  पौष: 'पुष', फागुन: 'फाल्गुन', चैत: 'चैत्र',
};

/**
 * Turn a published BS string like `२०८३ भाद्र ६` into an epoch, so the claim
 * countdown can be computed in ordinary date arithmetic.
 */
export function bsStringToEpoch(value: string | null): number | null {
  if (!value) return null;

  const parts = toAscii(value).trim().split(/\s+/);
  if (parts.length < 3) return null;

  const year = Number(parts[0]);
  const monthName = BS_ALIASES[parts[1]] ?? parts[1];
  const month = BS_MONTHS.indexOf(monthName) + 1;
  const day = Number(parts[2]);

  if (!year || !month || !day) return null;

  try {
    return bsToAd({ year, month, day }).getTime();
  } catch {
    return null;
  }
}

export async function fetchWinners(): Promise<WinnersFeed> {
  const response = await fetch('/api/winners', { cache: 'no-store' });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(`winners feed unavailable: ${body.error ?? response.status}`);
  }
  return response.json();
}

/**
 * Fetch, store the draws, and mark any of the user's coupons that won.
 *
 * Draws are cached locally so the prize screen still works offline and so a broken
 * upstream shows the last known-good data instead of an empty list — which would read
 * as "you didn't win".
 */
export async function checkForWins(): Promise<MatchResult> {
  const feed = await fetchWinners();
  const database = await db();
  const now = Date.now();

  const winning = new Set(feed.allWinners);
  const coupons = await database.getAll('coupons');

  // Which draw each winning number belongs to, so a hit can carry its deadline.
  const drawByCoupon = new Map<string, WinnersFeed['draws'][number]>();
  for (const draw of feed.draws) {
    for (const couponNo of draw.winners) drawByCoupon.set(couponNo, draw);
  }

  const records: DrawRecord[] = feed.draws.map((draw) => ({
    id: draw.id,
    category: draw.category,
    publishedAt: bsStringToEpoch(draw.publishedAtBs) ?? now,
    claimBy: bsStringToEpoch(draw.claimByBs) ?? 0,
    fiscalYear: draw.fiscalYear ?? '',
    periodFrom: draw.periodFrom ?? '',
    periodTo: draw.periodTo ?? '',
    winners: draw.winners,
    fetchedAt: now,
  }));

  const hits: MatchResult['hits'] = [];

  const tx = database.transaction(['draws', 'coupons', 'bills', 'meta'], 'readwrite');

  for (const record of records) await tx.objectStore('draws').put(record);

  for (const coupon of coupons) {
    if (!winning.has(coupon.couponNo)) continue;

    const draw = drawByCoupon.get(coupon.couponNo);
    const claimBy = bsStringToEpoch(draw?.claimByBs ?? null);

    hits.push({
      couponNo: coupon.couponNo,
      billId: coupon.billId,
      drawId: draw?.id ?? 'unknown',
      claimBy,
    });

    await tx.objectStore('coupons').put({
      ...coupon,
      wonDrawId: draw?.id,
      claimBy: claimBy ?? undefined,
    });

    const bill = await tx.objectStore('bills').get(coupon.billId);
    if (bill && bill.status !== 'won') {
      await tx.objectStore('bills').put({ ...bill, status: 'won', updatedAt: now });
    }
  }

  await tx.objectStore('meta').put({ key: LAST_CHECKED_KEY, value: now });
  await tx.done;

  return { hits, checkedAt: now, drawCount: feed.draws.length };
}

export async function getLastChecked(): Promise<number | null> {
  const row = await (await db()).get('meta', LAST_CHECKED_KEY);
  return typeof row?.value === 'number' ? row.value : null;
}

export async function listDraws(): Promise<DrawRecord[]> {
  const all = await (await db()).getAllFromIndex('draws', 'byPublishedAt');
  return all.reverse();
}

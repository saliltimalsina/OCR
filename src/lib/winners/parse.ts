/**
 * Parse the public winners list.
 *
 * Design note: this is the whole backend. A cron job fetches the published list,
 * normalises it, and serves JSON; the client then matches locally against coupons in
 * IndexedDB. That means no accounts, no database, and the server never learns which
 * coupons a person holds or what they bought.
 *
 * The cost is fragility: this parses HTML, so a portal redesign breaks it. Therefore
 * it fails loudly, never silently returns an empty list as if that were an answer,
 * and the caller keeps the last known-good copy.
 *
 * ⚠️ The selectors below are deliberately structure-agnostic because the live markup
 * hasn't been captured yet. Before relying on this, save a real page to
 * `src/lib/winners/fixtures/` and tighten the parser against it.
 */

import { toAscii } from '@/lib/rules/numerals';

export const COUPON_DIGITS = 12;

export interface ParsedDraw {
  /** Stable id derived from the content, so re-fetching doesn't duplicate rows. */
  id: string;
  category: string;
  fiscalYear: string | null;
  /** BS strings exactly as published, e.g. "२०८३ श्रावण १". */
  periodFrom: string | null;
  periodTo: string | null;
  publishedAtBs: string | null;
  claimByBs: string | null;
  /** ASCII coupon numbers. */
  winners: string[];
}

export interface ParsedWinners {
  draws: ParsedDraw[];
  /** Every winning coupon across all draws, deduplicated. */
  allWinners: string[];
}

export class WinnersParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WinnersParseError';
  }
}

/** Strip tags and collapse whitespace, so text patterns survive markup changes. */
function toText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Pull 12-digit coupon numbers, in either script.
 *
 * The published list renders Devanagari while the generated coupon renders ASCII, so
 * both forms have to be accepted and both normalise to ASCII. Bounded on each side so
 * a 12-digit window inside a longer number is not mistaken for a coupon.
 */
export function extractCouponNumbers(source: string): string[] {
  const text = toAscii(source);
  const matches = text.match(new RegExp(`(?<![\\d])\\d{${COUPON_DIGITS}}(?![\\d])`, 'g')) ?? [];
  return [...new Set(matches)];
}

/** `२०८३-८४` or `2083-84`. */
function findFiscalYear(text: string): string | null {
  const match = toAscii(text).match(/\b(20\d{2})-(\d{2})\b/);
  return match ? `${match[1]}-${match[2]}` : null;
}

const BS_MONTH_NAMES =
  'बैशाख|जेठ|असार|श्रावण|साउन|भाद्र|भदौ|आश्विन|असोज|कार्तिक|मंसिर|पुष|पौष|माघ|फाल्गुन|फागुन|चैत्र|चैत';

/**
 * Find BS dates written the way the portal writes them: `२०८३ श्रावण २२`.
 *
 * The year has to accept Devanagari digits explicitly — `\d` matches ASCII only, so
 * a `२०\d{2}` pattern silently never fires on the very markup this parses.
 */
function findBsDates(source: string): string[] {
  const year = '(?:२०[०-९\\d]{2}|20[०-९\\d]{2})';
  const day = '[०-९\\d]{1,2}';
  const re = new RegExp(`(${year})\\s*(${BS_MONTH_NAMES})\\s*(${day})`, 'g');
  return [...source.matchAll(re)].map((m) => `${m[1]} ${m[2]} ${m[3]}`);
}

/** Category, as published. Bumper and daily are the two seen so far. */
function findCategory(text: string): string {
  if (/बम्पर|bumper/i.test(text)) return 'bumper';
  if (/दैनिक|daily/i.test(text)) return 'daily';
  if (/साप्ताहिक|weekly/i.test(text)) return 'weekly';
  return 'unknown';
}

/**
 * A content-derived id, so the same draw fetched twice is the same row. Deliberately
 * not a hash of the whole block — winner lists can be appended to.
 */
function draftId(category: string, fiscalYear: string | null, from: string | null): string {
  return [category, fiscalYear ?? 'fy', from ?? 'period']
    .join(':')
    .replace(/\s+/g, '-')
    .toLowerCase();
}

/**
 * Split the page into draw blocks.
 *
 * Falls back to treating the whole page as one block, which still yields a usable
 * winners list even when the block structure isn't recognised — matching only needs
 * the coupon numbers, so a degraded parse is better than none.
 */
function splitBlocks(text: string): string[] {
  const markers = [...text.matchAll(/(बम्पर पुरस्कार|दैनिक पुरस्कार|साप्ताहिक पुरस्कार)/g)];
  if (markers.length < 2) return [text];

  return markers.map((marker, index) => {
    const start = marker.index!;
    const end = index + 1 < markers.length ? markers[index + 1].index! : text.length;
    return text.slice(start, end);
  });
}

export function parseWinners(html: string): ParsedWinners {
  if (!html || html.length < 200) {
    throw new WinnersParseError('Response was too short to be the winners page');
  }

  const text = toText(html);
  const allWinners = extractCouponNumbers(text);

  if (allWinners.length === 0) {
    // Loud, not silent. An empty list is indistinguishable from "no one won", and
    // presenting a broken parse as "you didn't win" is the worst possible failure.
    throw new WinnersParseError(
      'No 12-digit coupon numbers found — the page structure has probably changed',
    );
  }

  const draws: ParsedDraw[] = splitBlocks(text).map((block) => {
    const category = findCategory(block);
    const fiscalYear = findFiscalYear(block);
    const dates = findBsDates(block);
    const winners = extractCouponNumbers(block);

    // Published order on the portal is: eligible period (from, to), publish date,
    // then the claim deadline.
    const [periodFrom = null, periodTo = null, publishedAtBs = null, claimByBs = null] = dates;

    return {
      id: draftId(category, fiscalYear, periodFrom),
      category,
      fiscalYear,
      periodFrom,
      periodTo,
      publishedAtBs,
      claimByBs,
      winners,
    };
  });

  return { draws, allWinners };
}

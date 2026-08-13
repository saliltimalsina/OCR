import { NextResponse } from 'next/server';
import { parseWinners, WinnersParseError } from '@/lib/winners/parse';

/**
 * The winners feed — the only server-side piece in the product.
 *
 * It fetches the public winners list, normalises it, and returns JSON. The client
 * then matches locally against coupons held in IndexedDB, which means the server
 * never learns which coupons a person holds or what they bought. No accounts, no
 * database, and it keeps working offline once the response is cached.
 *
 * Node runtime, not edge: this needs full Node APIs and a generous timeout, and edge
 * buys nothing here.
 */
export const runtime = 'nodejs';

/**
 * Results publish on the 1st and 16th, so an hour of staleness costs nothing and
 * spares the portal. `stale-while-revalidate` means a slow upstream never blocks a
 * user.
 */
const CACHE_CONTROL = 'public, s-maxage=3600, stale-while-revalidate=86400';

const SOURCE_URL = process.env.WINNERS_SOURCE_URL ?? 'https://prize.ird.gov.np/';
const FETCH_TIMEOUT_MS = 15_000;

export async function GET() {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    let html: string;
    try {
      // Be a polite client: identify ourselves and ask for the languages we parse.
      const response = await fetch(SOURCE_URL, {
        signal: controller.signal,
        headers: {
          'user-agent': 'BillApp/0.1 (+independent taxpayer-prize coupon tracker)',
          'accept': 'text/html',
          'accept-language': 'ne,en;q=0.8',
        },
        // Next's own cache, so repeated cron runs don't hammer the portal.
        next: { revalidate: 3600 },
      });

      if (!response.ok) {
        return NextResponse.json(
          { error: 'upstream', status: response.status },
          { status: 502 },
        );
      }
      html = await response.text();
    } finally {
      clearTimeout(timeout);
    }

    const parsed = parseWinners(html);

    return NextResponse.json(
      {
        fetchedAt: new Date().toISOString(),
        source: SOURCE_URL,
        drawCount: parsed.draws.length,
        winnerCount: parsed.allWinners.length,
        draws: parsed.draws,
        allWinners: parsed.allWinners,
      },
      { headers: { 'cache-control': CACHE_CONTROL } },
    );
  } catch (cause) {
    // A parse failure is a real outage, not an empty result. Say so with a status the
    // client can distinguish, so it keeps showing its last known-good data rather
    // than telling someone they didn't win.
    if (cause instanceof WinnersParseError) {
      return NextResponse.json({ error: 'parse', detail: cause.message }, { status: 502 });
    }
    const aborted = cause instanceof Error && cause.name === 'AbortError';
    return NextResponse.json(
      { error: aborted ? 'timeout' : 'unknown' },
      { status: aborted ? 504 : 500 },
    );
  }
}

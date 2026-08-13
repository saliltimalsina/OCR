'use client';

import { useEffect, useRef } from 'react';
import { checkForWins, getLastChecked } from './match';
import { listCoupons } from '@/lib/store/bills';

/** Don't re-check more than this often. Draws publish on the 1st and 16th. */
const MIN_INTERVAL_MS = 12 * 60 * 60 * 1000;

/**
 * Check for wins whenever the app is opened.
 *
 * This is the half of the product that runs on its own. Enrollment is a one-minute
 * task the user initiates; *noticing a win before the 15-day claim window closes* is
 * a job nobody is going to do by hand against a government list twice a month.
 *
 * It runs silently — no spinner, no toast. Either a coupon matched, in which case the
 * prize screen turns into an alarm, or nothing changed and there is nothing to say.
 * Failures are swallowed on purpose: a broken feed must never surface as "you didn't
 * win", and `/prizes` has an explicit button plus a last-checked timestamp for anyone
 * who wants to force it.
 */
export function useAutoCheckForWins(): void {
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;

    let cancelled = false;

    (async () => {
      try {
        // Nothing to check against until at least one coupon is held.
        const coupons = await listCoupons();
        if (cancelled || coupons.length === 0) return;

        const last = await getLastChecked();
        if (cancelled) return;
        if (last !== null && Date.now() - last < MIN_INTERVAL_MS) return;

        await checkForWins();
      } catch {
        // Offline, or the feed is down. The prize screen keeps its last known-good
        // data and offers a manual retry.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);
}

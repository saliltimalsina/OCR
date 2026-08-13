'use client';

/**
 * Client side of Ask Bill.
 *
 * Mirrors `lib/ocr/assist.ts` deliberately: same availability probe, same failure kinds, same
 * "name the failure so the UI can say something the user can act on" contract. A rate limit is
 * not a broken feature and must not read like one.
 */

import { buildLedger, type Ledger } from './ledger';
import type { BillRecord, CouponRecord } from '@/lib/store/db';
import type { Locale } from '@/lib/i18n/dict';

export type AskError = 'not-configured' | 'rate-limited' | 'failed' | 'too-large';

export class AskFailure extends Error {
  constructor(
    readonly kind: AskError,
    message?: string,
    /** Seconds until the quota window reopens, when the server knows. */
    readonly retryAfter?: number,
  ) {
    super(message ?? kind);
    this.name = 'AskFailure';
  }
}

export interface AskAnswer {
  /** `other` means the question was outside the ledger; the panel prints its own line. */
  scope: 'ledger' | 'other';
  answer: string;
  /**
   * Figures in the answer that appear nowhere in the ledger.
   *
   * Surfaced rather than swallowed. A number with nothing behind it is exactly what this app
   * spends its extraction pipeline defending against, and quietly printing one here would
   * undo that everywhere it matters.
   */
  unverified: number[];
  model: string;
}

/** Cheap check, cached: is the feature switched on at all? One request per page load. */
let availability: Promise<boolean> | null = null;

export function isAskAvailable(): Promise<boolean> {
  availability ??= fetch('/api/ask')
    .then((response) => (response.ok ? response.json() : { configured: false }))
    .then((body: { configured?: boolean }) => body.configured === true)
    .catch(() => false);
  return availability;
}

export async function askBill(
  question: string,
  bills: BillRecord[],
  coupons: CouponRecord[],
  locale: Locale,
): Promise<AskAnswer> {
  const ledger: Ledger = buildLedger(bills, coupons);

  const response = await fetch('/api/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question, ledger, locale }),
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
      retryAfter?: number;
    };
    if (response.status === 501) throw new AskFailure('not-configured');
    if (response.status === 429) throw new AskFailure('rate-limited', body.error, body.retryAfter);
    if (response.status === 413) throw new AskFailure('too-large');
    throw new AskFailure('failed', body.error);
  }

  return (await response.json()) as AskAnswer;
}

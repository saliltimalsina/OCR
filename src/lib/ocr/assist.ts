'use client';

/**
 * Ask the server's vision model to read the bill. This is the primary reader.
 *
 * The result is deliberately funnelled through the *same* validation as a local read: the
 * PAN must still be nine digits, the date must still resolve through the BS lookup table
 * rather than the model's arithmetic, and the 13% relation still has to hold. A vision
 * model's characteristic failure is a confident, plausible, wrong number, so nothing here is
 * trusted more than Tesseract output just for having come from a bigger model — it is
 * trusted more because the server made it quote the line it read.
 */

import { prepareImage, OCR_MAX_EDGE } from '@/lib/image/prepare';
import { parseAmount, toAscii } from '@/lib/rules/numerals';
import { normalisePan } from '@/lib/rules/pan';
import { bsToAd } from '@/lib/rules/bs-date';
import { usableItems } from '@/lib/rules/items';
import type { BillFields, BillItem, Category } from '@/lib/rules/types';

/** Cosmetic categories only. Rule C exclusions are decided from the shop name, by rule. */
const COSMETIC: Category[] = ['groceries', 'food', 'shopping', 'health', 'household', 'other'];

function cleanCategory(raw: string | null | undefined): Category | null {
  return COSMETIC.includes(raw as Category) ? (raw as Category) : null;
}

/**
 * Turn the model's rows into item records.
 *
 * Structural only — no judgement about whether a row belongs on the bill, which is
 * `usableItems`' job. A row without a usable amount is dropped here because it cannot take part
 * in the arithmetic proof and so has no way of being verified.
 */
function cleanItems(raw: RawFields['items']): BillItem[] {
  return (raw ?? [])
    .map((row) => ({
      name: (row.name ?? '').trim(),
      guessedName: row.guessedName?.trim() || null,
      qty: typeof row.qty === 'number' && Number.isFinite(row.qty) ? row.qty : null,
      rate: typeof row.rate === 'number' && Number.isFinite(row.rate) ? row.rate : null,
      amount: typeof row.amount === 'number' && Number.isFinite(row.amount) ? row.amount : 0,
      category: cleanCategory(row.category),
    }))
    // A named row with a blank amount column is kept — see `usableItems`.
    .filter((item) => item.name.length > 0);
}

export type AssistError = 'not-configured' | 'rate-limited' | 'failed' | 'too-large';

export interface AssistResult {
  fields: BillFields;
  model: string;
  /**
   * Which fields a second independent read confirmed.
   *
   * This is what turns a model reading into evidence. The same photo gave a PAN of
   * `...084` on some runs and `...034` on others; one read cannot tell you that happened.
   */
  agreed: Partial<Record<keyof BillFields, boolean>>;
  reads: number;
  /** The model's own report that the values are in pen. */
  handwritten: boolean;
  /**
   * Fields the server threw out because the model could not quote a line containing them.
   *
   * Worth surfacing rather than swallowing: an empty box the user cannot account for reads
   * as "the scan did nothing", where "this one didn't check out, please type it" does not.
   */
  discarded: string[];
  /** The item table, structurally cleaned. Empty when the bill printed none. */
  items: BillItem[];
  /** The model's seller-level category guess. Never an exclusion — the rules decide those. */
  suggestedCategory: Category | null;
}

interface RawFields {
  sellerPan: string | null;
  billNo: string | null;
  billDate: string | null;
  total: number | null;
  taxable: number | null;
  vat: number | null;
  sellerName: string | null;
  isVatInvoice: boolean;
  handwritten?: boolean;
  category?: string | null;
  items?: Array<{
    name?: string;
    guessedName?: string | null;
    qty?: number | null;
    rate?: number | null;
    amount?: number | null;
    category?: string | null;
  }>;
}

export class AssistFailure extends Error {
  constructor(
    readonly kind: AssistError,
    message?: string,
    /** Seconds until the quota window reopens, when the server knows. */
    readonly retryAfter?: number,
  ) {
    super(message ?? kind);
    this.name = 'AssistFailure';
  }
}

/**
 * Resolve a printed date string to AD.
 *
 * Years 2070-2099 are Bikram Sambat, 1990-2035 are AD; the ranges don't overlap in
 * practice. The model is told to copy the date verbatim rather than convert it, because
 * BS↔AD conversion needs a lookup table and a model will get it subtly wrong.
 */
function resolveDate(raw: string | null): Date | null {
  if (!raw) return null;

  const match = toAscii(raw).match(
    /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})|(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/,
  );
  if (!match) return null;

  const [year, month, day] = match[1]
    ? [Number(match[1]), Number(match[2]), Number(match[3])]
    : [Number(match[6]), Number(match[5]), Number(match[4])];

  if (month < 1 || month > 12 || day < 1 || day > 32) return null;

  if (year >= 2070 && year <= 2099) {
    try {
      return bsToAd({ year, month, day });
    } catch {
      return null;
    }
  }
  if (year >= 1990 && year <= 2035) return new Date(year, month - 1, day);
  return null;
}

/** Keep only a PAN that is actually nine digits — a wrong one is worse than none. */
function cleanPan(raw: string | null): string | null {
  if (!raw) return null;
  const digits = normalisePan(raw);
  return digits.length === 9 ? digits : null;
}

function cleanAmount(value: number | null): number | null {
  if (value === null || !Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100) / 100;
}

/** Cheap check: is the server able to read at all? Cached, so it costs one request. */
let availability: Promise<boolean> | null = null;

export function isAssistAvailable(): Promise<boolean> {
  availability ??= fetch('/api/extract')
    .then((r) => (r.ok ? r.json() : { configured: false }))
    .then((body: { configured?: boolean }) => body.configured === true)
    .catch(() => false);
  return availability;
}

export async function assistedRead(image: Blob): Promise<AssistResult> {
  // Send the same enhanced, upright-sized copy the local reader uses, not the original.
  // Smaller upload, and consistent input between the two paths.
  const prepared = await prepareImage(image, { maxEdge: OCR_MAX_EDGE, enhance: false });

  const form = new FormData();
  form.append('image', prepared.blob, 'bill.jpg');

  const response = await fetch('/api/extract', { method: 'POST', body: form });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
      retryAfter?: number;
    };
    if (response.status === 501) throw new AssistFailure('not-configured');
    if (response.status === 429) {
      throw new AssistFailure('rate-limited', body.error, body.retryAfter);
    }
    if (response.status === 413) throw new AssistFailure('too-large');
    throw new AssistFailure('failed', body.error);
  }

  const { fields, model, agreed, reads, discarded } = (await response.json()) as {
    fields: RawFields;
    model: string;
    agreed: Record<string, boolean>;
    reads: number;
    discarded?: string[];
  };

  return {
    model,
    reads,
    handwritten: fields.handwritten === true,
    discarded: discarded ?? [],
    items: usableItems(cleanItems(fields.items), cleanAmount(fields.total)),
    suggestedCategory: cleanCategory(fields.category),
    // Mapped onto our field names — the API speaks the model's schema, the app speaks its
    // own, and the boundary is a good place to keep them apart.
    agreed: {
      sellerPan: agreed.sellerPan,
      billNo: agreed.billNo,
      billDateAd: agreed.billDate,
      total: agreed.total,
      taxable: agreed.taxable,
      vat: agreed.vat,
      sellerName: agreed.sellerName,
    },
    fields: {
      sellerPan: cleanPan(fields.sellerPan),
      billNo: fields.billNo?.trim() || null,
      billDateAd: resolveDate(fields.billDate),
      total: cleanAmount(fields.total) ?? parseAmount(String(fields.total ?? '')),
      taxable: cleanAmount(fields.taxable),
      vat: cleanAmount(fields.vat),
      sellerName: fields.sellerName?.trim() || null,
    },
  };
}

/**
 * Bill and coupon operations.
 *
 * One rule shapes this whole file: **the photo is saved before anything is read.**
 * A crash, a timeout or a bad OCR pass must never lose a bill. Extraction is a
 * background job over an already-persisted record.
 */

import { assess } from '@/lib/rules';
import { proveTotal } from '@/lib/rules/vat';
import { fingerprint } from '@/lib/rules/fingerprint';
import { isInProgramme } from '@/lib/rules/eligibility';
import { categorise } from '@/lib/rules/categorise';
import { proveFromItems } from '@/lib/rules/items';
import { toAscii } from '@/lib/rules/numerals';
import type {
  BillContext, BillFields, BillItem, Category, FieldName, FieldTrust, PaymentMethod, TrustMap,
} from '@/lib/rules/types';
import { TRACKED_FIELDS } from '@/lib/rules/types';
import {
  db, newId,
  type BillRecord, type BillStatus, type CorrectionRecord, type CouponRecord,
  type ImageRecord,
} from './db';
import type { FieldBoxes } from '@/lib/rules/extract';

/** Notify subscribed hooks that something changed. */
const listeners = new Set<() => void>();

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed() {
  for (const listener of listeners) listener();
}

// ---------------------------------------------------------------- create

export interface CaptureInput {
  paymentMethod: PaymentMethod;
  blob: Blob;
  width: number;
  height: number;
}

/**
 * Persist a capture immediately, before any reading happens. Returns the bill id so
 * the UI can navigate straight to the review screen and let extraction catch up.
 */
export async function createBillFromCapture(input: CaptureInput): Promise<string> {
  const database = await db();
  const now = Date.now();
  const billId = newId();
  const imageId = newId();

  const image: ImageRecord = {
    id: imageId,
    billId,
    blob: input.blob,
    width: input.width,
    height: input.height,
    createdAt: now,
  };

  const bill: BillRecord = {
    id: billId,
    createdAt: now,
    updatedAt: now,
    status: 'captured',
    paymentMethod: input.paymentMethod,
    purpose: 'personal',
    recipient: 'individual',
    billNo: null,
    sellerPan: null,
    billDateAd: null,
    total: null,
    taxable: null,
    vat: null,
    sellerName: null,
    category: null,
    items: [], itemsSum: null, itemsProved: false, categoryTyped: false,
    boxes: {},
    needsReview: [],
    band: 'red',
    trust: {},
    source: 'manual',
    fingerprint: null,
    imageId,
  };

  const tx = database.transaction(['bills', 'images'], 'readwrite');
  await Promise.all([
    tx.objectStore('bills').put(bill),
    tx.objectStore('images').put(image),
    tx.done,
  ]);

  changed();
  return billId;
}

/** A bill entered by hand, with no photo. A first-class path, not a fallback. */
export async function createBlankBill(paymentMethod: PaymentMethod): Promise<string> {
  const database = await db();
  const now = Date.now();
  const bill: BillRecord = {
    id: newId(),
    createdAt: now,
    updatedAt: now,
    status: 'captured',
    paymentMethod,
    purpose: 'personal',
    recipient: 'individual',
    billNo: null, sellerPan: null, billDateAd: null, total: null,
    taxable: null, vat: null, sellerName: null, category: null,
    items: [], itemsSum: null, itemsProved: false, categoryTyped: false,
    boxes: {}, needsReview: [], band: 'red', trust: {}, source: 'manual',
    fingerprint: null, imageId: null,
  };
  await database.put('bills', bill);
  changed();
  return bill.id;
}

// ---------------------------------------------------------------- read

export async function getBill(id: string): Promise<BillRecord | undefined> {
  return (await db()).get('bills', id);
}

export async function listBills(): Promise<BillRecord[]> {
  const all = await (await db()).getAllFromIndex('bills', 'byCreatedAt');
  return all.reverse(); // newest first
}

export async function getImage(billId: string): Promise<ImageRecord | undefined> {
  const matches = await (await db()).getAllFromIndex('images', 'byBillId', billId);
  return matches[0];
}

export async function listCoupons(): Promise<CouponRecord[]> {
  return (await db()).getAll('coupons');
}

export async function getCouponForBill(billId: string): Promise<CouponRecord | undefined> {
  const matches = await (await db()).getAllFromIndex('coupons', 'byBillId', billId);
  return matches[0];
}

// ---------------------------------------------------------------- update

function toFields(bill: BillRecord): BillFields {
  return {
    billNo: bill.billNo,
    sellerPan: bill.sellerPan,
    billDateAd: bill.billDateAd === null ? null : new Date(bill.billDateAd),
    total: bill.total,
    taxable: bill.taxable,
    vat: bill.vat,
    sellerName: bill.sellerName,
  };
}

function toContext(bill: BillRecord): BillContext {
  return {
    paymentMethod: bill.paymentMethod,
    purpose: bill.purpose,
    recipient: bill.recipient,
    category: bill.category ?? undefined,
  };
}

/**
 * Re-derive status, band and fingerprint from the current field values.
 *
 * Deliberately centralised: status is never set by hand at a call site, so the
 * `ineligible` / `needsReview` distinction can't drift between screens.
 */
async function reconcile(bill: BillRecord): Promise<BillRecord> {
  const fields = toFields(bill);
  const { band, eligibility, needsReview, proof } = assess(fields, toContext(bill));

  const complete =
    bill.billNo !== null &&
    bill.sellerPan !== null &&
    bill.billDateAd !== null &&
    proof.total !== null;

  // Order reflects what the user most needs to know. A held coupon outranks
  // everything; then whether the bill is in the programme at all; then whether we
  // still need fields from them.
  let status: BillStatus;
  if (await hasCoupon(bill.id)) status = 'enrolled';
  else if (!isInProgramme(eligibility)) status = 'ineligible';
  else if (!complete) status = 'needsReview';
  else if (bill.paymentMethod === 'electronic') status = 'autoEnrolled';
  else status = 'eligible';

  // Never persist an amount that was derived from a single value.
  //
  // `proveTotal` fills in taxable and VAT from a lone total as a convenience. Writing
  // those back turns the 13% check into a circular argument: on the next read all
  // three values exist and satisfy the ratio *by construction*, so the UI reports
  // "the total is right" about a number nothing ever confirmed. A garbage OCR total of
  // 8 was passing this way.
  //
  // Two or more independently-read amounts is what makes the relation evidence, so
  // only then is the completed triple worth keeping.
  const derivedFromOne = proof.from.length < 2;

  /*
    The item arithmetic, recomputed from what is stored rather than trusted from the reader.
    Kept even when it fails: the gap is shown to the user, because a shortfall almost always
    means a line was missed while reading and that is a question they can answer by looking at
    the paper. A silently dropped mismatch teaches nothing.
  */
  const itemsProof = proveFromItems(bill.items ?? [], proof.total);

  return {
    ...bill,
    total: proof.total,
    taxable: derivedFromOne ? null : proof.taxable,
    vat: derivedFromOne ? null : proof.vat,
    itemsSum: itemsProof?.sum ?? null,
    itemsProved: itemsProof?.proved ?? false,
    band,
    needsReview: needsReview as string[],
    status,
    fingerprint: complete
      ? await fingerprint({
          sellerPan: bill.sellerPan!,
          billNo: bill.billNo!,
          billDateAd: new Date(bill.billDateAd!),
          total: proof.total!,
        })
      : null,
    updatedAt: Date.now(),
  };
}

/**
 * Decide how much each field is worth.
 *
 * The hierarchy, strongest first:
 *
 *   `typed`     the human entered it — nothing outranks that
 *   `verified`  the 13% relation proved it, or two independent reads agreed
 *   `read`      one source, validated, unconfirmed
 *   `guessed`   nothing vouched for it (so extraction should have left it empty)
 *
 * Only the first two may reach the portal without the user checking them, which is the
 * whole reason this exists rather than a single band for the bill.
 */
function trustFrom(
  merged: BillRecord,
  existing: BillRecord,
  source: 'ocr' | 'vlm',
  agreed: Partial<Record<FieldName, boolean>> = {},
): TrustMap {
  const proof = proveTotal(merged);
  const trust: TrustMap = {};

  for (const field of TRACKED_FIELDS) {
    // Human edits survive everything.
    if (existing.trust[field]?.level === 'typed') {
      trust[field] = existing.trust[field];
      continue;
    }

    if (merged[field] === null) continue;

    // The 13% relation is the strongest verifier we have, and it speaks only to the total.
    if (field === 'total' && proof.proved) {
      trust.total = { level: 'verified', basis: 'vat-relation', source };
      continue;
    }

    /*
      Failing that, the items adding up.
      Equally strong arithmetic and it covers the bills the VAT check cannot: an abbreviated tax
      invoice prints no taxable or VAT line, so `proveTotal` has nothing to work with, while the
      item table sums to the total exactly.
    */
    if (field === 'total' && proveFromItems(merged.items ?? [], merged.total)?.proved) {
      trust.total = { level: 'verified', basis: 'items-sum', source };
      continue;
    }

    const entry: FieldTrust = agreed[field]
      ? { level: 'verified', basis: 'agreement', source }
      : { level: 'read', basis: 'single', source };
    trust[field] = entry;
  }

  return trust;
}

async function hasCoupon(billId: string): Promise<boolean> {
  const matches = await (await db()).getAllFromIndex('coupons', 'byBillId', billId);
  return matches.length > 0;
}

export type EditableFields = Partial<{
  billNo: string | null;
  sellerPan: string | null;
  billDateAd: number | null;
  total: number | null;
  taxable: number | null;
  vat: number | null;
  sellerName: string | null;
  category: Category | null;
  purpose: BillRecord['purpose'];
  recipient: BillRecord['recipient'];
  paymentMethod: PaymentMethod;
}>;

/**
 * Apply user edits, log them as corrections, and reconcile.
 *
 * The correction log is why this goes through one function: every edit is training
 * data, and a screen that writes straight to the store loses it.
 */
export async function updateBill(
  id: string,
  patch: EditableFields,
  options: { logCorrections?: boolean } = {},
): Promise<BillRecord | undefined> {
  const database = await db();
  const existing = await database.get('bills', id);
  if (!existing) return undefined;

  const merged: BillRecord = { ...existing, ...patch };

  /*
    A merchant name can decide eligibility on its own — rule (c) excludes whole categories, and
    the name is usually the only signal there is. Routed through the ladder rather than calling
    the pattern matcher directly, so a category the user chose is not silently replaced by a
    name edit, and so an exclusion can still only come from the deterministic rung.
  */
  if (patch.sellerName !== undefined && patch.category === undefined) {
    merged.category = categorise({
      typed: existing.categoryTyped ? existing.category : undefined,
      sellerName: patch.sellerName,
      sellerPan: merged.sellerPan,
      items: merged.items,
    }).category ?? existing.category;
  }

  // The user picking a category is what teaches the per-PAN memory, so record that they did.
  if (patch.category !== undefined) merged.categoryTyped = true;

  // Anything the user actually changed is now theirs.
  const trust: TrustMap = { ...existing.trust };
  for (const field of TRACKED_FIELDS) {
    if (field in patch && merged[field] !== existing[field]) {
      trust[field] = { level: 'typed', basis: 'human', source: 'manual' };
    }
  }
  merged.trust = trust;

  const reconciled = await reconcile(merged);

  const corrections: CorrectionRecord[] = [];
  if (options.logCorrections !== false) {
    for (const key of Object.keys(patch) as Array<keyof EditableFields>) {
      const before = existing[key as keyof BillRecord];
      const after = merged[key as keyof BillRecord];
      if (before === after) continue;
      corrections.push({
        id: newId(),
        billId: id,
        field: key,
        extracted: before === null || before === undefined ? null : String(before),
        corrected: after === null || after === undefined ? null : String(after),
        sellerPan: reconciled.sellerPan,
        source: existing.source,
        createdAt: Date.now(),
      });
    }
  }

  const tx = database.transaction(['bills', 'corrections'], 'readwrite');
  await tx.objectStore('bills').put(reconciled);
  for (const correction of corrections) {
    await tx.objectStore('corrections').put(correction);
  }
  await tx.done;

  changed();
  return reconciled;
}

/**
 * Store what extraction found. Not logged as corrections — the machine reading a bill for
 * the first time isn't a correction of anything.
 *
 * `overwrite` matters. Filling blanks is right for the first automatic pass, but when
 * someone explicitly asks for a re-read they are saying the current values are *wrong*.
 * Keeping them would silently discard the better answer — a server read filled in a
 * correct PAN while leaving a garbage total of 42 in place, which is worse than either
 * result on its own. Every replaced value is still recoverable from the corrections log.
 */
export async function applyExtraction(
  id: string,
  fields: BillFields,
  boxes: FieldBoxes,
  source: 'ocr' | 'vlm',
  options: {
    overwrite?: boolean;
    /** Which fields a second independent read confirmed. Drives `verified`. */
    agreed?: Partial<Record<FieldName, boolean>>;
    /** Rows of the item table, when the reader found one. */
    items?: BillItem[];
    /** The model's seller-level guess. Filtered through the ladder, never applied directly. */
    suggestedCategory?: Category | null;
  } = {},
): Promise<BillRecord | undefined> {
  const database = await db();
  const existing = await database.get('bills', id);
  if (!existing) return undefined;

  /**
   * A value the human typed is never overwritten by a re-read.
   *
   * Without this, pressing "read it again" silently discarded corrections the user had
   * just made by hand — which is the opposite of what they asked for.
   */
  const isTyped = (field: FieldName) => existing.trust[field]?.level === 'typed';

  const pick = <T>(field: FieldName, fresh: T | null | undefined, current: T | null): T | null => {
    if (isTyped(field)) return current;
    return options.overwrite ? (fresh ?? current) : (current ?? fresh ?? null);
  };

  const merged: BillRecord = {
    ...existing,
    billNo: pick('billNo', fields.billNo, existing.billNo),
    sellerPan: pick('sellerPan', fields.sellerPan, existing.sellerPan),
    billDateAd: pick('billDateAd', fields.billDateAd?.getTime(), existing.billDateAd),
    total: pick('total', fields.total, existing.total),
    // Not tracked fields: they exist only to feed the 13% relation.
    taxable: options.overwrite ? fields.taxable ?? existing.taxable : existing.taxable ?? fields.taxable ?? null,
    vat: options.overwrite ? fields.vat ?? existing.vat : existing.vat ?? fields.vat ?? null,
    // Untracked: display only, and never submitted.
    sellerName: options.overwrite
      ? fields.sellerName ?? existing.sellerName
      : existing.sellerName ?? fields.sellerName ?? null,
    boxes: options.overwrite ? { ...existing.boxes, ...boxes } : { ...boxes, ...existing.boxes },
    /*
      Items are replaced wholesale rather than merged.
      A table is one reading of one photograph: half of an old table beside half of a new one
      would be a basket that was never on any bill, and it would break the arithmetic proof
      that makes items worth reading at all. An empty new table leaves the old one alone.
    */
    items: options.items?.length ? options.items : existing.items ?? [],
    source,
  };

  merged.trust = trustFrom(merged, existing, source, options.agreed);

  /*
    The category ladder, with the whole local archive as memory.
    Reading every bill is affordable — they are local records numbering in the hundreds at most
    — and it is what lets rung 3 work: once this shop has been categorised by hand, every later
    bill from the same PAN inherits it with no model call.
  */
  const history = (await database.getAll('bills')).map((row) => ({
    sellerPan: row.sellerPan,
    category: row.trust ? (row.category ?? null) : null,
  }));

  merged.category = categorise({
    typed: existing.categoryTyped ? existing.category : undefined,
    sellerName: merged.sellerName,
    sellerPan: merged.sellerPan,
    items: merged.items,
    suggested: options.suggestedCategory ?? null,
    history,
  }).category;

  const reconciled = await reconcile(merged);
  await database.put('bills', reconciled);
  changed();
  return reconciled;
}

/**
 * Replace a bill's photo — used when a rotated read beat the original, or when the
 * user rotates by hand. The upright image is what the crop previews are measured
 * against, so it has to be the one that gets stored.
 */
export async function replaceImage(
  billId: string,
  image: { blob: Blob; width: number; height: number },
): Promise<void> {
  const database = await db();
  const existing = await database.getAllFromIndex('images', 'byBillId', billId);
  const record: ImageRecord = {
    id: existing[0]?.id ?? newId(),
    billId,
    blob: image.blob,
    width: image.width,
    height: image.height,
    createdAt: existing[0]?.createdAt ?? Date.now(),
  };
  await database.put('images', record);
  changed();
}

export async function deleteBill(id: string): Promise<void> {
  const database = await db();
  const [images, coupons, corrections] = await Promise.all([
    database.getAllFromIndex('images', 'byBillId', id),
    database.getAllFromIndex('coupons', 'byBillId', id),
    database.getAllFromIndex('corrections', 'byBillId', id),
  ]);

  const tx = database.transaction(['bills', 'images', 'coupons', 'corrections'], 'readwrite');
  await tx.objectStore('bills').delete(id);
  for (const image of images) await tx.objectStore('images').delete(image.id);
  for (const coupon of coupons) await tx.objectStore('coupons').delete(coupon.id);
  for (const c of corrections) await tx.objectStore('corrections').delete(c.id);
  await tx.done;

  changed();
}

// ---------------------------------------------------------------- duplicates

/**
 * Find an existing bill with the same identity.
 *
 * Matters more than convenience: the portal treats duplicate enrollment as a rule
 * violation with stated legal consequences, so catching it here protects the user.
 */
export async function findDuplicate(
  id: string,
  fields: { sellerPan: string; billNo: string; billDateAd: Date; total: number },
): Promise<BillRecord | undefined> {
  const print = await fingerprint(fields);
  const matches = await (await db()).getAllFromIndex('bills', 'byFingerprint', print);
  return matches.find((bill) => bill.id !== id);
}

// ---------------------------------------------------------------- coupons

export const COUPON_LENGTH = 12;

/** Accepts Devanagari or ASCII; stores ASCII. */
export function normaliseCouponNo(raw: string): string {
  return toAscii(raw).replace(/\D/g, '');
}

export function isValidCouponNo(raw: string): boolean {
  return normaliseCouponNo(raw).length === COUPON_LENGTH;
}

export async function saveCoupon(
  billId: string,
  rawCouponNo: string,
  fiscalYear: string | null,
): Promise<CouponRecord> {
  const database = await db();
  const couponNo = normaliseCouponNo(rawCouponNo);

  const existing = await database.getAllFromIndex('coupons', 'byBillId', billId);
  const record: CouponRecord = {
    id: existing[0]?.id ?? newId(),
    billId,
    couponNo,
    fiscalYear,
    createdAt: existing[0]?.createdAt ?? Date.now(),
  };

  await database.put('coupons', record);

  const bill = await database.get('bills', billId);
  if (bill) await database.put('bills', { ...bill, status: 'enrolled', updatedAt: Date.now() });

  changed();
  return record;
}

// ---------------------------------------------------------------- export & wipe

/** Everything the user owns, as JSON. Images are excluded — they'd bloat it hugely. */
export async function exportAll(): Promise<string> {
  const database = await db();
  const [bills, coupons, corrections, profile, draws] = await Promise.all([
    database.getAll('bills'),
    database.getAll('coupons'),
    database.getAll('corrections'),
    database.getAll('profile'),
    database.getAll('draws'),
  ]);
  return JSON.stringify(
    { exportedAt: new Date().toISOString(), bills, coupons, corrections, profile, draws },
    null,
    2,
  );
}

export async function wipeAll(): Promise<void> {
  const database = await db();
  const tx = database.transaction(
    ['bills', 'images', 'coupons', 'corrections', 'profile', 'draws', 'meta'],
    'readwrite',
  );
  await Promise.all([
    tx.objectStore('bills').clear(),
    tx.objectStore('images').clear(),
    tx.objectStore('coupons').clear(),
    tx.objectStore('corrections').clear(),
    tx.objectStore('profile').clear(),
    tx.objectStore('draws').clear(),
    tx.objectStore('meta').clear(),
    tx.done,
  ]);
  changed();
}

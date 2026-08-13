/**
 * Local database.
 *
 * Everything lives in IndexedDB. There is no server, no account and no sync — the
 * product is useful without any of them, and it means a person's complete purchase
 * history never leaves their device.
 *
 * The trade-off is real and must be stated in the UI: browser storage is evictable
 * and does not follow the user to another device. Keep the paper bill until the
 * claim window closes.
 */

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  BBox, BillItem, Category, ConfidenceBand, PaymentMethod, Purpose, Recipient, TrustMap,
} from '@/lib/rules/types';

export const DB_NAME = 'bill';
export const DB_VERSION = 3;

/** Where a bill is in its lifecycle. */
export type BillStatus =
  /** Photo saved, not yet read. */
  | 'captured'
  /** Read, but fields need confirming. */
  | 'needsReview'
  /** Confirmed and eligible — ready to enroll on the portal. */
  | 'eligible'
  /**
   * Paid by QR or card, so the bank or wallet already enrolled it. In the
   * programme, but its coupon lives in that app — paste it here to keep one list.
   */
  | 'autoEnrolled'
  /**
   * Outside the programme by its own rules — electricity, telecom, transport, air
   * tickets, business purchases. Kept for the user's records, which is a first-class
   * purpose rather than a consolation.
   */
  | 'ineligible'
  /** Enrolled, coupon captured. */
  | 'enrolled'
  /** A held coupon matched a published winner. */
  | 'won';

export interface BillRecord {
  id: string;
  createdAt: number;
  updatedAt: number;
  status: BillStatus;

  /** Required before anything else — decides whether manual enrollment is legal. */
  paymentMethod: PaymentMethod;
  purpose: Purpose;
  recipient: Recipient;

  // The four fields the portal's form asks for.
  billNo: string | null;
  sellerPan: string | null;
  /** Stored as an epoch so it survives structured cloning cleanly. */
  billDateAd: number | null;
  total: number | null;

  // Supporting evidence. Not submitted; used to prove the total.
  taxable: number | null;
  vat: number | null;
  sellerName: string | null;
  category: Category | null;
  /**
   * What was bought, when the bill prints an item table.
   *
   * An empty array is a normal outcome — utility bills, QR summaries and most handwritten
   * slips have no table at all — and must never be presented as a failure.
   */
  items: BillItem[];
  /** Sum of the item amounts, or null when there are none. */
  itemsSum: number | null;
  /** True when the items add up to the printed total. Drives `items-sum` trust. */
  itemsProved: boolean;
  /**
   * The user chose this category by hand.
   *
   * `trust` only covers the four fields that go to the portal, so category needs its own flag —
   * and it needs one for the same reason those fields do: a re-read must never discard a human
   * correction. It is also what teaches the per-PAN memory, so it has to be distinguishable
   * from a category the app guessed.
   */
  categoryTyped: boolean;

  /** Where each field was read from, for the crop-beside-field UI. */
  boxes: Partial<Record<'billNo' | 'sellerPan' | 'billDateAd' | 'total', BBox>>;
  /** Which fields still want a human look. */
  needsReview: string[];
  band: ConfidenceBand;
  /**
   * Per-field trust. The granularity that matters, because a user fixes fields, not bills.
   * Also what stops a re-read from overwriting a value the human typed.
   */
  trust: TrustMap;
  /** How the values got here. Kept for the corrections log; `trust` is per-field. */
  source: 'manual' | 'ocr' | 'vlm';

  /** sha256(pan|billNo|date|total) — set once the four fields are known. */
  fingerprint: string | null;
  /** Key into the `images` store. */
  imageId: string | null;
}

export interface CouponRecord {
  id: string;
  billId: string;
  /** Always ASCII. Devanagari is a rendering choice, never storage. */
  couponNo: string;
  fiscalYear: string | null;
  createdAt: number;
  /** Set when a published draw matched this coupon. */
  wonDrawId?: string;
  /** Epoch of the claim deadline, once known. */
  claimBy?: number;
  claimed?: boolean;
}

export interface ImageRecord {
  id: string;
  billId: string;
  /** Full-resolution capture, already downscaled and stripped of EXIF. */
  blob: Blob;
  width: number;
  height: number;
  createdAt: number;
}

/**
 * Every correction a user makes. This is the eval set — the one asset here that
 * cannot be bought, and it starts accumulating from the first scan.
 */
export interface CorrectionRecord {
  id: string;
  billId: string;
  field: string;
  extracted: string | null;
  corrected: string | null;
  sellerPan: string | null;
  source: string;
  createdAt: number;
}

export interface ProfileRecord {
  id: 'me';
  /** The three fields the portal wants that never come off a bill. */
  name: string;
  mobile: string;
  address: string;
  onboardedAt: number | null;
  /** Devanagari numerals in the Nepali UI. User's choice, not ours to assume. */
  devanagariDigits: boolean;
}

export interface DrawRecord {
  id: string;
  category: string;
  publishedAt: number;
  claimBy: number;
  fiscalYear: string;
  periodFrom: string;
  periodTo: string;
  /** Winning coupon numbers, ASCII. */
  winners: string[];
  /** When we last saw this draw in the published feed. */
  fetchedAt: number;
}

interface BillDB extends DBSchema {
  bills: {
    key: string;
    value: BillRecord;
    indexes: { byCreatedAt: number; byStatus: BillStatus; byFingerprint: string };
  };
  coupons: {
    key: string;
    value: CouponRecord;
    indexes: { byBillId: string; byCouponNo: string };
  };
  images: { key: string; value: ImageRecord; indexes: { byBillId: string } };
  corrections: { key: string; value: CorrectionRecord; indexes: { byBillId: string } };
  profile: { key: string; value: ProfileRecord };
  draws: { key: string; value: DrawRecord; indexes: { byPublishedAt: number } };
  meta: { key: string; value: { key: string; value: unknown } };
}

let cached: Promise<IDBPDatabase<BillDB>> | null = null;

export function db(): Promise<IDBPDatabase<BillDB>> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment'));
  }

  // Migrations are additive and versioned from day one — the alternative is
  // discovering you need one after real users have real bills stored.
  cached ??= openDB<BillDB>(DB_NAME, DB_VERSION, {
    upgrade(database, oldVersion, _newVersion, transaction) {
      if (oldVersion < 1) {
        const bills = database.createObjectStore('bills', { keyPath: 'id' });
        bills.createIndex('byCreatedAt', 'createdAt');
        bills.createIndex('byStatus', 'status');
        bills.createIndex('byFingerprint', 'fingerprint');

        const coupons = database.createObjectStore('coupons', { keyPath: 'id' });
        coupons.createIndex('byBillId', 'billId');
        coupons.createIndex('byCouponNo', 'couponNo');

        const images = database.createObjectStore('images', { keyPath: 'id' });
        images.createIndex('byBillId', 'billId');

        const corrections = database.createObjectStore('corrections', { keyPath: 'id' });
        corrections.createIndex('byBillId', 'billId');

        database.createObjectStore('profile', { keyPath: 'id' });

        const draws = database.createObjectStore('draws', { keyPath: 'id' });
        draws.createIndex('byPublishedAt', 'publishedAt');

        database.createObjectStore('meta', { keyPath: 'key' });
      }

      // v2: per-field trust. Additive — existing bills get an empty map, which reads as
      // "unknown" everywhere and simply means those fields want a glance.
      if (oldVersion > 0 && oldVersion < 2) {
        const bills = transaction.objectStore('bills');
        void bills.getAll().then((rows) => {
          for (const row of rows) {
            if (!row.trust) void bills.put({ ...row, trust: {} });
          }
        });
      }

      // v3: line items. Additive and non-destructive — an existing bill gets an empty table,
      // which is indistinguishable from a bill that never printed one. These photos are the
      // user's only copy of a receipt, so a migration never rewrites anything it did not add.
      if (oldVersion > 0 && oldVersion < 3) {
        const bills = transaction.objectStore('bills');
        void bills.getAll().then((rows) => {
          for (const row of rows) {
            if (!row.items) {
              void bills.put({
                ...row,
                items: [], itemsSum: null, itemsProved: false, categoryTyped: false,
              });
            }
          }
        });
      }
    },
    blocked() {
      console.warn('[bill] another tab is holding an older database version open');
    },
  });

  return cached;
}

/** `crypto.randomUUID` needs a secure context; fall back for plain-http testing. */
export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `id-${Math.random().toString(36).slice(2)}-${performance.now().toString(36)}`;
}

/**
 * How much room we have left. Browser storage is evictable, so the UI warns before
 * a user discovers this the hard way — with a winning bill they can no longer prove.
 */
export async function storageEstimate(): Promise<{
  usedBytes: number;
  quotaBytes: number;
  ratio: number;
} | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
  const { usage = 0, quota = 0 } = await navigator.storage.estimate();
  return { usedBytes: usage, quotaBytes: quota, ratio: quota ? usage / quota : 0 };
}

/**
 * Ask the browser not to evict us. Best-effort — Safari ignores it, Chrome grants
 * it once the app is installed or sufficiently engaged.
 */
export async function requestPersistence(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
  if (await navigator.storage.persisted?.()) return true;
  return navigator.storage.persist();
}

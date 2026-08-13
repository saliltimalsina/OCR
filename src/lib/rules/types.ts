/**
 * Shared types for the rules engine.
 *
 * Nothing in src/lib/rules touches the network, the filesystem, React, or Next.
 * It is pure logic so it can be tested exhaustively and reused if this ever
 * becomes a native app.
 */

/** How the bill was paid. Decides whether manual enrollment is even permitted. */
export type PaymentMethod = 'cash' | 'electronic';

/** Who the purchase was for. Rule (a) excludes business purchases. */
export type Purpose = 'personal' | 'business';

/** Who the invoice was issued to. Rule (b) excludes government/public bodies. */
export type Recipient = 'individual' | 'government';

/**
 * Merchant categories. The `excluded*` members map directly onto rule (c):
 * telephone or internet service, electricity, vehicles or transport, air tickets.
 */
export type Category =
  | 'groceries'
  | 'food'
  | 'shopping'
  | 'health'
  | 'household'
  | 'other'
  | 'excludedTelecom'
  | 'excludedElectricity'
  | 'excludedTransport'
  | 'excludedAirline';

/** A Bikram Sambat calendar date. `month` is 1-12 (Baisakh = 1). */
export interface BsDate {
  year: number;
  month: number;
  day: number;
}

/** The four values that come off the bill, plus supporting evidence. */
export interface BillFields {
  /** Free text. Observed as short as "727" — assume no pattern. */
  billNo: string | null;
  /** Seller's PAN. Exactly 9 digits. */
  sellerPan: string | null;
  /** Canonical bill date, AD. The portal's form takes AD. */
  billDateAd: Date | null;
  /** Grand total including VAT. The only amount the portal asks for. */
  total: number | null;

  /** Not submitted. Used to prove `total` via the 13% relation. */
  taxable?: number | null;
  /** Not submitted. Used to prove `total` via the 13% relation. */
  vat?: number | null;
  /** Display only. Never blocks a save. */
  sellerName?: string | null;
}

/** Everything needed to decide eligibility, beyond the bill itself. */
/**
 * One printed line of an item table.
 *
 * `name` is stored exactly as printed, truncation included — a thermal printer cuts at about
 * eleven characters, so `GODREJ EXPE` and `KUKUZAI BAB` are the whole of what the paper says.
 * Expanding that in place would be writing a purchase history the bill does not contain, so a
 * guessed expansion lives beside it in `guessedName` and is never presented as fact.
 */
export interface BillItem {
  /** Verbatim, as printed. */
  name: string;
  /** What the abbreviation probably means. A guess, always marked as one. */
  guessedName: string | null;
  qty: number | null;
  rate: number | null;
  /** The line total. The only field that must be present for the row to be worth keeping. */
  amount: number;
  /** Suggested for this line. Never a Rule C exclusion — see `rules/categorise.ts`. */
  category: Category | null;
}

export interface BillContext {
  paymentMethod: PaymentMethod;
  purpose?: Purpose;
  recipient?: Recipient;
  category?: Category;
  /** Defaults to now. Injected so tests are deterministic. */
  now?: Date;
}

/** Machine-readable reason codes. Rule letters match the portal's own wording. */
export type ReasonCode =
  | 'RULE_A_BUSINESS'
  | 'RULE_B_GOVERNMENT'
  | 'RULE_C_EXCLUDED_CATEGORY'
  | 'RULE_D_NO_PAN'
  | 'BELOW_MINIMUM'
  | 'ELECTRONIC_AUTO_ENROLLED'
  | 'MISSING_TOTAL'
  | 'MISSING_BILL_NO'
  | 'MISSING_DATE'
  | 'FUTURE_DATE'
  | 'OUTSIDE_FISCAL_YEAR'
  | 'INVALID_PAN';

/** A bilingual, user-facing explanation attached to a reason code. */
export interface Reason {
  code: ReasonCode;
  /** True when this blocks enrollment outright rather than merely warning. */
  blocking: boolean;
  en: string;
  ne: string;
}

export interface EligibilityResult {
  eligible: boolean;
  reasons: Reason[];
}

/** Confidence band that drives the correction UI. See docs/ocr-spec.md §5. */
export type ConfidenceBand = 'green' | 'amber' | 'red';

/** The four values the portal's form asks for, and the only ones trust is tracked on. */
export type FieldName = 'billNo' | 'sellerPan' | 'billDateAd' | 'total';

export const TRACKED_FIELDS: FieldName[] = ['billNo', 'sellerPan', 'billDateAd', 'total'];

/**
 * How much a value is worth.
 *
 * This replaces a single confidence band for the whole bill, because that isn't the
 * granularity anyone acts on — a user fixes *fields*, not bills.
 *
 * Only `verified` and `typed` may be pasted into the portal without a look. That rule is
 * the whole point of the level existing.
 */
export type TrustLevel =
  /** Arithmetic proved it, or two independent reads agreed. Safe to use. */
  | 'verified'
  /** One source said so and it passed validation. Plausible; worth a glance. */
  | 'read'
  /** Below threshold, or nothing vouched for it. Should be shown empty. */
  | 'guessed'
  /** The human entered or corrected it. Authoritative — never overwritten by a re-read. */
  | 'typed';

/** Why a value earned its level. Surfaced in the UI so trust is explainable, not magic. */
export type TrustBasis =
  /** The 13% VAT relation held across independently-read amounts. */
  | 'vat-relation'
  /**
   * The printed line items add up to the printed total.
   *
   * As strong as the VAT relation and useful in more places: an *abbreviated* tax invoice
   * prints no taxable or VAT line, so `vat-relation` can never fire on one, while the item
   * table is right there. Three misread amounts do not sum to a fourth misread amount.
   */
  | 'items-sum'
  /** Two independent model reads produced the same value. */
  | 'agreement'
  /** A single read, validated but unconfirmed. */
  | 'single'
  /** Entered by hand. */
  | 'human';

export interface FieldTrust {
  level: TrustLevel;
  basis: TrustBasis;
  source: 'ocr' | 'vlm' | 'manual';
}

export type TrustMap = Partial<Record<FieldName, FieldTrust>>;

/** Can this value go into the portal without the user checking it first? */
export function isTrustworthy(trust: FieldTrust | undefined): boolean {
  return trust?.level === 'verified' || trust?.level === 'typed';
}

export interface VatProof {
  /** True when the 13% relation holds across the values we have. */
  proved: boolean;
  /** Values after any derivation, rounded to paisa. */
  taxable: number | null;
  vat: number | null;
  total: number | null;
  /** Which inputs were present before derivation. */
  from: Array<'taxable' | 'vat' | 'total'>;
  /** Largest absolute deviation found, in rupees. Null when nothing was checkable. */
  deviation: number | null;
  note: string;
}

/**
 * A rectangle on the bill image, normalised to 0-1 so it survives any resize.
 * `x`/`y` are the top-left corner.
 */
export interface BBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One word of OCR output. Lets a candidate crop to the token, not the whole line. */
export interface OcrWord {
  text: string;
  bbox: BBox;
  confidence?: number;
}

/** One line of OCR output. */
export interface OcrLine {
  text: string;
  bbox: BBox;
  /** Engine confidence for the line, 0-1. Optional. */
  confidence?: number;
  /** Word-level boxes when the engine provides them. Used to tighten crops. */
  words?: OcrWord[];
}

export interface Candidate<T> {
  value: T;
  /** 0-1. Combines label proximity, format fit and positional prior. */
  score: number;
  /**
   * True when a label for this field sat on, or directly above, the same line.
   *
   * Load-bearing rather than informational: a number with no label vouching for it is a
   * number found in prose, and the total must never be taken from one. A real receipt
   * yielded `10` lifted out of "EXCHANGE WITHIN 7 DAYS".
   */
  labelled: boolean;
  /** OCR's own confidence for the text this came from, 0-1, when the engine reports it. */
  confidence: number;
  /** The raw OCR text this came from, for the correction UI. */
  source: string;
  /**
   * Where on the image this value was read. The correction UI shows this crop
   * beside the field so the user verifies visually instead of retyping from
   * memory. Tightened to the matching word when word boxes exist.
   */
  bbox: BBox;
}

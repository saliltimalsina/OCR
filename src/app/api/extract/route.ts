import { NextResponse } from 'next/server';
import { generateObject } from 'ai';
import { z } from 'zod';
import { NOT_CONFIGURED_DETAIL, resolveModel as resolveConfigured } from '@/lib/ai/model';

/**
 * The primary reader: a vision model, with the on-device engines as the fallback.
 *
 * This started as a fallback and was promoted on measurement. A real Bhat-Bhateni receipt —
 * creased, WhatsApp-compressed, photographed at an angle on a dark table — yielded 7 usable
 * lines out of ~25 even after orientation detection, a 2600px working copy and a contrast
 * stretch. No amount of further Tesseract tuning fixes that class of photo, and a
 * handwritten invoice pad is beyond every OCR engine here by construction.
 *
 * The reason it wasn't the default sooner was a misreading of the quota. The free tier's
 * error says `limit: 20`, which looked like twenty requests for the whole project — ten
 * bills, ever. It is twenty requests **per minute**: the same error carries
 * `Please retry in 58s`. That is roughly a bill every three seconds, sustained, for free,
 * which is more headroom than this app will use.
 *
 * Tesseract and PP-OCR stay for offline use, for anyone without a key, and for the minute
 * after somebody scans twenty bills.
 *
 * Node runtime, not edge: image handling wants full Node APIs and a real timeout.
 */
export const runtime = 'nodejs';
export const maxDuration = 60;

/** Free tiers are rate-limited and shared. An open endpoint is somebody's whole quota. */
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

/**
 * Which credentials and which alias — see `lib/ai/model.ts`, shared with Ask Bill so the
 * two features can never disagree about whether a model is configured.
 */
/**
 * Flash **Lite**, not Flash, and that is a measured choice rather than a cost-saving one.
 *
 * Free-tier quota is per model. `gemini-flash-latest` allows 20 requests and then answers
 * every subsequent call with a rate-limit error whose `retry in 58s` does not come true — the
 * allowance is effectively spent for the day, which is what made the model reader look
 * unreliable when the reading itself was fine. `gemini-flash-lite-latest` has its own, much
 * larger bucket.
 *
 * And it reads *better* here, not worse: on a creased, WhatsApp-compressed Bhat-Bhateni
 * receipt it returned all four fields including the complete `SI1223234-PAT-082/83`, where
 * the heavier model had been managing three. Bills are a legibility problem, not a reasoning
 * one, so the extra capability of the larger model buys nothing that matters on this input.
 */
const GATEWAY_MODEL = process.env.EXTRACT_MODEL ?? 'google/gemini-flash-lite-latest';
const GOOGLE_MODEL = process.env.EXTRACT_MODEL_GOOGLE ?? 'gemini-flash-lite-latest';

/** This route's models, resolved through the shared credential rules. */
function resolveModel(override?: string) {
  return resolveConfigured({ gateway: GATEWAY_MODEL, google: GOOGLE_MODEL, override });
}

/**
 * Only the four values the portal's form actually asks for, plus the two that let the
 * 13% relation verify the total, plus the merchant name for categorisation.
 *
 * Every field is nullable on purpose. A model that must produce a number will invent
 * one, and an invented PAN is far worse than an empty box the user fills in.
 */
/**
 * The quoted line a value came from.
 *
 * This is the hallucination gate, and it is the single most valuable field in the schema.
 * A vision model's characteristic failure is not garbled output — it is a confident,
 * plausible, wrong number, and nothing in the response distinguishes that from a correct
 * one. Requiring the model to quote the whole printed line it read the value from turns an
 * unverifiable claim into a checkable one: if the digits are not in the quote, the value is
 * discarded server-side. Asking for the quote also appears to suppress the invention in the
 * first place, because a fabricated number has no line to sit in.
 */
const Evidence = z
  .string()
  .nullable()
  .describe('The ENTIRE line of the bill this value was read from, verbatim. null if the value is null.');

/**
 * Only the four values the portal's form actually asks for, plus the two that let the
 * 13% relation verify the total, plus the merchant name for categorisation.
 *
 * Every field is nullable on purpose. A model that must produce a number will invent
 * one, and an invented PAN is far worse than an empty box the user fills in.
 */
const BillSchema = z.object({
  sellerPan: z
    .string()
    .nullable()
    .describe("The SELLER's PAN or VAT registration number. Exactly 9 digits. Not the customer's, not a phone number. null if not visible."),
  sellerPanEvidence: Evidence,
  billNo: z
    .string()
    .nullable()
    .describe('Bill, invoice or receipt number, the whole token exactly as printed including letters, dashes and slashes. null if not visible.'),
  billNoEvidence: Evidence,
  billDate: z
    .string()
    .nullable()
    .describe(
      'Bill date as printed, verbatim, including the original separators. Usually Bikram Sambat (a year of 2081-2085). Do not convert it. null if not visible.',
    ),
  billDateEvidence: Evidence,
  total: z
    .number()
    .nullable()
    .describe('The amount the customer owes for this bill, as a plain number. Not the tender, not a quantity, not an item row. null if not visible.'),
  totalEvidence: Evidence,
  taxable: z
    .number()
    .nullable()
    .describe('Taxable amount before VAT, only if printed as its own labelled line. null otherwise.'),
  vat: z
    .number()
    .nullable()
    .describe('The 13% VAT amount, only if printed as its own labelled line. null otherwise.'),
  sellerName: z.string().nullable().describe('Shop or merchant name as printed at the top.'),
  isVatInvoice: z
    .boolean()
    .describe('True if this is a VAT/tax invoice showing a 13% VAT line.'),
  handwritten: z
    .boolean()
    .describe('True if the values — not the labels — are written by hand in pen.'),
  category: z
    .enum(['groceries', 'food', 'shopping', 'health', 'household', 'other'])
    .nullable()
    .describe('What kind of shop this is, judged from the shop name and what was bought. null if unclear.'),
  items: z
    .array(
      z.object({
        name: z.string().describe('The item name EXACTLY as printed, including any truncation.'),
        guessedName: z
          .string()
          .nullable()
          .describe('What the abbreviation most likely means in full. null if you cannot tell.'),
        qty: z.number().nullable(),
        rate: z.number().nullable(),
        amount: z.number().describe('The line total for this row.'),
        category: z
          .enum(['groceries', 'food', 'shopping', 'health', 'household', 'other'])
          .nullable(),
      }),
    )
    .describe('Rows of the item table, in printed order. Empty array if the bill has no item table.'),
});

/**
 * A specification, not a hint.
 *
 * The previous version of this prompt said "the grand total is the largest amount and
 * usually the last", which is where the wrong answers came from: on a Bhat-Bhateni receipt
 * that heuristic prefers `Tender : 1034.00`, and on a handwritten optical invoice it cannot
 * separate `TOTAL 5400` from `BALANCE 3400`. Positional and size heuristics are exactly what
 * a vision model does not need — it can read labels. So every field is defined by the labels
 * that introduce it, and, more importantly, by the labels that look like it and are wrong.
 *
 * The exclusion lists are the working part. Each entry is a value this pipeline actually
 * mistook for a total or a bill number on a real bill.
 */
const PROMPT = `You are reading a photograph of a bill from Nepal. It may be a thermal POS
receipt, a laser-printed tax invoice, an electricity bill, or a pre-printed invoice pad
filled in by hand. Read what is in the image; do not assume a layout.

Return null for anything not plainly legible. A null is a correct, useful answer. An invented
digit is a wrong PAN typed into a government form, which is much worse than a blank.

sellerPan — the SELLER's registration number, exactly 9 digits.
  Labelled: PAN No, PAN, VAT No, V.A.T. No, स्थायी लेखा नं, मु.अ.कर दर्ता नं.
  NOT the customer's. Receipts often print an empty "Pan No :" line for the buyer — that is
  not this field. NOT a phone number: 10 digits labelled Mob, Tel or Phone.

billNo — the bill or invoice number, the whole token exactly as printed.
  Labelled: Bill #, Bill No, Invoice No, बिल नं.
  Keep all of it: "SI70766-PAT-083/84" is one bill number, not "70766".
  NOT the counter, terminal, cashier, customer ID, HSC code or till time.

billDate — the date, copied verbatim with its original separators.
  Labelled: Invoice Date, Transaction Date, Bill Date, O.Date, मिति.
  Nepali bills print Bikram Sambat, so a year of 2081-2085 is expected and correct. Copy it
  as printed. Do NOT convert it to AD. If a transaction date and an invoice date are both
  printed and differ, use the invoice date.

total — the amount the customer owes for this bill, as a plain number.
  Labelled: Net Amount, Total, Grand Total, TOTAL, Total Amount, जम्मा, कुल रकम.
  These are the usual wrong answers. Never return one of them as the total:
    Tender, Cash, Paid, Change, Return — what was handed over, not what was owed
    Total Qty, Qty, Sn — a count of items
    Rate, or the Amount on a single item row — one line, not the bill
    Advance, Balance, Due — a part payment
    Earned Point, Points, Discount, Round Off
  If TOTAL and BALANCE are both printed, the total is TOTAL.

taxable and vat — only when each is printed as its own labelled line (Taxable Amount,
  VAT 13%, मु.अ.कर). An "Abbreviated Tax Invoice" usually prints neither. Leave them null
  rather than calculating them; the app derives them itself and needs to know what was
  actually printed.

handwritten — true when the values are in pen, even if the labels are typeset.

items — the rows of the item table, in printed order, if the bill has one.
  Many bills have none: utility bills, QR payment summaries and most handwritten slips. An
  empty array is the correct answer then, not a reason to invent rows.
  Do NOT include these as items, because they change the total rather than contributing to it,
  and the app checks that the items add up: Total, Net Amount, Sub Total, Tender, Cash, Change,
  Total Qty, Advance, Balance, VAT, Taxable.
  A Discount or Round Off line IS worth returning — keep its label in the name so it can be
  recognised and subtracted.

  name — exactly as printed, truncation and all. A thermal printer cuts at about eleven
    characters, so "GODREJ EXPE", "CATHY ROLL", "STREAX PRO" and "KUKUZAI BAB" are the whole of
    what the paper says. Do not tidy, expand or correct it here.
  guessedName — what that abbreviation most likely means written out, using the brand names and
    products it plausibly refers to: "GODREJ EXPE" is most likely Godrej Expert hair colour,
    "STREAX PRO" a Streax Pro hair product. This is explicitly a guess and is shown to the user
    as one, so return null rather than straining when the code is genuinely opaque.
  amount — the line total, the rightmost figure on the row. Required; skip a row without one.

category — what kind of shop this is, judged mainly from the shop name. Never guess telecom,
  electricity, transport or airline from an item; the app decides those from the shop name by
  rule, because they disqualify the bill from the programme.

For sellerPan, billNo, billDate and total, also return the matching *Evidence field: the
entire line of the bill you read that value from, quoted verbatim. If you cannot quote a line
that contains the value, the value itself must be null. The quotes are checked against the
values, and a value missing from its own quote is discarded.`;

/**
 * Is the fallback available?
 *
 * The client needs to know before deciding which reader to run, and asking mustn't cost a
 * model call. So availability is its own cheap GET.
 */
export function GET() {
  const resolved = resolveModel();
  return NextResponse.json({
    configured: resolved !== null,
    model: resolved?.name ?? null,
    reads: READS,
  });
}

/**
 * How many independent reads to take.
 *
 * One, now that every value carries the line it was read from.
 *
 * It used to be two, because a lone read is unverifiable — the same photo returned a PAN of
 * `...084` on some runs and `...034` on others, and nothing in a single response revealed
 * that. Two reads that agreed were real evidence.
 *
 * The evidence gate is a better instrument for the same job and costs nothing. Two reads of
 * one prompt share their failure modes, so they agree on their mistakes about as readily as
 * on their successes; a value checked against its own quoted line is verified against the
 * bill instead of against a correlated opinion. And the free tier granted roughly twenty
 * requests for this project in total, so halving the cost per bill is the difference between
 * ten bills and twenty.
 *
 * Set `EXTRACT_READS=2` to restore agreement on top of the gate.
 */
const READS = Math.max(1, Math.min(3, Number(process.env.EXTRACT_READS ?? 1)));

type RawFields = z.infer<typeof BillSchema>;

/** Digits only, both scripts, so a quote can be compared with a value it formats differently. */
function digitsOf(value: unknown): string {
  return String(value ?? '')
    .replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d)))
    .replace(/\D/g, '');
}

/**
 * Discard any value that is not in the line the model says it read it from.
 *
 * This is the whole defence against a confident wrong number. It is deliberately a *digit*
 * comparison rather than a string one: the model reports a total of `1034` from the line
 * `Net Amount   :   1034.00`, so the value's digits must appear inside the quote's digits,
 * with the quote's own punctuation and spacing ignored. `1034` is in `103400`; a hallucinated
 * `4520` is not, and goes.
 *
 * A missing quote is treated as a failed check rather than a pass. An unevidenced value is
 * exactly the case this exists to catch.
 */
function gate(fields: RawFields): { fields: RawFields; discarded: string[] } {
  const discarded: string[] = [];
  const out = { ...fields };

  const check = (
    key: 'sellerPan' | 'billNo' | 'billDate' | 'total',
    evidenceKey: 'sellerPanEvidence' | 'billNoEvidence' | 'billDateEvidence' | 'totalEvidence',
  ) => {
    const value = out[key];
    if (value === null || value === undefined) return;

    const wanted = digitsOf(value);
    const quoted = digitsOf(out[evidenceKey]);

    // A value with no digits at all (an unusual bill number) can't be checked this way;
    // fall back to a case- and punctuation-insensitive substring test on the raw text.
    const ok = wanted
      ? quoted.includes(wanted)
      : String(out[evidenceKey] ?? '')
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .includes(String(value).toUpperCase().replace(/[^A-Z0-9]/g, ''));

    if (!ok) {
      discarded.push(key);
      (out[key] as unknown) = null;
    }
  };

  check('sellerPan', 'sellerPanEvidence');
  check('billNo', 'billNoEvidence');
  check('billDate', 'billDateEvidence');
  check('total', 'totalEvidence');

  /**
   * A PAN is nine digits, and the model is told so — but "told so" is not "did so", and a
   * ten-digit phone number passes the evidence gate perfectly well when the model quotes the
   * line it actually came from.
   */
  if (out.sellerPan && digitsOf(out.sellerPan).length !== 9) {
    discarded.push('sellerPan');
    out.sellerPan = null;
  }

  return { fields: out, discarded };
}

/** Compare two readings field by field. Only used when EXTRACT_READS > 1. */
function agreementOf(a: RawFields, b: RawFields): Record<string, boolean> {
  const same = (x: unknown, y: unknown) => {
    if (x === null || y === null || x === undefined || y === undefined) return false;
    // Amounts compare numerically; identifiers ignore separators and case, because
    // `INV-727` and `inv 727` are the same bill number read twice.
    if (typeof x === 'number' && typeof y === 'number') return Math.abs(x - y) < 0.01;
    const norm = (v: unknown) => String(v).toUpperCase().replace(/[^A-Z0-9]/g, '');
    return norm(x) === norm(y);
  };

  return {
    sellerPan: same(a.sellerPan, b.sellerPan),
    billNo: same(a.billNo, b.billNo),
    billDate: same(a.billDate, b.billDate),
    total: same(a.total, b.total),
    taxable: same(a.taxable, b.taxable),
    vat: same(a.vat, b.vat),
    sellerName: same(a.sellerName, b.sellerName),
  };
}



export async function POST(request: Request) {
  let requestedModel: string | undefined;
  let resolved = resolveModel();
  if (!resolved) {
    // Say so plainly rather than failing with a provider error nobody can act on.
    return NextResponse.json(
      { error: 'not-configured', detail: NOT_CONFIGURED_DETAIL },
      { status: 501 },
    );
  }

  let bytes: ArrayBuffer;
  let mediaType: string;

  try {
    const form = await request.formData();
    const file = form.get('image');
    if (!(file instanceof Blob)) {
      return NextResponse.json({ error: 'no-image' }, { status: 400 });
    }
    if (file.size > MAX_IMAGE_BYTES) {
      return NextResponse.json({ error: 'too-large', limit: MAX_IMAGE_BYTES }, { status: 413 });
    }
    bytes = await file.arrayBuffer();
    mediaType = file.type || 'image/jpeg';

    const named = form.get('model');
    if (typeof named === 'string' && named) {
      requestedModel = named;
      resolved = resolveModel(named) ?? resolved;
    }
  } catch {
    return NextResponse.json({ error: 'bad-request' }, { status: 400 });
  }

  /**
   * The concrete version behind the alias, reported back.
   *
   * `gemini-flash-lite-latest` is deliberately a floating alias — a pinned ID broke once
   * already with "no longer available to new users" — but that means the running code cannot
   * say what it is actually talking to, and "which model read this bill" is the first question
   * asked when a reading looks wrong. So pass through whatever the provider names in its
   * response — though be warned it currently just echoes the alias back rather than a dated
   * build, so this only becomes informative if Google starts reporting the concrete version.
   * The one place a concrete ID does leak today is a quota error: exceeding
   * `gemini-flash-latest` reported `model: gemini-3.6-flash`.
   */
  let resolvedVersion: string | undefined;

  const readOnce = async () => {
    const { object, response } = await generateObject({
      model: resolved.model,
      schema: BillSchema,
      /**
       * One retry, not the SDK's default of three.
       *
       * The default turned a rate-limited bill into up to six requests — three attempts
       * per read, two reads — each of which counts against the very per-minute quota that
       * caused the failure. Retrying immediately into a per-minute cap cannot succeed; it
       * only deepens the hole. One retry still covers a transient network blip.
       */
      maxRetries: 1,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: PROMPT },
            { type: 'image', image: new Uint8Array(bytes), mediaType },
          ],
        },
      ],
    });
    resolvedVersion = response?.modelId ?? resolvedVersion;
    return object;
  };

  try {
    // In parallel: two reads cost the latency of one.
    const readings = await Promise.all(
      Array.from({ length: READS }, () => readOnce()),
    );

    const [raw, second] = readings;
    const { fields, discarded } = gate(raw);

    /**
     * With one read, a field is "agreed" when its own evidence vouched for it. With two,
     * both must hold. The gate is the floor either way — a value the bill does not contain
     * cannot be confirmed by a second opinion that also invented it.
     */
    const passed = (key: string) => !discarded.includes(key);
    const agreed = second
      ? Object.fromEntries(
          Object.entries(agreementOf(fields, gate(second).fields)).map(([k, v]) => [
            k, v && passed(k),
          ]),
        )
      : { sellerPan: passed('sellerPan'), billNo: passed('billNo'),
          billDate: passed('billDate'), total: passed('total'),
          taxable: false, vat: false, sellerName: false };

    // The first reading is returned as the values, with `agreed` saying which of them a
    // second independent read confirmed. Nothing is nulled here — a disagreement is
    // information for the trust model, not grounds to throw a probably-right value away.
    //
    // Either way the client re-validates everything through the same rules engine that
    // checks a Tesseract read: a model's failure mode is a confident, plausible, wrong
    // number, and the 13% relation is what catches it.
    return NextResponse.json({
      fields,
      agreed,
      // Named so the review screen can say a value was thrown out for being unevidenced,
      // rather than silently showing a blank the user reads as "the scan did nothing".
      discarded,
      handwritten: fields.handwritten,
      reads: readings.length,
      model: resolved.name,
      // What the alias actually resolved to, e.g. `gemini-flash-lite-latest` -> a dated build.
      modelVersion: resolvedVersion ?? null,
      ...(requestedModel ? { requestedModel } : {}),
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'unknown';
    // Rate limiting is the expected failure on a free tier, so name it separately —
    // the client can tell the user when to try again rather than that reading failed.
    const rateLimited = /rate.?limit|quota|429/i.test(message);

    // Google says how long to wait. Passing that through turns "too many requests" into
    // something the user can act on.
    const retryMatch = message.match(/retry in ([\d.]+)s/i);
    const retryAfter = retryMatch ? Math.ceil(Number(retryMatch[1])) : undefined;

    return NextResponse.json(
      {
        error: rateLimited ? 'rate-limited' : 'extract-failed',
        detail: message,
        ...(retryAfter !== undefined ? { retryAfter } : {}),
      },
      {
        status: rateLimited ? 429 : 502,
        ...(retryAfter !== undefined
          ? { headers: { 'retry-after': String(retryAfter) } }
          : {}),
      },
    );
  }
}

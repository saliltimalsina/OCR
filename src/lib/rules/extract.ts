/**
 * Field extraction from OCR text.
 *
 * Bills have no fixed format — handwritten slips, thermal receipts, A5 invoices,
 * faded carbons. So this does not match templates. For each field it builds a
 * scored candidate list, and the amounts are then resolved by the 13% prover in
 * ./vat, which finds the combination that can only be a valid VAT triple.
 *
 * Score = 0.45 × label proximity + 0.25 × format fit + 0.15 × positional prior
 *       + 0.15 × horizontal position
 *
 * That last term matters on receipts: values are right-aligned against their
 * labels, so on a line carrying several numbers the rightmost is usually the one
 * the label refers to.
 */

import { fixDigitRuns, parseAmount, toAscii } from './numerals';
import { findPanCandidates, isValidPan } from './pan';
import { solveFromCandidates } from './vat';
import { bsToAd } from './bs-date';
import type { BBox, BillFields, Candidate, OcrLine } from './types';

/**
 * Label variants, English and Nepali. Matched case-insensitively with interior
 * punctuation and whitespace collapsed, so `स्था.ले.नं` and `स्थाले नं` both hit.
 */
const LABELS = {
  pan: [
    'pan', 'pan no', 'p a n', 'vat no', 'vat reg no', 'reg no',
    'स्थायी लेखा नम्बर', 'स्थायी लेखा नं', 'स्थाले नं', 'स्थायी लेखा न',
    'मुअकर दर्ता नं', 'मूल्य अभिवृद्धि कर दर्ता नं', 'दर्ता नं',
  ],
  billNo: [
    // No bare 'bill'. It matched inside footer prose — "Current Bill's Earned Point" —
    // and handed a stray digit to the bill-number field.
    'bill no', 'bill number', 'bill #', 'invoice no', 'inv no', 'receipt no',
    'बिल नं', 'बीजक नं', 'बिल नम्बर', 'रसिद नं', 'क्रसं',
  ],
  date: [
    'date', 'bill date', 'invoice date', 'miti',
    'मिति', 'बिल मिति', 'जारी मिति',
  ],
  taxable: [
    'taxable', 'taxable amount', 'sub total', 'subtotal', 'net amount',
    'करयोग्य रकम', 'करयोग्य मूल्य', 'खुद रकम',
  ],
  vat: [
    // No bare 'tax' or bare 'कर': both appear inside ordinary words and headings
    // ("ABBREVIATED TAX INVOICE"), which is not a VAT line.
    'vat', 'vat 13', '13 vat', 'vat amount', 'tax amount',
    'मुअक', 'मुअकर', 'मूल्य अभिवृद्धि कर',
  ],
  total: [
    'total', 'grand total', 'net total', 'total amount', 'net amount', 'payable',
    'कुल जम्मा', 'कुल रकम', 'जम्मा', 'भुक्तानी रकम', 'कुल भुक्तानी',
  ],
} as const;

type Field = keyof typeof LABELS;

/**
 * Fold the letter/digit confusions OCR makes, so a label survives being misread.
 *
 * Real output from a real bill: `VATNo` came back as `VAT N0` and `Bill` as `Bi11`. Every
 * field value is licensed by a nearby label, so a label the matcher can't recognise costs
 * the value — the text was on the page and the app showed an empty box.
 *
 * Applied to labels only, never to values: `0`→`o` on a PAN would be a disaster.
 */
const LABEL_CONFUSIONS: Record<string, string> = {
  '0': 'o', '1': 'l', '5': 's', '8': 'b', '|': 'l', '!': 'l',
};

/** Collapse punctuation and whitespace so label matching tolerates OCR drift. */
function flatten(text: string): string {
  return text
    .toLowerCase()
    // Includes the fullwidth colon and ideographic space PP-OCR emits on mixed-script
    // bills — `Invoice Date ：25/03/2083` is a real line from a real receipt.
    .replace(/[.\-_:/\\|()[\]#：、。，\u3000]/g, ' ')
    .replace(/[01582|!]/g, (c) => LABEL_CONFUSIONS[c] ?? c)
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Does `text` contain `label`, allowing for how bills are actually printed?
 *
 * Two forms are accepted, and both are needed in practice:
 *
 *  - **Whole words.** A plain substring test let labels match inside ordinary prose —
 *    `total` mid-sentence, `bill` inside "Current Bill's Earned Point" — and since a label
 *    is what licenses a number to become a field value, that produced fields out of noise.
 *  - **Space-stripped prefix.** Thermal printers run labels into their values with no
 *    space: `VATNo:300142084`. Bills put labels at the start of a line, so a line whose
 *    de-spaced form *begins* with the de-spaced label is a genuine match.
 */
function containsLabel(text: string, label: string): boolean {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`(?:^| )${escaped}(?:$| )`).test(text)) return true;

  const squash = (v: string) => v.replace(/ /g, '');
  const squashedLabel = squash(label);
  // Two characters is not a label, it's a coincidence.
  return squashedLabel.length >= 4 && squash(text).startsWith(squashedLabel);
}

/**
 * 1.0 same region · 0.9 the region before · 0 otherwise.
 *
 * The near-parity matters. Tesseract returns whole lines, so a label and its value usually
 * arrive together and "same line" was the normal case. PP-OCR is detection-based and
 * returns each text region separately, so `Grand Total` and `4,520.00` arrive as *two*
 * neighbouring entries — which is now the normal case, not a weak fallback. Scoring it at
 * 0.7 pushed real totals below the acceptance floor and lost them.
 */
function labelProximity(lines: OcrLine[], index: number, field: Field): number {
  const variants = LABELS[field] as readonly string[];
  const here = flatten(lines[index].text);
  if (variants.some((v) => containsLabel(here, flatten(v)))) return 1;

  const prev = index > 0 ? flatten(lines[index - 1].text) : '';
  if (prev && variants.some((v) => containsLabel(prev, flatten(v)))) return 0.9;

  return 0;
}

/** Vertical centre of a line, 0 = top of bill. */
const centreY = (bbox: BBox) => bbox.y + bbox.h / 2;

/** Header fields sit high on a bill; totals sit low. */
function positionalPrior(bbox: BBox, field: Field): number {
  const y = Math.min(Math.max(centreY(bbox), 0), 1);
  const wantsTop = field === 'pan' || field === 'billNo' || field === 'date';
  return wantsTop ? 1 - y : y;
}

function score(
  proximity: number,
  formatFit: number,
  prior: number,
  horizontal: number,
): number {
  return 0.45 * proximity + 0.25 * formatFit + 0.15 * prior + 0.15 * horizontal;
}

const byScore = <T>(a: Candidate<T>, b: Candidate<T>) => b.score - a.score;

/** Keep the strongest few per field. Candidate sets stay small on purpose. */
function top<T>(candidates: Candidate<T>[], limit = 5): Candidate<T>[] {
  const seen = new Set<string>();
  return candidates
    .sort(byScore)
    .filter((c) => {
      const key = String(c.value);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit);
}

/**
 * Narrow a line's box to the word that produced this value, so the correction UI
 * can show a tight crop rather than the whole line. Falls back to the line box.
 */
function locate(line: OcrLine, raw: string): BBox {
  if (!line.words?.length) return line.bbox;

  const needle = toAscii(raw).replace(/\s/g, '');
  const hit = line.words.find((w) => {
    const hay = toAscii(w.text).replace(/\s/g, '');
    return hay.includes(needle) || needle.includes(hay);
  });

  if (!hit) return line.bbox;

  // Pad slightly so the value isn't flush against the crop edge. Clamp against the
  // remaining space rather than against 1 — clamping the width alone lets a box near
  // the right edge run past it.
  const pad = hit.bbox.h * 0.35;
  const x = Math.max(0, hit.bbox.x - pad);
  const y = Math.max(0, hit.bbox.y - pad);
  return {
    x,
    y,
    w: Math.min(1 - x, hit.bbox.w + pad * 2),
    h: Math.min(1 - y, hit.bbox.h + pad * 2),
  };
}

/** Rightward position of a box, 0 = left edge, 1 = right edge. */
const rightness = (bbox: BBox) => Math.min(Math.max(bbox.x + bbox.w, 0), 1);

/**
 * `Bill:` or `Bill#` immediately followed by its value — the form thermal printers use.
 *
 * Bare `bill` had to come out of the label list because it matched footer prose ("Current
 * Bill's Earned Point"), but real bills genuinely print `Bill#311223234`. The separator is
 * what tells them apart, and it has to be checked *before* flattening, which turns `:` and
 * `#` into spaces.
 *
 * `[l1|i]` covers the OCR confusions: a real receipt read `Bill` as `Bi11`.
 */
const BILL_LABEL_RE = /\bb[il1|]{2,3}[a-z]{0,4}\s*[:#：]/i;

/**
 * An amount, whole.
 *
 * This was `\d{1,3}(?:[,\s]\d{2,3})*...|\d+...` — leading with the grouped form, so a
 * plain four-digit amount got cut in half: `1034.00` matched as `103` then `4.00`, and the
 * app offered `103` as the bill total. Every unseparated amount over 999 was affected,
 * which is most real bills.
 *
 * One pattern instead of two alternatives: digits, then any number of comma-grouped
 * continuations (South Asian `1,00,000` as readily as `4,520`), then optional paisa. The
 * lookarounds stop it biting a slice out of a longer digit run — a 10-digit phone number
 * must not read as three amounts.
 *
 * Comma only, never space. A receipt's item row is `2  100.00  200.00` — quantity, rate,
 * amount — and treating space as a thousands separator merges the columns into `2 100.00`,
 * inventing an amount of 2100 that appears nowhere on the bill. Space-separated grouping is
 * rare; merging adjacent columns is not.
 */
const AMOUNT_RE = /(?<!\d)\d+(?:,\d{2,3})*(?:\.\d{1,2})?(?!\d)/g;
const BILL_NO_RE = /(?:^|\s)([A-Z0-9]{0,6}[-/]?\d{1,8})(?=\s|$)/gi;
const DATE_RE =
  /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b|\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/g;

/** A labelled total still needs a decent score — a stray "Total" in prose isn't enough. */
const TOTAL_LABEL_FLOOR = 0.5;

/**
 * Minimum OCR confidence for a value to be offered as an answer.
 *
 * Below this the engine is guessing, and a guess presented in a filled field reads as
 * fact. Leaving the box empty costs the user twenty seconds of typing; a wrong PAN or a
 * wrong date costs them the enrollment.
 */
const CONFIDENCE_FLOOR = 0.55;

/**
 * How many fields must survive validation before any of them are offered.
 *
 * One is not a read, it's a coincidence. A proved 13% relation counts on its own, because
 * arithmetic across three numbers is evidence in a way a lone value never is.
 */
const MIN_FIELDS_FOR_A_READ = 2;

export interface Candidates {
  pan: Candidate<string>[];
  billNo: Candidate<string>[];
  date: Candidate<Date>[];
  taxable: Candidate<number>[];
  vat: Candidate<number>[];
  total: Candidate<number>[];
}

/**
 * How far back a bill can plausibly be dated and still be worth reading.
 *
 * A bill being enrolled belongs to the current or immediately previous fiscal year, so
 * anything older is a misread rather than history. This matters because `2083` read as
 * `2003` is the commonest possible OCR slip — 0 and 8 — and `2003` is a *syntactically
 * valid* AD year. Without a range check it sailed through, got converted, and was shown
 * to the user as "6 Chaitra 2059" with no warning at all.
 */
const MAX_BILL_AGE_YEARS = 2;

/**
 * Resolve a `yyyy mm dd` triple into an AD date, or null.
 *
 * Years 2070-2099 are Bikram Sambat; recent years are AD. The ranges don't overlap in
 * practice, which makes the script safe to infer — but the *range* still has to be
 * checked, because a plausible-looking wrong year is worse than no date.
 */
function resolveDate(year: number, month: number, day: number): Date | null {
  if (month < 1 || month > 12 || day < 1 || day > 32) return null;

  const thisYearAd = new Date().getFullYear();

  if (year >= 2070 && year <= 2099) {
    let date: Date;
    try {
      date = bsToAd({ year, month, day });
    } catch {
      return null;
    }
    const age = thisYearAd - date.getFullYear();
    return age >= 0 && age <= MAX_BILL_AGE_YEARS ? date : null;
  }

  // AD, and only recent AD. 2003 is not a bill anyone is enrolling.
  if (year <= thisYearAd && year >= thisYearAd - MAX_BILL_AGE_YEARS) {
    return new Date(year, month - 1, day);
  }

  return null;
}

function dateMatchesFrom(text: string): Array<{ date: Date; raw: string }> {
  const out: Array<{ date: Date; raw: string }> = [];
  for (const m of toAscii(text).matchAll(DATE_RE)) {
    const parsed = m[1]
      ? resolveDate(Number(m[1]), Number(m[2]), Number(m[3]))
      // Day-first when the year trails. Nepali bills rarely use month-first.
      : resolveDate(Number(m[6]), Number(m[5]), Number(m[4]));
    if (parsed) out.push({ date: parsed, raw: m[0] });
  }
  return out;
}

/** Build scored candidate sets for every field from a page of OCR lines. */
export function extractCandidates(lines: OcrLine[]): Candidates {
  const result: Candidates = { pan: [], billNo: [], date: [], taxable: [], vat: [], total: [] };

  lines.forEach((line, index) => {
    const repaired = fixDigitRuns(line.text);

    const confidence = line.confidence ?? 1;

    for (const pan of findPanCandidates(line.text)) {
      const proximity = labelProximity(lines, index, 'pan');
      result.pan.push({
        value: pan,
        score: score(proximity, 1, positionalPrior(line.bbox, 'pan'), rightness(line.bbox)),
        labelled: proximity > 0,
        confidence,
        source: line.text,
        bbox: locate(line, pan),
      });
    }

    // Either a recognised label, or the `Bill:`/`Bill#` form checked on the raw text.
    const labelledAsBillNo = Math.max(
      labelProximity(lines, index, 'billNo'),
      BILL_LABEL_RE.test(line.text) ? 1 : 0,
    );
    if (labelledAsBillNo > 0) {
      /**
       * Search to the right of the label, not the whole line.
       *
       * Otherwise the label itself becomes a candidate: `Bi11` is digit-ish enough that
       * confusion repair turns it into `8111`, which then looks exactly like a bill number.
       */
      const labelEnd = line.text.search(/[:#：]/);
      const afterLabel = labelEnd >= 0 ? repaired.slice(labelEnd + 1) : repaired;

      // A 9-digit value is ambiguous — a PAN is 9 digits, but so are plenty of bill
      // numbers. Only treat it as a PAN when *this* line is actually labelled as one.
      const looksLikePanLine = labelProximity(lines, index, 'pan') === 1;

      for (const m of afterLabel.matchAll(BILL_NO_RE)) {
        const value = m[1].trim();
        if (looksLikePanLine && /^\d{9}$/.test(value)) continue;
        result.billNo.push({
          value,
          score: score(
            labelledAsBillNo, 0.8,
            positionalPrior(line.bbox, 'billNo'), rightness(line.bbox),
          ),
          labelled: true,
          confidence,
          source: line.text,
          bbox: locate(line, value),
        });
      }
    }

    for (const { date, raw } of dateMatchesFrom(line.text)) {
      const proximity = labelProximity(lines, index, 'date');
      result.date.push({
        value: date,
        score: score(proximity, 1, positionalPrior(line.bbox, 'date'), rightness(line.bbox)),
        labelled: proximity > 0,
        confidence,
        source: line.text,
        bbox: locate(line, raw),
      });
    }

    for (const raw of repaired.match(AMOUNT_RE) ?? []) {
      const value = parseAmount(raw);
      if (value === null || value <= 0) continue;
      // A bare 9-digit number is a PAN, not money.
      if (/^\d{9}$/.test(raw.replace(/\D/g, '')) && !raw.includes('.')) continue;

      for (const field of ['taxable', 'vat', 'total'] as const) {
        const proximity = labelProximity(lines, index, field);
        // Unlabelled amounts still make it into the total set — the 13% prover
        // will sort them out, and on many small bills nothing is labelled at all.
        if (proximity === 0 && field !== 'total') continue;
        result[field].push({
          value,
          score: score(
            proximity, 0.7,
            positionalPrior(line.bbox, field), rightness(line.bbox),
          ),
          labelled: proximity > 0,
          confidence,
          source: line.text,
          bbox: locate(line, raw),
        });
      }
    }
  });

  return {
    pan: top(result.pan),
    billNo: top(result.billNo),
    date: top(result.date),
    taxable: top(result.taxable),
    vat: top(result.vat),
    total: top(result.total),
  };
}

/** Where each extracted field was read from, for the crop-beside-field UI. */
export type FieldBoxes = Partial<Record<'billNo' | 'sellerPan' | 'billDateAd' | 'total', BBox>>;

export interface ExtractionResult {
  fields: BillFields;
  candidates: Candidates;
  boxes: FieldBoxes;
  /** True when the 13% relation resolved the amounts. Drives the green band. */
  amountsProved: boolean;
  /**
   * The printed form read, but its values did not.
   *
   * An optical shop's invoice pad reads perfectly — `Bill No.:`, `PAN No.:`, `TOTAL`,
   * `ADVANCE`, `BALANCE`, the shop's name and address are all typeset. The numbers beside
   * them are ballpoint. So a page can be sharp, well lit, four labels deep, and still yield
   * nothing, and "could not read the bill" is the wrong thing to say about it — it reads as
   * a bad photo the user should retake, when retaking it cannot possibly help.
   */
  handwritten: boolean;
}

/**
 * Full extraction: candidates, then resolve the amounts by proof rather than by
 * position. Falls back to the highest-scoring total when no breakdown is printed.
 */
export function extractFields(lines: OcrLine[]): ExtractionResult {
  const candidates = extractCandidates(lines);

  const values = <T>(list: Candidate<T>[]) => list.map((c) => c.value);
  const proof = solveFromCandidates(
    values(candidates.taxable),
    values(candidates.vat),
    values(candidates.total),
  );

  /**
   * The total is only accepted when something vouches for it.
   *
   * There used to be a "largest amount wins" fallback here. On a degraded photo that
   * picked numbers out of prose — a real receipt yielded `10`, lifted from the words
   * "EXCHANGE WITHIN 7 DAYS" in the footer — and presented it as the bill total. An empty
   * field the user fills in is strictly better than a confident wrong number.
   *
   * So a total needs either the 13% relation to hold, or an explicit label sitting beside
   * it. Anything else is left for the human.
   */
  const labelled = candidates.total
    .filter((c) => c.labelled && c.score >= TOTAL_LABEL_FLOOR && c.confidence >= CONFIDENCE_FLOOR)
    .sort((a, b) => b.score - a.score)[0];

  const total = proof?.total ?? labelled?.value ?? null;
  const totalBox =
    candidates.total.find((c) => c.value === total)?.bbox ?? labelled?.bbox;

  // Only offer a value the engine was reasonably sure of.
  const trusted = <T>(list: Candidate<T>[]): Candidate<T> | undefined =>
    list.find((c) => c.confidence >= CONFIDENCE_FLOOR);

  const bestBillNo = trusted(candidates.billNo);
  const bestPan = trusted(candidates.pan);
  const bestDate = trusted(candidates.date);

  /**
   * Was the page readable at all?
   *
   * A single value recovered from an otherwise unreadable image is noise by definition —
   * and it is the worst possible thing to show, because one filled box in an empty form
   * looks like a partial success rather than a failed read. A real receipt produced nothing
   * but a stray `7` this way, and the user could not tell it apart from a real total.
   *
   * Two independent fields is the floor. Below that, the honest answer is "we couldn't read
   * this" and an empty form. The candidates and boxes are still returned so the bench and
   * the crop previews have something to show.
   */
  const found = [bestBillNo?.value, bestPan?.value, bestDate?.value, total]
    .filter((v) => v !== null && v !== undefined).length;

  /**
   * A labelled PAN is the one field that vouches for itself.
   *
   * The two-field floor exists to stop a stray digit posing as a total. A nine-digit number
   * sitting beside the words `PAN No.` is not that: the format is exact, the label is
   * explicit, and there is nothing else on a bill shaped like it. Holding it hostage to the
   * floor threw away the only machine-readable field on a handwritten invoice — the user saw
   * an empty form and concluded the scan had done nothing at all.
   */
  const panVouchesForItself = Boolean(bestPan?.labelled) && isValidPan(bestPan?.value ?? '');
  const readable = found >= MIN_FIELDS_FOR_A_READ || proof !== null || panVouchesForItself;

  /**
   * Printed skeleton, handwritten contents.
   *
   * Counted on labels rather than values: the labels are what the press printed, so finding
   * several of them proves the photo is sharp enough to read. Recovering no values from a
   * page that legible means the values were not printed.
   */
  const labelsSeen = (['pan', 'billNo', 'date', 'total'] as const).filter((key) =>
    lines.some((_, index) => labelProximity(lines, index, key) >= 1),
  ).length;
  const handwritten = labelsSeen >= 3 && found - (panVouchesForItself ? 1 : 0) <= 0;

  return {
    fields: {
      billNo: readable ? bestBillNo?.value ?? null : null,
      sellerPan: readable ? bestPan?.value ?? null : null,
      billDateAd: readable ? bestDate?.value ?? null : null,
      total: readable ? total : null,
      taxable: readable ? proof?.taxable ?? null : null,
      vat: readable ? proof?.vat ?? null : null,
      sellerName: null,
    },
    candidates,
    boxes: readable
      ? {
          billNo: bestBillNo?.bbox,
          sellerPan: bestPan?.bbox,
          billDateAd: bestDate?.bbox,
          total: totalBox,
        }
      : {},
    amountsProved: proof !== null,
    handwritten,
  };
}

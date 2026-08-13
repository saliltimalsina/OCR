import { describe, expect, it } from 'vitest';
import { extractCandidates, extractFields } from './extract';
import { assess } from './index';
import type { OcrLine } from './types';

/**
 * Build OCR lines with evenly spaced vertical positions and word boxes, so tests
 * exercise the same crop-locating path the real Tesseract adapter uses.
 */
const page = (...texts: string[]): OcrLine[] => {
  const h = 1 / Math.max(texts.length, 1);
  return texts.map((text, i) => {
    const y = texts.length === 1 ? 0 : (i / (texts.length - 1)) * (1 - h);
    const tokens = text.split(/\s+/).filter(Boolean);
    const span = tokens.length ? 1 / tokens.length : 1;
    return {
      text,
      bbox: { x: 0, y, w: 1, h },
      words: tokens.map((token, j) => ({
        text: token,
        bbox: { x: j * span, y, w: span, h },
      })),
    };
  });
};

/** A supermarket till receipt with a printed VAT breakdown. */
const chainReceipt = page(
  'BHAT-BHATENI SUPERMARKET',
  'Maharajgunj, Kathmandu',
  'PAN No: 136692342',
  'Bill No: 727',
  'Date: 2026-08-08',
  '--------------------------------',
  'Basmati Rice 5kg      1,250.00',
  'Cooking Oil 2L          680.00',
  'Detergent               420.00',
  '--------------------------------',
  'Taxable Amount        4,000.00',
  'VAT 13%                 520.00',
  'Grand Total           4,520.00',
);

/** A small shop slip: Nepali labels, BS date, no breakdown printed. */
const smallShopSlip = page(
  'शिवकृष्ण जनरल स्टोर',
  'स्थायी लेखा नं: 301234567',
  'बिल नं: 45',
  'मिति: 2083-04-22',
  'जम्मा: रु २५०',
);

describe('chain receipt with a printed breakdown', () => {
  it('finds the PAN and not the bill number', () => {
    const c = extractCandidates(chainReceipt);
    expect(c.pan[0].value).toBe('136692342');
  });

  it('reads all four form fields', () => {
    const { fields } = extractFields(chainReceipt);
    expect(fields.sellerPan).toBe('136692342');
    expect(fields.billNo).toBe('727');
    expect(fields.total).toBe(4520);
    expect(fields.billDateAd?.getFullYear()).toBe(2026);
    expect(fields.billDateAd?.getMonth()).toBe(7);
    expect(fields.billDateAd?.getDate()).toBe(8);
  });

  it('proves the total via the 13% relation rather than by position', () => {
    const result = extractFields(chainReceipt);
    expect(result.amountsProved).toBe(true);
    expect(result.fields.taxable).toBe(4000);
    expect(result.fields.vat).toBe(520);
  });

  it('is not fooled into taking a line item as the total', () => {
    const { fields } = extractFields(chainReceipt);
    expect(fields.total).not.toBe(1250);
    expect(fields.total).not.toBe(4000);
  });

  it('assesses green end to end', () => {
    const { fields } = extractFields(chainReceipt);
    const a = assess(fields, { paymentMethod: 'cash', now: new Date(2026, 7, 10) });
    expect(a.band).toBe('green');
    expect(a.eligibility.eligible).toBe(true);
    expect(a.needsReview).toHaveLength(0);
  });
});

describe('crop boxes for the correction UI', () => {
  it('returns a box for every field it read', () => {
    const { boxes } = extractFields(chainReceipt);
    for (const key of ['billNo', 'sellerPan', 'billDateAd', 'total'] as const) {
      expect(boxes[key], key).toBeDefined();
    }
  });

  it('keeps boxes inside the image', () => {
    const { candidates } = extractFields(chainReceipt);
    const all = [...candidates.pan, ...candidates.billNo, ...candidates.date, ...candidates.total];
    expect(all.length).toBeGreaterThan(0);
    for (const c of all) {
      expect(c.bbox.x).toBeGreaterThanOrEqual(0);
      expect(c.bbox.y).toBeGreaterThanOrEqual(0);
      expect(c.bbox.x + c.bbox.w).toBeLessThanOrEqual(1.001);
      expect(c.bbox.h).toBeGreaterThan(0);
    }
  });

  it('tightens the PAN box to the token rather than the whole line', () => {
    const { candidates } = extractFields(chainReceipt);
    // 'PAN No: 136692342' is three tokens, so the value box should be well under
    // the full line width.
    expect(candidates.pan[0].bbox.w).toBeLessThan(0.8);
  });

  it('puts the total box lower on the bill than the PAN box', () => {
    const { boxes } = extractFields(chainReceipt);
    expect(boxes.total!.y).toBeGreaterThan(boxes.sellerPan!.y);
  });
});

describe('small shop slip — Nepali labels, BS date, no breakdown', () => {
  it('reads the PAN despite a Nepali label', () => {
    const { fields } = extractFields(smallShopSlip);
    expect(fields.sellerPan).toBe('301234567');
  });

  it('converts the BS date to AD', () => {
    const { fields } = extractFields(smallShopSlip);
    // 2083-04-22 BS is 7 Aug 2026 AD.
    expect(fields.billDateAd?.getFullYear()).toBe(2026);
    expect(fields.billDateAd?.getMonth()).toBe(7);
    expect(fields.billDateAd?.getDate()).toBe(7);
  });

  it('reads a Devanagari total', () => {
    const { fields } = extractFields(smallShopSlip);
    expect(fields.total).toBe(250);
  });

  it('assesses amber, not green, because nothing proved the total', () => {
    const { fields } = extractFields(smallShopSlip);
    const a = assess(fields, { paymentMethod: 'cash', now: new Date(2026, 7, 10) });
    expect(a.band).toBe('amber');
    expect(a.needsReview).toContain('total');
    // Still eligible — Rs 250 clears the floor, and this is the size of bill that
    // won the first bumper prize.
    expect(a.eligibility.eligible).toBe(true);
  });
});

describe('degraded input', () => {
  it('assesses red when the PAN is missing entirely', () => {
    const lines = page('SOME SHOP', 'Bill No: 12', 'Date: 2026-08-08', 'Total 500');
    const { fields } = extractFields(lines);
    const a = assess(fields, { paymentMethod: 'cash', now: new Date(2026, 7, 10) });
    expect(a.band).toBe('red');
    expect(a.needsReview).toContain('sellerPan');
  });

  it('survives an empty page without throwing', () => {
    const { fields } = extractFields([]);
    expect(fields.total).toBeNull();
    expect(fields.sellerPan).toBeNull();
    const a = assess(fields, { paymentMethod: 'cash' });
    expect(a.band).toBe('red');
  });

  it('recovers a PAN mangled by OCR confusions', () => {
    const lines = page('SHOP', 'PAN No: l3669Z342', 'Bill No: 9', 'Date: 2026-08-08', 'Total 500');
    const { fields } = extractFields(lines);
    expect(fields.sellerPan).toBe('136692342');
  });

  it('does not mistake a 10-digit phone number for a PAN', () => {
    const lines = page('SHOP', 'Phone: 9840171882', 'PAN No: 136692342', 'Total 500');
    const { fields } = extractFields(lines);
    expect(fields.sellerPan).toBe('136692342');
  });
});

describe('an electricity bill is caught before the portal', () => {
  it('blocks on rule (c) via the merchant name', () => {
    const lines = page(
      'NEPAL ELECTRICITY AUTHORITY',
      'PAN No: 302011223',
      'Bill No: 88123',
      'Date: 2026-08-05',
      'Total Amount 1,340.00',
    );
    const { fields } = extractFields(lines);
    const a = assess(
      { ...fields, sellerName: 'NEPAL ELECTRICITY AUTHORITY' },
      { paymentMethod: 'cash', now: new Date(2026, 7, 10) },
    );
    expect(a.eligibility.eligible).toBe(false);
    expect(a.eligibility.reasons.map((r) => r.code)).toContain('RULE_C_EXCLUDED_CATEGORY');
  });
});

describe('refusing to answer beats answering wrongly', () => {
  /**
   * Regression set from a real failure. A sideways Bhat-Bhateni receipt produced a filled
   * form the user could not distinguish from a good read: bill date `20/03/2003` (the crop
   * plainly showed `25/03/2083`), and a total of `10` lifted out of the words "EXCHANGE
   * WITHIN 7 DAYS". Neither field was even flagged.
   *
   * The principle: an empty box costs twenty seconds of typing. A confident wrong value
   * costs the enrollment.
   */
  it('rejects a year that is syntactically valid but far too old', () => {
    // 2083 misread as 2003 — the 0/8 confusion, and the commonest one there is.
    const lines = page('SHOP', 'PAN No: 136692342', 'Bill No: 9', 'Date: 2003-03-25', 'Total 500');
    const { fields } = extractFields(lines);
    expect(fields.billDateAd).toBeNull();
  });

  it('still accepts a current-year AD date', () => {
    const year = new Date().getFullYear();
    const lines = page('SHOP', 'PAN No: 136692342', `Date: ${year}-03-25`, 'Total 500');
    expect(extractFields(lines).fields.billDateAd).not.toBeNull();
  });

  it('never takes the total from an unlabelled number in prose', () => {
    const lines = page(
      'SOME SHOP',
      'PAN No: 136692342',
      'Bill No: 44',
      'Date: 2026-08-08',
      'EXCHANGE WITHIN 7 DAYS WITH INVOICE',
      'WELCOME 10 GREAT SHOPPING EXPERIENCE',
    );
    const { fields } = extractFields(lines);
    // "7" and "10" are both present as digits, and neither is a total.
    expect(fields.total).toBeNull();
  });

  it('accepts a total that a label vouches for', () => {
    const lines = page('SHOP', 'PAN No: 136692342', 'Bill No: 44', 'Date: 2026-08-08', 'Total 1,034.00');
    expect(extractFields(lines).fields.total).toBe(1034);
  });

  it('discards values the engine had low confidence in', () => {
    const lines: OcrLine[] = [
      { text: 'PAN No: 136692342', bbox: { x: 0, y: 0, w: 1, h: 0.2 }, confidence: 0.2 },
      { text: 'Bill No: 44', bbox: { x: 0, y: 0.3, w: 1, h: 0.2 }, confidence: 0.2 },
      { text: 'Total 500', bbox: { x: 0, y: 0.6, w: 1, h: 0.2 }, confidence: 0.2 },
    ];
    const { fields } = extractFields(lines);
    expect(fields.sellerPan).toBeNull();
    expect(fields.billNo).toBeNull();
    expect(fields.total).toBeNull();
  });

  it('keeps them when confidence is good', () => {
    const lines: OcrLine[] = [
      { text: 'PAN No: 136692342', bbox: { x: 0, y: 0, w: 1, h: 0.2 }, confidence: 0.9 },
      { text: 'Total 500', bbox: { x: 0, y: 0.6, w: 1, h: 0.2 }, confidence: 0.9 },
    ];
    const { fields } = extractFields(lines);
    expect(fields.sellerPan).toBe('136692342');
    expect(fields.total).toBe(500);
  });
});

describe('a label must be a label, not a substring', () => {
  /**
   * Regression. Label matching used a plain substring test, so ordinary footer prose
   * licensed values into fields: `bill` matched inside "Current Bill's Earned Point" and
   * handed a stray `3` to the bill-number field, and generic `tax` matched the heading
   * "ABBREVIATED TAX INVOICE". A matched label is what permits a number to become an
   * answer, so its boundaries carry real weight.
   */
  it('does not read a bill number out of footer prose', () => {
    const lines = page(
      'SOME SHOP',
      'PAN No: 136692342',
      'Date: 2026-08-08',
      'Current Bills Earned Point 3',
      'Total 500',
    );
    expect(extractFields(lines).fields.billNo).toBeNull();
  });

  it('does not treat a TAX INVOICE heading as a VAT line', () => {
    const lines = page(
      'ABBREVIATED TAX INVOICE 7',
      'PAN No: 136692342',
      'Bill No: 44',
      'Date: 2026-08-08',
      'Total 500',
    );
    const { fields } = extractFields(lines);
    expect(fields.total).toBe(500);
    // 7 came from the heading, not from a VAT line.
    expect(fields.vat).toBeNull();
  });

  it('still matches a real label with punctuation around it', () => {
    const lines = page('SHOP', 'PAN No.: 136692342', 'Bill No.: 727', 'Date: 2026-08-08', 'Total: 500');
    const { fields } = extractFields(lines);
    expect(fields.sellerPan).toBe('136692342');
    expect(fields.billNo).toBe('727');
    expect(fields.total).toBe(500);
  });
});

describe('one value is not a read', () => {
  it('offers nothing when only a single field survives validation', () => {
    // A stray labelled number on a page that yielded nothing else. Showing it fills one
    // box in an empty form, which reads as partial success rather than a failed read.
    const lines = page('~~~ noise ~~~', 'Total 7', '### garbage ###');
    const { fields } = extractFields(lines);
    expect(fields.total).toBeNull();
    expect(fields.sellerPan).toBeNull();
  });

  it('offers values once two fields survive', () => {
    const lines = page('SHOP', 'PAN No: 136692342', 'Total 500');
    const { fields } = extractFields(lines);
    expect(fields.sellerPan).toBe('136692342');
    expect(fields.total).toBe(500);
  });

  it('trusts a proved 13% relation on its own', () => {
    // Arithmetic across three numbers is evidence in a way a lone value never is.
    const lines = page('Taxable Amount 4,000.00', 'VAT 13% 520.00', 'Grand Total 4,520.00');
    const result = extractFields(lines);
    expect(result.amountsProved).toBe(true);
    expect(result.fields.total).toBe(4520);
  });
});

describe('labels survive being misread', () => {
  /**
   * Real PP-OCR output from a real Bhat-Bhateni receipt. Every one of these lines was on
   * the page and produced nothing, because the label was slightly mangled and a label is
   * what licenses a value into a field.
   */
  it('reads a PAN from a run-together, digit-confused label', () => {
    // `VAT No` printed with no space and the O read as a zero.
    const lines = page('BHAT-BHATENI', 'VATNo:300142084', 'Date: 2026-08-08', 'Total 1,034.00');
    expect(extractFields(lines).fields.sellerPan).toBe('300142084');
  });

  it('reads a bill number where "Bill" came back as "Bi11"', () => {
    const lines = page(
      'SHOP', 'VAT No: 300142084', 'Bi11: 311223234', 'Date: 2026-08-08', 'Total 1,034.00',
    );
    expect(extractFields(lines).fields.billNo).toBe('311223234');
  });

  it('handles the fullwidth colon PP-OCR emits on mixed-script bills', () => {
    const lines = page(
      'SHOP', 'VAT No：300142084', 'Invoice Date ：2026-08-08', 'Total：1,034.00',
    );
    const { fields } = extractFields(lines);
    expect(fields.sellerPan).toBe('300142084');
    expect(fields.total).toBe(1034);
    expect(fields.billDateAd?.getMonth()).toBe(7);
  });

  it('still refuses prose that merely resembles a label', () => {
    const lines = page('SOME SHOP', 'Current Bills Earned Point 3', 'Total 500');
    expect(extractFields(lines).fields.billNo).toBeNull();
  });
});

/**
 * A handwritten bill is not a failed read.
 *
 * Modelled on a real one: an optical shop's pre-printed invoice pad. The shop name, the
 * `Bill No.:` and `PAN No.:` labels, the PAN itself and the `TOTAL / ADVANCE / BALANCE` rows
 * are all typeset and read perfectly. The bill number, the date and every amount are
 * ballpoint, so OCR returns the skeleton and nothing else.
 *
 * The old behaviour was the worst of both: the two-field floor discarded the one field that
 * *was* printed, and the "could not read" notice only fired when the read threw — so the
 * user got a silent, wholly empty form and concluded the scanner had not run.
 */
describe('a handwritten bill on a printed pad', () => {
  const pad = () =>
    page(
      'AL NOOR OPTICAL',
      'Professional Family Eyecare Center',
      'Bill No.:',
      'PAN No.: 136692342',
      'Kumaripati, Lalitpur',
      'O.Date:',
      'INVOICE',
      'S.N Particulars Qty. Rate Amount',
      'TOTAL',
      'ADVANCE',
      'BALANCE',
    );

  it('keeps the printed PAN instead of discarding it with the empty fields', () => {
    const { fields } = extractFields(pad());
    expect(fields.sellerPan).toBe('136692342');
  });

  it('invents nothing else', () => {
    const { fields } = extractFields(pad());
    expect(fields.billNo).toBeNull();
    expect(fields.total).toBeNull();
    expect(fields.billDateAd).toBeNull();
  });

  it('reports handwriting rather than an unreadable photo', () => {
    // The distinction drives opposite advice: type it in, versus retake the photo.
    expect(extractFields(pad()).handwritten).toBe(true);
  });

  it('does not call a genuinely unreadable photo handwritten', () => {
    // Noise, no labels — nothing proves the page was ever legible.
    const { fields, handwritten } = extractFields(page('WEL COKF', '710 GRIAY SHOPFING', '7'));
    expect(handwritten).toBe(false);
    expect(fields.total).toBeNull();
    expect(fields.sellerPan).toBeNull();
  });

  it('still shows the crop for the field it did read', () => {
    expect(extractFields(pad()).boxes.sellerPan).toBeDefined();
  });
});

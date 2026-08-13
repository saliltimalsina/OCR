/**
 * Eligibility gate.
 *
 * Rules (a)-(d) are verbatim from prize.ird.gov.np — see docs/portal-facts.md §4.
 * The NPR 100 floor comes from the published programme rules.
 *
 * Two things this module is careful about:
 *
 * 1. "We couldn't read this bill" and "this bill doesn't qualify" are completely
 *    different messages to someone standing at a counter. Missing fields and
 *    ineligibility produce different reason codes so the UI can style them
 *    differently — ineligible is never rendered as an extraction failure.
 *
 * 2. The electronic-payment block is **safety critical**, not a convenience.
 *    QR and card bills are auto-enrolled by the bank or wallet already; manually
 *    enrolling one again is a duplicate entry, and the portal states that a false
 *    entry forfeits any prize and may carry penalties under prevailing law.
 */

import { adToBs, fiscalYearOf } from './bs-date';
import { isValidPan } from './pan';
import { toDevanagari } from './numerals';
import type {
  BillContext, BillFields, Category, EligibilityResult, Reason,
} from './types';

/** Minimum billed total, in rupees. */
export const MINIMUM_TOTAL = 100;

const CATEGORIES_EXCLUDED_BY_RULE_C: Category[] = [
  'excludedTelecom',
  'excludedElectricity',
  'excludedTransport',
  'excludedAirline',
];

/**
 * Merchant-name patterns for the rule (c) exclusions.
 *
 * A first pass only — the long tail gets classified by the extraction model. Keep
 * this list conservative: a false exclusion tells someone a valid bill doesn't
 * qualify, which is worse than letting an ineligible one through to the portal.
 */
const EXCLUDED_MERCHANT_PATTERNS: Array<{ re: RegExp; category: Category }> = [
  { re: /\b(nepal\s*tele(com)?|ntc|ncell|smart\s*cell|worldlink|subisu|vianet|classic\s*tech|dish\s*home)\b/i, category: 'excludedTelecom' },
  { re: /(नेपाल\s*टेलिकम|एनसेल|वर्ल्डलिंक)/, category: 'excludedTelecom' },
  { re: /\b(nepal\s*electricity|nea\b|electricity\s*authority)\b/i, category: 'excludedElectricity' },
  { re: /(विद्युत\s*प्राधिकरण|नेपाल\s*विद्युत)/, category: 'excludedElectricity' },
  { re: /\b(airlines?|airways|buddha\s*air|yeti\s*air|shree\s*air|himalaya\s*airlines)\b/i, category: 'excludedAirline' },
  { re: /\b(petrol(eum)?\s*pump|fuel\s*station|transport(ation)?\s*(pvt|service)|bus\s*(service|sewa))\b/i, category: 'excludedTransport' },
];

/**
 * Best-effort category detection from a merchant name. Returns null when nothing
 * matches — the caller should then fall back to whatever the model reported
 * rather than assuming eligibility.
 */
export function detectExcludedCategory(merchantName?: string | null): Category | null {
  if (!merchantName) return null;
  for (const { re, category } of EXCLUDED_MERCHANT_PATTERNS) {
    if (re.test(merchantName)) return category;
  }
  return null;
}

function reason(
  code: Reason['code'], blocking: boolean, en: string, ne: string,
): Reason {
  return { code, blocking, en, ne };
}

/**
 * Decide whether a bill can be manually enrolled.
 *
 * `eligible` is true only when nothing blocking was found. Non-blocking reasons
 * are warnings the UI should show without preventing the hand-off.
 */
export function checkEligibility(
  fields: BillFields,
  context: BillContext,
): EligibilityResult {
  const reasons: Reason[] = [];
  const now = context.now ?? new Date();

  // Order matters. The programme's own rules are checked first because they are
  // absolute: an electricity bill is outside the programme however it was paid, so
  // telling someone "your wallet already enrolled it" would be plainly wrong. The
  // payment-method note is added at the end, once we know the bill would otherwise
  // have qualified.

  // --- Rule (d) and PAN format ---
  if (!fields.sellerPan) {
    reasons.push(reason(
      'RULE_D_NO_PAN', true,
      'This bill has no seller PAN. Purchases from sellers without a PAN cannot take part.',
      'यो बिलमा बिक्रेताको स्थायी लेखा नम्बर छैन। स्थायी लेखा नम्बर नभएको बिक्रेताबाट गरिएको खरिद सहभागी हुन सक्दैन।',
    ));
  } else if (!isValidPan(fields.sellerPan)) {
    reasons.push(reason(
      'INVALID_PAN', true,
      'The seller PAN must be exactly 9 digits. Check it against the bill.',
      'बिक्रेताको स्थायी लेखा नम्बर ९ अंकको हुनुपर्छ। बिलसँग मिलाउनुहोस्।',
    ));
  }

  // --- Amount ---
  if (fields.total === null) {
    reasons.push(reason(
      'MISSING_TOTAL', true,
      'We could not read the bill total. Enter it yourself to continue.',
      'बिलको कुल रकम पढ्न सकिएन। अगाडि बढ्न आफै लेख्नुहोस्।',
    ));
  } else if (fields.total < MINIMUM_TOTAL) {
    // Devanagari numerals in the Nepali string. Interpolating the ASCII constant
    // would drop `100` into an otherwise fully Devanagari sentence.
    reasons.push(reason(
      'BELOW_MINIMUM', true,
      `Bills below Rs ${MINIMUM_TOTAL} cannot take part in the programme.`,
      `रु ${toDevanagari(String(MINIMUM_TOTAL))} भन्दा कमको बिल कार्यक्रममा सहभागी हुन सक्दैन।`,
    ));
  }

  // --- Bill number ---
  if (!fields.billNo) {
    reasons.push(reason(
      'MISSING_BILL_NO', true,
      'We could not read the bill number. Enter it yourself to continue.',
      'बिल नम्बर पढ्न सकिएन। अगाडि बढ्न आफै लेख्नुहोस्।',
    ));
  }

  // --- Date ---
  if (!fields.billDateAd) {
    reasons.push(reason(
      'MISSING_DATE', true,
      'We could not read the bill date. Enter it yourself to continue.',
      'बिलको मिति पढ्न सकिएन। अगाडि बढ्न आफै लेख्नुहोस्।',
    ));
  } else {
    if (fields.billDateAd.getTime() > now.getTime()) {
      reasons.push(reason(
        'FUTURE_DATE', true,
        'The bill date is in the future. Check the date on the bill.',
        'बिलको मिति भविष्यको देखिन्छ। बिलमा लेखिएको मिति जाँच्नुहोस्।',
      ));
    } else if (fiscalYearOf(adToBs(fields.billDateAd)) !== fiscalYearOf(adToBs(now))) {
      reasons.push(reason(
        'OUTSIDE_FISCAL_YEAR', true,
        'This bill is from an earlier fiscal year and can no longer be enrolled.',
        'यो बिल अघिल्लो आर्थिक वर्षको हो र अब दर्ता गर्न मिल्दैन।',
      ));
    }
  }

  // --- Rule (c): excluded categories ---
  const category = context.category ?? detectExcludedCategory(fields.sellerName);
  if (category && CATEGORIES_EXCLUDED_BY_RULE_C.includes(category)) {
    reasons.push(reason(
      'RULE_C_EXCLUDED_CATEGORY', true,
      'Telephone, internet, electricity, vehicle, transport and air-ticket invoices cannot take part in the programme.',
      'टेलिफोन, इन्टरनेट, विद्युत, सवारी साधन, यातायात र हवाई टिकटको बिल कार्यक्रममा सहभागी हुन सक्दैन।',
    ));
  }

  // --- Rule (a): business purchases ---
  if (context.purpose === 'business') {
    reasons.push(reason(
      'RULE_A_BUSINESS', true,
      'Invoices for business purchases cannot take part in the programme.',
      'व्यावसायिक प्रयोजनको खरिद बिल कार्यक्रममा सहभागी हुन सक्दैन।',
    ));
  }

  // --- Rule (b): issued to a government or public body ---
  if (context.recipient === 'government') {
    reasons.push(reason(
      'RULE_B_GOVERNMENT', true,
      'Invoices issued in the name of a government body or public institution cannot take part.',
      'सरकारी निकाय वा सार्वजनिक संस्थाको नाममा जारी भएको बिल सहभागी हुन सक्दैन।',
    ));
  }

  // --- Payment method, last. QR and card bills are auto-enrolled by the bank or
  // wallet; enrolling one again is a duplicate entry, and the portal states that a
  // false entry forfeits any prize and may carry penalties. So it blocks the manual
  // path — but only after the programme's own rules have had their say. ---
  if (context.paymentMethod === 'electronic') {
    reasons.push(reason(
      'ELECTRONIC_AUTO_ENROLLED', true,
      'QR and card payments are enrolled automatically by your bank or wallet. Look for the coupon in that app — do not enroll this bill again.',
      'QR र कार्ड भुक्तानी तपाईंको बैंक वा वालेटले स्वतः दर्ता गर्छ। कुपन त्यही एपमा हेर्नुहोस् — यो बिल फेरि दर्ता नगर्नुहोस्।',
    ));
  }

  return { eligible: !reasons.some((r) => r.blocking), reasons };
}

/**
 * Does this bill satisfy the programme's own rules, setting aside how it was paid?
 *
 * The distinction matters now that the app is also a bill archive. A QR-paid
 * groceries bill is *in* the programme — just enrolled by the wallet rather than by
 * us, and its coupon can still be pasted here. An electricity bill is outside the
 * programme entirely and is kept purely for the user's records.
 */
export function isInProgramme(result: EligibilityResult): boolean {
  return !result.reasons.some(
    (r) => r.blocking && r.code !== 'ELECTRONIC_AUTO_ENROLLED',
  );
}

/** Reasons that mean "not eligible", as opposed to "we couldn't read it". */
const INELIGIBILITY_CODES = new Set<Reason['code']>([
  'RULE_A_BUSINESS', 'RULE_B_GOVERNMENT', 'RULE_C_EXCLUDED_CATEGORY',
  'RULE_D_NO_PAN', 'BELOW_MINIMUM', 'OUTSIDE_FISCAL_YEAR',
  'ELECTRONIC_AUTO_ENROLLED',
]);

/**
 * True when the bill is genuinely ineligible rather than merely unreadable.
 *
 * The UI must style these differently: ineligible is neutral grey with a stated
 * reason, unreadable is an actionable retake or manual-entry prompt.
 */
export function isIneligible(result: EligibilityResult): boolean {
  return result.reasons.some((r) => r.blocking && INELIGIBILITY_CODES.has(r.code));
}

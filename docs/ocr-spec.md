# Extraction spec — web

How a photo of an arbitrary Nepali bill becomes four validated values ready to paste into
prize.ird.gov.np. Companion to `docs/portal-facts.md`, `docs/tech-stack.md`,
`docs/i18n-rules.md`.

**Governing constraint:** bills have no fixed format. Handwritten khata slips, thermal POS
receipts, A5 computerised invoices, faded carbons. No template matching.

---

## 1. Target fields

The portal's form asks for seven values. Only **four** come off the bill — the other three
are profile data stored once and reused on every enrollment.

### From the bill

| Field | Format | Note |
|---|---|---|
| `bill_no` | free text | Observed as short as `727`. Do not assume a pattern. |
| `seller_pan` | 9 digits | Eligibility depends on it. Observed: `136692342` |
| `bill_date` | date | **The form takes AD.** Convert if the bill prints BS. |
| `total` | decimal | Single "billed total amount". |

### From the user's saved profile

`payer_name`, `payer_mobile` (10 digits), `payer_address` — entered once, never extracted.

### Extracted but not submitted

`taxable`, `vat`, `seller_name`. These do not go on the form. They earn their place as
**validators** (§4) and as UX — a merchant name and category make the archive usable.

> The form wants a total, not a VAT breakdown. Optimise extraction for the four fields
> above; treat everything else as supporting evidence.

---

## 2. Pipeline

```
0  Capture       native camera via <input capture>, EXIF rotate, downscale, re-encode
1  Extract       VLM, structured output, Zod schema      ← primary path, not a fallback
2  Normalise     Devanagari → ASCII, confusion map, date parse, currency parse
3  Validate      PAN · 13% total check · eligibility · payment gate · duplicate
4  Route         green confirm / amber verify / red manual
5  Hand off      copyable fields → portal → coupon captured back
6  Learn         log every correction; fingerprint merchants by PAN
```

Stage 1 replaces the on-device OCR tier from earlier drafts. ML Kit has no web build, and
since the image uploads anyway there is no on-device advantage left to protect. Rationale
in `docs/tech-stack.md` §3.

---

## 3. Normalisation

### 3.1 Devanagari digits → ASCII

Unconditional, everywhere, before any parsing. **Canonical storage is always ASCII.**

```
० → 0   १ → 1   २ → 2   ३ → 3   ४ → 4
५ → 5   ६ → 6   ७ → 7   ८ → 8   ९ → 9
```

Both ingest points need this: the user's coupon entry, and the scraped winners list. Note
the portal is inconsistent — the generated coupon renders ASCII, the winners list renders
Devanagari.

### 3.2 Confusion map — digit runs only

Never apply to prose.

```
O o Q D → 0     l I | i ! → 1     Z z → 2     S s → 5
G b → 6         T → 7             B → 8       g q → 9
```

`,` and `.` are routinely swapped on thermal print. Treat the **last** separator as the
decimal point when the trailing group is 1–2 digits; otherwise treat all separators as
thousands markers.

### 3.3 Dates

```regex
DATE_BS   \b20[7-9]\d[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])\b
DATE_AD   \b(19|20)\d{2}[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])\b
```

A leading year in `2070–2099` is BS; `1990–2035` is AD. The ranges don't overlap in
practice. Store both `bill_date_bs` and `bill_date_ad`; **surface AD on the hand-off
screen**, because that is what the form takes.

---

## 4. Validation

Run all of it before showing a single value to the user.

### 4.1 PAN

Exactly 9 digits. Nothing else passes.

### 4.2 Total, proved by arithmetic

Nepal VAT is a fixed 13%, so where a bill prints the breakdown the numbers check each
other:

```
vat    ≈ taxable × 0.13     (±1.00)
total  ≈ taxable + vat      (±1.00)
```

The role here is narrower than in earlier drafts: the form only needs `total`, so this no
longer *derives* fields — it **proves the total was read correctly**. That is still the
most valuable signal in the system, because the odds of three independently mis-read
numbers satisfying the 13% relation to within a rupee are very low. It gives certainty
without trusting a model's self-reported confidence, which is unreliable.

When the breakdown isn't printed, fall back to: `total` is almost always the largest amount
on the bill and usually the last.

### 4.3 Eligibility gate

Verbatim rules in `docs/portal-facts.md` §4. Implemented as:

| Check | Rule |
|---|---|
| Minimum | `total >= 100` |
| Seller PAN | present and 9 digits — rule (d) |
| Category | reject telephone, internet, **electricity**, vehicles, transport, air tickets — rule (c) |
| Buyer type | reject business-purpose invoices — rule (a) |
| Recipient | reject invoices issued to government bodies or public institutions — rule (b) |
| Date | not in the future; within the current fiscal year |

Category rejection is largely a merchant-name problem. Maintain a match list for the
obvious ones — Nepal Telecom, Ncell, Nepal Electricity Authority, WorldLink, Subisu,
airlines, fuel and transport operators — and let the VLM classify the rest.

**Say the right thing.** *"We couldn't read this"* and *"this bill doesn't qualify"* are
completely different messages to someone standing at a counter. An ineligible bill is not
an extraction failure and must not be styled as one.

### 4.4 Payment-method gate — safety critical

QR and card payments are auto-enrolled by the bank or wallet. Manually enrolling one again
is a duplicate entry, and the portal states that a false entry forfeits any prize and may
carry penalties under prevailing law.

So: **payment method is a required input, and the manual path is hard-blocked for anything
but cash.** For QR/card bills, direct the user to look for the coupon in their bank or
wallet app instead. Do not treat this as a soft warning.

### 4.5 Duplicate fingerprint

```
sha256(seller_pan | normalise(bill_no) | bill_date_ad | total)
```

Check on save. Surface as *"you already saved this one"* with a link to the existing record
— not an error.

---

## 5. Confidence routing

| Band | Condition | Behaviour |
|---|---|---|
| **Green** | 13% relation holds (or total unambiguous), PAN 9 digits, date parses, eligible | One-tap confirm. Do not make the user re-verify every field. |
| **Amber** | Total found but unproved, or one field low-confidence | Pre-fill everything; highlight **only** the uncertain fields. |
| **Red** | PAN missing, or total not resolvable | Manual entry, with the photo on screen beside the form. |

Store a per-field confidence map, never one number for the bill.

---

## 6. The correction UI is the product

For a scanning product, the failure path is the product. Design it first.

- Each field sits beside a **crop of the region it came from**. The user verifies visually
  rather than retyping from memory.
- Tapping a field zooms the photo to that region.
- Numeric keypad for amounts and PAN.
- Where a breakdown exists, editing the total re-checks the 13% relation live.
- **Save the photo before extracting, always.** A crash, timeout or bad read must never
  lose a bill. Extraction is a background job over a saved artefact.
- A visible *"couldn't read it"* escape hatch that goes straight to manual entry. Typing
  four fields takes 20 seconds; treating that as a dignified path rather than a failure
  means you can ship before accuracy is good.

---

## 7. Learning loop

Every correction is free training data:

```
{ bill_id, field, extracted_value, user_value, confidence,
  seller_pan, model, app_version, captured_at }
```

Two things it buys:

1. **A real eval set** within a few hundred scans. You cannot buy this.
2. **Merchant fingerprints.** After three consistent bills sharing a `seller_pan`, store
   the field positions and category. Later bills from that merchant validate instantly and
   need less model work. Hand-tune the head of the distribution — Bhat-Bhateni, Big Mart,
   Salesberry, the fuel and QSR chains — and let the long tail go to the model.

---

## 8. Phase 0 benchmark — before any app code

1. Collect **200 real bills**: chain POS, small shop, handwritten, faded, non-VAT, and
   several deliberately ineligible (electricity, telecom, air ticket).
2. Hand-label the four form fields plus expected eligibility verdict.
3. Run the VLM path, plus Tesseract.js and a self-hosted PaddleOCR baseline for comparison.
4. Score **per field**, not per bill: exact-match rate, 13%-validation rate, and
   eligibility-verdict accuracy.

The eligibility metric matters as much as the field metrics — a wrong verdict either sends
someone to fill a form for nothing, or worse, tells them a valid bill doesn't qualify.

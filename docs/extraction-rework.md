# Extraction rework

The extraction layer is wrong. Not buggy — wrong in its design, in a way that more tuning
cannot fix. This is what the evidence says, what it got wrong, and what replaces it.

Everything else in the app — storage, the eligibility rules, the portal hand-off, coupon
tracking, the bilingual foundation — is sound and stays.

---

## 1. What was measured

All of this came from `/debug/ocr` against one real Bhat-Bhateni receipt: thermal print,
photographed sideways on a dark table, creased in four places, WhatsApp-compressed.

| Change | Result |
|---|---|
| Orientation detection (4 probes, confidence-scored) | Correct rotation found. **Necessary** |
| Crop to the document | 48 lines found vs 18 raw. **Helps** |
| Local binarisation (Sauvola) | Confidence fell 54% → 27%. **Hurts** |
| Upscaling the crop to 2400px | Clean receipt lost its 13% proof. **Hurts** |
| Page segmentation mode 6 | Most raw text, but broke label→value pairing. **Hurts** |
| Dropping the Nepali language pack | Confidence rose; it was fitting Devanagari to noise. **Helps** |
| **All 16 combinations of the above** | **0–1 of 4 fields. Every time.** |

Then the same photo through a vision model on a free tier:

```
sellerPan  300142084     ← correct
billNo     311223234-PAT-082/83
billDate   25/03/2083    ← correct, converts to 9 Jul 2026
total       1034         ← correct
sellerName BHAT-BHATENI SUPER MARKET (PATAN)
```

Stable across repeated runs on total, date and merchant. **The PAN flipped between
`...084` and `...034`**, which matters and is dealt with below.

**Conclusion.** Tesseract reads crisp images and does not read phone photos of thermal
receipts. That is the actual input distribution. It was chosen because it is free at any
scale — a good reason that turned out to be answering the wrong question.

---

## 2. Three architectural mistakes

### 2.1 It optimised for filling fields instead of refusing to

The failure that made this obvious: a bill date shown as `20/03/2003`, converted and
displayed as "6 Chaitra 2059", **with no warning and no flag** — while the crop directly
above it plainly read `25/03/2083`. And a total of `10`, lifted out of the words "EXCHANGE
WITHIN 7 DAYS" in the footer.

Both were *presented as answers*. A user cannot tell a confident wrong value from a right
one, which makes it strictly worse than an empty box. An empty box costs twenty seconds of
typing; a wrong PAN costs the enrollment.

The extractor had a "largest amount on the page wins" fallback for the total and no range
check on years. Both were choices to always produce something.

### 2.2 It tried to parse layout, and bills have no layout

Label-proximity scanning assumes a shape: a label, then its value, nearby. Real bills are
handwritten khata slips, thermal POS rolls, A5 computerised invoices, abbreviated tax
invoices, carbon copies. There is no shape. Every new format needs another label variant,
another positional prior, another special case — an unbounded list of heuristics chasing an
unbounded set of formats.

A vision model reads *semantically*. It does not need the layout to be consistent, which is
precisely why it works on the receipt the heuristics could not touch.

### 2.3 Confidence existed and was thrown away

`OcrLine.confidence` and per-word confidence were both captured from Tesseract and then
never used in scoring or gating. The engine was saying "I am 20% sure of this" and the app
was rendering it into an input box as fact.

---

## 3. The architecture

Three ideas, in order of importance.

### 3.1 Invert the tiers: semantic first, heuristic as the offline fallback

```
Photo captured
   │
   ├─ 1. Vision model            ← primary. Free tier. Reads real photos.
   │      two reads for critical fields; disagreement → leave empty
   │
   ├─ 2. On-device OCR           ← fallback: offline, no key, or model unavailable
   │      cropped, upright, greyscale, Latin, confidence-gated
   │
   └─ 3. Manual entry            ← always present, never framed as failure
              │
              ▼
      4. VALIDATION GATE  ← ours, cheap, and the only thing that actually verifies
              │
              ▼
      5. Per-field trust  → what the user sees
```

The model becomes the default path for camera captures. Tesseract stays for offline and for
anyone without a key — it is genuinely useful there, and it costs nothing.

This is not "use AI instead". Step 4 is where correctness lives, and it is entirely ours.

### 3.2 Verification, not extraction

Extraction produces candidates. **Nothing reaches a field until something vouches for it.**
Four independent verifiers, in descending strength:

| Verifier | Applies to | Strength |
|---|---|---|
| **13% VAT relation** | total, taxable, vat | Near-proof. Three mis-read numbers essentially never satisfy it to within a rupee. |
| **Two-read agreement** | every field | Strong. Two independent model reads that agree on a PAN are trustworthy; one is not. The PAN flip-flop above is exactly this failure. |
| **Format + range** | PAN (9 digits), date (current or previous fiscal year), total (≥ Rs 100) | Cheap, catches the `2003`/`2083` class outright. |
| **Label vouching** | total | Weak. Required, never sufficient. |

Fields that satisfy nothing arrive **empty**, with the crop shown and an honest label.

The second verifier is the new one and it directly answers the PAN instability: run the
model twice, compare field by field, and keep only what agrees. Two free-tier calls instead
of one. Never shows a wrong PAN.

### 3.3 Per-field provenance, not one band per bill

Replace the single green/amber/red band with a per-field trust level, because that is the
granularity the user acts on:

| Level | Meaning | Presentation |
|---|---|---|
| `verified` | Arithmetic proved it, or two reads agreed | Filled, quiet |
| `read` | One source, plausible, unverified | Filled, marked "check this" |
| `guessed` | Below threshold or unvouched | **Empty**, with the crop and "we couldn't read this" |
| `typed` | The human entered it | Filled, authoritative — never overwritten by a re-read |

Only `verified` and `typed` may be pasted into the portal without the user looking. That is
the rule the whole screen should express.

`typed` also fixes something currently broken: an assist re-read overwrites everything,
including values the user corrected by hand.

---

## 4. Capture is upstream of all of it

The single highest-leverage unbuilt thing. A receipt filling 40% of the frame gives the
engine ~8px of x-height where it needs ~20 — and no amount of downstream cleverness recovers
information the camera never captured.

- **Live framing overlay** with edge detection, so the guidance is visual rather than a list
  of instructions nobody reads.
- **Reject-and-retake before saving**: blur below a Laplacian-variance floor, or a detected
  document under ~50% of frame area → ask for another shot then and there.
- Keep the written tips; they are cheap. But an overlay is worth more than all four of them.

---

## 5. What happens to the existing code

| | Fate |
|---|---|
| `rules/vat.ts` — the 13% prover | **Keep.** The strongest verifier and entirely ours. |
| `rules/eligibility.ts` | **Keep.** Verbatim from the portal, well tested, unrelated to extraction. |
| `rules/numerals.ts`, `bs-date.ts`, `pan.ts`, `money.ts` | **Keep.** Normalisation and formatting are correct and load-bearing. |
| `rules/extract.ts` — label scanning | **Demote.** Becomes the offline path only. Stops deciding what the user sees. |
| `image/document.ts` — crop detection | **Keep.** Measured to help, and helps the model too. |
| `image/document.ts` — Sauvola | **Keep, unused by default.** Measured to hurt on thermal; may win on flatbed scans. |
| `ocr-prep.ts` upscaling | **Already removed.** Measured harmful. |
| `assess()` single band | **Replace** with per-field trust. |

Nothing is deleted. The heuristic extractor is a legitimate offline fallback; it was just
never fit to be the primary source.

---

## 6. Order of work

**Done today** — the two outright lies:

- [x] Date range check. `2003` no longer accepted as a bill year; `2083`→`2003` is the
      commonest OCR slip there is and it was sailing through.
- [x] Total requires a label plus a score floor. The "largest number wins" fallback is gone,
      so `10` can no longer be lifted out of a sentence.
- [x] OCR confidence gates every field. Below 0.55 the box stays empty.
- [x] Six regression tests pinned to the real failure.

**Next, in order:**

1. **Two-read agreement in the model path.** Directly kills the PAN instability. Small: one
    extra call plus a field-by-field comparison.
2. **Per-field trust model.** Replaces `assess`'s single band; drives the review screen.
3. **Invert the tiers** so a camera capture goes to the model first, with Tesseract as the
    offline fallback.
4. **`typed` provenance**, so a re-read never overwrites a human correction.
5. **Capture overlay** with edge detection and reject-before-save.
6. **The 200 bills.** Still the only way to know the real hit rate — but now there is a
    harness (`/debug/ocr`) and a metric that means something: *fields verified*, not fields
    filled.

---

## 7. The one-line version

Stop trying to read every bill. Read the ones you can, prove what you read, and be honest
about the rest — because a filled field the user can't trust is worth less than an empty one.

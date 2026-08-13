# How bills get read — final form

Bills are not consistent. A thermal POS roll, a laser-printed A5 invoice, an electricity
bill, a handwritten khata slip — photographed flat or at an angle, creased or smooth, on a
dark table or a white one. Any design that assumes a shape breaks on the next bill.

So the architecture assumes almost nothing about the bill, and instead does three things:
**read it several ways, prove what it read, and refuse to guess.**

---

## Where it stands

Measured end-to-end through the app, on four photographs of three real bills:

| Bill | Fields | Notes |
|---|---|---|
| Bhat-Bhateni thermal, creased | **8/9** | bill number off by one digit: `083/83` for `082/83` |
| Bhat-Bhateni thermal, one item | **9/9** | |
| Al Noor Optical, **handwritten** | **9/9** | values in pen; flagged itself as handwriting |
| Bhat-Bhateni, photographed sideways | 3/4 | `SI` read as `31`; orientation costs the bill number |
| Synthetic printed receipt | **9/9** | regression fixture |

Add a bill to `scripts/fixtures/bills.json` whenever one reads badly and run
`npm run bench`. That is the difference between "the OCR is shit" and a number that goes up.

### How much of this is the model

Measured by removing it — `npm run bench:device` runs the same fixtures through the on-device
engines alone:

| | With the model | Device only |
|---|---|---|
| Bhat-Bhateni, creased | 4/4 | 3/4 — no bill number |
| Bhat-Bhateni, one item | 4/4 | 3/4 — no bill number |
| Al Noor Optical, handwritten | 4/4 | **0/4** |
| **Total** | **11/12** | **6/12** |

So the model is not an accuracy garnish on a working OCR stack — it is half the field yield,
and on handwriting it is all of it. Two consequences worth stating plainly:

- **Every value the user sees comes from the model** whenever it is reachable. PP-OCR
  contributes verification and the crop boxes, not the readings.
- **A quota wall degrades the app quietly, from 92% to 50%**, and handwritten bills stop
  working altogether. That is the cost of the dependency, and it is the argument for keeping
  the device path healthy rather than letting it rot.

---

## The pipeline

```
Photo
  │
  ├─ 0  Save the photo first. A crash or a bad read must never lose a bill.
  │
  ├─ 1  Find the bill in the frame        crop to the paper (Otsu + projections)
  │     Work out which way up             4 cheap probes, scored on confidence
  │
  ├─ 2  READ IT — vision model            Gemini Flash Lite, one read
  │     Every value quotes its line       unquoted values are discarded server-side
  │
  ├─ 3  VERIFY IT — PP-OCR, on device     an independent instrument, not a second sample
  │     Runs in parallel, costs nothing   agreement on a value = something else vouched
  │
  ├─ 4  PROVE IT                          13% VAT · agreement · format · range
  │
  └─ 5  Per-field trust                   verified / read / guessed / typed
```

Manual entry sits alongside every step, never framed as a failure. Four fields, twenty
seconds — and for a handwritten slip it is the only honest path.

---

## Why the model reads and Baidu checks

The model is the reader because it is the only one that reads a *photograph* — and the only
one that reads handwriting at all. PP-OCR is the verifier because it is the only free reader
that is genuinely *independent*.

That distinction is the point. The model's remaining failure is not garbled output, it is one
wrong digit stated with complete confidence: a PAN of `300142094` where the paper says
`...084`. Sampling the same model twice does not catch it — same prompt, same image, same
bias, so it agrees with itself on mistakes as readily as on successes. PP-OCR is a different
architecture trained on different data, it runs on the device for free, and it read that PAN
correctly. So it runs on every bill now, in parallel, and where both engines produce the same
value that value has been vouched for by something other than its own author.

Cost: none. No extra requests, and the device read finishes inside the model call.

## Why two on-device engines

Measured on the same photo, same crop, same orientation:

| | real phone photo | clean printed receipt |
|---|---|---|
| **Tesseract** | 0/4 fields · 60% conf | 4/4 · 13% proved |
| **PP-OCRv6 tiny** | 2/4 fields · 89% conf | 3/4 |

They fail differently, and that is the whole point. PP-OCR's models are trained on
photographs: it returned `VATNo:300142084` where Tesseract returned
`WEL COKF 710 GRIAY SHOPFING`. Tesseract reads crisp print better, because its whole-line
output keeps labels attached to their values and the 13% relation resolves.

Both are free and both run on the device, so there is nothing to save by picking one. Run
both, rank by fields found with a proved total counting extra, keep the winner.

`PP-OCRv6 tiny` over the larger `mobile` set on measurement, not size alone: **higher**
confidence (89% vs 86%), 2.5× faster, and 3.5× smaller (6.2 MB vs 21 MB).

---

## What "prove it" means

Nothing reaches a field until something vouches for it. Four verifiers, strongest first:

| Verifier | Covers | Strength |
|---|---|---|
| **13% VAT relation** | total | Near-proof. Three mis-read numbers essentially never satisfy `vat ≈ taxable × 0.13` and `total ≈ taxable + vat` to within a rupee. |
| **Two-read agreement** | every field | Strong. The server model returned a PAN of `…084` on some runs and `…034` on others; two reads that agree is evidence, one is not. |
| **Format + range** | PAN 9 digits · date within this or last fiscal year · total ≥ Rs 100 | Cheap, and catches the `2083`→`2003` class outright. |
| **Label vouching** | total | Required, never sufficient. |

And three refusals, each one a bug that shipped and got fixed:

- **A derivation is never its own evidence.** `proveTotal` fills taxable and VAT in from a
  lone total as a convenience. Persisting those made the check confirm its own arithmetic —
  a garbage total of `8` was reported as "the total is right".
- **One value is not a read.** Two fields must survive validation before *any* are offered.
  One filled box in an empty form reads as partial success rather than a failed read; a real
  bill produced nothing but a stray `7` that way.
- **A label must be a label.** Substring matching let footer prose license values —
  `bill` inside "Current Bill's Earned Point", `10` out of "EXCHANGE WITHIN 7 DAYS".

## Labels survive being misread

Because a label is what licenses a value, a mangled label costs the value. Real output from
a real receipt: `VAT No` came back as `VATNo:` with no space, and `Bill` as `Bi11`. So label
matching folds the OCR confusions (`0`→`o`, `1`→`l`, `5`→`s`, `8`→`b`), accepts a
space-stripped prefix, handles the fullwidth colon PP-OCR emits on mixed-script bills, and
recognises the `Bill:` / `Bill#` form on the raw text where the separator survives.

Those folds apply to **labels only**. `0`→`o` on a PAN would be a disaster.

## Detection engines split regions

PP-OCR returns each text region separately, so `Grand Total` and `4,520.00` arrive as two
neighbouring entries rather than one line. That makes "the label is in the previous region"
the *normal* case rather than a weak fallback — scoring it at 0.7 pushed real totals below
the acceptance floor and lost them. It is 0.9 now.

---

## Per-field trust

One band for a whole bill is the wrong granularity — people fix fields, not bills.

| Level | Earned by | Shown as |
|---|---|---|
| `verified` | 13% relation, or two reads agreeing | Filled, green, "Confirmed by the maths" / "Checked twice" |
| `read` | One source, validated | Filled, amber, "Read once — check it" |
| `guessed` | Nothing vouched for it | **Empty**, with the crop |
| `typed` | The human entered it | Filled, "You entered this" — never overwritten by a re-read |

Only `verified` and `typed` may go to the portal without the user looking. The badges name
the *evidence*, not a number: "checked twice" means something to a person, "87% confident"
does not.

---

## Known limitations

**PP-OCR fetches from CDNs on first use** — the ONNX runtime from jsDelivr, the models from
Baidu. Tesseract is fully self-hosted; PP-OCR is not, and that is a real gap against the
offline promise. Self-hosting was attempted and blocked: onnxruntime-web 1.27 resolves to
its WebGPU (`jsep`) binary regardless of `backend: 'wasm'`, and the library's prebuilt
worker has that path compiled in where no bundler alias reaches. Serving the jsep binary
instead means a 27 MB download. Routes out: pin an older onnxruntime-web, or use a wrapper
that doesn't ship a prebuilt worker.

**The server read is quota-bound, but far less than I first thought.** The free tier's error
reads `limit: 20`, which I took for twenty requests for the entire project — ten bills, ever,
which is why the model was wired as an opt-in escalation. It is twenty **per minute**; the
same error says `Please retry in 58s`. At one read per bill that is a bill every three
seconds, sustained, for free.

So the model is now the primary reader and the device engines are the fallback — for offline
use, for anyone without a key, and for the minute after somebody scans twenty bills. A `429`
still falls back to the device rather than abandoning the read.

**Handwritten bills will not read** — and they are common. An optical shop's invoice pad is
typeset for the shop name, the `Bill No.:` and `PAN No.:` labels and the
`TOTAL / ADVANCE / BALANCE` rows; the bill number, the date and every amount are ballpoint.
No engine here reads those, and the vision model barely does.

What the app owes such a bill is not a better read but honest handling, and it got that wrong
twice over:

- The two-field floor discarded the **printed PAN**, the one machine-readable field on the
  page. A nine-digit number beside the words `PAN No.` vouches for itself — exact format,
  explicit label, nothing else on a bill shaped like it — so it now survives alone.
- The "could not read the bill" notice was only raised when the read *threw*. A read that
  completed and found nothing said nothing at all, so the user saw a silent empty form and
  concluded the scanner had not run. That was the actual complaint, and it was a UI bug rather
  than an OCR one.

Handwriting is now detected and named as itself, by counting **labels** rather than values:
three or more labels found proves the photo was legible, so recovering no values from it means
the values were not printed. The advice is the opposite of the unreadable case — *type these
in, no scanner will get them* versus *retake the photo* — and telling someone to retake a
sharp photo of a handwritten bill is advice that cannot possibly work.

**Capture quality dominates everything.** A receipt filling 40% of the frame gives the
engine ~8px of x-height where it wants ~20, and nothing downstream recovers information the
camera never captured. The scan screen carries four tips; a live framing overlay with edge
detection is the highest-value unbuilt thing in the product.

---

## The one-line version

Read it every way that's free, keep the best, prove what you can, and leave the rest empty —
because a filled field the user can't trust is worth less than an empty one.

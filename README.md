# Bill — बिल

## Running it

```bash
npm install && npm run dev     # http://localhost:3001
```

The port is pinned to **3001** deliberately. Port 3000 is taken by another project on this
machine (`nepse/web`, "NEPSE Terminal"), and Next silently moves to the next free port when
3000 is busy — so `npm run dev` printed 3001 while the browser sat on 3000 showing a different
application entirely. That app has no `/api/extract`, so bills appeared to save and never read,
which looks exactly like broken OCR. Pinning the port removes the ambiguity.

Checks: `npm test` (unit) · `npm run e2e` · `npm run bench` (model accuracy on real bills) ·
`npm run bench:device` (accuracy without the model) · `npm run ocr` · `npm run bulk`.
The browser-driven ones need Chrome started with `--remote-debugging-port=9222`.


**A bill archive that also plays the lottery for you.**

Keep every bill — groceries, electricity, anything. Enroll the ones that qualify in Nepal's
taxpayer prize programme in seconds. Hold every coupon in one list wherever it came from.
And get told if one wins while there's still time to claim.

**Plans:** [product & design](https://claude.ai/code/artifact/2f919e2f-beeb-4617-b5c7-f79b42006e4e) ·
[build plan](https://claude.ai/code/artifact/e9a8c1fa-55a7-45d2-a142-527225b401ba)

```bash
npm run dev        # http://localhost:3000 — nothing else needed
npm test           # 119 unit tests over the rules engine and winners parser
npm run lint
npm run build

# Browser checks — need Chrome on :9222 (see scripts/README note below)
npm run e2e        # 22 checks: enrollment, archive paths, gates, storage, overflow
npm run overflow http://localhost:3000 390
npm run ocr http://localhost:3000 /path/to/a/receipt.png   # 9 checks on the real OCR path
```

---

## Status

| | |
|---|---|
| Rules engine — `src/lib/rules/` | Done, exhaustively tested |
| Bilingual foundation — `src/lib/i18n/` | Done. Nepali default, Anek self-hosted, script-aware metrics |
| Local storage — `src/lib/store/` | Done. IndexedDB, no server, no accounts |
| Capture → correct → hand off → coupon | **Working end to end** |
| Archive of non-eligible bills (incl. utilities) | Working — first-class, not a consolation |
| Automatic win check on app open | Working |
| Bills list, detail, prizes, settings, analysis | Working |
| Winners feed + local matching | Working; parser needs real markup (see below) |
| PWA + offline shell + local win notification | Wired |
| Reading bills | **Two on-device engines, best result wins** — PP-OCRv6 tiny + Tesseract. See `docs/reading-bills.md` |
| Per-field trust | `verified` / `read` / `guessed` / `typed`, shown on each field |
| Server read | Opt-in escalation (`/api/extract`), two reads compared for agreement. Quota-bound; falls back to the device |
| Ask Bill | Visibly disabled — no backend, and it isn't why anyone would use this |

## Two purposes, not one

Saving a bill and enrolling a bill are separate questions. Every bill is worth keeping; only
some can be entered in the draw.

| Bill | Kept? | In the draw? | What the app does |
|---|---|---|---|
| Cash, passes the rules | yes | yes | Hands you the seven fields to paste into the portal |
| QR / card | yes | yes — by your bank or wallet | Explains where the coupon is, and lets you paste it in so one list covers everything |
| Electricity, telecom, transport, air tickets, business | yes | never — rule (c)/(a) | Says so plainly and files it under **Utilities** in your spending |

Recurring bills get their own spending slice rather than being buried in "Other" — they never
enter the draw, but month to month they're the most useful thing in the archive.

**Win-checking runs on its own.** The app checks published draws against your coupons every
time you open it, at most twice a day. Enrollment is a one-minute task you initiate; noticing
a win inside a 15-day window against a government list is the job you can't reasonably do by
hand.

## The flow

1. **`/scan`** — asks how the bill was paid *first*. Either answer lets you save the bill;
   QR/card additionally explains that its coupon is in the wallet app, because re-enrolling
   an auto-enrolled bill is a rule violation with stated legal consequences.
2. Photo via the OS camera (`<input capture>`), then EXIF-rotated, downscaled to 1600px and
   re-encoded — which also strips GPS. **Saved before anything reads it.**
3. **`/bills/[id]/review`** — Tesseract reads it in the background; each field shows a crop
   of where its value came from. The 13% VAT relation is checked live. Manual entry is a
   first-class path, not a fallback.
4. **`/bills/[id]/enroll`** — the seven portal fields, each individually copyable, the date
   in **AD** because that is what the portal's picker takes, and the three personal fields
   filled from your saved profile. Then the portal opens in a new tab.
5. Paste the returned coupon number back. It lands in the wallet.
6. **`/prizes`** — checks the published winners against your coupons and counts down the
   15-day claim window. A coupon from eSewa, Khalti or a bank app goes in via
   `/bills/[id]/coupon`, so the check covers every coupon you hold, not just ours.

## Architecture worth knowing

**No server, no database, no accounts.** Everything lives in IndexedDB. The only server-side
code is `/api/winners`, which fetches the *public* winners list and returns normalised JSON;
matching happens on the device. So nothing about which coupons you hold or what you bought
ever leaves your browser — and there is no backend to run.

**The trade-off is stated in the UI**: browser storage is evictable and doesn't follow you to
another device, so keep the paper bill until the claim window closes.

**Tesseract's runtime is self-hosted.** By default tesseract.js pulls its worker, wasm
core and language data from the jsDelivr CDN — about 15 MB on a cold start. That would have
broken three claims above: offline support, "nothing about your scanning leaves the device",
and cheapness on Nepali mobile data. `scripts/vendor-tesseract.mjs` copies the assets out of
node_modules at build time into `public/tesseract/` (gitignored, regenerated by `prebuild`),
and the service worker caches them cache-first. First scan now pulls **~9.4 MB from our own
origin**, once; every scan after that is fully offline.

**Turnstile means we never auto-submit.** The portal's form is bot-protected and warns about
unauthorised submissions. The app is a clipboard and a checklist.

**The 13% VAT relation proves the total was read right.**

```
vat   ≈ taxable × 0.13   (±1.00)
total ≈ taxable + vat    (±1.00)
```

Three independently mis-read numbers essentially never satisfy that to within a rupee — so
it gives certainty without trusting a model's self-reported confidence. `solveFromCandidates`
searches the candidate sets for the assignment that satisfies it, which is what replaces
per-merchant templates.

## Zero recurring cost

Vercel Hobby · Tesseract.js client-side (free at any user count, because it runs on the
user's device) · Anek fonts are OFL, self-hosted by `next/font` · IndexedDB · daily Vercel
Cron on `/api/winners`. **No SMS** — no free tier exists for Nepali gateways, so the win
alert relies on a local service-worker notification (Chrome/Android) plus an in-app state
loud enough to carry it on iOS.

## Optional: the vision-model fallback

Tesseract handles clean bills. It does **not** handle creased, faint, angled or
heavily-compressed photos — measured, not assumed: a real Bhat-Bhateni receipt yielded 7
usable lines out of ~25 even after every local improvement. That class of photo needs a
vision model.

`/api/extract` does it, and the review screen offers **"Read it on the server"** whenever
the local read leaves fields empty. It's opt-in per bill, and the result goes through the
*same* 13% validation as a local read — a model's failure mode is a confident, plausible,
wrong number.

```bash
cp .env.example .env.local
```

Then set **one** of:

- `GOOGLE_GENERATIVE_AI_API_KEY` — from [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
  Free tier, no card, no Vercel account. Rate-limited rather than billed.
- `AI_GATEWAY_API_KEY` — Vercel AI Gateway. Includes free credits, adds provider failover
  and cost tracking, and is the right choice once this is deployed.

The route prefers the Google key when both are present, because that is the path someone
picks deliberately and the one that costs nothing.

Without a key the route returns `501 not-configured` and the UI says so plainly. Nothing
else changes: on-device OCR and manual entry work exactly as before.

## Before this goes live

1. **Capture real winners markup.** `src/lib/winners/parse.ts` is deliberately
   structure-agnostic and throws loudly rather than returning an empty list — but it has
   never seen the real page. Save one to `src/lib/winners/fixtures/` and tighten the parser.
2. **The fifteen-minute portal test** — enroll a bill, note Enrollment History reads `1`,
   clear cookies, reload, then try another browser. If history is cookie-scoped, the coupon
   wallet is a genuine unserved need. See `docs/portal-facts.md` §8.
3. **200 real bills.** Still the only input that can't be coded around, and the only way to
   know whether Tesseract is good enough or the VLM fallback is needed. `docs/ocr-spec.md` §8.

## Docs

| Path | What it is |
|---|---|
| `docs/reading-bills.md` | **How bills get read — the final design, and the measurements behind it** |
| `docs/extraction-rework.md` | Why the first extraction design was wrong |
| `docs/portal-facts.md` | Verified mechanics of prize.ird.gov.np — observed, not inferred |
| `docs/build-plan.md` | The sequenced plan this was built from |
| `docs/tech-stack.md` | Stack decisions, including the zero-budget constraint in §0 |
| `docs/ocr-spec.md` | Extraction pipeline, validation, correction UI, benchmark |
| `docs/i18n-rules.md` | Numerals, lakh grouping, BS dates, typography constraints |
| `design/tokens.css` | Contrast-checked colour, dual-script type metrics, light and dark |

## Browser checks

`scripts/e2e.mjs`, `check-overflow.mjs` and `screenshot.mjs` drive Chrome over CDP. Start it
first:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --headless=new --disable-gpu --hide-scrollbars \
  --remote-debugging-port=9222 --user-data-dir=/tmp/bill-cdp about:blank &
```

Note: `--window-size` is **not** honoured for screenshots in current headless Chrome — it
renders at a default width and crops, which looks exactly like a horizontal-overflow bug.
That is why these scripts set device metrics over CDP instead. `check-overflow.mjs` reports
`scrollWidth` per element and is the trustworthy measurement.

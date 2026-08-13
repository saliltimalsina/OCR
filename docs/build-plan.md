# Build plan

> **Status:** phases 0–3 are built and verified — 119 unit tests, 22 browser checks, lint
> and build clean.
>
> **Scope widened since this was written.** The app is a bill archive *and* a prize tracker,
> not only an enrollment helper. That changed three things: capture is offered for every bill
> including QR/card and electricity; a QR-paid bill is now its own state (`autoEnrolled`) with
> its wallet coupon pasteable here so one list covers everything; and utilities became a real
> spending category instead of folding into "Other". Programme rules are now checked *before*
> payment method, because an electricity bill is outside the draw however it was paid — saying
> "your wallet enrolled it" would have been plainly wrong.
>
> What remains is listed under *Still open* at the foot of this file, and all of it needs
> inputs that can't be written in code: real winners markup, the portal history test, and
> 200 real bills.

From the base to a working product. Ordered so each phase ships something
useful on its own, and so the riskiest unknowns get resolved before anything is built
on top of them.

---

## Where we are

| | State |
|---|---|
| Rules engine — `src/lib/rules/` | Done. Drives status, eligibility and the confidence band. |
| Bilingual foundation — `src/lib/i18n/` | Done. Nepali default, Anek self-hosted, script-aware metrics. |
| Local storage — `src/lib/store/` | Done. IndexedDB, no server, no accounts. |
| Capture → correct → hand off → coupon | Working end to end, verified in a browser. |
| Bills, prizes, settings, analysis | Working. |
| Winners feed + local matching | Working; parser has never seen the live markup. |
| OCR | Wired; accuracy unmeasured until the bill set exists. |

---

## 0 · Finish what's half-built

Small, but these block Phase 1. Do them first.

- [x] **`OcrLine` has no bounding box.** `src/lib/rules/types.ts` carries only `y`. The
      correction UI needs a crop of the region each field came from, and label→value
      proximity on the same line needs `x`. Extend to `{ text, bbox: {x, y, w, h}, confidence }`
      with normalised 0–1 coordinates, and update `extract.ts` to use `x` for
      same-line proximity instead of treating a whole line as one blob.
- [x] **Dark mode isn't wired.** `design/tokens.css` has the full dark palette;
      `src/app/globals.css` never references it. Port the `@media (prefers-color-scheme: dark)`
      and `[data-theme]` blocks into the Tailwind theme layer.
- [x] **Sidebar links 404.** `/bills`, `/prizes`, `/analysis`, `/settings`, `/scan` don't
      exist. Add route stubs so navigation isn't broken while the rest lands.
- [x] **Delete `src/lib/mock.ts`** once the store exists — it's referenced by six
      components, so this is the seam to design against.
- [x] Non-functional controls: the ⌘K search input, the Ask Bill chips and its form.
      Either wire, disable, or mark clearly. A control that looks live and does nothing
      is worse than one that isn't there.

---

## 1 · Make it real — capture → correct → hand off

The whole point of the app. Nothing here needs a server.

### 1.1 Storage (IndexedDB)

- [x] Schema via `idb`: `bills`, `billFields`, `coupons`, `corrections`, `profile`,
      `images` (blobs). Version + migration path from day one.
- [x] Hooks: `useBills`, `useBill(id)`, `useCoupons`, `useProfile`. Replace `mock.ts`.
- [x] **Save the photo before extracting, always.** A crash, a timeout or a bad read must
      never lose a bill. Extraction is a background job over a saved record.
- [x] Quota handling: `navigator.storage.estimate()`, warn near the limit, and be honest
      that browser storage is evictable — tell people to keep the paper bill until the
      claim window closes.
- [x] Export / delete-all in settings. Local-first means the user owns the data, so give
      them a real way to take it and a real way to destroy it.

### 1.2 Capture — `/scan`

- [x] **Payment method first** — but it decides what happens *after* the save, not whether
      a save is offered. Every bill is worth keeping. QR/card still hard-blocks the manual
      enrollment path, because re-enrolling an auto-enrolled bill is a rule violation with
      stated legal consequences; it gets `autoEnrolled` status and an invitation to paste the
      wallet's coupon so one list covers everything.
- [x] `<input type="file" accept="image/*" capture="environment">`. Not `getUserMedia` —
      the OS camera gives autofocus, HDR and exposure control, and iOS Safari exposes no
      torch on a video stream.
- [x] Client-side: read EXIF orientation and rotate, downscale to 1600px long edge,
      re-encode JPEG ~0.85. 3–4 MB → ~250 KB, which matters a lot on Nepali mobile data.
- [x] **Strip EXIF GPS.** Bill photos carry location by default.

### 1.3 Extraction — Tesseract.js

- [x] Run it in a **web worker**. A 5–15 second synchronous OCR pass freezes the tab.
- [x] Lazy-load the wasm and `eng` + `nep` traineddata, then cache in IndexedDB. Do not
      re-download on every visit.
- [x] Adapter: Tesseract output → `OcrLine[]` with normalised bboxes → `extractFields()`.
- [x] Real progress UI. "Reading your bill" with a determinate bar beats a spinner when
      the wait is this long.
- [ ] Preprocess pass before OCR: grayscale, contrast, deskew. Measure whether it helps
      before keeping it — on thermal receipts it sometimes hurts.

### 1.4 Correction UI — this screen *is* the product

- [x] Four fields, each beside **a crop of where it came from**, so the user verifies
      visually instead of retyping from memory.
- [x] Tap a field → zoom the photo to that region.
- [x] `inputMode="decimal"` on amounts and PAN.
- [x] Editing the total re-runs the 13% check live where a breakdown exists.
- [x] Highlight only the fields `assess()` flags in `needsReview`. Do not make someone
      re-verify a green read.
- [x] Green / amber / red bands drive the layout — one-tap confirm, verify-a-couple, or
      straight to manual.
- [x] **Ineligible is not a failure.** Grey, with the reason from `checkEligibility`, never
      styled like a scan error. `isIneligible()` already separates the two cases.
- [x] A visible "I'll type it myself" escape hatch. Four fields takes twenty seconds, and
      having this path means shipping before accuracy is good.
- [x] Write every edit to `corrections` — that table is the eval set, and it starts paying
      off from the first scan.

### 1.5 Hand-off — `/bills/[id]/enroll`

- [x] Fields in the portal's own order and format: bill no, seller PAN, **AD** date
      (`formatAdForPortal`), bare total (`formatForPortal`). This is the one screen where
      AD is correct and BS is wrong.
- [x] Copy-per-field with a `Copied` state. Plus copy-all.
- [x] The three profile fields (name, mobile, address) filled from `profile`, also copyable.
- [x] "Open the portal" → prize.ird.gov.np in a new tab.
- [x] **Never auto-submit.** Turnstile gates that form deliberately and the page threatens
      legal action over unauthorised submissions.
- [x] Return path: "I got my coupon" → coupon entry (1.6).

### 1.6 Coupon capture

- [x] Paste a 12-digit number; normalise Devanagari → ASCII; validate length; attach to
      the bill.
- [ ] **Also read the downloaded coupon PNG/PDF** through the same extraction path. That
      file is what most people will actually have, and the number on it is large and clean
      — much easier than a receipt.
- [x] Duplicate check via `fingerprint()` before saving.

### 1.7 Onboarding

- [~] Language and the three portal fields live in `/settings` and are reused on every
      enrollment, and the hand-off prompts when they're missing — but there is no dedicated
      first-run flow yet. Numeral preference is stored and not yet surfaced. Once, then never again —
      that's what turns enrollment into photo → confirm → paste.

**Exit:** a person can photograph a cash bill, correct what's wrong, paste seven fields
into the portal, and store the coupon. Entirely offline, no accounts, no server.

---

## 2 · Coupons, draws and alerts

The differentiated part. **Gate this on the fifteen-minute test** in
`docs/portal-facts.md` §8 — it decides how much of this is worth building.

### 2.1 Winners as a static file — no database, no accounts

The design that fits zero budget *and* local-first:

```
Vercel Cron (daily)
  → fetch the public winners list from prize.ird.gov.np
  → parse, normalise Devanagari numerals to ASCII
  → write winners.json  { draws: [...], winningCoupons: [...] }

Client
  → fetch winners.json
  → match locally against coupons in IndexedDB
```

The server never sees a user's coupons, bills or identity. There is no database to run,
no auth to build, and it works offline once cached. Draws publish on the 1st and 16th, so
a daily cron is plenty.

- [x] Parser for the winners list, with fixtures — it's HTML, so it will break on a
      redesign. Fail loudly, cache the last good copy, never show stale data as fresh.
- [x] Be a polite client: cache, back off, and always link to the official portal for
      verification.
- [ ] Verify Vercel Hobby cron limits (roughly 2 jobs, once daily) before relying on it.

### 2.2 Matching and claim urgency

- [x] Match on open. On a hit, the **entire screen** becomes the win and the days
      remaining — not a badge on a tab. On the web this in-app state is doing the work
      push can't.
- [x] Claim countdown from `daysBetween`, with the deadline in BS.
- [x] Claim checklist: original invoice, valid ID, bank details, PAN, nearest IRD office,
      and the 25% deduction stated up front so the number isn't a surprise.
- [x] `/prizes` — coupon wallet, draw history, claim status per coupon.

### 2.3 Notifications, free tier

- [x] PWA: manifest, icons, service worker, offline shell. Required anyway, and required
      for notifications on iOS.
- [x] Service worker + **Periodic Background Sync** fetches `winners.json` and fires a
      *local* notification on a match. Chrome/Android only, needs the PWA installed — but
      free, and the coupon never leaves the device.
- [x] iOS has no periodic sync. In-app state is the answer there; say so honestly rather
      than promising alerts that won't arrive.

### 2.4 Optional: opt-in push without giving up privacy

Only if people ask for it, and only for those who opt in:

- [ ] Upload **`sha256(couponNo)`** — never the coupon itself. Server matches hashes
      against hashed winners and pushes on a hit. It can tell you that you won without
      ever learning which coupon you hold or what you bought. This is the only piece that
      needs a database.

---

## 3 · Fill in the app

- [x] `/bills` — list with filters (status, category, date range) and pagination.
- [x] `/bills/[id]` — photo, fields, coupon, status, edit, delete.
- [x] **Search** — wire the ⌘K bar. Merchant, amount, date, coupon number. Local index
      over IndexedDB; no server needed.
- [x] `/settings` — language, numerals, profile, storage usage, export, delete all.
- [x] Empty, loading and error states for every screen. Right now there is exactly one
      empty state in the whole app.
- [ ] Error boundary + a real offline indicator.

---

## 4 · Later

- [ ] `/analysis` — spending over time, by category, by merchant. A by-product of the
      archive, not a reason to download.
- [x] Ask Bill — natural-language query. Wired: the device sums every figure first
      (`lib/ask/ledger.ts`), the model picks one and writes a sentence, and a question about
      anything other than the user's own bills gets a fixed refusal written in the dictionary
      rather than by the model. Still visibly Beta, and figures the ledger cannot vouch for are
      marked on screen. Note it spends the same free-tier quota as reading a bill, from a second
      open endpoint — see `docs/auth-plan.md`, which is what closes that.
- [ ] Consolidation: let people add coupons that came from eSewa, Khalti or a bank app, so
      one list covers every coupon a household holds.
- [ ] Merchant fingerprints — after three consistent bills sharing a PAN, learn the field
      positions and skip the search.

---

## Cross-cutting

- [ ] **The 200-bill benchmark.** Still the critical path for accuracy, and still the only
      input that can't be coded around. Chain POS, small shop, handwritten, faded, non-VAT,
      plus deliberately ineligible ones. Score per field *and* on eligibility verdict.
- [ ] **VLM fallback** — `/api/extract`, Node runtime, AI SDK `generateObject` + Zod,
      free-tier model through the gateway. Rate-limit it hard: shared free quota, and one
      abusive client exhausts it for everyone. Always re-validate the output through the
      rules engine — a confident wrong number is the failure mode.
- [x] **CI** — GitHub Actions running lint, test, build on every push. Cheap, and it stops
      the rules engine from silently rotting.
- [x] **Overflow regression test.** `scratchpad/probe.mjs` catches the class of bug that
      already bit once — a too-wide child silently widening the page. Promote it into the
      repo and run it at 320 / 390 / 768 / 1280 / 1440.
- [ ] **Accessibility pass** — focus order, labels on every control, `aria-live` for
      extraction progress, contrast re-check in dark mode, keyboard path through the
      correction UI.
- [ ] **Turnstile on our own forms** where we accept input at scale — separate from the
      portal's.
- [ ] Devanagari shaping on real low-end Android. The mockups already showed a collapsed
      conjunct from font fallback; verify the bundled faces render correctly on cheap
      hardware before Phase 1 closes.

---

## Sequencing

**Now:** Phase 0, then 1.1 → 1.2 → 1.4 → 1.5. Note the order — build the correction and
hand-off screens against *manual entry* first, before OCR exists. That gives a complete,
useful enrollment flow, and it means OCR becomes an accelerator on a working path rather
than a prerequisite for anything.

**Then:** 1.3 (Tesseract), measured against the benchmark.

**Then:** the fifteen-minute portal test, and Phase 2 if it comes back the way we expect.

**Rough shape:** Phase 0 is days. Phase 1 is the bulk of the work — several weeks, most of
it in the correction UI, which is exactly where it should go. Phase 2 is smaller than it
looks because the static-JSON design removes accounts and a database entirely.

## What is deliberately not being built

Accounts, a database, a server-side session, SMS, and the AI assistant. Every one of them
is avoidable for the core loop, and each would add cost or complexity the product doesn't
need yet.

---

## Still open

Everything below is blocked on an input rather than on code.

- [ ] **Real winners markup.** `src/lib/winners/parse.ts` throws loudly rather than
      returning an empty list, and has 12 tests against a synthetic page — but it has never
      seen the live HTML. Save one to `src/lib/winners/fixtures/` and tighten it.
- [ ] **The fifteen-minute portal test** (`docs/portal-facts.md` §8). Decides how much of the
      coupon wallet is load-bearing.
- [ ] **200 real bills**, hand-labelled, scored per field and on eligibility verdict. Until
      this exists, Tesseract's accuracy on Nepali thermal receipts is an assumption.
- [x] **VLM fallback** (`/api/extract`) — built. The benchmark question got answered early
      by a single real receipt: creased, compressed and angled photos are beyond Tesseract
      regardless of orientation detection, resolution or contrast work. Opt-in per bill,
      validated through the same 13% check, and degrades to manual entry without a key.
- [ ] **Coupon PNG/PDF reading.** The paste path works; reading the downloaded file is the
      one capture route still missing, and it's what most people will actually have.
- [ ] **Devanagari shaping on real low-end Android.** Verified in desktop Chrome only.
- [ ] **Accessibility pass** — keyboard path through the correction UI, `aria-live` on
      extraction progress, dark-mode contrast re-check.
- [ ] **Merchant fingerprints** and spending trends. Both need months of real data first.
- [x] Ask Bill. Wired against a locally-computed ledger, scoped to the user's own bills, and
      unverified figures are named on screen. What it has never seen is a *large* archive — the
      merchant, item and recent-bill lists are capped, so "did I ever buy X" gets a
      correspondingly careful answer.

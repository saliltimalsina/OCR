# Tech stack

Web app, built to run at **zero recurring cost**. Decisions, and the reasoning where it
isn't obvious.

---

## 0. The zero-budget constraint

There is no money for this. That is a design input, not a footnote — it decides the
extraction architecture.

| Need | Free choice | Watch out for |
|---|---|---|
| Hosting | **Vercel Hobby** | Hobby prohibits commercial use. Fine for a free product; needs Pro if it ever monetises. Cloudflare Pages is the alternative. |
| OCR | **Tesseract.js**, client-side WASM | Weak on thermal print. Costs nothing at any user count because it runs on the user's device. |
| Model fallback | **Gemini free tier** | Rate-limited. Hitting the limit means you have enough users to justify paying. |
| Database, Phase 1 | **None** — IndexedDB | Evictable. |
| Database, Phase 2 | **Supabase free tier** | Bundles Postgres + auth + storage in one free tier. |
| Bill images | **Client-side only** | No cross-device sync; browser storage can be evicted. Tell users to keep the paper bill until the claim window closes. |
| Fonts | **Anek** (OFL), self-hosted | None. |
| Notifications | **Web Push (VAPID)** + free-tier email | See §7 — no SMS, which weakens the win alert on iOS. |
| Domain | `*.vercel.app` | Check eligibility for a free `.com.np` from Mercantile. |

**Cut entirely:** SMS alerts. No free tier exists for Nepali SMS, and it was the mitigation
for iOS push friction. Compensate by making the in-app win state impossible to miss.

**Not free, and unavoidable:** 200 real bills, and the engineering hours on the correction
UI.

---

## 1. Shape

| Layer | Choice | Why |
|---|---|---|
| Framework | **Next.js, App Router, TypeScript** | One codebase covers the mobile capture flow and the desktop workspace already designed. |
| Hosting | **Vercel, Fluid Compute** | Default Node.js runtime. **Do not use the edge runtime** — extraction needs full Node APIs and longer durations, and edge buys nothing here. |
| Styling | **Tailwind + shadcn/ui**, themed from `design/tokens.css` | Tokens are the source of truth; shadcn components get retinted, not accepted as-is. |
| Type | **Anek Latin + Anek Devanagari**, self-hosted, subset, `font-display: swap` | Bundled, never system fallback. See `docs/i18n-rules.md` §6. |
| Tests | **Vitest** | The rules engine is pure logic and must be tested to death. |

Single Next app. `src/lib/rules/` holds the pure extraction-validation logic with no
framework or platform dependency — the one piece that would survive a rewrite to native.

---

## 2. Capture

Use the **native camera app**, not a video stream:

```html
<input type="file" accept="image/*" capture="environment">
```

Counterintuitive but correct. The OS camera gives full autofocus, HDR and exposure
control; a canvas grab off `getUserMedia` gives none of that, and iOS Safari exposes no
torch control — which matters on glossy thermal receipts. Image quality is the single
largest accuracy lever in this product, larger than the model choice.

You lose live edge detection. Accept that in v1.

**Client-side before upload:**
1. Read EXIF orientation and rotate the bitmap (iOS photos are routinely sideways).
2. Downscale to ~1600px on the long edge.
3. Re-encode JPEG at ~0.85.

Cuts upload from 3–4 MB to roughly 250 KB with no measurable accuracy loss, which matters
a great deal on Nepali mobile data.

---

## 3. Extraction — client-side first

Google ML Kit has no web build, so the native on-device plan is out. In a browser the
options are Tesseract.js, self-hosted PaddleOCR (a box to run and pay for), or a hosted
vision model.

With no budget, **client-side Tesseract.js is the primary path.** The deciding property is
that it runs on the user's device, so it costs nothing at any user count. A hosted model
would be more accurate, but every scan would be a line item.

This works better than it sounds because of what we need:

- Only **four** fields, and `seller_pan`, `bill_date` and `total` are printed in Latin
  digits on essentially every till-printed bill. The Devanagari dependency is weak.
- The **13% check (§4) tells you when Tesseract got the total right**, so accuracy is
  measurable rather than hoped for.
- Manual entry of four fields takes twenty seconds and is a legitimate path, not a failure.

### Tiering

```
1  Tesseract.js in the browser              $0, unlimited, any scale
2  Rules engine validates (§4)              $0, pure logic
3  Gemini free tier for bills that fail     $0 until rate-limited
4  Manual entry                             $0
```

Tier 3 uses **AI SDK v6** `generateObject` with a **Zod schema** in a Node.js route
handler, model referenced as a plain `"provider/model"` string through the AI Gateway.
Prompt must state: Nepali VAT invoice; numerals may be Devanagari; the date may be Bikram
Sambat; return `null` rather than guessing. Schema returns the four form fields plus
`taxable`, `vat`, `seller_name` and per-field confidence.

Rate-limit tier 3 hard. It is a shared free quota, and one abusive client exhausts it for
everyone.

### Self-host Tesseract's runtime

Not optional. Left at its defaults, tesseract.js fetches the worker, the wasm core and the
language data from **cdn.jsdelivr.net** — roughly 15 MB on a cold start. That breaks the
offline promise, leaks the fact that a user is scanning to a third party on every cold start,
and costs real money on Nepali mobile data.

`scripts/vendor-tesseract.mjs` copies them out of node_modules at build time into
`public/tesseract/` (gitignored, regenerated on `prebuild`), and the service worker serves
`/tesseract/*` cache-first. Two size wins fall out of it:

- **LSTM-only engine** (`oem: 1`) — the legacy engine is useless on printed receipts, and
  dropping it allows the smaller core build.
- **`4.0.0_best_int` language data** — 3.1 MB for English against 10 MB for the default,
  while being the *more* accurate model rather than the less.

First scan: **~9.4 MB from our own origin**, once. Every scan afterwards is fully offline.

The standalone `.wasm` files are deliberately not vendored — the binary is inlined in each
`.wasm.js`, verified by removing them and re-running `npm run ocr`. All three SIMD variants
must be present though, since tesseract.js picks one from runtime feature detection and a
device reporting relaxed-SIMD support will 404 on a simd-only deployment.

**Then validate. Always.** Tesseract and the model both fail the same way — a plausible
wrong number. That is exactly what §4 catches. Never render an extracted value without
validating first.

> When the free quota becomes the bottleneck, that is a signal you have enough users to
> justify roughly $0.002/image — not a problem to solve up front.

---

## 4. Rules engine — `src/lib/rules/`

Pure TypeScript, no I/O, exhaustively unit-tested. Buildable today without a single bill
photo.

- Devanagari ↔ ASCII numeral normalisation
- OCR confusion map, applied only inside digit runs
- BS ↔ AD date conversion via a **lookup-table** library (month lengths vary per year and
  cannot be computed)
- **PAN validation** — exactly 9 digits
- **Total validation via the 13% relation.** The form only asks for a single total, so
  this no longer *derives* fields — it *proves* the total was read correctly. Where a bill
  shows taxable and VAT, check `vat ≈ taxable × 0.13` and `total ≈ taxable + vat` within
  ±1.00. When it holds, you have near-certainty without trusting a model's self-reported
  confidence.
- **Eligibility gate** — the exact rules from `docs/portal-facts.md` §4: NPR 100 floor,
  seller PAN present, and category exclusions for telephone, internet, electricity,
  vehicles, transport, air tickets, business-purpose invoices, and invoices to government
  or public institutions.
- **Payment-method gate** — hard-block the manual path for QR/card bills. Safety, not
  convenience: manually re-enrolling an auto-enrolled bill is a rule violation with stated
  legal consequences.
- **Duplicate fingerprint** — `sha256(seller_pan | bill_no | bill_date | total)`

---

## 5. Enrollment hand-off

Turnstile means the portal form cannot be submitted programmatically, and must not be.
See `docs/portal-facts.md` §5.

The flow is: validated fields → a hand-off screen with each value individually copyable and
the three profile fields already filled → open prize.ird.gov.np → user clears Turnstile and
submits → user brings the coupon number back.

Coupon capture: paste, or upload the downloaded coupon PNG/PDF and read the number from it
with the same extraction route. That second path is worth building — the file is what most
people will actually have.

---

## 6. Storage

**Phase 1 — no server at all.**
IndexedDB via `idb` for records, blobs for images. The app is useful with zero backend, and
that is how it should ship first.

**Phase 2 — durable, because the claim window demands it.**
Browser storage is evictable, and a coupon may need its bill photo up to ~45 days later for
a claim. So originals get a durable private backup, with an explicit retention policy and a
user-facing delete.

| Need | Approach |
|---|---|
| Records, coupons, draws, winners | Postgres + **Drizzle**. Provision via `vercel integration discover` rather than hardcoding a vendor. |
| Bill images | Private blob storage. Never public URLs — these are purchase histories. |
| Accounts | Deferred to Phase 2. **Phone-number OTP** is the right primitive for Nepal; pick the provider through the Marketplace at provisioning time. |

Be honest in the privacy copy: on web these images sit on a server. Do not claim
local-only when it isn't. State the retention window and give a real delete.

---

## 7. Draws, matching and alerts

**Ingestion** — Vercel Cron against the public winners list on the **1st and 16th**, plus
a daily safety poll in case publication slips. Parse, normalise Devanagari numerals to
ASCII, upsert draws and winners, match against held coupons.

Be a polite client: cache aggressively, back off on failure, and always link back to
prize.ird.gov.np so the user can verify against the official source.

**Alerts** — the win notification is the highest-value message in the product and the
weakest thing about being on the web:

| Channel | Reality |
|---|---|
| Web Push (VAPID) | Fine on Android Chrome. **On iOS it requires the PWA be installed to the home screen** — real friction on your best feature. |
| Email | Reliable, low urgency. Good backstop. |
| **SMS** | Best fit. It's a money-on-the-table message with a 15-day fuse, and everyone reads SMS. Needs a Nepal-capable gateway. |

Do all three for a win. Push and email only for routine reminders.

---

## 8. Localisation

Only two locales, but heavy custom formatting — so a lightweight own dictionary plus
`Intl` beats a full i18n framework.

- `Intl.NumberFormat('ne-NP')` for lakh/crore grouping. Verify it on real low-end Android;
  some older ICU builds get it wrong.
- BS dates for anything programme-related in the Nepali UI. **But the portal's own form
  takes AD dates** — so the hand-off screen must show AD, whichever language is active.
  This is the one place BS must not be used.
- Devanagari numerals by default in the Nepali UI, with a setting to switch to ASCII.
  Storage is always ASCII.

---

## 9. Abuse and safety

- **Cloudflare Turnstile on our own forms** — separate from the portal's, and only where we
  accept user input at scale.
- Rate-limit the extraction route. It calls a paid model; an open endpoint is a bill.
- Strip EXIF GPS from uploaded images. Bill photos carry location data by default.
- No scraping of anything behind Turnstile or a login. Public winners list only.
- Prominent, permanent disclaimer: this is an independent service, not affiliated with the
  Government of Nepal, with a link to the official portal. The current mockups get this
  right in copy — see the plan for where the visuals undercut it.

---

## 10. What is deliberately not in the stack yet

Queues, a vector store, an analytics warehouse, natural-language search, and the AI
assistant. All are additions for after people scan daily. None are why anyone would use
this in month one.

# prize.ird.gov.np — confirmed mechanics

Everything here is observed directly from the live portal or from published results.
No inference. Inferences are marked as such and live in §7.

---

## 1. The three official steps

1. **Obtain a bill or invoice** bearing a Permanent Account Number (PAN) and keep it safe.
2. **Receive a prize coupon** — register an eligible bill electronically to get a prize
   coupon number.
3. **Claim after verification** — if the coupon wins, submit required details and a photo
   of the bill.

---

## 2. Manual enrollment is cash-only

> "Manual enrollment is available only for cash payments."

| Payment method | Path |
|---|---|
| **Cash** | Manual form at prize.ird.gov.np |
| **Electronic (QR / Card)** | Auto-enrolled by the bank or wallet. Coupon appears in that app's transaction / notification / rewards section. |

The portal is explicit that electronic payments must **not** be manually enrolled:

> "Duplicate or false enrollment violates program rules. Even if selected as a winner, no
> prize will be awarded, and a false entry may lead to punishment under prevailing law."

**Product requirement:** payment method is a mandatory user input, and the app must hard-block
the manual path for anything paid by QR or card. Getting this wrong exposes a user to
penalty. This is a safety gate, not a convenience feature.

⚠️ Do not confuse **Electronic (QR/Card)** — a *payment method* that is auto-enrolled — with
**electricity bills**, which are *categorically ineligible* (§4c). Two unrelated rules that
share a word.

---

## 3. The enrollment form — exact fields

**Bill Details**

| Field | Format observed |
|---|---|
| `BILL NO.` | Free text. Observed: `727` |
| `SELLER PAN NUMBER` | 9 digits. Observed: `136692342` |
| `BILL DATE` | **AD date with a date picker.** Observed: `Aug 08, 2026` |
| `BILLED TOTAL AMOUNT` | Single total. **No taxable / VAT split requested.** |

**Payer Details**

| Field | Note |
|---|---|
| `NAME` | The user's own — constant across every enrollment |
| `MOBILE NUMBER` | 10 digits. Observed: `9840171882` |
| `ADDRESS` | The user's own — constant |

**Security Verification** — Cloudflare Turnstile. See §5.

Submit button: **"Create a reward coupon"**.

> Two consequences. First, only **four** fields come from the bill; the other three are
> profile data the app stores once and reuses forever. Second, the form wants a **total**,
> not a VAT breakdown — so extraction targets four values, not six.

---

## 4. Ineligible invoices — verbatim

> The following invoices are not eligible to participate in the program:
>
> **(a)** Purchase invoices for business purposes.
> **(b)** Invoices issued in the name of government bodies or public institutions.
> **(c)** Invoices for telephone or internet service, **electricity**, vehicles or
> transport services, and air tickets.
> **(d)** Invoices for purchases from persons who do not have a Permanent Account Number (PAN).

Plus, from published programme rules: **minimum bill amount NPR 100**.

This is directly implementable as a pre-check — see `docs/ocr-spec.md` §Eligibility.

---

## 5. Cloudflare Turnstile — the architectural wall

The enrollment form is protected by Turnstile.

**The app must never attempt to submit this form programmatically.** Not because it is
technically hard, but because the portal has explicitly gated automated submission and the
same page threatens legal action over unauthorised submissions.

The supported pattern is **assist, not automate**:

1. Extract and validate the four bill fields on our side.
2. Present them formatted exactly as the portal expects, each individually copyable, with
   the three profile fields filled from the saved user record.
3. Open prize.ird.gov.np. The user completes Turnstile and submits.
4. The user brings the generated coupon number back — pasted, or read from the downloaded
   PNG/PDF.

---

## 6. The generated coupon

On success the portal renders a downloadable coupon (PNG / PDF):

```
GOVERNMENT OF NEPAL — Receipt Prize Coupon

PRIZE COUPON NUMBER   023862257927        ← 12 digits, ASCII on this page
FISCAL YEAR           2083-84

SELLER PAN            136692342
PAYER NAME            Salil Timalsina
PAYER MOBILE          9840171882
AMOUNT                NPR 5,400.00
BILL NO.              727
BILL DATE             Aug 08, 2026
GENERATED             Aug 10, 2026, 10:21 AM
                                          VID-98626364
```

Note the numeral mismatch: the **coupon page renders ASCII**, while the **published
winners list uses Devanagari** (`००७३१५२५४४९३`). Normalise both to ASCII at ingest and
render per locale. This is exactly the trap `docs/i18n-rules.md` §2 covers.

---

## 7. Draws, winners and claims

- Winners announced on the **1st and 16th** of each month.
- Categories observed: **बम्पर पुरस्कार** (bumper) and **दैनिक पुरस्कार** (daily).
- Winners are published as a **list of coupon numbers** in Devanagari, filterable by
  fiscal year, category, and eligible-date range.
- **15 days to claim**, at the nearest Inland Revenue Office, with the original invoice,
  valid ID, bank details and PAN.
- **25% tax** is deducted from winnings.
- First bumper prize: **NPR 10 lakh**, on a **NPR 250** bill from Shivkrishna General Store.

---

## 8. Open — must be verified before Phase 2

**Is Enrollment History account-scoped or browser-scoped?**

The counter moved `0 → 1` after enrollment, but no login, profile or logout control is
visible anywhere on the portal, and submission is gated by Turnstile rather than by
authentication.

*Inference, not observed:* if enrollment is anonymous, history is almost certainly scoped
to a cookie or to local storage — meaning a user loses their entire coupon record by
clearing browser data, switching devices, or using a different browser. The coupon also
arrives as a **downloaded file**, which typically ends up lost in a Downloads folder.

If that inference holds, coupon custody is a genuine and unserved gap. If the portal turns
out to have accounts and a durable per-user history, the custody case weakens considerably
and the product leans harder on extraction speed, cross-source consolidation, and
deadline alerts.

**Test it directly:** enroll a bill, note the history count, clear cookies, reload. Then
try the same URL in a different browser. Fifteen minutes of work, and it determines how
much of Phase 2 is worth building.

**Also unverified:** whether IRD notifies winners directly by SMS, and whether the winners
list is available in any machine-readable form or only as HTML.

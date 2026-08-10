# Bilingual rules — नेपाली / English

Both languages are primary. Neither is a translation layer over the other.

---

## 1. Non-negotiables

1. **Every user-facing string ships in both languages.** No English fallback inside a
   Nepali build. A missing `ne` key is a build failure, not a runtime fallback.
2. **Canonical data is always ASCII.** Devanagari numerals are a *rendering* choice.
   Never store `०७३१५`, never compare against it, never key on it.
3. **Bundle the fonts.** Do not rely on system Devanagari fallback. Broken conjuncts
   and dropped matras come from fallback shaping, and they read as "this app is
   broken" to a Nepali speaker in a way that a Latin fallback never does.

---

## 2. Numerals

| Context | नेपाली UI | English UI |
|---|---|---|
| Money | `रु ४,२८०` | `Rs. 4,280` |
| Counts, stats | `२७ योग्य बिल` | `27 eligible bills` |
| Coupon numbers | **both** — see below | ASCII |
| PAN number | ASCII always | ASCII always |
| BS dates | Devanagari | ASCII |

Default the Nepali UI to Devanagari numerals, with a setting to switch to ASCII.
Many urban users prefer ASCII digits; do not decide that for them.

**Coupon numbers are the exception.** The IRD winners list publishes them in
Devanagari (`००७३१५२५४४९३`). A user visually cross-checking against the official
portal needs to see the same form. Show Devanagari as the primary rendering with the
ASCII form beneath it, and make both copyable. Match on ASCII internally.

PAN numbers stay ASCII in both languages — they are transcribed from the printed
bill, and the bill prints ASCII.

---

## 3. Digit grouping — the one that gets missed

Nepali uses the South Asian grouping system, not the Western one.

```
      Western          Nepali/Indian
      100,000     →    1,00,000        (one lakh)
    1,000,000     →   10,00,000        (ten lakh)
   10,000,000     →  1,00,00,000       (one crore)
```

Under one lakh the two systems agree, which is why this bug survives testing on small
amounts and then appears the first time someone scans a ₨1,50,000 bill.

Use `Intl.NumberFormat('ne-NP')` — do not hand-roll grouping. Verify the runtime
actually implements the `ne-NP` grouping rules on your target platforms; some older
Android ICU builds do not.

---

## 4. Dates

The reward programme runs entirely on Bikram Sambat. The mockups currently show
`16 Aug 2026` inside a Nepali interface — that is wrong and should be a BS date.

| Context | नेपाली | English |
|---|---|---|
| Bill date | `वि.सं. २०८३ श्रावण १५` | `15 Shrawan 2083` + `(31 Jul 2026)` |
| Draw period | `श्रावण १ – श्रावण १५` | `Shrawan 1 – 15` |
| Claim deadline | `भाद्र ६ गते, ०९:२७` | `6 Bhadra, 09:27` |
| Relative | `आज`, `हिजो`, `४ दिन बाँकी` | `Today`, `Yesterday`, `4 days left` |

Show the AD equivalent as a secondary line wherever a user might cross-reference a
phone calendar. Never show AD alone in the Nepali UI.

Convert with a lookup-table library. BS month lengths vary year to year and cannot be
computed arithmetically.

---

## 5. What never gets translated

- **Merchant names.** `Bhat-Bhateni` stays `Bhat-Bhateni` in the Nepali UI. It is
  transcribed from the bill. The current mockups do this correctly.
- **PAN and coupon numbers.** Data, not language.
- **The programme's own name.** `करदाता प्रोत्साहन उपहार कार्यक्रम २०८३` is an
  official title. Use it verbatim in Nepali; in English render it as
  *Taxpayer Incentive Reward Programme 2083* with the Nepali beneath it on first use.

---

## 6. Typography rules

Set out in full in `design/tokens.css`. The three that matter most:

- **Line-height:** Devanagari needs ~1.72 for body against Latin's ~1.50. The
  shirorekha sits above the x-height and matras hang well below the baseline;
  Latin leading collides both.
- **Optical size:** Devanagari reads ~6% smaller at the same px value. Scale up.
- **Letter-spacing: zero.** Never track Devanagari, positive or negative. It breaks
  conjunct ligatures and severs the shirorekha. Latin uppercase labels may take
  `.06em`; Devanagari takes none, ever.

Weight also does not map 1:1 — Devanagari at 500 reads as heavy as Latin at 600. When
a headline mixes scripts, drop the Devanagari one step.

Font pairing: **Anek Devanagari + Anek Latin** (Ek Type) is designed as a matched
superfamily and is the correct default. `Mukta` is the fallback choice. Avoid Preeti
and other legacy non-Unicode Nepali fonts entirely.

---

## 7. Mixed-script runs

A single line frequently carries both scripts:

```html
<p lang="ne">तपाईंले <span lang="en">Bhat-Bhateni</span> मा
   <span class="amount">रु ४,२८०</span> खर्च गर्नुभयो</p>
```

Tag the inline run with `lang` so the correct family and tracking apply per span.
Baselines will not align perfectly between families — accept a small optical
mismatch rather than forcing a shared font that shapes one script badly.

---

## 8. Language switching

- Default to device locale; fall back to Nepali, not English.
- Offer the switch on first run and in settings — the IRD portal has a
  `नेपाली / English` toggle and users will expect the same affordance.
- Switching must not reload or lose state.
- The choice is per-user and syncs across devices.

---

## 9. Copy tone

Plain, direct, sixth-to-eighth grade reading level in both languages.

- Nepali copy should be written in Nepali, not translated from English. Translated
  Nepali reads stiff and formal, which in this context makes the app feel like a
  government form — the exact thing it should feel lighter than.
- Avoid honorific over-formality (`गर्नुहुनेछ` chains) in interface labels; use the
  plain imperative (`बिल दर्ता गर्नुहोस्`).
- Errors say what happened and what to do: `बिल पढ्न सकिएन — फेरि फोटो खिच्नुहोस्`,
  not `त्रुटि भयो`.

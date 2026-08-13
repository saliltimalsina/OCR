# Reading what was actually bought

A plan for pulling line items off a bill during the scan, and turning them into categories.

Written after checking what the app already has, because most of this is half-built: `Category`
is a real type with ten values, the donut and the spending summary already consume categories,
and nothing anywhere populates them. That is why the dashboard says *"not sorted into
categories yet"* — the feature is a missing producer, not a missing consumer.

---

## Two things found while looking, which change the shape of this

### 1. Items prove the total

On a real Bhat-Bhateni receipt:

```
GODREJ EXPE   4   57.00    228.00
CATHY ROLL    2  100.00    200.00
STREAX PRO    1  606.00    606.00
                          ───────
                 Net Amount 1034.00      228 + 200 + 606 = 1034   ✓ exact
```

The second receipt closes too: one item at `1189.00` against a printed total of `1189.00`.

This matters far more than the categories do. **Line items that sum to the printed total are an
independent arithmetic proof of the money field** — three misread numbers essentially never add
up to a fourth misread number. And it fires exactly where the existing 13% VAT check cannot:
both of these are *abbreviated* tax invoices that print no taxable/VAT breakdown at all, so the
strongest verifier in the app currently never runs on them. Items fill that hole.

So the primary justification for reading items is not analytics. It is a second proof for the
number that goes into a government form.

### 2. Category is load-bearing for eligibility, not decoration

`CATEGORIES_EXCLUDED_BY_RULE_C` — `excludedTelecom`, `excludedElectricity`,
`excludedTransport`, `excludedAirline` — **blocks enrollment**. A telecom or electricity bill
cannot take part in the programme, and `checkEligibility` already refuses it on category alone.

That makes a guessed category dangerous in a way a guessed donut slice is not. A wrong
`excludedTransport` silently locks a user out of a prize they were entitled to.

**The safety rule that follows:** only the existing deterministic merchant-name patterns may
ever produce a Rule C exclusion. A model suggestion, an item-majority vote or a remembered
preference may set `groceries` or `health` freely, but must never be able to set an excluded
category. Non-excluded categories are cosmetic and can be wrong; excluded ones are a verdict.

---

## The cost is close to zero

The bill image is *already* uploaded to the model on every scan. Adding items to the same
schema is a few hundred extra output tokens on a request that is already being paid for — no
extra call, no extra quota, no second round trip. That is the whole reason this is worth doing
now rather than later.

What it does cost: a slightly slower response, and a larger structured object to validate.
Both should be measured with `npm run bench` before and after, not assumed.

---

## Schema

```ts
interface BillItem {
  /** Verbatim, exactly as printed — including the truncation. */
  name: string;
  qty: number | null;
  rate: number | null;
  /** The line total. The only field that must be present. */
  amount: number;
  /** Suggested, never authoritative. Cosmetic categories only. */
  category: Category | null;
}
```

On the bill record: `items: BillItem[]`, plus `itemsSum: number | null` and
`itemsProved: boolean` for the arithmetic check. `DB_VERSION` goes 2 → 3 with a migration that
defaults existing bills to `items: []` — never a destructive upgrade, since these photos are
the user's only copy.

**Names are stored as printed, truncation included.** A thermal printer cuts at about eleven
characters: `GODREJ EXPE`, `CATHY ROLL`, `STREAX PRO`, `KUKUZAI BAB`. Expanding those into
guesses would be inventing a purchase history. If a name is later resolved, it belongs in a
separate field beside the printed one, not on top of it.

---

## Categorising, in order of how much it can be trusted

A ladder, highest authority first. Each rung only runs if the ones above produced nothing.

| | Source | May set excluded? | Notes |
|---|---|---|---|
| 1 | **The user typed it** | yes | Never overwritten by any re-read, as with every other field |
| 2 | **Merchant-name patterns** (`detectExcludedCategory`) | **yes — only this** | Already built, deterministic, and the only rung allowed to block enrollment |
| 3 | **Remembered per-PAN** | no | The seller's PAN is a stable key. Once someone categorises Bhat-Bhateni, every later Bhat-Bhateni bill inherits it. This will do most of the real work |
| 4 | **Item majority, weighted by amount** | no | A single Rs 606 hair product outweighs two Rs 100 snacks. Weighting by count instead of money gets the common receipt wrong |
| 5 | **The model's seller-level suggestion** | no | Reliable, because a shop name is a much better signal than a truncated product name |
| 6 | **Nothing** | — | Stays null and shows the sparse donut state, which already exists |

**Seller-level beats item-level, and the ladder is built around that.** `AL NOOR OPTICAL` is
unambiguously eyewear; `NoorEyewear` written in ballpoint is not. Rung 3 is where the accuracy
actually comes from, and it improves by itself as the archive grows — no model call at all.

---

## What the user sees

**On the review screen, below the four programme fields and collapsed by default.** The four
fields are what goes to the portal; items must never compete with them for attention or delay
the hand-off. A count in the summary line — *"3 items · Rs 1,034"* — with the list behind the
same chevron disclosure used for the photo.

**When the arithmetic closes, say so where the total is.** *"The items add up to the total"* is
a stronger, plainer statement of trust than anything the app can currently say about an
abbreviated tax invoice, and it belongs on the total's badge alongside "checked twice".

**When it doesn't close, say that too, and do not silently discard either number.** A missed
line item is the likely cause, not a wrong total. Show the gap: *"items come to Rs 828, the
bill says Rs 1,034 — Rs 206 unaccounted."* That is a question the user can answer by looking at
the paper; a hidden mismatch is not.

**Category as a chip on the bill, editable in one tap.** Editing it is what teaches rung 3, so
the affordance needs to be immediate rather than buried in a detail screen.

Then the donut fills in on its own, and the analysis screen finally has something to analyse.

---

## Where this will not work

**Handwritten bills.** `NoorEyewear 2PS 5400` and `Essinox` in ballpoint, with quantities in a
column that does not line up. The model may read them; it will also get them wrong, and the
arithmetic check is the honest arbiter — if the items do not sum to the total, they are offered
as a suggestion and nothing more.

**Bills with no item table.** Utility bills, most handwritten slips, anything paid by QR where
the receipt is a summary. `items: []` is a normal outcome, not a failure, and the UI must not
present an empty list as a problem.

**Discounts, round-offs and per-line VAT** will break naive addition. The check needs a
tolerance and an awareness of a discount line, or it will cry wolf on perfectly good bills. Get
this wrong and the feature becomes noise the user learns to ignore.

---

## Privacy — this is the real cost, and it is not technical

A total says someone spent Rs 1,034. A line-item list says they bought a specific medicine, a
specific brand, on a specific date, at a specific shop. It is a categorically more intimate
record, and this app sends bill photos to Google's free tier, whose terms state plainly:

> "Google uses the content you submit … to provide, improve, and develop Google products and
> services." … "human reviewers may read, annotate, and process your API input and output."
> **"Do not submit sensitive, confidential, or personal information to the Unpaid Services."**

The photo already goes today, so items are not a new exposure in kind — but building a
structured, searchable, categorised purchase history on top of it changes what the product *is*,
and it makes the unresolved disclosure question urgent rather than theoretical. The options
remain what they were: disclose and make the model read opt-in, or move to the paid tier where
training is contractually excluded.

**Recommendation: do not ship item extraction before the disclosure is in place.** The feature
is cheap and the plan is sound; shipping a purchase-history builder while the app still tells
users nothing leaves their device is the one version of this that should not happen.

---

## Sequence

| Phase | Work | Effort |
|---|---|---|
| 1 | Schema, `DB_VERSION` 2 → 3 migration, `items` on the record | Half a day |
| 2 | Items in the model schema and prompt, with the same evidence gate per line | Half a day |
| 3 | **The arithmetic proof** — sum vs total, tolerance, discount awareness, wired into the total's trust badge | One day |
| 4 | The categorisation ladder, with the Rule C safety rule and per-PAN memory | One day |
| 5 | Review-screen disclosure, category chip, donut and analysis wired to real data | One day |

Phase 3 is the one with real value. If the plan gets cut, keep the proof and drop the
categories — a second verifier for the money field is worth more than a pie chart.

## How to tell it worked

`scripts/fixtures/bills.json` gains expected items per bill, and `npm run bench` reports item
accuracy and whether the sum closed, next to the four fields it already checks. The target for
phase 3 is that both Bhat-Bhateni receipts prove their totals through addition — which they
should, since both close exactly by hand.

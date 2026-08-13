# Making it look expensive

A plan for the interface, written after screenshotting the running app at 1440px rather than
from memory. Every item below cites something visible on screen.

**The layout is not the problem and is not up for redesign.** The sidebar, the ⌘K search, the
spend hero, the donut, Ask Bill, the flag — that composition is the one that was drawn, and it
works. What follows is about execution *inside* it: surface, type, colour, spacing, and the
handful of details that separate a considered interface from a generated one.

---

## Why it currently reads as generated

One diagnosis explains most of it: **nothing on the page has a different weight from anything
else.**

Every card is the same fill (`paper-0`, `#201E18`), the same 16px radius, the same 1px border,
sitting on a ground (`paper-100`, `#141310`) about 4% lighter than itself. Chips, cards,
inputs, and the nav all share one radius. Crimson appears four separate times on the dashboard.
The result is a flat field of same-ness where the eye has nothing to land on — and flat
same-ness is precisely the signature of a machine that styled each component correctly and
never looked at the whole.

Premium interfaces are not more decorated. They are more *differentiated*.

---

## Tier 0 — Two bugs and two placeholders (do these first, about an hour)

These cost nothing and they are the things a visitor notices in the first five seconds.

| What | Where | Fix |
|---|---|---|
| **A literal `→` printed on the dashboard.** "सबै हेर्नुहोस् →" — the escape sequence is in the JSX as text | `src/components/dashboard/RecentBills.tsx:26` | Use the character, or an SVG arrow |
| **The same sentence twice on /scan.** `paymentCashHint` is the section's hint *and* the cash card's hint | `src/app/scan/page.tsx:63` and `:70` | Write a distinct question-level line |
| Footer link is blue; every other link is crimson | footer | One link colour, everywhere |
| Avatar is a blue circle containing a dot | `TopBar.tsx` | Initials, or remove until there are accounts |

Nothing else on this page matters until the app stops printing `→` at people.

---

## Tier 1 — Give surfaces a hierarchy (half a day, biggest gain per hour)

**Observed:** card fill `#201E18` on page ground `#141310`. Borders on everything. One radius.

**Three surfaces, deliberately separated:**

- **Ground** — the page. Darkest.
- **Raised** — cards. Clearly lighter than ground; widen the gap well past the current ~4%.
- **Inset** — search field, the Ask Bill composer, image wells, table rows. *Darker* than the
  card it sits in, because a well should read as carved into the surface rather than stacked on
  it. The app currently has no inset surface at all.

**Then stop bordering everything.** A border and a surface change are two ways of saying the
same thing, and using both on every element is why the dashboard looks like a wireframe. Rule:
surface change groups things; a border marks something interactive or something that contains
a value the user can edit.

**A radius scale instead of one radius:**

| Token | Value | Used by |
|---|---|---|
| `--radius-chip` | pill | chips, badges, toggles |
| `--radius-control` | 10px | buttons, inputs, list rows |
| `--radius-card` | 20px | cards, panels |

Uniform radius is on every list of AI-design tells, and the app currently has exactly that.
Radius should track the size of the thing.

---

## Tier 2 — The dead space (a day, and the worst thing on screen)

**Observed at 1440×1200:** `/scan` puts ~450px of content at the top and leaves roughly **1000
pixels of empty black** below it. The dashboard's centre column stops at 740px while the right
rail runs to 1450px, leaving a hole the height of a laptop screen.

This is a phone layout standing in a desktop window, and it is the single strongest signal that
nobody looked at the result.

**`/scan` on desktop** — it currently hides the sidebar (`hideChrome`) and centres a
`max-w-2xl` column, so it loses all app context *and* strands itself. Give it two columns: the
capture and bulk cards on the left, and on the right the thing the user actually needs while
photographing a receipt — the framing guidance, and a preview of the last bill saved. The tips
are already written; they are just buried below the fold on a phone-shaped column.

**The dashboard grid** must be aware of its own content. With one bill, three rail cards tower
over a short centre column. Either the rail folds into the main column when the main column is
short, or the grid collapses to one column below a content threshold.

**Design the sparse state on purpose.** "यो महिनाको खर्च" is currently a label and a number
floating in a 300px-tall box, because one bill in one category cannot make a donut. A first-run
dashboard is what every new user sees first, and right now it looks broken rather than new.
Give it something honest to say: one bill, one category, here is what this becomes.

---

## Tier 3 — Money deserves its own voice (half a day)

**Observed:** Anek Devanagari and Anek Latin — one superfamily doing display, body, UI and
numerals. The hero `रु ५,४००` is not *different* from the body text, only larger.

Keep Anek. It is a genuinely good bilingual choice and the script-aware line-height work
(1.72 Devanagari / 1.50 Latin, zero tracking on Devanagari) is correct and hard-won — do not
disturb it.

Add exactly **one** more voice, for amounts. Money is this product's subject; it should not be
set in the same face as a nav label. Requirements: true tabular figures, a distinctive `0`,
and enough character to carry a hero number. Then apply it to the hero, the stat row, the bill
list's amount column, and the review screen's total — nowhere else.

Two details that matter here specifically:

- **Devanagari numerals need checking separately.** `५,४००` renders from the Devanagari face; a
  Latin display face will not cover it. Either the numeric face has Devanagari digits or
  Devanagari keeps Anek and only the Latin path changes.
- **`font-variant-numeric: tabular-nums` on every column of figures.** Amounts that shift
  horizontally as they change are the fastest way to look cheap.

Fix the scale while in here: pick six sizes, put them in tokens, and stop choosing sizes per
component.

---

## Tier 4 — Spend the accent once (half a day)

**Observed on one screen:** crimson is the active nav background, the "see all" link, the
prize card's full-bleed fill, and the footer's other link is blue.

Nepal's crimson is the right accent and it is being spent four times, which is how an accent
stops being one. Per screen, one thing gets it. On the dashboard that is obviously the prize
card — so the nav's active state becomes a surface change with a crimson edge marker, and links
inherit ink with crimson reserved for the primary action.

**The prize card is also the loudest object in the app** — full-saturation crimson against
near-black, with a ticket illustration overlaid at low contrast so it reads as a smudge. Drop
the ground to a deep crimson, let the accent live in an edge and in the number, and redraw the
ticket so it is either clearly legible or clearly a watermark. Right now it is neither.

Semantic colours (`ok`, `warn`, `prize`) stay reserved for state and never get borrowed for
decoration. That discipline is already in the tokens; keep it.

---

## Tier 5 — The details that read as care

- **The mountain illustration is clipped** at the sidebar's bottom edge and the flag badge
  collides with it. Either commit — proper spacing, deliberate crop — or cut it. A
  half-considered flourish is worse than none.
- **Ask Bill's chips** are four identical low-contrast grey pills. Show two, put the rest behind
  "more", and give the composer a real inset surface.
- **One moment of motion, orchestrated.** Not hover effects scattered everywhere: pick the
  hero number settling on load, or the trust badge resolving when a field is verified. Respect
  `prefers-reduced-motion`.
- **Focus states.** Keyboard focus must be visible on every control; this is both craft and
  accessibility.
- **`text-wrap: balance`** on headings, and a 65-character measure on running text.

---

## Sequence

| Phase | Work | Effort |
|---|---|---|
| 1 | Tier 0 bugs, then surface hierarchy and the radius scale | Half a day |
| 2 | Dead space: `/scan` desktop layout, dashboard grid, sparse states | One day |
| 3 | The money typeface and the type scale | Half a day |
| 4 | Accent discipline and the prize card | Half a day |
| 5 | Details and the one motion moment | Half a day |

Phases 1 and 2 are where the "AI slop" feeling actually lives. If only one phase happens, it
should be 2 — the empty half-screen on `/scan` is more damaging than every colour and type
decision combined.

## How to tell it worked

Screenshot `/`, `/scan`, `/bills` and a review screen at **390**, **834** and **1440** px after
each phase, and put them side by side with the current set. `scripts/screenshot.mjs` takes an
exact CSS viewport width — `--window-size` is not honoured for captures and silently fakes an
overflow bug. `npm run overflow` catches horizontal scroll, which no screenshot review reliably
does.

## Not to be done

- No redesign of the composition that was drawn.
- No light-mode-first repaint; the dark look is the intended one.
- No gradient heroes, no glassmorphism, no emoji as section markers, no accent bar on every
  card — that list *is* the generated look, and the app is currently one item away from it.

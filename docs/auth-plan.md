# Accounts and sync — setup plan

> **Status:** proposal, nothing built. This is the setup to approve before any of it is wired.
>
> **Decided:** accounts are real — you sign in, and your bills and coupons follow you to another
> device and survive the browser clearing its storage. **Photos stay on the device that took
> them.** They are the bulk of the data and the most revealing part of it, and a server holding
> a few thousand people's receipt photographs is a liability this project should not take on for
> a benefit nobody asked for.

---

## What this changes about the app

Today there is no server holding anything: bills live in IndexedDB, and `settingStorageHint`,
`README.md` and `docs/tech-stack.md` all say so to the user. That stops being true here, and the
plan is written on the assumption that **the promise gets rewritten rather than quietly
broken** — see the last checklist item, which is not optional.

What does *not* change:

- **The app works fully signed out.** Scanning, reading, correcting, hand-off and coupon capture
  all keep working with no account, exactly as now. Sign-in buys backup and a second device,
  nothing else. If that stops being true, this has gone wrong.
- **The device is the source of truth for its own edits.** The server is a replica, not the
  authority. Everything still works offline; sync is reconciliation that happens afterwards.
- **Ask Bill still sends the ledger, not the bills.** `lib/ask/ledger.ts` is unaffected — no
  PANs, bill numbers or coupon numbers travel to the model, account or no account.

---

## Providers

Confirmed against the live Marketplace (`vercel integration discover`), not from memory.

| Need | Choice | Slug | Why |
|---|---|---|---|
| Sign-in | **Clerk** | `clerk` | Native integration: `vercel integration add clerk` provisions `CLERK_SECRET_KEY` and `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` itself, billing is unified, and `<SignIn />` means this project does not have to design and translate an auth UI. `@clerk/nextjs` v7 (Core 3) — `auth()` and `clerkClient()` are async there. |
| Database | **Neon** | `neon` | Serverless Postgres, native install, scales to zero. The sync table is small and boring; nothing here needs more than Postgres. |

**The alternative worth naming: Supabase.** It appeared in *both* discovery lists — it is auth
and Postgres in one integration, one bill, and its Row Level Security would let the database
enforce "you can only read your own rows" instead of that living in hand-written endpoint code,
which is exactly where cross-user data leaks come from. The reason I still recommend Clerk +
Neon: Clerk's drop-in sign-in UI and phone/social flows are better, and this app has one tiny
sync endpoint whose authorization is four lines and easy to test. If you would rather have one
provider and one bill, Supabase is a defensible swap and the rest of this plan is unchanged.

### How people sign in

**Google, first.** One tap on the Android phones this is built for, free, and nothing to
deliver.

**Phone OTP is the obvious choice for this audience and I would not commit to it yet.** SMS to
`+977` is billed per message and international A2P delivery to NTC and Ncell is genuinely
unreliable. Before it becomes the primary route, someone has to send real codes to real numbers
on both networks and price it. Clerk supports both, so this is a switch, not a rewrite — but it
is a switch to flip on evidence.

Two things to check that are easy to miss:

- **The installed PWA.** This ships a manifest and a service worker. OAuth redirects behave
  differently in a standalone PWA window than in a tab; sign-in has to be tested from the
  installed app, on Android, before it is called done.
- **The user's mobile number.** The profile already collects one for the portal hand-off. If
  phone sign-in ever lands, these two must not silently become the same field — the portal
  wants the number on the bill, which is not necessarily the number that owns the account.

---

## What syncs

| | Syncs | Why |
|---|---|---|
| Bills — amounts, dates, shops, categories, items, status, trust | **Yes** | This is the archive. Losing it to a cleared browser is the problem being solved. |
| Coupons — numbers, fiscal year, win state, claim deadlines | **Yes** | A coupon number is the only proof of a prize. It is the single most important thing to back up. |
| Profile — name, mobile, address | **Yes** | Retyping it on the laptop is the whole point. It is also plainly PII on a server, and the settings screen has to say so. |
| Photos | **No** | Bulk and the most revealing part. A second device shows the bill with a note that the photo is on the phone that scanned it — not a broken image. |
| Corrections log | **No, for now** | It is the eval set and it contains extracted-vs-corrected PANs. Worth syncing eventually, anonymised, as training data — a separate decision with its own consent question. |

Because photos do not travel, a synced bill needs `hasPhoto` so the other device can say
*"the photo for this bill is on the phone that scanned it"* rather than showing an empty frame.
`boxes` (crop coordinates) travels harmlessly and simply goes unused there.

---

## The data model

One table. The server does not need to understand a bill, and every client-side schema change
should not need a lockstep migration in Postgres.

```sql
create table records (
  user_id     text   not null,          -- Clerk user id, from await auth()
  kind        text   not null,          -- 'bill' | 'coupon' | 'profile'
  id          text   not null,          -- the client-generated uuid, unchanged
  updated_at  bigint not null,          -- the record's own clock, for conflict resolution
  deleted_at  bigint,                   -- tombstone; rows are never hard-deleted by sync
  fingerprint text,                     -- bills only; the existing sha256(pan|billNo|date|total)
  payload     jsonb  not null,          -- the record, minus anything that stays local
  seq         bigserial,                -- server-assigned. THE sync cursor.
  primary key (user_id, kind, id)
);
create index records_cursor on records (user_id, seq);
```

Four decisions in that, each load-bearing:

- **`payload` is opaque JSONB.** The server stores what it is given. It also leaves the door
  open to encrypting the payload later without touching the sync protocol at all.
- **`seq`, not a timestamp, is the cursor.** Phone clocks are wrong, sometimes by hours. A
  `since=<timestamp>` cursor silently drops records written by a device whose clock ran fast.
  A server-assigned `bigserial` cannot.
- **Client-generated `id`s stay the ids.** Records already carry a uuid (`newId()`), which makes
  every push idempotent for free: a request that times out and gets retried writes the same row
  twice with the same key instead of creating a duplicate bill.
- **No unique constraint on `fingerprint`.** Tempting, since it is already the duplicate guard,
  but a sync endpoint that can *reject* a record is a sync endpoint that loses one. The
  fingerprint is used for merge-time matching (below), not enforcement.

---

## The sync protocol

Two calls, both requiring a session.

```
GET  /api/sync?since=<seq>   ->  { records: [...], cursor: <seq> }
POST /api/sync               <-  { records: [...] }  ->  { cursor: <seq> }
```

- **Cursor lives in the existing `meta` store** in IndexedDB. It is already there for exactly
  this kind of bookkeeping.
- **Pull, merge, then push.** Anything queued locally flushes after the merge, so a device that
  was offline for a week does not overwrite a week of another device's work.
- **Conflicts resolve record-level, last-write-wins on `updated_at`** — with the one exception
  the codebase already believes in everywhere else: **a value the human typed wins.** `trust`
  records which fields are `typed`, and a re-read is already forbidden from overwriting one. A
  sync is a re-read from somewhere else and should obey the same rule.
- **Deletes are tombstones.** A bill deleted on the phone must not reappear from the laptop.
- **`wipeAll` becomes a question, not a button.** "Delete everything" on a signed-in device has
  to ask *this device, or the account?* — silently doing either one is wrong.

Authorization is the part to get right and it is small: `user_id` comes from `await auth()` on
every query, never from the request body. It is four lines and it is the whole security model,
so it gets its own test.

---

## First sign-in — the interesting case

Someone has 23 bills on this phone and has just signed in. That is the moment where a sync bug
loses a year of receipts, so it is specified rather than left to the implementation:

1. Pull the account's records first.
2. **Ask before uploading**, plainly: *"Add the 23 bills on this phone to your account?"* Not a
   formality — people sign in on a friend's or a family member's phone, and silently uploading
   whatever was already there is a genuine privacy failure.
3. Match each local bill against the account by **`fingerprint`** — `sha256(pan|billNo|date|total)`,
   already computed, already the duplicate guard. A match is the same bill scanned on two
   devices: keep the newer `updated_at`, and keep the local photo.
4. No match: push it up.
5. **Never delete a local bill because the server has not heard of it.** Not once, not for any
   reason. Absence from the server is not evidence of anything.

Signing out leaves the local archive alone and stops syncing. Deleting the account deletes the
server rows and the Clerk user, and asks separately whether the local copy should go too.

---

## Model endpoints, which this finally fixes properly

`/api/extract` and `/api/ask` are open today and spend a shared free-tier quota — the extract
route's own comment says an open endpoint is somebody's whole quota. Accounts solve this
properly, which is the second real argument for building them:

- [ ] **Both routes require a session.** Quota becomes per-user instead of per-planet.
- [ ] **A per-user rate limit anyway.** A signed-in user can still drain a free tier.
- [ ] **Signed out keeps on-device OCR and manual entry**, which already work and are already
      the documented degradation when no key is configured. Nothing becomes unusable; the model
      reader becomes a reason to sign in.
- [ ] **`/debug/ocr` 404s in production.** Unrelated to accounts, same category of exposure,
      still true.

---

## Build order

Each step leaves the app working. Nothing here needs a big-bang cutover.

- [ ] **0 · Link the project.** `vercel link` — the repo has no `.vercel` today, and both
      integrations need it.
- [ ] **1 · Provision.** `vercel integration add clerk`, `vercel integration add neon`,
      then `vercel env pull --yes`. Confirm the exact connection-string variable Neon
      provisions rather than assuming `DATABASE_URL`.
- [ ] **2 · Sign-in shell only.** `clerkMiddleware()`, `<ClerkProvider>`, `/sign-in`, `/sign-up`,
      an account entry in Settings and the top bar. **No sync yet.** The app must be fully usable
      signed out at this point, and that is what gets tested.
- [ ] **3 · Schema and `/api/sync`.** The table above, both endpoints, `user_id` from `auth()`,
      with a test that one user cannot read another's rows.
- [ ] **4 · The client sync engine** (`src/lib/sync/`): change queue, cursor in `meta`,
      background flush, offline-tolerant, retries idempotent by construction.
- [ ] **5 · First-sign-in merge**, with the prompt and the fingerprint matching above.
- [ ] **6 · Gate the model endpoints** on a session and add the per-user limit.
- [ ] **7 · Settings:** sign out, delete account, and an honest list of what syncs and what
      does not.
- [ ] **8 · Rewrite the privacy copy.** `settingStorageHint` in `dict.ts` (both languages),
      `docs/tech-stack.md`, `README.md`. "Everything is stored in this browser" becomes false
      the moment step 3 ships, and shipping a false privacy claim is worse than shipping no
      sync at all.

---

## What I would test, because this is the part that loses data

- **The merge is a pure function**, given local records, server records and a clock — so it gets
  tested the way the rules engine is: exhaustively, with no network. Same bill on two devices,
  edited on both; a delete racing an edit; a typed field against a synced one; an empty account;
  an empty device.
- **Two devices end to end**, over CDP the way `scripts/e2e.mjs` already drives one. It is the
  only way to catch the bugs that matter, and they will be in step 5.
- **Sign-in from the installed PWA on Android.** Not the desktop tab.

## Open questions before step 0

1. **Who pays?** Clerk and Neon both have usable free tiers (Clerk ~10k monthly active users,
   Neon scale-to-zero). Beyond them, someone is on the hook — worth knowing which account before
   the integration is added, not after.
2. **Is the corrections log ever going to sync?** It is the most valuable asset this project
   accumulates and it is also the most sensitive. Separate decision, separate consent.
3. **Does the photo staying local hold up?** It is the right call now. If people start expecting
   receipts on the laptop, that is Blob storage and a much larger privacy conversation — best
   had deliberately rather than as a follow-up ticket.

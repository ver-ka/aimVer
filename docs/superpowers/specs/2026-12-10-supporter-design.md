# Supporter — design

Status: proposed 2026-12-10. Branch `supporter`. Commits and the PR carry
`Co-authored-by: ayk <98595886+aykk@users.noreply.github.com>` (owner's request); never a Claude attribution line.

## Intent

A paid, cosmetic-only supporter status for aimVer, modelled on TETR.IO Supporter. The owner wants it for
both reasons at once: some revenue (at minimum covering the hosting bill that charging forces, see
Constraints) and a way for players who like the game to back it. Success: a player can buy supporter
time for themself or a friend in under a minute, sees their perks at once, and nothing about the game
feels worse for players who don't pay.

## Goals (launch)

1. Buy supporter **time up front** — no auto-renew — in three packs, for yourself or as a gift.
2. Five perks, all cosmetic:
   - **Supporter badge**, tiered by total months ever supported; kept forever.
   - **Name colour** from a preset list, shown wherever the name shows publicly.
   - **Sound packs** (made in code by us) in the existing sound settings.
   - **Custom profile banner** (still image) on the player's profile page.
   - **Supporter themes**: a few extra colour themes.
3. A `/supporter` page that sells it honestly, and account-page status (days left, a reminder near the end).
4. The owner can take down a banner and revoke time for a refund or chargeback.

## Non-goals (launch) — the second update

GIF profile pictures, custom (uploaded) sounds, arena scenery/backgrounds, and further perks. Each gets its
own brainstorm later. Nothing here should block them: the perk checks go through one `isSupporter`
decision so a later perk plugs in.

## Anti-goals (a failure even if it works)

- **Pay-to-win or pay-to-rank.** No perk touches drills, scoring, the run check, boards, ranks or rooms
  play. A supporter's run is judged exactly like anyone's.
- **Taking away anything free.** Every theme, sound, badge and setting that is free today stays free.
- **Subscription traps.** No auto-renew, no stored card on our side, no "cancel" maze, no fake urgency.
  Running out is quiet: perks switch off, choices are kept.
- **Handling card data.** Card entry happens only on Stripe's hosted checkout page.
- **Paid uploads with no off switch.** Every upload perk ships with the owner's takedown at the same time.

## Constraints

- **Hosting:** Vercel Hobby forbids commercial use. The project (`aimver-test-356ebr`, team nexus) must move
  to **Vercel Pro (~$20/month)** before the first real sale. The owner does this; it is a billing change.
- **Payments:** Stripe — the provider the Vercel Marketplace offers for payments (`vercel integration
  discover --category payments` lists only Stripe). The owner creates/owns the Stripe account; we never
  enter account, bank or identity details. The integration install (`vercel integration add stripe`) needs
  the owner's account and is the owner's step at build time.
- **Tax — the owner chose Stripe Managed Payments** (Stripe is merchant of record and calculates, collects,
  files and remits sales tax/VAT). Published price: **+3.5% per successful transaction on top of normal
  processing** (2.9% + 30¢ US card). Net per pack ≈ $2.99 → ~$2.50, $7.99 → ~$7.17, $24.99 → ~$23.09
  (before international/currency fees). Managed Payments eligibility (seller country, product type) is
  confirmed by the owner in the Stripe dashboard before go-live; if refused, fall back to plain Stripe +
  Stripe Tax and revisit.
- **Supabase free tier**: 1 GB storage (banners), the existing auth/profile model, migrations applied by
  hand in the SQL editor (next number **000024**), recorded in `supabase_migrations.schema_migrations`.
- **Deploys:** a push to GitHub `main` is a production deploy. Vercel env vars are Production-only and only
  `main` builds, so Stripe **test mode** is exercised locally (Stripe CLI forwarding webhooks to the dev
  server) and in the local supabase test harness — not on a preview URL.
- **Lowercase UI copy** (capitals only for proper nouns: aimVer, Stripe, Discord…). Contrast rule: every
  colour shown as text meets 4.5:1 on every theme ground (`src/app/palettes.test.ts` pattern).
- Live database changes and pushes to `main` need the owner's go at the time.

## Approaches considered

**How players pay**
- A. Monthly subscription (auto-renew). Steadier income, but needs a manage/cancel page, failed-renewal
  dunning and expiry handling.
- **B. Prepaid time packs, giftable — chosen by the owner.** Simpler, matches TETR.IO, makes gifting
  natural, fewer refund disputes; fewer 30¢ fixed fees on bigger packs. Cost: income is lumpier and players
  must come back to top up (mitigated by the reminder).

**Who handles tax**
- A. Plain Stripe (cheapest; owner is the legal seller and owes sales tax/VAT filings, EU VAT from the
  first euro on digital sales).
- **B. Stripe Managed Payments — chosen by the owner.** ~3.5% more per sale; no tax paperwork for a solo
  developer selling worldwide.

**What ships first** — owner asked for Claude's recommendation and accepted it: the cheap, upload-free
perks plus custom banners (the upload players expect most, and the owner's first ask); GIF avatars,
custom sounds and scenery wait for a second update because each upload perk carries moderation work.

## The design

### Packs and prices

| pack | price (USD) | months |
|---|---|---|
| 1 month | $2.99 | 1 |
| 3 months | $7.99 | 3 |
| 12 months | $24.99 | 12 |

A "month" is 30 days (simple, predictable: 1 → 30 days, 3 → 90, 12 → 360). Prices live in Stripe (Prices
on one Product) and are mirrored in code by pack id → (price id env var, days, months) so the server never
trusts an amount from the client. Currency: USD only at launch (Stripe shows local currency where it
converts; not a design concern).

### Buying

1. Signed-in player opens `/supporter`, picks a pack, chooses **for me** or **gift** (types a handle; we
   look it up and show the avatar + handle before they pay), optional **send anonymously**.
2. `POST /api/supporter/checkout` (auth required) validates pack and recipient (exists, not banned, not the
   buyer when "gift"), then creates a Stripe Checkout Session in `payment` mode with metadata
   `{ buyer_id, recipient_id, pack, anonymous }`, success URL `/supporter?paid=<session id>`, cancel URL
   `/supporter`. Rate limited per user (a few sessions a minute).
3. Stripe hosts the payment page. We never see card details.
4. Stripe calls `POST /api/stripe/webhook`. We verify the signature (`STRIPE_WEBHOOK_SECRET`), and on
   `checkout.session.completed` with `payment_status = paid` we record **one grant per session id**
   (idempotent: a replayed event changes nothing).
5. The success page polls the player's status briefly ("thanks — your supporter time is being added") until
   the grant shows, then says how long they now have. If the webhook is slow, it says so honestly and the
   perks appear when it lands.

Signed-out visitors can read `/supporter` but must sign in to buy (the grant needs an account).

### The ledger: time is computed from grants

Table `supporter_grants`: `id`, `stripe_session_id unique`, `stripe_payment_intent`, `buyer_id`,
`recipient_id`, `pack`, `days`, `months`, `anonymous`, `created_at`, `revoked_at` (null unless refunded or
charged back). Writes only from the server (service role); players read only their own grants (as buyer or
recipient) through a function.

`supporter_until` is **derived**, not hand-edited: walk the recipient's non-revoked grants in `created_at`
order, each starting at `greatest(previous_end, grant.created_at)` and adding its days. Total months ever =
sum of non-revoked `months`. Cache both on `profiles` (`supporter_until timestamptz`, `supporter_months
integer`) recomputed by one SQL function whenever a grant is added or revoked, so reads stay cheap.
Stacking falls out: buying while active extends from the current end.

**isSupporter** = `supporter_until > now()`, decided in SQL wherever public data is read (profile page,
board page, rooms member list) so a client cannot forge it; the client gets a plain boolean.

### Refunds and chargebacks

- Webhook `charge.refunded` (full refund) and `charge.dispute.created` → mark the matching grant
  `revoked_at = now()` and recompute. Partial refunds: logged, no automatic change (the owner decides).
- Owner script `npm run supporter -- <handle>` shows a player's grants; `npm run supporter:revoke --
  <session id>` / `supporter:grant -- <handle> <days>` for manual fixes and comps (comp grants have no
  Stripe ids and `pack = 'comp'`). Same pattern as `scripts/avatar.mts` (service role from `.env.local`).
- Refund policy (on the supporter page and a short terms section): refunds on request within 14 days if
  the time is mostly unused; otherwise none; chargebacks revoke the time. Managed Payments may impose its
  own refund rules — the copy defers to them where they differ.

### Edge cases (decided after the builder check; Claude's calls)

- **Account deletion:** grant rows are kept as financial records, with `buyer_id` / `recipient_id` set to
  null (FK `on delete set null`); Stripe ids, pack, days and dates stay so a refund or dispute still finds
  its grant. Nothing else about the player is kept. A refund for a deleted recipient is done in the Stripe
  dashboard; there is nothing left to revoke. The privacy page says this.
- **Recipient gone or banned when the webhook lands** (between checkout and payment): the server refunds
  the payment automatically through the Stripe API and records the grant as revoked with a reason. The
  buyer's success page says the gift could not be delivered and was refunded. Same if the buyer's own
  account is gone or banned.
- **Disputes:** `charge.dispute.created` revokes; `charge.dispute.closed` with status `won` reinstates
  (clears `revoked_at`) and recomputes. Lost or other outcomes leave it revoked. Partial refunds change
  nothing automatically; the owner uses the scripts.
- **Grant `reason` column:** `refund`, `dispute`, `undeliverable`, `owner` — why a grant was revoked.
- **Managed Payments only:** the checkout code targets Managed Payments as Stripe documents it (the builder
  reads Stripe's current docs for the session parameters and tax code for digital goods, and checks the
  refund and dispute event shapes under it). No plain Stripe/Stripe Tax mode behind a flag. If the owner's
  eligibility check fails, that is revisited then.
- **Success page polling:** polls by Checkout Session id through a function that returns the grant to its
  buyer or recipient only (`supporter_grant_of(session_id)`), so it works for gifts too.
- **Staleness:** public reads decide `isSupporter` at read time. Where a surface caches rows (boards), a lapse
  may show for up to that cache's lifetime; that is acceptable for a cosmetic.
- **Refunds are manual:** the owner refunds in the Stripe dashboard, and the webhook revokes. There is no
  self-serve refund button.

### Gifts

Recipient sees on their account page: "**X** gave you 3 months of supporter" (or "someone" if anonymous),
dismissable. No email from us. Gifts count toward the recipient's badge tier, not the buyer's. Buyer sees
their sent gifts in a short list on `/supporter`.

### Perk 1 — supporter badge

A new badge `supporter` in the existing badge system (`src/account/badges.ts`, `badges` table, kept
forever, opt-in display via the badge picker). Tiers by total months ever supported: **1+ / 6+ / 24+**
months, drawn in the existing crosshair-ring badge style (ayk's design) with three tier treatments. It is
awarded by the grant recompute, never revoked by expiry (it thanks past support); a revoked grant that
drops the total below a threshold lowers the tier (chargebacks shouldn't keep thanks).

### Perk 2 — name colour

12 presets (ids like `rose`, `amber`, `lime`, `teal`, `sky`, `violet`, `coral`, `gold`, `mint`, `ice`,
`peach`, `lilac` — final list is the builder's, under the rule). Each preset has a **dark-theme value and a
light-theme value**, and a test holds every value to 4.5:1 on every ground of every theme of its mode (one
hex cannot pass on both modes). Stored as `profiles.name_colour text null` (check against the list).
Shown while `isSupporter`: leaderboard rows, profile header, rooms lobby/member list, og share card
name. Off when lapsed (the choice is kept). Default: none (normal name colour).

### Perk 3 — sound packs

Two or three packs, each a coherent set for `hit`, `move`, `confirm`, `back`, synthesised in code like
today's `src/audio/synth.ts` (no samples to license). Working names: `glass` (bright, short), `arcade`
(8-bit square), `soft` (muted felt). The hit-sound picker in settings gains the packs' hit sounds with a
small `supporter` tag; a new "menu sounds" choice picks a pack for the UI sounds. Non-supporters see them
tagged and can **preview** them but not select them.

Settings live in localStorage, so this gate is client-side. That is accepted: a sound only plays on the
player's own machine, so bypassing it harms no one. When supporter lapses the choice falls back to the
default on next load (stored choice kept for when they return).

### Perk 4 — custom banner

The wide strip across the top of `/u/<handle>`, a still image the supporter uploads. The removed banner
pipeline (before commit b956b3c, "feat: remove banners") is the starting point and is restored with its
hardening: uploads only through `POST/DELETE /api/banner`; auth before body; 512 KiB and 1500×500 cap; the
client re-encodes to WebP within 1500×500; no APNG/animated WebP; one upload per 30 s and 20 a UTC day;
files cached 300 s; `banner:hide`/`banner:unhide` owner scripts; daily cleanup removes hidden and banned
players' banners. Changes from then: **uploading requires isSupporter** (checked server-side), no built-in or
unlockable banners (banners stay gone for everyone else), and **profile_page shows the banner only while
isSupporter**. A lapsed supporter's file is kept 60 days (so returning restores it), then the daily cleanup
deletes it. Account deletion deletes it at once. og share cards stay as they are (no banner).

Storage budget: ≤512 KiB × supporters — 1 GB holds ~2,000, far beyond launch.

### Perk 5 — supporter themes

Two or three new colour themes (builder's palettes, e.g. one dark + one light), added to `DARK_THEMES` /
`LIGHT_THEMES` and held to the existing palette contrast tests. Picker shows them tagged `supporter`,
previewable, selectable only while isSupporter. Same client-side reasoning as sounds: a theme only
changes your own screen. Lapsed → falls back to the default theme of that mode, choice kept.

### Where status shows

- `/supporter`: what supporter is (honest, short: "aimVer is made by one person; supporter keeps it
  running"), the five perks with small previews, the three packs, gift field, your status, refund policy.
- Account page: "supporter until 14 jan (35 days)", a "supporter ends in 5 days" note in the last 5 days,
  gift notices, links to name colour / banner / sounds / themes controls (shown locked with a link to
  `/supporter` for non-supporters).
- Header/menu: a quiet `supporter` link; no nagging, no popups.
- Publicly, being a supporter shows only through the name colour, banner and (if picked) the badge. No
  "supporter" label beside names beyond those.

### Privacy and legal pages

The privacy page gains a payments paragraph (Stripe processes payments as merchant of record; we store
grant records: pack, dates, Stripe ids, buyer/recipient; no card data). A short terms-of-sale section
(what you get, no auto-renew, refund policy, cosmetic only, we may remove offensive banners without
refund of the banner perk but time stays). The builder drafts; the owner reviews the wording before
go-live.

### Go-live order (owner's steps marked)

1. Build and test everything in Stripe **test mode** locally (Stripe CLI webhook forwarding) and in the
   supabase test harness.
2. **Owner:** create the Stripe account, activate Managed Payments, create the Product and three Prices
   (or let the builder create them with the owner's test/live keys via the CLI after the owner logs in).
3. **Owner:** upgrade Vercel to Pro. Install the Stripe integration / add `STRIPE_SECRET_KEY`,
   `STRIPE_WEBHOOK_SECRET`, price-id env vars to Production. Register the webhook endpoint
   `https://aimver.vercel.app/api/stripe/webhook` for the events above.
4. Apply migration 000024 (owner's go), merge (owner's go), verify with a real $2.99 purchase by the owner
   on their own account, then refund it to prove the revoke path.

Until step 3, the `/supporter` page can ship behind a flag showing "coming soon" — or not ship at all; the
builder keeps the buy button off unless the Stripe env vars are present.

## Left to the builder

Exact preset colours and theme palettes (under the contrast tests); the sound designs; badge tier art in
the existing style; component structure; page copy (lowercase, honest, short); the polling interval and
timeout on the success page; script names; how the fake backend models grants for e2e tests.

## As built (phase 1)

Phase 1 on branch `supporter` (payments deferred by the owner, 2026-12-10). Buying is switched off; time is
granted by the owner's script.

### What shipped

- **Ledger:** `supporter_grants` (one row per grant, kept after revoke), recomputed into the cached
  `profiles.supporter_until` and `supporter_months` by one SQL function. Revoking a middle grant re-stacks
  the later ones. `isSupporter` is decided in SQL on public reads, never from a client.
- **Owner script** (`scripts/supporter.mts`, service role from `.env.local`):
  `npm run supporter -- <handle>` shows time and grants; `npm run supporter:grant -- <handle> <days> [months] [note]`
  comps time (pack `comp`; months default to round(days / 30)); `npm run supporter:revoke -- <grant id>`
  revokes one grant (reason `owner`, safe to repeat).
- **Perks:** tiered supporter badge (1+, 6+, 24+ months, kept after lapse); name colour (12 presets, on
  leaderboards, daily boards, profile and room members); sounds glass, arcade and soft; themes nebula
  (dark) and sand (light); custom profile banner.
- **Supporter sounds** (after merging main's sound system, 2026-12-11): glass, arcade and soft are entries of
  the sound library (`SUPPORTER_SOUNDS` in src/audio/library.ts), synthesized in src/audio/synth.ts and
  loudness-matched to thock like every sound (`SUPPORTER_GAINS`, written by scripts/sfx.mts). Any of the
  four slots (hit, kill, miss, tracking) can pick them: each slot's select has a group labelled `supporter`.
  A non-supporter's choice plays the sound once and leaves the slot as it was, with an inline `supporter
  perk` link to /supporter. What plays is `effectiveSound(slot, choice, supporter)`: a supporter sound for a
  supporter, else the slot's default (hit thock; kill, miss, tracking off), applied wherever the engine is
  given the sound settings (play, rooms, finder, check) and in the settings previews. The stored choice is
  never rewritten; a lapsed supporter's pick shows `plays while you're a supporter`.
  Since main's original sounds (merged 2026-12-12) they are made like main's synthesized sounds:
  `SUPPORTER_SYNTHS` in src/audio/synths.ts (beside the public `SYNTHS`), rendered once per sample rate
  by the Sfx, their gains tied to the renders by a test, and held to the same rules (no lead-in, a silent
  end, the same length and pitch at every rate). Main's six (snap, blop, punch, chime, boom, zip) are free.
- **Where it shows:** `/supporter` page (perks with previews, packs shown with a disabled `coming soon`
  button, terms of sale at `#terms`); a status card on the account page (active, ending in 5 days or less,
  lapsed; nothing for non-supporters); `supporter` in the account menu; a quiet `supporter` link in the footer.
- **Privacy page:** a supporter section and the public badge tier and name colour; "nothing is sold" became
  "your data is not sold".

### Deviations from the design, with reasons

- **Menu sound packs dropped.** Move, confirm and back play nowhere outside the settings preview, so the
  perk would sell nothing; wiring menu sounds app-wide would change the game for everyone.
- **The `supporter` tag is a select group.** Main's sound screen has a select per slot, and a native option
  cannot hold a styled tag, so the three sit in an optgroup labelled `supporter`, as the local sounds sit
  in one labelled `local`. Per the sounds design they now play loudness-matched (arcade at gain 0.574,
  soft 0.841, glass 1), so arcade and soft are quieter than on the branch before the merge.
- **Daily boards got the name colour** (`daily_page`, `daily_me`): they are leaderboards. The run share
  card keeps the plain name (the spec's "og share card name" is the profile card).
- **Banners accept WebP or JPEG** (`profiles.banner_ext`): Safari's canvas may not encode WebP, so the
  client falls back to JPEG, as avatars do.
- **`scripts/purge-banners.mts` retired** (script, npm entry, tests): its one-time job ran live on
  2026-12-10, and with the bucket back it would delete supporters' banners. Historical mentions in
  migration 000023 and old docs stay.
- **`banner_lapsed_owners` is granted to `service_role`** (the cron calls it). When every grant is revoked
  `supporter_until` is null, which `banner_lapsed_owners` treats as lapsed, so the banner is deleted at the next
  daily cleanup (matches chargeback intent).
- **Footer link added** so signed-out visitors can find the page (no nagging).
- **Supporter hint** (`aimver.supporter.v1`, read by the pre-paint theme script): written only for active
  supporters and removed otherwise, so the check page still saves nothing (found by e2e, fixed in 44c7b5e).

### Migration 20261204000024_supporter.sql (unapplied live)

- **Table:** `public.supporter_grants` (id, recipient_id and buyer_id nullable with `on delete set null`,
  pack in 1m/3m/12m/comp, days, months, anonymous, note, nullable Stripe columns, created_at, revoked_at,
  revoked_reason). RLS on, everything revoked from `anon` and `authenticated`.
- **`profiles` columns:** `supporter_until`, `supporter_months`, `name_colour` (the only one with an update
  grant to players), `banner_at`, `banner_ext`, `banner_hidden`, `banner_busy_until`, `banner_day`,
  `banner_day_count`.
- **Functions:** `private.supporter_recompute` and `public.supporter_active` (all grants revoked, including
  `service_role`); `supporter_add`, `supporter_revoke`, `banner_claim`, `banner_lapsed_owners`
  (`service_role` only); `badges_of` redefined (all revoked); `profile_page`, `board_page`, `board_rank`,
  `daily_page`, `daily_me` redefined (`anon`, `authenticated`, `service_role`); `room_state` redefined
  (`authenticated`).
- **Storage:** bucket `banners` (public, 512 KiB, `image/webp` and `image/jpeg`), created or updated in
  place; nothing in storage is deleted by the migration.

### Go-live order, phase 1 (owner's go needed)

1. Apply 000024 in the Supabase SQL editor and record it in `supabase_migrations.schema_migrations`
   **before merging**: the new app selects the new profile columns.
   PR checklist: apply 000024 in the SQL editor and confirm its row in supabase_migrations.schema_migrations
   BEFORE merging — the new app selects new profile columns on run submit, tickets, rooms and sign-in, so
   deploying first is an outage.
2. Merge (this deploys).
3. Optionally comp time: `npm run supporter:grant -- <handle> <days>` (owner, ayk).
4. Run `npm run live` once against the migrated project. The live `banners` bucket is recreated by the migration.

### Deferred to phase 2

Stripe checkout and webhook, gifts, refund and dispute automation, the `?paid=` success page,
`supporter_grant_of`, the owner's review of the refund, terms and privacy copy, and a refund contact channel.
Minor findings parked in the ledger (for example: unban does not re-award the badge until the next
recompute; the double profile read in the banner gate; `banner_lapsed_owners` scans all non-supporters).

osu! sounds are CC BY-NC 4.0 (sounds design, Constraints): before any paid sale the osu! sounds must be removed or replaced — owner decision.

### Test results (final check)

- typecheck and lint clean. vitest: 231 files passed, 2 skipped; 4146 tests passed, 32 skipped, 0 failed.
- The calendar timing test ("the calendar's read stays cheap") is pre-existing under load: alone, 1871 ms
  at base 6241bed and 1790 ms on the branch (limit 1500); it passed in the full run.
- e2e on port 3119 (30 s expect timeout): 1073 passed, 25 failed, 240 skipped. Of the failures, 14 hardcode
  `localhost:3100` and cannot pass on 3119: boards.spec "a counted run's page has share" and "run share
  card", convert.spec "the server paints a linked conversion", daily-play.spec "the share menu's X link
  carries the daily message" and "signed out: plays unranked", history.spec "an opened run with a saved
  verified status has share", home.spec "each drill, finder and custom card with its still", profile.spec
  "share card" and "own profile: copy link and edit", and sync.spec share menu "X carries the message",
  "Discord copies the line", "copy link", "more is there only where...", "the menu's keys do not reach the
  play page". 10 were the known home-contrast flake under load (clarity.spec "contrast of home under
  <theme>"). One was real: check.spec "one cm/360 of counts..." (the hint written for every visitor),
  fixed in 44c7b5e and rerun green with the supporter, display, theme-button and settings specs (79/79).

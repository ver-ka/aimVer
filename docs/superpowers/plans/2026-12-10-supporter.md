# Supporter (phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Supporter status for aimVer, granted for now by the owner's script: a grant ledger, server-decided
`isSupporter`, the five launch perks, a `/supporter` page and account status, with buying switched off.

**Architecture:** One migration (000024) adds a `supporter_grants` ledger whose rows derive two cached
profile columns (`supporter_until`, `supporter_months`) through one SQL recompute function; every public read
(profile_page, board_page, board_rank, room_state) decides supporter-only fields at read time. Client-only
perks (sounds, themes) gate on a boolean from the signed-in profile plus a localStorage hint for the
pre-React theme script. The custom banner restores the removed pipeline (git `b956b3c~1`) behind a
server-side supporter check.

**Tech Stack:** Next.js 16 (App Router), TypeScript, Supabase Postgres + Storage, vitest (+ PGlite SQL
harness), Playwright e2e against the fake backend.

**Spec:** `docs/superpowers/specs/2026-12-10-supporter-design.md`

**Phase split (owner, 2026-12-10: "we dont have to set up payment right now just start building"):** this
plan is phase 1. **Not in this plan:** Stripe checkout, webhook, refunds/disputes automation, gifts (they
need payment), the `?paid=` success page, `supporter_grant_of`. Grant rows keep nullable Stripe columns so
phase 2 adds no table rewrite. The spec's "Edge cases" for payments apply in phase 2.

## Global Constraints

- Every commit ends with the trailer `Co-authored-by: ayk <98595886+aykk@users.noreply.github.com>`; never a Claude attribution or Co-Authored-By line for Claude.
- Lowercase UI copy; capitals only for proper nouns (aimVer, Stripe, Discord, Google, X, game names).
- Cosmetic only: nothing touches drills, scoring, the run check, boards' order, ranks or rooms play. Nothing free today becomes paid.
- A "month" is 30 days. Packs (shown, not sold, in phase 1): 1 month $2.99 (30 days), 3 months $7.99 (90 days), 12 months $24.99 (360 days).
- `isSupporter` = `supporter_until > now()`, decided in SQL on public reads; never trusted from a client.
- Supporter badge tiers by total months ever supported: 1+, 6+, 24+. The badge is kept after lapse.
- Name colours: 12 presets, each with a dark-theme and a light-theme value, each value ≥ 4.5:1 on `--bg`, `--bg2`, `--bg3` of every theme of its mode (supporter themes included).
- Banner: still image only; 512 KiB and 1500×500 cap; client re-encodes to WebP within 1500×500; no APNG / animated WebP; one upload per 30 s and 20 a UTC day; files cached 300 s; uploads only via `POST/DELETE /api/banner`; uploading requires isSupporter; a lapsed supporter's file is deleted 60 days after `supporter_until`; account deletion deletes it at once.
- Migration conventions: file `supabase/migrations/20261204000024_supporter.sql`; `set lock_timeout = '5s'` at top, `reset lock_timeout` at end, no begin/commit; security-definer functions `set search_path = ''` with schema-qualified names; internal functions revoked from `public, anon, authenticated, service_role` and listed in `INTERNAL_FUNCTIONS` (supabase/tests/functions.test.ts); server-only functions granted to `service_role` only; changing a table function's result type = drop + recreate + restate grants. No storage deletes in SQL.
- Migration 000024 is one unapplied file built up across tasks: a later task that changes a function an earlier task already redefined in 000024 edits that definition in place (no second redefinition in the same file).
- Run vitest and Playwright never at the same time. e2e runs on port 3119 (another session holds 3100): run with a temporary config that spreads `playwright.config.ts` and overrides `webServer.command`/`url`/`use.baseURL` to 3119.

## Review Focus

1. **Lapse:** when `supporter_until` passes, name colour, banner, supporter sounds and themes all stop showing on the next read/load, while the stored choices are kept and return on a new grant. (Tests in Tasks 1, 3, 6, 7, 8.)
2. **Revoking a middle grant re-stacks later grants**: until shrinks by exactly that grant's days and months drop. (Task 1.)
3. **A non-supporter writing `name_colour` directly** through the column grant has it stored but never shown publicly. (Task 3.)
4. **A non-supporter calling `POST /api/banner`** is refused (403 `not_supporter`) before the body is read. (Task 8.)
5. **A grant to a banned player** is recorded and extends time, but no badge is awarded and nothing shows (banned profiles are hidden). (Task 1.)

---

### Task 1: Ledger, recompute and the supporter badge (SQL + TS mirror)

**Files:**
- Create: `supabase/migrations/20261204000024_supporter.sql`
- Create: `src/account/supporter.ts`, `src/account/supporter.test.ts`, `src/account/supporterCases.ts`
- Create: `supabase/tests/supporter.test.ts`
- Modify: `src/account/badges.ts` (badge `supporter`: name `supporter`, about text for paid support), `src/account/badges.test.ts` (NAMES), `supabase/tests/functions.test.ts` (INTERNAL_FUNCTIONS)

**Interfaces:**
- Produces (SQL):
  - table `public.supporter_grants(id uuid pk default gen_random_uuid(), recipient_id uuid null references public.profiles(id) on delete set null, buyer_id uuid null references public.profiles(id) on delete set null, pack text not null check (pack in ('1m','3m','12m','comp')), days integer not null check (days between 1 and 3650), months integer not null check (months between 0 and 120), anonymous boolean not null default false, note text null check (char_length(note) <= 200), stripe_session_id text unique null, stripe_payment_intent text null, created_at timestamptz not null default now(), revoked_at timestamptz null, revoked_reason text null check (revoked_reason in ('refund','dispute','undeliverable','owner')))`; RLS on, `revoke all from anon, authenticated`, no policies (server-only).
  - `profiles.supporter_until timestamptz null`, `profiles.supporter_months integer not null default 0` — no update grant to players.
  - `private.supporter_recompute(p_user uuid) returns void` — walks non-revoked grants by `created_at`, each start = `greatest(prev_end, created_at)`, end = start + days; writes both columns; when months ≥ 1 calls `public.badge_grant(p_user, 'supporter', null, null, null)`. Internal.
  - `public.supporter_add(p_user uuid, p_pack text, p_days integer, p_months integer, p_note text) returns jsonb` → `{grant_id, supporter_until, supporter_months}`; service_role only.
  - `public.supporter_revoke(p_grant uuid, p_reason text) returns jsonb` → same shape for the recipient; revoking twice changes nothing; service_role only.
  - `public.supporter_active(p_user uuid) returns boolean` (internal; `supporter_until > now()`), used by later tasks' reads.
- Produces (TS, `src/account/supporter.ts`):
  - `export const TIER_MONTHS = [1, 6, 24] as const;`
  - `export type SupporterTier = 0 | 1 | 2 | 3;` `export function supporterTier(months: number): SupporterTier`
  - `export interface Grant { createdAt: string; days: number; months: number; revoked: boolean }`
  - `export function stackGrants(grants: readonly Grant[]): { until: string | null; months: number }`
  - `export function isActive(until: string | null, now: Date): boolean`
  - `export function daysLeft(until: string | null, now: Date): number` (whole days, ceil, 0 when lapsed)
  - `export const PACKS = [{ id: '1m', days: 30, months: 1, usd: 2.99 }, { id: '3m', days: 90, months: 3, usd: 7.99 }, { id: '12m', days: 360, months: 12, usd: 24.99 }] as const;`
- The existing badge id `supporter` (family `supporter`, labelled "early supporter", no award rule, held by nobody) is reused as the paid supporter badge, renamed `supporter`. Its tier is not stored on the badge row: it is `supporterTier(profiles.supporter_months)` at read time (Task 5).

- [ ] **Step 1: Write `supporterCases.ts`** — `SupporterCase { name; grants: Grant[]; want: { until: string | null; months: number } }` with at least: empty → `{null, 0}`; one 1m grant; two grants back to back (second bought while active extends from the first's end); second grant bought after a gap (starts at its own created_at); a revoked middle grant of three (later grants re-stack); a comp with months 0 (time but no months).
- [ ] **Step 2: Write failing tests** — `src/account/supporter.test.ts`: every case through `stackGrants`; `supporterTier(0)=0, (1)=1, (5)=1, (6)=2, (23)=2, (24)=3`; `isActive` false for null and for a past until; `daysLeft` ceil and 0 when lapsed. `supabase/tests/supporter.test.ts`: every case inserted as grant rows then `private.supporter_recompute` gives the same until/months; `supporter_add` returns the new until and awards the `supporter` badge at months ≥ 1 but not for a months-0 comp; a banned recipient's grant extends time and awards no badge (Review Focus 5); `supporter_revoke` of a middle grant re-stacks (Review Focus 2) and is idempotent; deleting the recipient's auth user leaves the grant with `recipient_id` null; `supporter_add`/`supporter_revoke` are not callable by anon/authenticated, callable by service_role; recompute and `supporter_active` are internal; players cannot `update profiles set supporter_until` (permission denied) and cannot select `supporter_grants`.
- [ ] **Step 3: Run** `npx vitest run src/account/supporter.test.ts supabase/tests/supporter.test.ts` — expect FAIL (module/table missing).
- [ ] **Step 4: Implement** the migration (header comment: intent, safe with the app deployed before it because it only adds) and `supporter.ts`; rename the badge in `badges.ts` and update `badges.test.ts` NAMES; add internal signatures to `INTERNAL_FUNCTIONS`.
- [ ] **Step 5: Run** the two files plus `supabase/tests/schema.test.ts supabase/tests/functions.test.ts supabase/tests/badges.test.ts src/account/badges.test.ts` — expect PASS.
- [ ] **Step 6: Commit** `feat(supporter): grant ledger, recompute and the supporter badge` (+ trailer).

### Task 2: Owner script — show, grant, revoke

**Files:**
- Create: `scripts/supporter.mts`, `src/server/supporterScript.test.ts`
- Modify: `package.json` (scripts `supporter`, `supporter:grant`, `supporter:revoke`), `docs/accounts-setup.md` (one short section)

**Interfaces:**
- Consumes: `supporter_add`, `supporter_revoke` (Task 1), table `supporter_grants`.
- Produces, exported from `scripts/supporter.mts` (pattern of `scripts/avatar.mts`: no app imports, `.env.local` service role, handle regex `^[a-z0-9_]{3,16}$`):
  - `showSupporter(db, handle): Promise<Outcome<{ until: string | null; months: number; grants: GrantRow[] }>>`
  - `grantSupporter(db, handle, days: number, months: number, note?: string): Promise<Outcome<{ until: string; months: number }>>` (pack `comp`)
  - `revokeSupporter(db, grantId: string): Promise<Outcome<{ until: string | null; months: number }>>` (reason `owner`)
  - `type Outcome<T> = ({ ok: true } & T) | { ok: false; error: 'bad_handle' | 'no_player' | 'bad_args' | 'failed'; detail?: string }`
- CLI: `npm run supporter -- <handle>`, `npm run supporter:grant -- <handle> <days> [months] [note…]` (months defaults to `round(days/30)`), `npm run supporter:revoke -- <grant id>`.

- [ ] **Step 1: Failing tests** with a stub `SupabaseClient` (as the avatar script's tests do): bad handle → `bad_handle` with no db call; unknown handle → `no_player`; days ≤ 0 or > 3650 → `bad_args`; grant calls rpc `supporter_add` with `p_pack: 'comp'`; revoke calls `supporter_revoke` with `p_reason: 'owner'`; show lists grants newest first.
- [ ] **Step 2: Run** `npx vitest run src/server/supporterScript.test.ts` — FAIL.
- [ ] **Step 3: Implement** the script and npm scripts; document the three commands in `docs/accounts-setup.md`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(supporter): owner script to show, grant and revoke time` (+ trailer).

### Task 3: Supporter data on public and own reads; name colour presets and choice

**Files:**
- Modify: `supabase/migrations/20261204000024_supporter.sql` (append), `src/account/backend.ts`, `src/account/profile.ts`, `src/account/supabase/map.ts`, `src/account/supabase/backend.ts`, `src/account/fake/{backend,state,fixtures}.ts`, `src/account/contract.ts`, `src/app/components/useAccount.ts` (only if a type flows through)
- Create: `src/account/nameColours.ts`, `src/account/nameColours.test.ts`
- Test: `supabase/tests/supporter.test.ts` (extend), contract tests via existing runners

**Interfaces:**
- Consumes: `supporter_active`, `profiles.supporter_until/supporter_months` (Task 1), `supporterTier`, `isActive` (Task 1).
- Produces:
  - `src/account/nameColours.ts`: `export const NAME_COLOURS = [ { id, dark: '#rrggbb', light: '#rrggbb' } ×12 ] as const; export type NameColourId; export function isNameColourId(v: unknown): v is NameColourId;` ids (builder may retune values, not ids): `rose, coral, peach, amber, gold, lime, mint, teal, sky, ice, violet, lilac`.
  - SQL: `profiles.name_colour text null check (name_colour in (<12 ids>))`, `grant update (name_colour) to authenticated`.
  - `profile_page` gains keys `supporter boolean`, `supporter_tier integer` (0–3 from months), `name_colour text` (null unless supporter_active). Recreate from its 000023 body.
  - `board_page` / `board_rank` gain a 14th column `name_colour text` (null unless active) — drop + recreate + restate grants.
  - TS: `BoardRow.nameColour: NameColourId | null`; `PublicProfile.supporter: boolean`, `PublicProfile.supporterTier: SupporterTier`, `PublicProfile.nameColour: NameColourId | null`; `OwnProfile.supporterUntil: string | null`, `OwnProfile.supporterMonths: number`, `OwnProfile.nameColourChoice: NameColourId | null`; `ProfilePatch.nameColour?: NameColourId | null` (saved through `columnsOf` → `name_colour`). Own profile reads `supporter_until, supporter_months, name_colour` (add to `PROFILE_COLUMNS`; check the select grant/policy covers them).
  - Fake: `StoredProfile` gains `supporterUntil`, `supporterMonths`, `nameColour`; a fake-only helper `grantFakeSupporter(state, userId, days, months)` exported for e2e seeding (`e2e/account.ts` gains a seed option `supporter: { days, months }`).

- [ ] **Step 1: Failing tests** — `nameColours.test.ts`: 12 unique ids; each `dark` value ≥ 4.5:1 on `--bg/--bg2/--bg3` of every `DARK_THEMES` block in `globals.css` and each `light` on every `LIGHT_THEMES` block (reuse `cssBlocks`, `relativeLuminance` as `palettes.test.ts` does; the test walks the lists, so Task 7's themes are covered automatically). SQL: `profile_page` of an active supporter has `supporter: true`, tier, `name_colour`; after `supporter_until` is set to the past the same profile has `supporter: false`, `name_colour: null`, while `profiles.name_colour` is unchanged (Review Focus 1, 3); `board_page` row `name_colour` null for a non-supporter who set the column directly (Review Focus 3); grants on the recreated functions match before. Contract (`contract.ts`, both backends): patch `nameColour` saves and round-trips on own profile; public profile / board row show it only while supporter; an unknown id is refused as `invalid`.
- [ ] **Step 2: Run** `npx vitest run src/account supabase/tests/supporter.test.ts` — FAIL.
- [ ] **Step 3: Implement** SQL, types, mappers, supabase + fake backends.
- [ ] **Step 4: Run** `npx vitest run` (whole suite; no Playwright running) and `npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `feat(supporter): supporter status and name colour on reads` (+ trailer).

### Task 4: Name colour shown and picked

**Files:**
- Create: `src/app/components/nameColour.ts` (+ test), `src/app/account/NameColourPicker.tsx`
- Modify: `src/app/leaderboards/BoardTable.tsx`, `src/app/u/parts/Header.tsx`, `src/app/account/{Editor.tsx,logic.ts}`, `src/app/ui.css`, `supabase/migrations/20261204000024_supporter.sql` (room_state), `src/rooms/state.ts`, `src/app/room/{logic.ts,Members.tsx}`, `src/account/fake/rooms.ts`, `src/server/og.ts`, `src/app/og/*` (name colour on the profile card)

**Interfaces:**
- Consumes: `NAME_COLOURS`, `BoardRow.nameColour`, `PublicProfile.nameColour`, `OwnProfile.nameColourChoice/supporterUntil` (Task 3), `isActive` (Task 1).
- Produces: `nameColourStyle(id: NameColourId | null): CSSProperties | undefined` — sets `--name` to `var(--name-<id>)`; CSS defines `--name-<id>` per mode in `ui.css` from `NAME_COLOURS` (a test holds CSS = TS); `.is-named { color: var(--name) }`. `RoomMember.nameColour: NameColourId | null`; `room_state` members gain `name_colour` (null unless active). `OgData.nameColour` drawn with the dark value (cards are dark).
- Picker: in the editor after the badge picker; 12 swatches + `none`; when not active, swatches are shown disabled with "supporter perk" and a link to `/supporter`; a stored choice stays selected-looking but labelled "shows while you're a supporter".

- [ ] **Step 1: Failing tests** — unit: `nameColourStyle(null)` undefined; CSS variables for all 12 ids in both modes equal `NAME_COLOURS`. SQL: `room_state` member `name_colour` gated like board. e2e (`e2e/supporter.spec.ts`, new): seeded supporter picks `teal`, saves, sees it on their leaderboard row and profile header; a non-supporter sees disabled swatches and the `/supporter` link.
- [ ] **Step 2: Run** vitest files then the e2e spec on 3119 — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; also `e2e/profile.spec.ts`, `e2e/account.spec.ts`, room specs touching Members.
- [ ] **Step 5: Commit** `feat(supporter): name colour picker and display` (+ trailer).

### Task 5: Supporter badge tiers

**Files:**
- Modify: `supabase/migrations/20261204000024_supporter.sql` (`badges_of` adds `tier` for the `supporter` entry from `supporter_months`; board/profile badge pick carries tier), `src/account/badges.ts` (`EarnedBadge.tier?: SupporterTier`), `src/account/supabase/map.ts`, `src/account/fake/badges.ts`, `src/app/u/parts/{BadgeIcon.tsx,Badges.tsx,logic.ts}`, `src/app/leaderboards/BoardTable.tsx` (`RowBadge`), `src/app/account/BadgePicker.tsx`, `src/app/ui.css`, `BoardRow` (`badgeTier: SupporterTier | null`)

**Interfaces:**
- Consumes: `supporterTier`, `TIER_MONTHS` (Task 1).
- Produces: `BadgeIcon({ id, size, tier? })` — tiers 1/2/3 drawn in ayk's crosshair-ring style with 1, 2, 3 rings (or equivalent increasing treatment) using theme tokens only; tooltip line `supporter · 6+ months`. Colour stays the family token (palettes test: tokens only, 4.5:1).

- [ ] **Step 1: Failing tests** — SQL: `badges_of` for a player with months 7 gives the supporter entry `tier: 2`; after a revoke dropping months to 3, `tier: 1`; lapsed but months 7 still `tier: 2`. Unit: `badgeTip` includes the months line; `palettes.test.ts` still passes. Contract: board row `badgeTier` set only when the shown badge is `supporter`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** vitest + `e2e/profile.spec.ts` — PASS.
- [ ] **Step 5: Commit** `feat(supporter): tiered supporter badge` (+ trailer).

### Task 6: Sound packs

**Files:**
- Modify: `src/audio/synth.ts`, `src/audio/sfx.ts` (+ tests), `src/store/settings.ts` (+ test), `src/app/settings/sections/Sound.tsx`, `src/app/settings/labels.ts`
- Create: `src/app/components/useSupporter.ts` (+ test)

**Interfaces:**
- Consumes: `OwnProfile.supporterUntil` via `useAccount()`, `isActive` (Task 1).
- Produces:
  - `HitSound = 'thock' | 'tone' | 'click' | 'off' | 'glass' | 'arcade' | 'soft'`; `SUPPORTER_HIT_SOUNDS = ['glass','arcade','soft'] as const`.
  - `settings.sound.menu: MenuSound` where `MenuSound = 'default' | 'glass' | 'arcade' | 'soft'` (default `'default'`; sanitiser falls back to default).
  - `synth.ts`: `renderGlass(rate)`, `renderArcade(rate)`, `renderSoft(rate)` for hits and `renderMenu(pack, name: 'move'|'confirm'|'back', rate)`; peak ≤ `SYNTH_PEAK`, each ≤ 0.25 s.
  - `Sfx.setMenu(pack: MenuSound)`; `setHit` accepts the new names.
  - `useSupporter(): boolean` (active, from the signed-in profile; false when signed out/loading) and it writes the hint `localStorage['aimver.supporter.v1'] = '1' | '0'` (used by Task 7).
  - `effectiveHit(hit: HitSound, supporter: boolean): HitSound` and `effectiveMenu(menu, supporter)` — supporter-only choices fall back to `'thock'` / `'default'` when not supporter; the stored setting is never rewritten.
- UI: hit-sound control lists the three new options with a small `supporter` tag; a new `menu sounds` control (default + three packs). Non-supporters can press `preview` on any option but selecting a tagged one shows "supporter perk" with a `/supporter` link and does not change the setting.

- [ ] **Step 1: Failing tests** — synth: each renderer finite, non-silent, ≤ peak, ≤ 0.25 s; settings: unknown `menu` → default, stored `glass` survives parse; `effectiveHit('glass', false) === 'thock'`, `effectiveHit('glass', true) === 'glass'` (Review Focus 1); e2e (`supporter.spec.ts`): supporter selects `arcade`, reload keeps it; non-supporter's click on `arcade` leaves `thock` selected.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (sounds designed by ear within the tests; describe each in the commit body). **Step 4: Run** vitest + `e2e/settings.spec.ts` + `e2e/supporter.spec.ts` — PASS.
- [ ] **Step 5: Commit** `feat(supporter): glass, arcade and soft sound packs` (+ trailer).

### Task 7: Supporter themes

**Files:**
- Modify: `src/app/globals.css`, `src/app/mode.ts` (+ `mode.test.ts`), `src/app/settings/sections/ThemePicker.tsx`, `src/app/components/ThemeButton.tsx` if it lists themes, `src/render/display.ts` if map themes are keyed by theme (palettes test's map rules)

**Interfaces:**
- Consumes: `useSupporter()` and hint key `aimver.supporter.v1` (Task 6).
- Produces: one dark theme `nebula` and one light theme `sand` appended to `DARK_THEMES` / `LIGHT_THEMES`; `SUPPORTER_THEMES = ['nebula', 'sand'] as const`; `MODE_SCRIPT` applies a supporter theme only when the hint is `'1'`, else leaves the mode's default; React side: `shownTheme` takes `supporter: boolean` and returns the mode default for a supporter theme when false (stored choice kept).
- Picker: the two themes tagged `supporter`, hover/focus previews allowed, selecting when not supporter shows "supporter perk" + `/supporter` link and keeps the current theme.

- [ ] **Step 1: Failing tests** — `palettes.test.ts` (unchanged) now covers the two blocks; `mode.test.ts`: `shownTheme('nebula', false)` → `'ice'`, `('nebula', true)` → `'nebula'`; `MODE_SCRIPT` evaluated in a stub DOM sets `data-theme='nebula'` only with hint `'1'` (Review Focus 1); `nameColours.test.ts` (Task 3) covers the new grounds automatically. e2e: supporter picks `nebula`, reload keeps it; signing out (hint `'0'`) shows the default.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** palettes satisfying every palettes rule. **Step 4: Run** vitest + `e2e/display.spec.ts e2e/theme-button.spec.ts e2e/supporter.spec.ts` — PASS.
- [ ] **Step 5: Commit** `feat(supporter): nebula and sand themes` (+ trailer).

### Task 8: Custom banner for supporters

**Files:**
- Restore from `git show b956b3c~1:<path>` then adapt (drop built-in/unlockable banners and the `banner` id column — only `custom` exists now): `src/account/bannerUpload.ts` (+ test), `src/server/banner.ts` (+ test), `src/app/api/banner/route.ts` (+ test), `src/app/account/BannerPicker.tsx`, `src/app/u/parts/Banner.tsx` (custom `<img>` only), `scripts/banner.mts`
- Modify: migration 000024 (append: `profiles.banner_ext text null check (in ('webp'))`, `banner_at timestamptz null`, `banner_hidden boolean not null default false`, `banner_busy_until`, `banner_day`, `banner_day_count` as in 000009; public `banners` bucket insert with 512 KiB limit and server-only writes as in 000008; `banner_claim` as in 000009 but returning `'not_supporter'` when `supporter_active` is false; `profile_page` gains `banner text` = storage path stamp only while active and not hidden; internal `banner_lapsed_owners(p_before timestamptz, p_limit int)` for cleanup), `src/account/{backend,profile,contract}.ts`, `src/account/supabase/{backend,map}.ts`, `src/account/fake/*`, `src/server/{store,supabase,cleanup,cleanupDaily}.ts`, `src/app/u/parts/Header.tsx`, `src/app/u/[handle]/ProfileClient.tsx`, `src/app/account/Editor.tsx`, `src/app/ui.css`, `src/app/privacy/page.tsx`, `package.json` (`banner:hide`, `banner:unhide`), `docs/accounts-setup.md`
- Remove/adjust: `supabase/tests/banners_out.test.ts` assertions that the bucket/columns are absent (replace with this task's tests); keep `scripts/purge-banners.mts` untouched.

**Interfaces:**
- Consumes: `supporter_active` (Task 1), image helpers in `src/account/image.ts` (`sniffImage`, `imageInfo`, `encodeDrawn`).
- Produces: `PublicProfile.banner: string | null` (public URL with `?v=` stamp); `OwnProfile.bannerSet: boolean`; `handleBannerAs(deps, user, body)` → 403 `{ error: 'not_supporter' }` before reading the body when not active; `cleanupBanners(deps, now)` stage in `runDailyCleanup` (before badges) removing files of hidden, banned and lapsed > 60 days players; `deleteUser` removes `banners/<uid>/banner.webp`.
- Editor: the banner section shows upload/remove for supporters; for others a locked preview with "supporter perk" + `/supporter`.

- [ ] **Step 1: Failing tests** — route/server: non-supporter POST → 403 `not_supporter` without reading the body (Review Focus 4); supporter upload of a 1500×500 WebP succeeds; > 512 KiB, > 1500×500, APNG, animated WebP refused; second upload within 30 s → 429. SQL: `profile_page.banner` null after lapse and when hidden, set while active (Review Focus 1); `banner_claim` refuses non-supporters; `banner_lapsed_owners` returns a player lapsed 61 days, not 59. Cleanup: lapsed/hidden/banned files removed. Delete: banner file removed. Script: `banner:hide` clears and deletes. e2e: supporter uploads a fixture image and sees it on `/u/<handle>`; non-supporter sees the locked state.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (start from the restored files; keep their hardening). **Step 4: Run** full vitest, typecheck, `e2e/profile.spec.ts e2e/account.spec.ts e2e/supporter.spec.ts e2e/privacy.spec.ts` — PASS.
- [ ] **Step 5: Commit** `feat(supporter): custom profile banner for supporters` (+ trailer).

### Task 9: /supporter page, account status, nav link, privacy and terms copy

**Files:**
- Create: `src/app/supporter/page.tsx` (+ client part), `src/app/supporter/logic.ts` (+ test), `src/app/account/SupporterCard.tsx`
- Modify: `src/app/account/page.tsx` (card between the profile link and `<Editor>`), `src/app/components/Navbar.tsx` (`AccountMenu` gains `supporter`), `src/app/components/chrome.ts` (+ test) if a footer link is added, `src/app/privacy/page.tsx` (payments/grants paragraph + terms of sale section), `src/app/copy.ts` if copy guards require registration

**Interfaces:**
- Consumes: `PACKS`, `daysLeft`, `isActive`, `supporterTier` (Task 1); `OwnProfile.supporterUntil/supporterMonths` (Task 3).
- Produces: `statusLine(until: string | null, months: number, now: Date): { kind: 'none' | 'active' | 'ending' | 'lapsed'; text: string }` — `ending` when 1–5 days left ("supporter ends in 3 days"); `active` "supporter until 14 jan (35 days)"; `lapsed` "your supporter time ended on 2 jan — your choices are kept". Page: short honest intro ("aimVer is made by one person; supporter keeps it running"), the five perks with small previews (name colour swatches, a badge, sound preview buttons, a theme swatch, a banner sketch), the three packs with prices and a disabled `buy` labelled `coming soon`, a cosmetic-only line, the refund policy text, the viewer's own status when signed in.
- Copy for refunds and terms is drafted for the owner to review before payments go live (phase 2); mark it in the PR description.

- [ ] **Step 1: Failing tests** — `statusLine` for none / 10 days / 3 days / 1 day / lapsed (exact strings above, lowercase, `14 jan` style dates in UTC); e2e: `/supporter` renders packs and a disabled buy; signed-in supporter sees their status on `/account`; account menu has the `supporter` link; copy guard passes.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** vitest + `e2e/nav.spec.ts e2e/account.spec.ts e2e/supporter.spec.ts e2e/privacy.spec.ts e2e/copy-guard.spec.ts` — PASS.
- [ ] **Step 5: Commit** `feat(supporter): supporter page and account status` (+ trailer).

### Task 10: Whole-branch check and As built

**Files:**
- Modify: `docs/superpowers/specs/2026-12-10-supporter-design.md` (As built section: what shipped in phase 1, migration 000024 contents, go-live order for phase 1: migration before merge, then `npm run supporter:grant` to comp the owner + ayk if the owner wants; phase 2 list)

- [ ] **Step 1: Run** `npm run typecheck && npm run lint && npx vitest run` — all PASS (known flaky under load: timing tests in supabase/tests/functions.test.ts, render/detail, server/secret — rerun alone).
- [ ] **Step 2: Run** the full e2e suite on 3119 — PASS (known flaky: home contrast under load — rerun alone).
- [ ] **Step 3: Write** the As built section.
- [ ] **Step 4: Commit** `docs: supporter phase 1, as built` (+ trailer).

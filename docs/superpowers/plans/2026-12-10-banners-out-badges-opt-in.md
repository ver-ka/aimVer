# Banners out, badges opt-in: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove banners from aimVer completely (code, data, storage) and make the leaderboard badge opt-in.

**Architecture:**
- The app stops reading and writing banners first. It ignores any `banner` and `banner_file` keys the live `profile_page` still returns, so it can deploy before the database changes.
- Migration 000023 drops every banner database object, redefines `profile_page` without banner keys, and makes `badge_shown` pick-only.
- A one-off script empties the `banners` bucket through the Storage API.

**Tech stack:** Next.js 16, TypeScript, Supabase (SQL migrations tested by `supabase/tests` on the local harness), vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-10-banners-out-badges-opt-in-design.md`

## Global constraints

- Copy is lowercase. Capitals only for proper nouns such as aimVer, Discord and Google.
- Every commit carries the trailer `Co-authored-by: ayk <98595886+aykk@users.noreply.github.com>`. No Claude attribution.
- Do not touch the live database or storage from any task. Tasks 3 and 4 only write files; the owner runs them live later.
- Do not edit old migrations. Only the new `supabase/migrations/20261204000023_banners_out.sql`.
- Browser tests: headless, `--workers=2`. Another session may hold port 3100, so run e2e from a copy of the config with the port changed to 3119.

## Review focus

1. **Live database still sends banner keys** (between deploy and migration). The profile page must render with no banner element and no error. Test: the Supabase map/parse of a profile whose JSON has `banner: 'custom'` and `banner_file` yields a profile with no banner field (Task 2).
2. **Stored pick that is no longer held** (revoked or unearned). The row shows no badge, not the rarest. Test: `shownBadge('podium', ['top10'])` returns `null` (Task 1); the SQL equivalent is in Task 3.
3. **`/api/banner` hit by an old open tab.** It now returns 404 (the route is gone). No test needed beyond deletion; check that the build has no `/api/banner` route (Task 4).
4. **Daily cleanup after the banner part is removed.** Avatars and logs cleanup still run. Test: the existing cleanup tests for avatars and logs pass unchanged (Task 2).
5. **Share card (og image) for a profile with a stored banner.** It renders without a banner. Test: the og test renders a profile and finds no banner image request (Task 2).

---

### Task 1: Featured badge is opt-in

**Files:**
- Modify: `src/account/badges.ts` (`shownBadge`)
- Modify: `src/app/account/BadgePicker.tsx` (`auto` choice becomes `none`)
- Modify: `src/app/leaderboards/BoardTable.tsx:183` (doc comment)
- Modify: `src/account/fake/badges.ts` and `src/account/fake/backend.ts` (if they compute the shown badge themselves, they must call `shownBadge`)
- Tests: `src/account/badges.test.ts` (or wherever `shownBadge` is tested today), `src/app/account/BadgePicker` tests or e2e touching `auto`

**Interfaces:**
- Produces: `shownBadge(choice: string | null, earned: readonly BadgeId[]): BadgeId | null`. It returns `choice` when it is a badge id the player holds, else `null`.

- [ ] **Step 1: Change the tests.** `shownBadge(null, ['top10','first'])` → `null`. `shownBadge('first', ['top10','first'])` → `'first'`. `shownBadge('podium', ['top10'])` → `null`. `shownBadge('junk', ['top10'])` → `null`. Update any existing test that expected the rarest.
- [ ] **Step 2: Run `npx vitest run src/account` and watch the new expectations fail.**
- [ ] **Step 3: Implement.** In `shownBadge`, drop the rarest fallback. In BadgePicker:
  - The first choice reads `none`.
  - It shows no badge icon and no `ac-bdg-auto` extra.
  - It is checked when `value === null` or the stored pick is known not to be held.
  - Clicking it clears the pick, as `auto` does now.
  - Rewrite the header comment to match.
  - Remove `.ac-bdg-auto*` styles in `src/app/ui.css` if nothing else uses them.
- [ ] **Step 4: Check.** Run `npx vitest run`, then `npx tsc --noEmit`, then the e2e specs that mention `auto` or `badge-picker`. Look them up with `grep -rln "badge-picker\|'auto'" e2e`. All must pass.
- [ ] **Step 5: Commit** `feat: the leaderboard badge shows only when the player picks one`.

### Task 2: Remove banners from the app

**Files:**
- Delete:
  - `src/app/api/banner/`
  - `src/server/banner.ts`, with its test
  - `src/account/banners.ts`
  - `src/account/bannerUpload.ts`
  - `src/app/account/BannerPicker.tsx`
  - `src/app/u/parts/Banner.tsx`
  - `src/app/u/banner.test.ts`
  - `scripts/banner.mts`
  - The `banner:hide` and `banner:unhide` entries in `package.json`
- Modify (remove the banner parts only):
  - `src/account/contract.ts`, `profile.ts`, `backend.ts`
  - `src/account/supabase/map.ts`, `backend.ts`
  - `src/account/fake/{fixtures,state,server,backend}.ts`
  - `src/account/avatarUpload.ts`
  - `src/server/{store,supabase,cleanup,cleanupDaily,og}.ts`
  - `src/app/u/og.ts`, `src/app/u/[handle]/opengraph-image.tsx`, `ProfileClient.tsx`, `src/app/u/parts/Header.tsx`
  - `src/app/account/{Editor.tsx,logic.ts}`
  - `src/app/privacy/page.tsx`
  - `src/app/ui.css`
  - The banner cases in every test file listed by `grep -rli banner src e2e supabase/tests --include='*.test.ts' --include='*.spec.ts'`. That excludes `supabase/tests`, which Task 3 handles.

**Interfaces:**
- Consumes: Task 1's `shownBadge`.
- Produces: a `Profile` type with no `banner` or `bannerFile` (or equivalent) field. A backend with no banner methods. A store with no `removeBanners` or banner paths. Cleanup that runs only the avatar and log parts.

- [ ] **Step 1: Write the pinning tests first.**
  - In the Supabase map test, a `profile_page` JSON with `banner: 'custom', banner_file: {ext:'png', v:1}` maps to a profile that has no banner key (`expect('banner' in p).toBe(false)`).
  - In the og test, a profile renders with no banner fetch.
  - These fail now because the fields exist.
- [ ] **Step 2: Delete the files and remove the banner parts listed above.**
  - Let `npx tsc --noEmit` find each dangling use.
  - Profile header: without the banner strip, the header keeps its current padding and colours from theme tokens, with no empty block where the banner was.
  - Privacy page:
    - Delete the `a custom banner image, if you upload one.` item.
    - Delete `your banner, ` from the profile list.
    - In the two deletion and cache sentences, `banner and avatar` becomes `avatar` and `banner or avatar` becomes `avatar`.
- [ ] **Step 3: Run `grep -rni banner src scripts e2e package.json`.**
  - Expected: no matches.
  - An exception is allowed only for a comment that explains the removal; prefer none.
- [ ] **Step 4: Check.** `npx tsc --noEmit`, `npm run lint`, `npx vitest run` (excluding the known pre-existing local failures noted in the ledger: fake-backend daily rollover and load-timing tests), `npm run build`.
- [ ] **Step 5: Run the e2e suite on port 3119 with 2 workers.**
  - Profile, account, og and nav specs must pass.
  - Rerun load flakes alone before treating them as real.
- [ ] **Step 6: Take a screenshot of `/u/<handle>` in both a dark and a light theme.** Save it to the scratchpad so the owner can check the header without the banner.
- [ ] **Step 7: Commit** `feat: remove banners`.

### Task 3: Migration 000023 and the bucket purge script

**Files:**
- Create: `supabase/migrations/20261204000023_banners_out.sql`
- Create: `scripts/purge-banners.mts`
- Modify:
  - `supabase/tests/schema.test.ts`, `supabase/tests/functions.test.ts` (drop the banner cases)
  - `supabase/tests/badges.test.ts` (the pick-only case)
  - `src/server/live.test.ts` (drop live banner cases, if any)

**The migration does, in one transaction:**
- `create or replace function public.badge_shown(p_user uuid, p_choice text) returns text`. It returns `p_choice` only when `public.badges` has that row for `p_user`, else null. Keep the security definer, the search_path and the revoke exactly as in 000020.
- `create or replace function public.profile_page(p_handle text)`. Same as 000020 without the `banner` and `banner_file` keys and without the banner lateral. Restate its revoke and grant as 000020 does.
- `drop function public.banner_shown(uuid, text, boolean)`, `public.banners()`, `public.banner_claim(uuid, boolean)`.
- Drop `public.ranks_within(uuid, text, integer, integer)` only if `grep` shows no other function or app code calls it. Keep `runs_top`.
- `alter table public.profiles drop column banner, drop column banner_hidden, drop column banner_ext, drop column banner_at, drop column banner_busy_until, drop column banner_day, drop column banner_day_count`.
- No storage statements: Supabase blocks direct SQL deletes on storage tables, so the script below removes the files and the bucket.

**Purge script:**
- `scripts/purge-banners.mts` lists every object in the `banners` bucket with the service role from `.env.local`, removes them in batches of 100, then deletes the bucket (`storage.deleteBucket('banners')`). It prints the counts. Running it again after success is a no-op, not an error.
- It refuses to run without `--yes`.
- Add `"banners:purge": "tsx scripts/purge-banners.mts"` (match how `scripts/avatar.mts` is run in package.json).

- [ ] **Step 1: Write the SQL tests.**
  - `badge_shown` with a null choice → null.
  - With a held pick → the pick.
  - With an unheld pick → null.
  - `profile_page` JSON has no `banner` key.
  - The `profiles` table has no column starting with `banner`.
  - `banner_shown`, `banners` and `banner_claim` don't exist.
- [ ] **Step 2: Run the supabase tests and watch them fail.** Use the command in `package.json` or `supabase/tests/harness.ts`.
- [ ] **Step 3: Write the migration and the script.**
- [ ] **Step 4: Run the supabase tests again (all pass) and `npx tsc --noEmit`.**
- [ ] **Step 5: Commit** `feat: migration 000023 drops banners; badge_shown is pick-only`.

### Task 4: Whole-branch check and PR

- [ ] **Step 1: Merge `origin/main` into the branch** (merge, never rebase or force). Then rerun typecheck, unit tests and build.
- [ ] **Step 2: Add an "As built" section to the spec.**
  - The commit range.
  - The live order: (a) merge and deploy, (b) run 000023 in the SQL editor with its `schema_migrations` insert, (c) `npm run banners:purge -- --yes`, (d) verify read-only that the columns are gone and `badge_shown` is pick-only.
- [ ] **Step 3: Push `banners-out` and open a PR to `main`.**
  - The body is a short summary plus the live order.
  - End the body with `Co-authored-by: ayk <98595886+aykk@users.noreply.github.com>`.
  - Do not merge. The owner decides.

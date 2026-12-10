# Banners out, badges opt-in

Date: 2026-12-10. Status: built, not yet live.

## Why

Badges become aimVer's main flex. Banners go for everyone. Custom banners come back later as a paid supporter perk, which is a separate design. The owner chose to delete banners completely rather than switch them off: the code, the database parts and every stored image go, and supporter banners will be built fresh.

Leaderboard rows should not carry a badge by default. A player shows one only after choosing it.

## Goals

- No banner anywhere: profile page, profile header, share cards (og images), account editor and privacy page.
- Banner code removed: `/api/banner`, `src/server/banner.ts`, `src/account/banners.ts`, `src/account/bannerUpload.ts`, `BannerPicker`, `Banner.tsx`, the banner parts of the contract, store, backends (fake and Supabase), cleanup, styles and tests.
- Banner data removed live: the `banner*` columns on profiles, `banners()`, `banner_shown()`, `banner_claim()`, the banners storage bucket with its policies and every file in it. The public profile function is redefined without its `banner` and `banner_file` keys.
- The featured badge is opt-in. The picker's `auto` becomes `none` and is the default. `badge_shown` (board rows) returns the player's pick while it is earned, else nothing; the client's matching function does the same. Existing picks stay.

## Non-goals

- Anything about supporter: payments, perks, name colour, the supporter badge.
- The profile page's badge strip stays as it is.

## Approaches

1. Switch banners off and keep the stored data, so supporter banners return cheaply. Not chosen.
2. Delete banners completely. Chosen by the owner, because it leaves the code clean. The cost: every uploaded banner is gone for good, and supporter banners are rebuilt later.

## Rollout order (my call)

1. Ship code that neither reads nor writes banners. It ignores the `banner` keys the live database still sends, so it is safe before the migration.
2. Migration 000023: drop the functions and columns, redefine the public profile function and `badge_shown`.
3. Empty the banners bucket through the Storage API with the secret key, because Supabase refuses a direct SQL delete of storage objects, then drop the bucket and its policies.

Steps 2 and 3 change the live project, so each needs the owner's go. As before, I load the SQL into the owner's SQL editor tab and the owner presses Run.

## Left to the builder

- Wording of the privacy page once banner lines are removed.
- Whether the profile header needs a new top edge without the banner strip. Keep it plain and match the current theme.

## Process

- The commits and the PR carry `Co-authored-by: ayk <98595886+aykk@users.noreply.github.com>` (the owner's request).
- No Claude attribution.

## As built

Commits `650bc4c` (design, the first on the branch) through the head of the PR: design, plan, `78250c2` badge only when picked, `b956b3c` banners removed, `527ab0a` migration 000023, `7c68eaa` purge keeps the bucket until `--delete-bucket`. `origin/main` (efd203d) had no new commits, so there was nothing to merge.

### What changed
- Banner code is gone: `src/server/banner.ts` and tests, `src/app/u/parts/Banner.tsx`, the banner parts of the profile header, OG image, privacy page, account deletion, cleanup jobs, store and supabase layers, and the first-draft banner bucket migration.
- Leaderboard rows show a badge only when the player has picked one.
- Migration `20261204000023_banners_out.sql`: drops the `profiles` banner columns, removes `banner` from `profile_page`, and makes `badge_shown` pick-only. It leaves the transaction to its runner.
- `npm run banners:purge` empties the banners bucket; the bucket stays unless `--delete-bucket` is given.
- Tests: new `supabase/tests/banners_out.test.ts` and `src/server/purgeBanners.test.ts`; banner cases removed elsewhere.

### Checks
`npx tsc --noEmit`, `npm run lint`, `npx vitest run` (219 files passed, 3952 tests passed, 32 skipped) and `npm run build` all pass. The live Supabase suite was not run.

### Live order
1. Empty the bucket: `npm run banners:purge -- --yes`. The bucket is kept, because the old live code's account deletion still calls remove on it.
2. Merge the PR to main. That deploys to Vercel production.
3. Run migration 000023 in the Supabase SQL editor, as one batch:
   ```sql
   begin;
   -- the whole of supabase/migrations/20261204000023_banners_out.sql here
   insert into supabase_migrations.schema_migrations (version, name, statements) values ('20261204000023', 'banners_out', '{}');
   commit;
   ```
   First look at how 000022 was recorded (`select * from supabase_migrations.schema_migrations order by version desc limit 3;`) and match its columns. The rooms spec (2026-12-09-rooms-design.md, around line 417) used `(version, name)` only; `statements` is text[] in the CLI's table, so `'{}'` is a placeholder if it is required.
   After step 3, do not roll back to the old deploy (its profile select names the dropped banner columns, so signed-in pages break); fix forward.
4. Delete the bucket: `npm run banners:purge -- --yes --delete-bucket`.
5. Verify, as postgres in the SQL editor:
   - `select pg_get_functiondef('public.badge_shown(uuid,text)'::regprocedure);` shows the pick-only body.
   - `select public.badge_shown(<a badge holder's id>, null);` returns null.
   - `select proname from pg_proc where pronamespace = 'public'::regnamespace and proname in ('banner_shown','banners','banner_claim','ranks_within');` returns 0 rows.
   - `select column_name from information_schema.columns where table_schema='public' and table_name='profiles' and column_name like 'banner%';` returns 0 rows.
   - `select public.profile_page('<a handle>') ? 'banner';` returns false.
   - `select version, name from supabase_migrations.schema_migrations where version = '20261204000023';` returns 1 row.
   - The bucket is gone: `select id from storage.buckets where id = 'banners';` returns 0 rows.

Between step 2 and step 3, the old SQL `badge_shown` still shows the rarest badge on leaderboard rows. This lasts only minutes.

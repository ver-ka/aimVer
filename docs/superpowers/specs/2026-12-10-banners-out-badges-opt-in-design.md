# Banners out, badges opt-in

Date: 2026-12-10. Status: proposed.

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

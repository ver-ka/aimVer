# Badges: design

Date: 2026-12-09. Status: approved by the owner in chat ("yes write it up and build it"), after choosing each part below.

## Why
Testers asked for badges (tester feedback, 2026-12-06: leaderboard badges, early supporter, beta tester, milestones such as time played). The owner wants them as trophies players can show off, like Monkeytype's profile badges, with ideas from other aim trainers.

## Decisions the owner made
- **Kept forever.** Once earned a badge never goes away. "#1" means "has been #1". Live standing stays on the leaderboard and the unlockable banners.
- **Where they show:** the profile shows every badge earned (icon, name, tooltip with what it is for and when it was earned). Leaderboard rows show **one** badge beside the handle: the one the player picked in the profile editor, else their rarest. Share images do not show badges.
- **The set** (owner: "do what else you think would be good"; Claude's list, accepted):

| id | name (lowercase copy) | earned by |
|---|---|---|
| dev | dev | hand-given: the owner (`ver-ka`'s account) and ayk. Granted by SQL, never by the app |
| beta | beta tester | profile created before 2027-01-01 00:00 UTC |
| supporter | early supporter | reserved: defined, shown in no list until earned; nothing can earn it yet (donations later) |
| first | #1 | rank 1 on any all-time board; the tooltip lists the boards |
| top10 | top 10 | rank 10 or better on any all-time board |
| podium | season podium | top 3 on any board in a closed monthly season (season_podiums) |
| perfect | perfect | a counted (verified, not held, not hidden) gridshot or precision run of 60 s at 100% accuracy |
| time-1h, time-10h, time-50h, time-100h | 1 h, 10 h, 50 h, 100 h | total `played_ms` over all the player's runs (ranked or not) |
| runs-100, runs-1000, runs-10000 | 100 runs, 1,000 runs, 10,000 runs | count of the player's runs |
| streak-7, streak-30 | 7-day streak, 30-day streak | runs on that many consecutive UTC days |
| all-rounder | all-rounder | a counted run on every drill (gridshot, flicks, precision, tracking, clusters) |

Rarity order for the default pick (rarest first): dev, supporter, first, perfect, podium, time-100h, runs-10000, streak-30, top10, time-50h, runs-1000, all-rounder, streak-7, time-10h, beta, runs-100, time-1h.

## Goals
1. A server-side record of earned badges: one row per player and badge with the time it was earned; never deleted by the app (deleting the account cascades).
2. Awarded by the server only, never trusted from the browser:
   - on a run submit (server/runs.ts after the write): time, runs, streaks, all-rounder, perfect, and #1/top 10 from the rank the submit already reads;
   - by the existing daily cron (/api/cron): season podium for closed seasons, and a sweep that re-checks every rule so nothing is missed;
   - beta: from `profiles.created_at`;
   - dev and supporter: SQL only.
3. **Backfill at launch:** the migration awards every rule from existing data, so current players get their badges on day one (#1 / top 10 from current standings, since past ranks are not stored).
4. Profile: a badges strip on /u/<handle> showing earned badges in rarity order with tooltips (`earned <date>`); hidden for banned players like the rest of the profile.
5. Profile editor: pick the featured badge (or "auto" = rarest). Stored on the profile as a badge id or null; the server only shows it if the player has earned it.
6. Leaderboard rows: the featured badge (or rarest) as a small icon beside the handle, with its name as tooltip/accessible name. Reads stay one query (the board function returns it); no extra request per row.
7. Badge art: one small consistent icon set (inline SVG, one stroke width, theme tokens), legible at 14–16 px, distinct per badge family; tiers share an icon with a number.
8. Copy follows the lowercase rule (proper nouns only capitalised).

## Non-goals
- Donations or payments (early supporter stays unearnable).
- Badges on share images, notifications/toasts when earned (later, maybe), badge progress bars.
- Recovering past ranks that are no longer held (not stored).

## Anti-goals
- Any way for a client to grant itself a badge (RLS: clients may read badges, never write).
- Slower submits or boards: awards on submit must be cheap (a few indexed queries) and never fail a submit (award errors are logged and ignored; the daily sweep catches up).
- A cluttered leaderboard: one icon per row, nothing more.

## Constraints
- Supabase migrations are new files (next number after the latest in supabase/migrations); live push is the owner's step (or the controller's with the owner's go). The in-browser fake (src/account/fake) mirrors the server rules, as for banners.
- Server rules mirrored in TypeScript where the app needs them (names, order, art), with a test holding the SQL and TS lists equal (as banners do).
- Nothing under src/render or src/sim changes.
- Vercel Hobby: the cron runs once a day.

## Approaches
1. **Stored awards, granted by the server on submit + daily sweep (picked).** Only way to keep rank badges forever and stay unforgeable.
2. Computed on read, like banners: cannot keep "#1" after it is lost. Rejected.
3. Decided in the browser: forgeable. Rejected.

## Left to the builder
Table and function names, the icon drawings, exact tooltip wording, where the strip sits on the profile, the editor control, and how the sweep is batched.

## Answers to the builder check (2026-12-09)
- **Effort badges count verified runs only** (Claude's call, told to the owner): time, runs, streaks, all-rounder and perfect read only verified runs, because unranked summaries are written by the browser and could be faked. Streak days are UTC days of verified runs. Awarded on submit, so they arrive at once; the daily sweep catches up.
- **"dialed in" is dropped** for now (finder results are written by the browser only); 15 badges remain. It can return if the finder ever reports to the server.
- **Moderation revokes:** each rank/skill award (first, top10, perfect, podium) records the run that earned it; when that run becomes hidden, or the player is banned, those awards are removed (a trigger on `runs.hidden`; banned profiles are already hidden everywhere). "Kept forever" means never removed by normal play.
- **dev:** granted by user id (looked up from the handles at migration time) to the owner, handle `nexus`, and ayk, handle `ayk` (owner: "its nexus and auk"; no `auk` handle exists, so `ayk`). If a handle is missing when the migration runs, nobody gets it from that line.

## Owner redesign of the badge look (2026-12-09, after seeing the strip)
Owner: "make the badge icon and it show what it is by hovering over it; make it different colors; make the logos a bit bigger — think of Discord badges and how they look on profile, or TETR.IO profile badges".
- **Icon-only badges.** The profile shows a row of badge icons with no text label beside them (like Discord's profile badges). Hover or keyboard focus shows the tooltip: the badge name on the first line, what it is for, and `earned <date>` / `earned by <date>`. On touch, a tap shows the tooltip. The accessible name carries the same text (screen readers keep the full information).
- **Colour per badge family**, from the theme tokens so all 8 themes keep contrast: dev purple, early supporter red, #1 yellow, top 10 orange, season podium yellow, perfect green, beta tester cyan, time blue, runs cyan, streaks orange, all-rounder green (builder may tune; each icon ≥ 3:1 against its tile in every theme). Each icon sits on a small rounded tile tinted with its colour.
- **Bigger:** about 28–32 px tiles (icon ~20 px) on the profile; the leaderboard row badge stays small (~16 px) but uses the same colour.
- Tiers show their number on or beside the glyph (e.g. a small `10` on the clock), since there is no text label.
- The editor's badge picker uses the same tiles.

## ayk's look replaces the tiles (2026-12-09)
Owner: "just use ayk badges and delete our badges that we made". The tiles above are gone. Each badge is ayk's crosshair ring in its family's colour (32 px on the profile and in the picker, 16 px on a leaderboard row) with the family's glyph inside it; the dev badge is the aimVer cat. A tier shows its number with its unit beside the ring (`100h`, `30d`, `10k`). No tinted tile and no tier pill. Each colour clears 4.5:1 on the card and on a picked chip in every theme. The tips, tap and tap-away, one tip at a time, the `<name> badge` names and row badges out of the tab order stay as they were.

## Handoff to ayk (2026-12-09)
The owner handed badges to ayk. State of `badges` at 65e188c: Tasks 1–10 of docs/superpowers/plans/2026-12-09-badges.md built and reviewed, ayk's look merged (76251cd), our tile look removed. Last runs: vitest 3278 pass; profile/boards/account Playwright 136 pass; clarity badge screens 34/34.
Not done (Task 11): the full Playwright suite and build on this tree, the As built section, owner screenshots.
**Go-live order matters:** migration `supabase/migrations/20261204000020_badges.sql` must be applied live first (`supabase db push`, needs the DB password), then verify `select badge from public.profiles limit 0` works and one board + one profile still load on the current site, and only then merge `badges` into `main` (pushing `main` deploys). The new app's own-profile read selects `profiles.badge` and breaks sign-in without the migration. The old app keeps working on the migrated database, so rolling back the app is enough.
Known gaps: an iPhone tap-to-open/tap-away check; a two-connection lock test (PGlite has one connection); `swept` in the cron log counts batches.

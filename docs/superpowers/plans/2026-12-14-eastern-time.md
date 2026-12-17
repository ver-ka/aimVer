# Eastern Time Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every day boundary a player can see on aimVer turns at midnight America/New_York, the same instant for every viewer.

**Architecture:** one pure TS module owns the Eastern calendar. It uses `Intl.DateTimeFormat` with `timeZone: 'America/New_York'`, with no dependency. Every UTC day helper moves onto it: periods, seasons, daily, week strip, heatmap and shown dates. SQL buckets by `at time zone 'America/New_York'` in one new migration (000026) for `profile_activity`, `season_podiums_at` and `award_ranks`. The daily keeps its numbering and SQL. Only "today" becomes the Eastern date.

**Tech Stack:** Next.js 16, TypeScript, vitest, PGlite SQL tests, Playwright e2e (port 3100, fake backend).

**Spec:** docs/superpowers/specs/2026-12-14-eastern-time-design.md

## Global Constraints

- The zone is `'America/New_York'`, exported once as `ZONE` and never spelled again in TS. SQL spells it in 000026 only.
- Viewer-independent: no result may depend on the process's or browser's own time zone. Unit tests also run under `TZ=Asia/Tokyo` and `TZ=America/Los_Angeles`.
- DAILY_EPOCH stays `'2026-12-09'` (day 1). Daily numbers stay `dayIndex(date) − dayIndex(epoch) + 1` on pure dates.
- Pure date arithmetic on `yyyy-mm-dd` strings (calendar grids, `addDays`, `dayIndex`, date validity checks) is zone-free and stays as it is. Only instant↔date conversions change.
- Unchanged:
  - per-account upload caps, which stay on UTC days (`fake/server.ts` avatar/banner day counts, and 000009/000013/000024 `today`);
  - logs;
  - stored data.
- UI copy is lowercase. Any player-facing "utc" becomes "eastern" (none exists today; keep it that way).
- RULES_VERSION and AVL logs are untouched. Nothing in the run loop changes.
- Migration `20261204000026_eastern.sql` is tested locally against PGlite only. Applying it live needs the owner's go-ahead.
- Never read `.env*`. Stage by path. Never `git add -A`, never commit AGENTS.md, never `git stash`. No attribution lines.
- Run vitest with `--maxWorkers=1`, one directory at a time. Run Playwright with `--workers=1`, and only one `next dev` per directory.

## Review Focus

1. **A viewer in another zone sees Eastern dates.** Unit tests run under `TZ=Asia/Tokyo` and `TZ=America/Los_Angeles` (Task 1). One e2e uses `test.use({ timezoneId: 'Asia/Tokyo' })` on the daily page and profile (Task 5).
2. **Daylight-saving days.** 2027-03-14 lasts 23 h and 2027-11-07 lasts 25 h. Each is one date: midnight-to-midnight lengths are right, `periodStart('today')` is right at 01:30 and 03:30 local, and no date is skipped or doubled in heatmap cells or `addDays` walks across them (Tasks 1, 3).
3. **Switch-over continuity.** At 2026-12-15T03:00Z (Dec 14, 10 pm Eastern), today's daily is #6, the Eastern date. UTC would say #7. Walking every hour across the switch gives daily numbers that never decrease and never jump by 2 (Task 2).
4. **TS and SQL agree.** For the same runs, the fake's season podiums and activity days equal 000026's (Task 4, via shared cases).
5. **A run near Eastern midnight.** `runAt`'s lower bound is Eastern today's start. A run started 23:59 Eastern and submitted 00:01 is dated no earlier than its `iat + playedMs`, and not before 00:00 Eastern of its submit day. Weekly bests use the Eastern Monday (Task 3).

---

### Task 1: The Eastern calendar module

**Files:**
- Create: `src/time/eastern.ts`, `src/time/eastern.test.ts`
- Modify: `src/account/periods.ts` (+ `periods.test.ts`), `package.json` (a `test:tz` script)

**Interfaces:**
- Produces, in `src/time/eastern.ts`:
  - `ZONE = 'America/New_York'`;
  - `easternDay(msOrIso: number | string): string`, giving `yyyy-mm-dd`;
  - `easternMidnight(date: string): number`, the epoch ms of 00:00 Eastern starting `date` (NaN for a bad date);
  - `nextEasternMidnight(ms: number): number`;
  - `easternWeekday(ms: number): number`, with Monday 0 to Sunday 6;
  - `isDate(s: unknown): s is string`, a zone-free `yyyy-mm-dd` validity check.
- `periods.ts`:
  - `periodStart(p, now)` returns the ISO instant of Eastern 00:00 for today, the Monday or the 1st.
  - `seasonWindow(month)` gives the Eastern month bounds.
  - `utcDay` is removed; its callers use `easternDay` (display and bucketing) or `isDate` (validation).
  - `finishedSeasons` and `isSeason` follow `seasonWindow`.

- [ ] **Step 1: Failing tests** in `eastern.test.ts`:
  - `easternDay('2026-12-15T04:59:59Z') === '2026-12-14'` and `easternDay('2026-12-15T05:00:00Z') === '2026-12-15'`;
  - `easternDay('2027-07-01T03:59:59Z') === '2027-06-30'` (EDT);
  - `easternMidnight('2026-12-15') === Date.parse('2026-12-15T05:00:00Z')` and `easternMidnight('2027-07-01') === Date.parse('2027-07-01T04:00:00Z')`;
  - DST: `easternMidnight('2027-03-15') − easternMidnight('2027-03-14') === 23 * 3600e3` and `easternMidnight('2027-11-08') − easternMidnight('2027-11-07') === 25 * 3600e3`;
  - `nextEasternMidnight(Date.parse('2026-12-14T23:00:00Z')) === Date.parse('2026-12-15T05:00:00Z')`, and at exactly midnight it returns the following midnight;
  - `easternWeekday(Date.parse('2026-12-15T04:00:00Z')) === 0`, because that is Monday Dec 14 at 11 pm Eastern;
  - `isDate('2026-02-30') === false`.

  In `periods.test.ts`:
  - `periodStart('week', new Date('2026-12-15T03:00:00Z')) === '2026-12-14T05:00:00.000Z'`;
  - `periodStart('today', new Date('2027-03-14T07:30:00Z')) === '2027-03-14T05:00:00.000Z'`;
  - `seasonWindow('2026-12')` is `{ since: '2026-12-01T05:00:00.000Z', until: '2027-01-01T05:00:00.000Z' }`.
- [ ] **Step 2:** Run `npx vitest run src/time src/account/periods.test.ts --maxWorkers=1`. Expect FAIL.
- [ ] **Step 3: Implement.**
  - `easternDay` reads `formatToParts` from one cached `Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })`.
  - `easternMidnight` uses the two-pass offset method:
    1. `guess = Date.UTC(y, m−1, d)`;
    2. `off(ms)` = (the zone's wall clock at `ms`, read as UTC) − `ms`;
    3. `t = guess − off(guess)`;
    4. return `guess − off(t)`.
  - Rewrite `periodStart` and `seasonWindow` on these.
- [ ] **Step 4:** Add the script `"test:tz": "TZ=Asia/Tokyo vitest run src/time src/account/periods.test.ts && TZ=America/Los_Angeles vitest run src/time src/account/periods.test.ts"`. Run it and the Step 2 command. Expect PASS.
- [ ] **Step 5:** Fix every compile error from `utcDay`'s removal by switching each call to `easternDay` or `isDate` (`npx tsc --noEmit`). Leave behaviour changes in later tasks' files to those tasks. Here, only a mechanical rename, so it compiles. Commit: `feat(time): one eastern calendar: days, midnights, weeks and seasons turn in new york`.

### Task 2: The daily turns at Eastern midnight

**Files:**
- Modify:
  - `src/daily/def.ts` (+ test): `utcDate` becomes `easternDate = easternDay`; the header comment changes to match;
  - `src/server/daily.ts`;
  - `src/app/api/daily/route.ts` (+ test): the CDN max-age runs until `nextEasternMidnight`, still capped at CDN_MAX_S and floored at 1;
  - `src/app/daily/logic.ts` (+ test): ms to the Eastern midnight that ends `date`;
  - `src/app/daily/useDayRollover.ts` (comment only, unless logic reads UTC);
  - `src/account/contract.ts`;
  - `src/account/fake/fixtures.ts`;
  - `e2e/daily.ts`: the fake-clock helpers set Eastern `hh:mm:ss` on the picked day. Its "00:00 UTC" docs become "00:00 eastern".

**Interfaces:**
- Consumes: Task 1's `easternDay`, `easternMidnight` and `nextEasternMidnight`.

- [ ] **Step 1: Failing tests.**
  - `def.test.ts`: `dailyNumber(easternDate(Date.parse('2026-12-15T03:00:00Z'))) === 6`.
  - Walk every hour from 2026-12-14T00:00Z to 2026-12-16T00:00Z. The sequence of `dailyNumber(easternDate(t))` is non-decreasing with steps of 0 or 1 only, and changes exactly at `...T05:00:00Z`.
  - `route.test.ts`: at `2026-12-15T04:59:00Z` the max-age is 60 s.
  - `logic.test.ts`: ms to the end of `'2026-12-14'` from `2026-12-14T23:00:00Z` is `6 * 3600e3`.
- [ ] **Step 2:** Run them. Expect FAIL. **Step 3:** Implement. **Step 4:** Expect PASS, plus `npx vitest run src/daily src/app/daily src/app/api src/server --maxWorkers=1`.
- [ ] **Step 5:** Commit: `feat(daily): the daily turns at midnight eastern`.

### Task 3: Boards, weeks, profile and every shown date

**Files:**
- Modify:
  - `src/server/runs.ts`: `runAt`'s today and `bestOf`'s week come from `periodStart`, which is already Eastern. Add tests for Review Focus 5.
  - `src/server/cleanup.ts`.
  - `src/app/home/week.ts` (+ test): week start and end at the Eastern Monday, with days counted by `easternDay`.
  - `src/app/components/WeekStrip.tsx`: it ticks at the Eastern Monday 00:00.
  - `src/app/u/logic.ts` (+ test): the heatmap's first Monday and its cells by Eastern dates.
  - `src/app/u/parts/{Heatmap,RecentRuns,Bests,Header}.tsx`.
  - `src/app/leaderboards/{BoardsClient,BoardTable}.tsx`.
  - `src/app/account/{Editor.tsx,logic.ts}`.
  - `src/app/history/ProgressGraph.tsx`.
  - `src/app/run/[user]/[id]/RunClient.tsx`.
  - `src/app/supporter/logic.ts` (+ test): it shows the Eastern date.
  - `src/account/fake/backend.ts`: activity bucketed by `easternDay`; `dayOk` uses `isDate`.
  - `src/account/supabase/backend.ts`: `isDate`.
  - `src/account/fake/{badges,state}.ts`: Eastern seasons via `seasonWindow`.
  - Comments that say UTC days.

- [ ] **Step 1: Failing tests.**
  - `week.test.ts`: at `2026-12-15T03:00:00Z` (Mon Dec 14, 10 pm Eastern) the week starts `2026-12-14T05:00:00Z`; a run at `2026-12-14T04:00:00Z` (Sun 11 pm Eastern) is outside it.
  - `u/logic.test.ts`: with today `2026-12-15T03:00:00Z`, the last cell is `'2026-12-14'`. Across 2027-03-14, 371 consecutive cells hold 371 distinct dates.
  - `runs.test.ts`: the Review Focus 5 case.
  - `supporter/logic.test.ts`: `2027-01-01T03:00:00Z` shows `31 dec 2026`.
- [ ] **Step 2:** Expect FAIL. **Step 3:** Implement. **Step 4:** Expect PASS, plus all of `npx vitest run src --maxWorkers=1` and `npm run test:tz`.
- [ ] **Step 5:** Commit: `feat(time): boards, weeks, the profile and every date shown turn at midnight eastern`.

### Task 4: Migration 000026, Eastern season and activity SQL

**Files:**
- Create: `supabase/migrations/20261204000026_eastern.sql`.
- Modify:
  - `supabase/tests/seasons.test.ts`, `badges.test.ts`, `functions.test.ts` (activity);
  - shared cases if the fake mirrors them.

**Interfaces:**
- `create or replace` the latest bodies of these three functions:
  - `public.profile_activity(uuid, date)` from 000002;
  - `public.season_podiums_at(timestamptz)` from 000014;
  - `public.award_ranks(timestamptz)` from 000020.
- Each changes only `'utc'` to `'America/New_York'` in its month and day bucketing.
- Header comment:
  - what changed, and why;
  - that no season has finished, so no stored podium or badge changes;
  - `set lock_timeout = '5s'` as earlier migrations do;
  - privileges re-stated exactly as the originals, re-granted after the replace if `create or replace` keeps them (check and say so).

- [ ] **Step 1: Failing PGlite tests.**
  - A run at `2026-12-15T03:00:00Z` counts on activity day `2026-12-14`.
  - With `p_now = '2027-01-01T04:59:00Z'`, December 2026 is not finished. At `'2027-01-01T05:00:00Z'` it is.
  - A run at `2026-12-01T03:00:00Z` (Nov 30 Eastern) is outside December's podium.
  - The same cases on the fake give the same answers (Review Focus 4).
- [ ] **Step 2:** Expect FAIL. **Step 3:** Write 000026. **Step 4:** `npx vitest run supabase --maxWorkers=1` passes, apart from the known `daily_days` perf flake.
- [ ] **Step 5:** Commit: `feat(db): seasons and the activity heatmap count eastern days (000026)`.

### Task 5: E2E in Eastern, and the full suites

**Files:**
- Modify: every e2e spec whose fake clock or expected dates assumed UTC midnight. At least `e2e/daily.ts`, `daily.spec.ts`, `daily-play.spec.ts`, `home.spec.ts` (week strip, daily card), `boards.spec.ts`, and the profile and account screens that show dates.
- Create: one spec block with `test.use({ timezoneId: 'Asia/Tokyo' })`. It checks that the daily page's number and the profile's dates follow Eastern time while the browser sits in Tokyo (Review Focus 1).

- [ ] **Step 1:** Run `npx playwright test --workers=1`. List the failures caused by the zone change.
- [ ] **Step 2:** Update each failing expectation to the Eastern rule. Never weaken an assertion; move the clocks instead. Add the Tokyo block.
- [ ] **Step 3:** The full suites pass:
  - Playwright 0 failures, with load flakes re-run alone;
  - vitest `src` and `supabase`, apart from the known `daily_days` flake;
  - `npm run test:tz`;
  - `npx tsc --noEmit`.
- [ ] **Step 4:** Commit: `test(time): e2e clocks and dates in eastern; a tokyo browser sees new york's day`.

## Go-live (owner's go needed)

1. Pick the window: the Vercel production promotion must FINISH between 06:00 and 22:00 UTC (1 am to 5 pm Eastern in winter); start no deploy after about 21:30 UTC. A promotion landing after 00:00 UTC lets old code's next-day tickets and the CDN's next-day daily survive into a build that says it is still the previous day.
2. Apply 000026 first in the SQL editor with its schema_migrations row, and verify read-only (it also moves the beta badge cutoff to 2027-01-01T05:00:00Z). Hard deadline: before 2027-01-01 00:00 UTC, or the old UTC `award_ranks` could award December's podium badges on the UTC window.
3. Push to main within minutes. Check Vercel. The cron is now `10 5 * * *`; Netlify's `@daily` stays.
4. Run `npm run live`.
5. Spot-check /daily's number and countdown against Eastern midnight.
6. Release note: runs from 00:00 to 05:00 UTC of the current day/Monday move to the previous Eastern day, so they leave today's/this week's boards and the week strip. Expected.

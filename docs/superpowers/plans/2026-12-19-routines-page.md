# Routines Page and Shorter Routines Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the routine cards to their own `/routines` page with a navbar link, leave a one-line nudge on home, and shorten every routine step to 30 s.

**Architecture:** `src/preset/routines.ts` shapes get 30 s steps. History labels routine groups whose hash is not the level's current hash with their step length. A new route `src/app/routines/page.tsx` hosts the existing `RoutinesSection` with its own reads. Home swaps the section for a `RoutinesLine` driven by a pure `routinesLineView`.

**Tech Stack:** Next.js 16 App Router, React, TypeScript, Vitest (`--maxWorkers=1`, one directory at a time), Playwright (`--workers=1`, one `next dev` on port 3100).

**Spec:** docs/superpowers/specs/2026-12-19-routines-page-design.md

## Global Constraints

- Copy is labels and numbers only, lowercase. Brand is written `aimVer`. No claims of improvement.
- New strings, verbatim: `routines` (nav link, page heading, home line link), `suggested`, `done today`, `▷ play` (existing play-link style), `· <n> s` (history suffix, e.g. `core · level 1 · 45 s`).
- No server or database change. No change to levels, thresholds, suggestion rules or the drills in each routine.
- Reuse existing styles; no new colours.
- Never read `.env*`. Stage by path; never `git add -A`; never commit AGENTS.md. No attribution lines. Don't run Prettier.

## Review Focus

1. A player with routine results at 45 s opens home and `/routines`: level and `done today` still come from those results, and nothing throws. (Task 1 test.)
2. History with both 45 s and 30 s results of one level shows two groups with distinct names, and the 30 s group carries the plain name. (Task 2 test.)
3. Home before reads finish shows no routines line (no flash of `done today`), and `/routines` before reads shows nothing broken. (Task 3/4 tests.)
4. The navbar at 390 px with the extra `routines` link does not overflow or wrap. (Task 5 layout test.)
5. A custom copy made before this change (45 s steps) is untouched: it is a player preset and keeps its own lengths. (Task 1 test.)

---

### Task 1: 30 s routine steps

**Files:**
- Modify: `src/preset/routines.ts` (the shapes at ~lines 92-121)
- Test: `src/preset/routines.test.ts`, `src/app/home/routinesView.test.ts` (minutes)

**Interfaces:**
- Produces: every non-pre-game routine step `durationMs === 30000`, warm-ups included; pre-game unchanged.

- [ ] **Step 1: Update the length tests first**

```ts
expect(L2('core').map((s) => s.durationMs)).toEqual(Array(7).fill(30000));
expect(L2('tracking').map((s) => s.durationMs)).toEqual(Array(6).fill(30000));
expect(L2('clicking').map((s) => s.durationMs)).toEqual(Array(6).fill(30000));
expect(L2('switching').map((s) => s.durationMs)).toEqual(Array(5).fill(30000));
// minutes in routinesView: core 3.5, tracking 3, clicking 3, switching 2.5, pre-game 2
```
Add: `it('a custom copy of an old 45 s level keeps its lengths')`. A player preset with 45 s steps (built via `routineCopy` from a hand-made 45 s level fixture) round-trips `repairPreset` unchanged. This covers Review Focus 5.
Add to `src/app/routines/logic.test.ts`: `it('a 45 s result still sets the level and done today')`. Use a stored result with id `routine-core-2` whose preset steps are 45 s. `currentLevel(...) === 2` and `doneToday(...) === true`. This covers Review Focus 1.

- [ ] **Step 2: Run, expect the length tests to fail**

Run: `npx vitest run src/preset --maxWorkers=1` → FAIL on durations. Run `npx vitest run src/app/home --maxWorkers=1` → FAIL on minutes.

- [ ] **Step 3: Set every `ms: 45000` and the `ms: 60000` warm-up in routines.ts to `30000`**

- [ ] **Step 4: Run src/preset, src/app/home, src/app/routines, src/app/play, src/game → all PASS; `npx tsc --noEmit` clean**

Fix any other unit test that pinned a 45 s routine length or a routine `presetHash` value to the new value. Note each one in the report.

- [ ] **Step 5: Commit** `feat(routines): 30 s steps`

### Task 2: History labels old-length routine groups

**Files:**
- Modify: `src/app/history/logic.ts` (routineGroups, ~line 200)
- Test: `src/app/history/logic.test.ts`

**Interfaces:**
- Consumes: `routineOf(presetId) -> { routine, level } | null`, `presetHash(p)` from `src/preset`.
- Produces: `routineGroups[i].name` is the plain level name when `hash === presetHash(routine.levels[level-1])`. Otherwise it is `${name} · ${n} s`, where n is the most common `durationMs / 1000` among the group's newest result's non-warm-up stored preset steps (ties → the larger).

- [ ] **Step 1: Failing test** `it('routine results at an older length get their own group named with the step length')`. Use two results of `routine-core-1`, one with 45 s stored steps and an old hash, one current. Expect names `['core · level 1', 'core · level 1 · 45 s']` in newest-first order of their groups, with ids split accordingly.
- [ ] **Step 2: Run `npx vitest run src/app/history --maxWorkers=1` → FAIL**
- [ ] **Step 3: Implement in the `routineGroups` map.** Keep the `routineOf` result on the group when it is built. If the newest result's steps are unreadable, use the plain name.
- [ ] **Step 4: Run src/app/history → PASS**
- [ ] **Step 5: Commit** `feat(history): name routine groups at an older length`

### Task 3: The `/routines` page and navbar link

**Files:**
- Create: `src/app/routines/page.tsx` (`'use client'`), `src/app/routines/layout.tsx` (`export const metadata: Metadata = { title: 'routines · aimVer' }`, same shape as `src/app/leaderboards/layout.tsx`)
- Create: `src/app/routines/useRoutineReads.ts`
- Modify: `src/app/components/chrome.ts` (NavLink union and `NAV_LINKS`)
- Test: `src/app/components/chrome.test.ts` (or wherever NAV_LINKS is tested)

**Interfaces:**
- Produces: `useRoutineReads(): { playlists: PlaylistResult[]; runs: RunSummary[]; at: number } | null`. It reads `listPlaylists()` and `listRuns()` once, and again on `onLocal` kinds `pulled` | `run` | `playlist`, the same as home's reads in `src/app/page.tsx`.
- Produces: `NAV_LINKS` labels `['history', 'routines', 'leaderboard', 'settings']`, with routines href `/routines`.

- [ ] **Step 1: Failing test** for NAV_LINKS order and `navActive('/routines', '/routines') === true`.
- [ ] **Step 2: Run `npx vitest run src/app/components --maxWorkers=1` → FAIL**
- [ ] **Step 3: Implement** chrome.ts, the hook and the page. The page renders `<h1 className="sr-only">routines</h1>`, then `<RoutinesSection playlists runs now={at} />` once `useRoutineReads()` is non-null and nothing before. Use the same outer page wrapper class home uses for its sections, so the `.tools` grid widths match.
- [ ] **Step 4: Run src/app/components and src/app/home → PASS; tsc clean**
- [ ] **Step 5: Commit** `feat(routines): own page and navbar link`

### Task 4: Home line instead of the section

**Files:**
- Modify: `src/app/home/routinesView.ts` (add `routinesLineView`), `src/app/page.tsx` (replace the `RoutinesSection` render at ~line 139)
- Create: `src/app/home/RoutinesLine.tsx`
- Test: `src/app/home/routinesView.test.ts`

**Interfaces:**
- Produces: `routinesLineView(playlists, runs, now, picks) -> { kind: 'suggested'; name: string; level: number; levels: number; href: string } | { kind: 'done' }`. It is derived from `routinesView(...)`: the card with `mark === 'suggested'` gives name, level, levels and href; with no such card, the result is `{ kind: 'done' }`.
- Render:
  - `suggested`: `<Link href="/routines">routines</Link> · suggested · {name}{levels > 1 ? ` · level ${level}` : ''}`, plus a `▷ play` ButtonLink to href.
  - `done`: `<Link href="/routines">routines</Link> · done today`.
  - Placed right after the daily section, styled as a `home-sec` with one `home-line`. It renders only when `history !== null && playlistList !== null` (as the section did).
  - Picks come from `loadRoutineLevels()` read once on mount, as `RoutinesSection` does.

- [ ] **Step 1: Failing tests:**
  - `it('the line names the suggested routine and its level')`: with no results, it gives `{ kind: 'suggested', name: 'core', level: 1, href: '/play/custom/routine-core-1' }`.
  - `it('the line says done today when nothing is suggested')`: core and the focus routine are both played today.
  - `it('the line follows the level pick')`: a stored core pick of 2 gives level 2.
- [ ] **Step 2: Run src/app/home → FAIL**
- [ ] **Step 3: Implement** the view function, the component, and the page.tsx swap. Remove the `RoutinesSection` import from page.tsx.
- [ ] **Step 4: Run src/app/home → PASS; tsc clean; `npm run lint` adds no errors (2 pre-existing react-hooks errors on main)**
- [ ] **Step 5: Commit** `feat(home): one routines line in place of the section`

### Task 5: End to end

**Files:**
- Modify: `e2e/routines.spec.ts`, `e2e/home.spec.ts`, `e2e/nav.spec.ts:25`, `e2e/clarity-play.ts` and `e2e/custom.spec.ts` where they reach routine cards on home; `e2e/history.spec.ts` if needed.

- [ ] **Step 1: Update specs to the new behaviour, dropping no coverage:**
  - Card scenarios open `/routines` instead of home, either by clicking the navbar link once or with `page.goto('/routines')`.
  - Minute figures: 3.5, 3, 3, 2.5, 2.
  - nav.spec expects `['aimVer', 'history', 'routines', 'leaderboard', 'settings']`.
  - home.spec asserts there are no routine cards on home. It asserts the line `routines · suggested · core · level 1` with a play link to `/play/custom/routine-core-1`, and `routines · done today` after seeding core and the focus routine as played today (clock pinned as test 1 of routines.spec does). Clicking `routines` lands on `/routines`.
  - routines.spec gets a new test: a seeded 45 s `routine-core-1` result shows in history's routines tab as `core · level 1 · 45 s`.
  - Layout checks at 390 and 1440: the `/routines` cards (moved from the home layout test), the home line, and the navbar with 5 links. There must be no overflow, no wrapping of the navbar row, and no horizontal scroll (Review Focus 4).
- [ ] **Step 2: Run each changed spec alone (`npx playwright test <file> --workers=1`) → PASS**
- [ ] **Step 3: Full suite** `npx playwright test --workers=1 > <scratchpad>/e2e-full-routines-page.txt 2>&1`. Expected: 0 failed. Re-run any failure alone before calling it a flake.
- [ ] **Step 4: Commit** `test(e2e): routines page, home line, 30 s routines`

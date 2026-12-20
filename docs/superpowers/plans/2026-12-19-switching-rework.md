# Switching Rework Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Switch tracking gets three height lanes. Switch flicking becomes still, spread-out targets you kill by holding the crosshair on them. Old switching runs become older rules and leave the boards, and nothing else changes.

**Architecture:**
- Both drills keep their ids (`switchtrack`, `switchflick`).
- A switching-only rules number, `SWITCH_RULES = 2`, is stamped on new switching runs and on playlists that contain a switching step. Every "current rules" check treats a switching run without it as older rules.
- `RULES_VERSION` stays 5.
- Switch tracking's `StrafeLine` gains lanes.
- Switch flicking moves off the strafe line to a new still-target field. It uses switch tracking's hold input, so its logs become AVL3.
- One migration narrows the board rule `counted()` to new-rules switching runs.

**Tech Stack:** Next.js 16 App Router, TypeScript, three.js, Vitest, Playwright (fake backend, port 3100), Supabase SQL migrations.

**Spec:** `docs/superpowers/specs/2026-12-19-switching-rework-design.md`

**Precondition:** the routines-page branch must be on origin/main before Task 1 starts. It sets every routine step to 30 s and adds the `/routines` page and the history ` · <n> s` suffix.
- Rebase this branch onto origin/main: `git fetch && git rebase origin/main`, since its only commits are docs.
- Run `npm ci`.
- Every "45000" in `src/preset/routines.ts` below reads as 30000 after the rebase.

## Global Constraints

- Ids stay `switchtrack` / `switchflick`. Names stay `switch tracking` / `switch flicking`. Copy is labels and numbers only, lowercase, brand `aimVer`, no claims of improvement.
- `RULES_VERSION` stays 5.
  - Every non-switching drill's runs, bests, logs (AVL1/AVL2 byte for byte), preset hashes, room codes and dailies must not change.
  - The daily, rooms and arcade keep `CLASSIC_DRILLS`.
- `SWITCH_RULES = 2`. A switching run without `switchRules: 2` counts as older rules: dim, never a best, not replayed, refused by the verifier as `rules`, and not counted on boards.
- Switch tracking defaults: `lanes: 3`, `laneGapDeg: 6`. `killMs` stays 500, and the other strafe defaults are unchanged.
- Switch flicking defaults:
  - `count: 3`, `radius: 0.45`, `distance: 14`, `minSpawnDeg: 10` (now a 2D angle).
  - `spreadYawDeg: 20` and `spreadPitchDeg: 7.5`. These are half-extents, like precision's, so the area is 40° × 15°.
  - `holdMs: 200`.
- Both switching drills are hold drills: the button is held for the whole drill, and `onDown` counts no shot. Logs are AVL3. No hit map and no miss marks.
- No per-tick or per-frame allocation after setup. Every placement uses bounded seeded tries and then a deterministic fallback, never an unbounded loop.
- The database change is applied live only after the owner says go: migration first, then the push.
- Never read `.env*`. Stage by path; never `git add -A`. Never commit AGENTS.md. No bare `git stash`. No Co-Authored-By or Generated-with lines. Don't run Prettier.
- vitest: `npx vitest run <dir> --maxWorkers=1`, one directory at a time. Playwright: `--workers=1`. playwright.config starts its own `next dev` on 3100, so 3100 must be free.

## Review Focus

1. **A hold that never releases in switch flicking** (blur, pause, hidden tab or pointer-lock loss while held): no target keeps filling, and the progress on every target is zero after the release. Tested in Task 4.
2. **An old player's data after the deploy:**
   - Their old switching runs are dim and never a best.
   - Their non-switching bests and preset hashes are untouched.
   - Their routine levels do not drop because a routine contains a switching step.
   Tested in Tasks 1 and 5.
3. **Lanes at the edges of the editor:** 4 lanes at the largest radius and gap at the nearest distance stay wholly in view and above the floor, and lanes never touch each other. A respawn when every other lane is crowded is still placed clear. Tested in Task 2.
4. **The smallest spread, with the largest count and radius:** switch flicking still places every target without overlap through the fallback, and respawns never land within `minSpawnDeg` of the aim when there is room. Tested in Task 3.
5. **An old bundle posting an old-rules switch flicking run** (an AVL1 log, no `switchRules`): it is refused as `rules`, not crashed, and AVL3 is still refused for every non-switching drill. Tested in Task 4.

---

### Task 1: Switching rules marker

**Files:**
- Modify: `src/sim/types.ts` (export `SWITCH_RULES`, `SWITCH_DRILLS`, `isSwitchDrill`)
- Modify: `src/store/history.ts` (`RunSummary.switchRules`, `isCurrentRun`)
- Modify: `src/store/playlists.ts` (`PlaylistResult.switchRules`, `isCurrentPlaylist`, new `countsForRoutine`)
- Modify: `src/game/setup.ts` (summaryOf ~line 128 and the playlist result ~line 197 stamp `switchRules`)
- Modify: `src/app/routines/logic.ts` (levels and done-today use `countsForRoutine`, not `isCurrentPlaylist`)
- Test: `src/store/history.test.ts`, `src/store/playlists.test.ts`, `src/game/setup.test.ts`, `src/app/routines/logic.test.ts`, `src/preset/hash.test.ts`

**Interfaces:**
- Produces:
  - `SWITCH_RULES = 2` and `SWITCH_DRILLS: readonly DrillId[] = ['switchtrack', 'switchflick']`.
  - `isSwitchDrill(d: DrillId | string): boolean`.
  - `RunSummary.switchRules?: number` and `PlaylistResult.switchRules?: number`.
  - `isCurrentRun(r: Pick<RunSummary, 'rules' | 'firstClusters' | 'drill' | 'switchRules'>): boolean`.
  - `countsForRoutine(r): boolean`. This is what `isCurrentPlaylist` was before this task: the rules match and there is no first-clusters step.

- [ ] **Step 1: Write failing tests**
  - `isCurrentRun` is false for `{ drill: 'switchflick', rules: 5 }` with no `switchRules`, and false for `switchRules: 1`. It is true for `{ drill: 'switchflick', rules: 5, switchRules: 2 }`, and true for `{ drill: 'gridshot', rules: 5 }`. A gridshot summary carrying `switchRules` is still judged by `rules` alone.
  - `isCurrentPlaylist` is false for a rules-5 result whose `preset.steps` include a `switchtrack` step when `switchRules` is absent. It is true when `switchRules: 2`, and true for a preset with no switching step and no `switchRules`.
  - `countsForRoutine` is true for that rules-5 switching result without `switchRules`. Add a routines/logic test: a player whose three level-2 core results lack `switchRules` is still at the level those results give, and done today still holds.
  - setup: a switchtrack summary has `switchRules: 2`, and a gridshot summary has no `switchRules` key (`'switchRules' in s` is false). A playlist result with a switching step has `switchRules: 2`; one without has no key.
  - hash: pin `presetHash` of the built-in `clicking` routine levels and of a gridshot-only custom preset to their values on main. Compute them before any change and paste them into the test, so they can never move.

- [ ] **Step 2:** Run `npx vitest run src/store --maxWorkers=1` and the other test dirs. Expected: FAIL on the new cases.
- [ ] **Step 3:** Implement as the interfaces say. Stamp `switchRules` only when the drill (or any step) is a switching drill, so other summaries keep their exact JSON. Leave `RULES_VERSION` alone.
- [ ] **Step 4:** Run `npx vitest run` on src/store, src/game, src/app/routines, src/app/history, src/app/home and src/preset, one directory at a time. Expected: PASS. `npx tsc --noEmit` is clean.
- [ ] **Step 5:** Commit `feat(switching): switching rules number; old switching runs are older rules`.

### Task 2: Switch tracking lanes

**Files:**
- Modify: `src/sim/strafe.ts` (`StrafeParams` gains nothing; a new `LanedStrafeParams extends StrafeParams { lanes: number; laneGapDeg: number }`, and `StrafeLine` takes lanes)
- Modify: `src/sim/params.ts`
  - `SwitchTrackParams extends LanedStrafeParams { killMs }`.
  - `DEFAULT_PARAMS.switchtrack` gains `lanes: 3, laneGapDeg: 6`.
  - Bounds: `lanes: { min: 1, max: 4, integer: true }`, `laneGapDeg: { min: 0, max: 15 }`.
  - Cross-field rules in `resolveParams`.
- Modify: `src/sim/drills/switchtrack.ts` (respawn passes the dead target's lane)
- Test: `src/sim/strafe.test.ts`, `src/sim/drills/switchtrack.test.ts`, `src/sim/params.test.ts`, plus any pinned switchtrack fixture (re-pin it with a comment saying why)

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces:
  - `laneCount(p)` and `lanePitchDeg(p, lane: number): number`. Lane k of L has pitch `(k - (L - 1) / 2) * laneGapDeg`.
  - `StrafeLine.lane: Int32Array`.
  - `StrafeLine.respawn(i, aimYaw, aimPitch)`. Its signature changes to take pitch, because `minSpawnDeg` is now a 2D angle.
  - `strafeFits(p)` is unchanged and applies per lane.

- [ ] **Step 1: Write failing tests**
  - With defaults, the three starting targets sit at pitch -6, 0 and +6, one per lane. Their `y` matches `EYE.y + sin(pitch) * distance` within 1e-9.
  - Over 20 000 ticks with seed 1, every target's pitch stays its lane's pitch. Two targets in different lanes may share a yaw. Two in the same lane never come closer than 2a.
  - After a kill of the target in lane k, the replacement's lane ≠ k when `lanes > 1`. Run this for 500 seeded respawns. With `lanes: 1` it stays in lane 0 and behaves as today's line.
  - A respawn is at least `minSpawnDeg` from the aim, measured as the 2D angle between the aim direction and the target centre, whenever the scan finds a spot.
  - `resolveParams('switchtrack', { lanes: 4, laneGapDeg: 15, radius: 0.8, distance: 8 })`:
    - Every lane's pitch is within `viewPitchLimitDeg` and at or above `minPitchDeg(radius, distance)`.
    - `laneGapDeg >= 2 * angularRadiusDeg(radius, distance) + SPAWN_GAP_DEG`.
    - The rule: raise the gap to that minimum; reduce it to the largest that fits the floor and view; if those two conflict, lower `lanes` until they don't (1 always fits).
  - Determinism: two runs with the same cfg and log give equal results. No allocation in `step`: follow the existing allocation test pattern in `src/sim` if there is one.
- [ ] **Step 2:** Run `npx vitest run src/sim --maxWorkers=1`. Expected: FAIL.
- [ ] **Step 3:** Implement.
  - Bounces and the settle sweeps run per lane, over the targets whose `lane` matches.
  - Spawn picks a seeded lane from the lanes ≠ the dead one, then a yaw as today, but the clearance is checked against same-lane targets only.
  - The starting targets take distinct lanes in seeded order while `i < lanes`.
  - `place` uses the lane pitch.
- [ ] **Step 4:** Run `npx vitest run src/sim --maxWorkers=1`, then src/account and src/game. Expected: PASS, apart from the switchflick fixtures, which Task 3 replaces. If a switchflick test breaks only because the `StrafeLine` signature changed, adapt the call and keep its expectations.
- [ ] **Step 5:** Commit `feat(switchtrack): height lanes`.

### Task 3: Switch flicking: still targets, hold to kill

**Files:**
- Create: `src/sim/field.ts`, a `FlickField` of `count` still targets in the spread
- Modify: `src/sim/params.ts`
  - `SwitchFlickParams = { count; radius; distance; spreadYawDeg; spreadPitchDeg; minSpawnDeg; holdMs }`.
  - Defaults per Global Constraints.
  - Bounds: `count: 1..6 integer`, `radius: 0.2..0.8`, `distance: 8..16`, `spreadYawDeg: 4..35`, `spreadPitchDeg: 2..25`, `minSpawnDeg: 0..20`, `holdMs: { min: 100, max: 1000, integer: true, multipleOf: 2 }`.
  - Cross-field rule `flickFits`.
- Rewrite: `src/sim/drills/switchflick.ts`
- Test: `src/sim/field.test.ts` and `src/sim/drills/switchflick.test.ts` (replace the click tests)

**Interfaces:**
- Consumes: `isSwitchDrill` from Task 1 is not needed here.
- Produces:
  - `createSwitchFlick` with `onDown` returning false (no shot) and `onUp`.
  - `liveHealth(i)`: `1 - progress[i] / holdMs`.
  - `liveOnTarget()`.
  - `liveAccuracy()`: held ticks with the aim on a target ÷ held ticks.
  - `result`: `{ score: kills, hits: kills, shots: kills, accuracy }`, the same shape as switchtrack.
  - `flickFits(p): boolean`.

- [ ] **Step 1: Write failing tests**
  - `onDown` returns false. `liveShots()` equals kills.
  - Held with the aim on target 0 for `holdMs / TICK_MS - 1` ticks: it is alive. One more tick: it dies, `kills === 1`, and a new id is in slot 0.
  - Leaving the target after 80 ms of a 200 ms hold resets its progress, so `liveHealth(0) === 1`. Releasing (`onUp`) mid-hold does the same. A press and release inside one tick does nothing.
  - Targets never move: over 5000 ticks every `x, y, z` is unchanged except on respawn.
  - Placement:
    - The centres lie within `±spreadYawDeg` and `±spreadPitchDeg`.
    - The pitch is above the floor limit and inside the view.
    - No two targets are closer than `2a + SPAWN_GAP_DEG`.
    - A respawn is at least `minSpawnDeg` from the aim when the scan can find a spot. Run this for 500 seeded respawns at defaults.
  - At `count: 6`, `radius: 0.8`, `distance: 8` and the smallest spread, `resolveParams` lowers `count` until `flickFits`, and 500 respawns still never overlap. `flickFits` means a scan grid of spacing `2a + SPAWN_GAP_DEG` over the spread holds at least `count + 1` cells.
  - Determinism and no allocation, as in Task 2.
- [ ] **Step 2:** Run `npx vitest run src/sim --maxWorkers=1`. Expected: FAIL.
- [ ] **Step 3:** Implement `FlickField`.
  - Up to 16 seeded `(yaw, pitch)` tries, then a deterministic grid scan that picks the clear cell farthest from the aim, as `StrafeLine.scan` does in 1D.
  - The spread's lower pitch is clamped to `minPitchDeg`, and both extents to the view limits.
  - `switchflick.ts` holds `progress: Float64Array`. Each held tick, the first target in list order the aim ray meets gains `TICK_MS` and every other target's progress goes to 0. When not held, all go to 0. At `>= holdMs` the target dies and respawns, and its progress goes to 0.
- [ ] **Step 4:** Run `npx vitest run src/sim --maxWorkers=1`. Expected: PASS. Then run `npx tsc --noEmit` and list every type error outside src/sim. Those are Task 4 and Task 5's work. Fix only those inside src/sim.
- [ ] **Step 5:** Commit `feat(switchflick): still spread targets, hold to kill`.

### Task 4: Hold input, logs, verification and plausibility for both switching drills

**Files:**
- Modify: `src/game/session.ts`. At lines ~305, ~485 and ~626, `cfg.drill === 'switchtrack'` becomes `isSwitchDrill(cfg.drill)`. The release on blur, pause, hidden tab and pointer-lock loss now covers switchflick. The tracking-tick sound (from `liveOnTarget`), the kill sound and the per-target fill (from `liveHealth`) also drive switchflick wherever they are gated on switchtrack today.
- Modify: `src/account/wire.ts`. `HOLD_DRILL` becomes the set `SWITCH_DRILLS`. AVL3 applies to both, and is refused for every other drill.
- Modify: `src/account/verify.ts`:
  - `houseRules` returns `'rules'` when `isSwitchDrill(cfg.drill) && summary.switchRules !== SWITCH_RULES`, checked before any replay.
  - EV_UP is accepted for both drills.
  - Line ~121 treats switchflick like switchtrack.
- Modify: `src/account/contract.ts`. The server-built summary carries `switchRules` for switching drills.
- Modify: `src/account/plausibility.ts`. Switchflick: `killMs = []`. A run is implausible when its kills exceed `floor(durationMs / holdMs)`.
- Modify: `src/account/testing.ts`. A `switchFlickScript` holds and dwells, like `switchTrackScript`.
- Modify: `src/account/fake/fixtures.ts` (switchflick case)
- Test: `src/account/*.test.ts`, `src/game/session.test.ts`

**Interfaces:**
- Consumes: `SWITCH_RULES`, `isSwitchDrill` (Task 1); `createSwitchFlick` onUp and hold (Task 3).

- [ ] **Step 1: Write failing tests**
  - session: a switchflick run held on a target that loses pointer lock, blurs, pauses or hides logs EV_UP at that moment. The target's progress is 0 afterwards and it never dies without a new hold.
  - wire:
    - A switchflick log round-trips as AVL3.
    - A gridshot log is still AVL1 and byte-identical to a pinned fixture.
    - AVL3 with a gridshot cfg is refused.
  - verify:
    - A switchflick summary without `switchRules` gives `'rules'`.
    - An AVL1 switchflick log from the old rules, with clicks and no releases, gives `'rules'` and does not throw.
    - A new switchflick run made by `switchFlickScript` verifies.
    - EV_UP on a precision log is `'kind'`.
  - plausibility: a switchflick run with `kills > floor(durationMs / holdMs)` is flagged, and a script run is not.
- [ ] **Step 2:** Run `npx vitest run src/account --maxWorkers=1`, then src/game. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run` on src/account, src/game and src/sim, one at a time. Expected: PASS. `npx tsc --noEmit`: only Task 5's app errors may remain, and you must list them.
- [ ] **Step 5:** Commit `feat(switching): switch flicking holds; AVL3, verifier and plausibility for both`.

### Task 5: App surfaces, routines, rating and the custom editor

**Files:**
- Modify the switchtrack-only branches so that they cover both drills, via `isSwitchDrill`:
  - `src/app/components/Hud.tsx:66`, where the label `kills` now applies to both drills.
  - `src/app/leaderboards/logic.ts:83` (unit `kills`).
  - `src/game/setup.ts`. `scoresPoints` drops switchflick; `scoreUnit` and `formatScore` give `kills` / `<n> kills`.
  - `src/app/play/result/geometry.ts:66` (no hit map for either).
  - `src/app/play/result/stats.ts:44`.
  - `src/app/history/logic.ts:378`.
  - `src/app/dev/clip/[drill]/page.tsx:54`.
- Modify: `src/preset/rating.ts`. `HALF_RATE.switchflick` becomes kills a second. Use a provisional 0.5 and say in the comment that it was set before playtesting. Switchtrack's 0.33 stays. Bump `RATING_VERSION` only if the rating code compares versions for switching.
- Modify: `src/preset/routines.ts`. The switchflick `build` case gives `{ count, radius, holdMs: HOLD_MS[level] }` with `HOLD_MS = [200, 200, 250]`. Speeds no longer apply to switchflick. The switching routine's `{ drill: 'switchflick', s: 1.3 }` step becomes `{ drill: 'switchflick', count: 4 }`. Switchtrack steps keep their shape and take the lane defaults.
- Modify: `src/preset/repair.ts`. A stored switchflick step's old keys (`minSpeedDegPerSec`, `maxSpeedDegPerSec`, `rangeYawDeg`) are dropped and the new ones defaulted, through the existing stale-param path.
- Modify: `src/app/custom/logic.ts`:
  - Labels `lanes: 'lanes'`, `laneGapDeg: 'lane gap'`, `holdMs: 'hold time'`. Reuse `spread x` / `spread y` if `spreadYawDeg` / `spreadPitchDeg` already have labels.
  - `reducedOnly` covers `laneGapDeg` for switchtrack and the spreads for switchflick, and drops switchflick's `rangeYawDeg`.
- Test: the matching `*.test.ts` files, plus `src/preset/routines.test.ts` and `src/preset/repair.test.ts`.

**Interfaces:**
- Consumes: Tasks 1–4.

- [ ] **Step 1: Write failing tests**
  - `formatScore('switchflick', 12)` is `'12 kills'`, and `scoresPoints('switchflick')` is false.
  - The result has no hit map for switchflick, and its stats cells are accuracy, kills/s, kill time and consistency.
  - `stepRating('switchflick', 15, 30000)` is 50.
  - `routineOf('routine-switching-3')` has switchflick steps with `holdMs: 250` and no speed keys. No routine step fails `repairStep` unchanged.
  - Repair: a stored old switchflick step with `{ minSpeedDegPerSec: 10, rangeYawDeg: 22 }` repairs to the new defaults, and its radius and count are kept.
  - The custom editor lists `lanes`, `lane gap` and `hold time` for the right drills.
  - From Task 1, a routines test: the level does not drop for a player whose results predate `switchRules`.
- [ ] **Step 2:** Run each touched dir. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npx tsc --noEmit` is clean. `npm run lint` shows only the pre-existing errors. vitest passes for src/app, src/preset, src/game and src/account, one directory at a time.
- [ ] **Step 5:** Commit `feat(switching): app, routines, rating and editor for the new rules`.

### Task 6: Boards rule (database and fake)

**Files:**
- Create: `supabase/migrations/20261204000028_switch_rules.sql`. It is `create or replace function public.counted(r public.runs)`, with the body of 000002 and one more condition: `and (r.drill not in ('switchtrack', 'switchflick') or (r.data->>'switchRules') = '2')`. It keeps `security definer`, the `search_path` and the privileges, sets `lock_timeout` like 000027, and carries a header comment in 000027's style.
- Modify: `src/account/fake/state.ts`. `counted` gets the same rule.
- Test: `supabase/tests/switching.test.ts`. Extend it to read the new file. It must check:
  - The privileges are unchanged.
  - A board read leaves out an old-rules switching run and keeps a new one.
  - A gridshot run is unaffected.
  - The fake: `src/account/fake/*.test.ts` gets the same three cases.

**Interfaces:**
- Consumes: `switchRules` in the summary JSON (Task 1).

- [ ] **Step 1:** Write the failing tests above.
- [ ] **Step 2:** Run `npx vitest run supabase/tests --maxWorkers=1` and src/account/fake. Expected: FAIL.
- [ ] **Step 3:** Write the migration and the fake rule.
- [ ] **Step 4:** Run the same tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(boards): count only new-rules switching runs (migration 000028)`. **Do not apply it live.** The controller asks the owner.

### Task 7: Stills, clips and e2e

**Files:**
- Modify: `src/app/dev/still/scene.ts`. `STRAFE_AIM` and the switchflick case become a still field shot showing the lanes and the spread.
- Modify: `src/app/dev/clip/scene.ts`. `strafeClip` holds for both drills, and for switchflick it dwells on each target until it dies.
- Regenerate the two stills and two clips with the existing dev tools (see how `public/` assets were made for 03fd8bf; grep the switching plan or the README for the command), and commit the assets.
- Modify the e2e switching specs (grep e2e for `switchflick` and `switchtrack`):
  - Switch flicking is a hold drill.
  - The HUD shows kills.
  - There is no hit map.
  - Old switching runs in a seeded history show dim.
  - The editor shows the new fields.
- Test: the full e2e suite.

- [ ] **Step 1:** Update the scenes and regenerate the assets. Look at each new still before committing it.
- [ ] **Step 2:** Update the e2e specs. Run each changed spec alone with `npx playwright test <spec> --workers=1`. Expected: PASS.
- [ ] **Step 3:** Run the full suite with `npx playwright test --workers=1`, logging to the scratchpad. Re-run every failure alone, and report which failures are load flakes and which are real.
- [ ] **Step 4:** Commit `test(e2e): switching rework; new stills and clips`.

# Switching (switch tracking, switch flicking) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two new drills, `switchtrack` (hold the button on strafing targets until each dies) and `switchflick` (one click kills each strafing target), shown under a new `switching` skill, with boards, replays and one live migration.

**Architecture:** One pure motion module (`src/sim/strafe.ts`) moves `count` targets left and right on a single eye-level line, bouncing off the range's edges and each other; both drills are `DrillLogic`s over it, registered like clusters. Holding is a new log event `EV_UP` (kind 5) replayed by `Run.up`, recorded only for `switchtrack` in a new wire format `AVL3`. The app gains the two drills everywhere `DRILL_IDS` reaches, except the daily, arcade and rooms, which are pinned to `CLASSIC_DRILLS`.

**Tech Stack:** TypeScript, Next.js 16, three.js, Vitest, Playwright, Supabase (PGlite in tests).

**Spec:** `docs/superpowers/specs/2026-12-17-switching-design.md`

## Global Constraints

- Drill ids `switchtrack` and `switchflick`; interface names `switch tracking`, `switch flicking`; skill labels `clicking`, `tracking`, `switching`. Labels and numbers only, lowercase; no sentences or helper text in the interface.
- All targets at eye level (pitch 0), same distance, moving only left and right at constant speed; they never overlap.
- Spawn at least `minSpawnDeg` (default 10) from the aim, clear of live targets; bounded attempts, deterministic fallback, never an unbounded loop.
- `switchtrack`: damage `TICK_MS` per tick only while held **and** on the target; health `killMs` (default 500); no regen; score = kills; accuracy = ticks held on a target ÷ ticks held (0 if never held).
- `switchflick`: +100 a hit, −50 a miss, floored at 0 (gridshot's `scoreAfter`).
- `EV_UP` = 5. Only `switchtrack` logs releases; its logs are `AVL3` (AVL2's 3-bit layout, no arcade cfg, kinds 0, 1, 5 only, refused for any other drill). Every other drill's log stays AVL1/AVL2 byte for byte.
- The session logs a release on pause, window blur, hidden tab and pointer-lock loss while held.
- `RULES_VERSION` stays 5; `RATING_VERSION` stays 1. No change to the five existing drills, their scores, logs, fixtures, or to any daily.
- Daily, arcade (both wins) and room settings use `CLASSIC_DRILLS` (the original five, frozen, in today's order).
- Boards 14..19: switchtrack 15/30/60 s, then switchflick 15/30/60 s, after clusters (13).
- No allocation per tick or per frame after setup.
- Repo rules: stage by path (never `git add -A`); never commit AGENTS.md; no attribution lines in commits; don't run Prettier; never read `.env*`; vitest with `--maxWorkers=1`, one directory at a time; Playwright with `--workers=1` and one `next dev` on port 3100.

## Review Focus

1. A release that never arrives: lock lost, blur, hidden tab, pause panel, the run ending mid-hold. Expected: damage stops at that moment and the log has an `EV_UP` there (Task 4 tests each source).
2. Three or more targets meeting at once, or a bounce pinned against an edge, at `count` 6 and the editor's bounds. Expected: no two targets ever overlap after any tick (Task 1 property test over seeds and params).
3. The daily, arcade and rooms reaching the new drills through `DRILL_IDS`. Expected: dailies #1..#2000 identical to before; neither drill offered in rooms (Task 2 tests).
4. An old AVL1/AVL2 log, or a `switchtrack` log sent as AVL1 or with `EV_UP` on another drill. Expected: old logs verify unchanged; mismatches are refused (Task 3 tests).
5. TypeScript and SQL disagreeing on the drill or board lists. Expected: a test reads the migration's lists and matches `DRILL_IDS` and `BOARDS` (Task 6).

## Rulings made while planning

- Ruling: two targets meeting exchange velocities (an equal-mass bounce) — head-on that is "both reverse" as the spec says; on a catch-up, "both reverse" would drive the front target into the back one — cost if wrong: a feel change in one function of `strafe.ts`.
- Ruling: `switchtrack` result has `hits = shots = kills` and `accuracy` = the held ratio, so shared code sees no misses — cost if wrong: one result field mapping.

---

### Task 1: Strafe line motion

**Files:**
- Create: `src/sim/strafe.ts`, `src/sim/strafe.test.ts`
- Modify: `src/sim/index.ts` (export)

**Interfaces:**
- Produces:
  - `interface StrafeParams { count: number; radius: number; distance: number; minSpeedDegPerSec: number; maxSpeedDegPerSec: number; rangeYawDeg: number; minSpawnDeg: number }`
  - `const SPAWN_GAP_DEG = 1` — the least edge-to-edge gap a spawn keeps from a live target.
  - `class StrafeLine { constructor(p: StrafeParams, rng: () => number); readonly targets: readonly Target[]; readonly yaw: Float64Array; step(): void; respawn(i: number, aimYaw: number): void; }`
    - `targets[i]` is placed from `yaw[i]` at pitch 0 and `p.distance` from `EYE` on every `step`/`respawn`; ids start at 1 and each respawn takes the next id.
    - `step()` = one `TICK_MS` tick.
  - `function strafeFits(p: StrafeParams): boolean` — `count` targets fit on the line: `count * (2 * a + SPAWN_GAP_DEG) <= 2 * p.rangeYawDeg` with `a = angularRadiusDeg(p.radius, p.distance)`.

- [ ] **Step 1: Write the failing tests** in `src/sim/strafe.test.ts`:
  - `places count targets at pitch 0, non-touching, inside ±rangeYawDeg` (seeds 1..50, default-like params `{count:3, radius:0.45, distance:14, minSpeedDegPerSec:10, maxSpeedDegPerSec:26, rangeYawDeg:22, minSpawnDeg:10}`): every target's `y === EYE.y` within 1e-9, `|yaw| + a <= rangeYawDeg + a` and every pair's `|yaw_i - yaw_j| >= 2a`.
  - `moves at constant speed in a straight line until a bounce`: a single target (`count: 1`) moves `speed * TICK_MS / 1000` deg per tick and reverses at `±rangeYawDeg`.
  - `never overlaps after any tick` (Review Focus 2): for seeds 1..200 and params in `[{count:6, radius:0.8, distance:8, rangeYawDeg:max that strafeFits allows}, defaults, {count:6, maxSpeed:40}]`, 30 000 ticks with a respawn of a seeded index every 250 ticks: after every tick, all pairs `>= 2a - 1e-9` apart and all within range.
  - `head-on bounce reverses both; catch-up exchanges speeds` (exact values from a hand-built two-target state).
  - `respawn keeps minSpawnDeg from the aim and SPAWN_GAP_DEG from live targets when there is room`, and `falls back deterministically when there is none` (same seed → same yaw; result non-touching).
  - `is deterministic`: two lines with the same seed and calls have equal `yaw` arrays after 10 000 ticks.
  - `strafeFits` true for defaults, false for `{count:6, radius:0.8, distance:8, rangeYawDeg:8}`.
- [ ] **Step 2: Run** `npx vitest run src/sim/strafe.test.ts --maxWorkers=1`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `src/sim/strafe.ts`.** Per tick: move each by its signed velocity; then up to `count` passes of: for neighbours in yaw order (order never changes, since targets never pass), if closer than `2a` and closing, exchange velocities and push both apart symmetrically to exactly `2a`; clamp to `±rangeYawDeg`, flipping an outward velocity. Spawn draw order: yaw attempts (one draw each, at most 16), then speed (one), then direction (one). The fallback picks, by a fixed scan of the line, the valid yaw farthest from the aim. No allocation after the constructor.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/sim/strafe.ts src/sim/strafe.test.ts src/sim/index.ts && git commit -m "feat(sim): strafe line, targets moving left and right on one line"`

### Task 2: The two drills, holding, and the drill lists

**Files:**
- Create: `src/sim/drills/switchtrack.ts`, `src/sim/drills/switchtrack.test.ts`, `src/sim/drills/switchflick.ts`, `src/sim/drills/switchflick.test.ts`
- Modify: `src/sim/types.ts`, `src/sim/params.ts`, `src/sim/run.ts`, `src/sim/log.ts`, `src/sim/index.ts`, `src/stats/analyze.ts` (`FACTORIES`), `src/daily/def.ts`, `src/daily/twists.ts`, `src/sim/arcade/types.ts`, `src/app/room/SettingsPicker.tsx`, `src/rooms/settings.ts`, and every other file `npx tsc --noEmit` reports for an exhaustive `Record<DrillId, …>` (fill with real values: names from the Global Constraints, units `kills` / points, graph labels `kills/s` / `score`)
- Test: the files above plus `src/daily/def.test.ts`, `src/sim/run.test.ts`, `src/sim/log.test.ts`, `src/sim/params.test.ts`, `src/rooms/settings.test.ts`

**Interfaces:**
- Consumes: `StrafeLine`, `StrafeParams`, `strafeFits` (Task 1).
- Produces:
  - `type DrillId = 'gridshot' | 'flicks' | 'precision' | 'tracking' | 'clusters' | 'switchtrack' | 'switchflick'`; `DRILL_IDS` in that order; `CLASSIC_DRILLS: readonly DrillId[] = ['gridshot', 'flicks', 'precision', 'tracking', 'clusters']` (frozen).
  - `type SwitchFlickParams = StrafeParams`; `interface SwitchTrackParams extends StrafeParams { killMs: number }`; `DEFAULT_PARAMS.switchtrack = { count: 3, radius: 0.45, distance: 14, minSpeedDegPerSec: 10, maxSpeedDegPerSec: 26, rangeYawDeg: 22, minSpawnDeg: 10, killMs: 500 }`, `switchflick` the same without `killMs`.
  - `PARAM_BOUNDS` for both: count 1..6 integer; radius 0.2..0.8; distance 8..20; speeds 0..40 (min > max resets both to defaults); rangeYawDeg 8..`viewYawLimitDeg(radius, distance)`; minSpawnDeg 0..20; killMs 100..2000, integer, `multipleOf: 2`. `resolveParams` lowers `count` until `strafeFits`.
  - `EV_UP = 5` in `src/sim/log.ts`; `LogWriter.up(t: number): void`; `applyEvent` handles it via `run.up(t)`.
  - `Run.up(t: number): void` — advances to `t`, then calls `drill.onUp?.(t)`; a no-op once finished.
  - `DrillLogic.onUp?(t: number): void` (optional; only `switchtrack` has one).
  - `DrillLogic.liveHealth?(i: number): number` — 0..1 remaining health of `targets()[i]`; only `switchtrack`.
  - `createSwitchTrack(cfg, rng, p: SwitchTrackParams): DrillLogic`; `createSwitchFlick(cfg, rng, p: SwitchFlickParams): DrillLogic`. Neither takes modifiers or arcade. `resolveModifiers` returns none for both.
  - `twistsFor('switchtrack' | 'switchflick')` = tracking's (`VARIANT_ONLY`).

- [ ] **Step 1: Write the failing tests.**
  - `switchtrack.test.ts`:
    - `damages only while held and on target`: a scripted aim locked on target 0 with no down → after 1 s, `liveHits() === 0`. Down at 0 → the first kill at exactly `killMs` (500 ms, tick 250).
    - `a release stops damage`: down 0, up 200 → target 0 health `liveHealth(0) === 0.6`.
    - `a kill respawns ≥ minSpawnDeg from the aim`.
    - `score is kills; accuracy is held-on ÷ held`: hold 1000 ms with 500 ms on target → `accuracy === 0.5`. Never held → 0.
    - `onDown returns false and counts no shot`.
    - `deterministic replay` via `replay(log)` twice.
  - `switchflick.test.ts`:
    - `a click on a target kills it and scores 100; a miss scores -50, floored at 0`.
    - `respawn keeps minSpawnDeg from the aim`.
    - `hits, shots and accuracy as gridshot counts them`.
  - `run.test.ts` / `log.test.ts`:
    - `Run.up on a drill without onUp changes nothing`: a gridshot log replayed with extra `EV_UP` events gives the identical result.
    - `applyEvent applies EV_UP`.
  - `def.test.ts` (Review Focus 3): `dailies 1..2000 are unchanged`. Pin them by capturing `dailyFor` for #1..#2000 on the base commit into a fixture file (`src/daily/dailies-pinned.json`) **before** touching `def.ts`, then assert equality.
  - `params.test.ts`: the bounds above, `count` lowered to fit, speeds reset when min > max.
  - `rooms/settings.test.ts`: a room settings object with drill `switchtrack` is refused/repaired to the default.
- [ ] **Step 2: Run** `npx vitest run src/sim --maxWorkers=1` then `src/daily`, `src/rooms`. Expected: FAIL on the new tests only (the pinned dailies pass before the change).
- [ ] **Step 3: Implement.**
  - The drills: `switchtrack` keeps `held` from `onDown`/`onUp`; each tick it steps the line, and if held, tests the aim ray against targets in list order (`rayHitsSphere`, first hit only). `liveOnTarget()` = damaging this tick. `liveHits = liveShots = kills`; `result` per the Global Constraints, with `hits = shots = kills`. `switchflick` follows gridshot's hit/miss and `scoreAfter`.
  - Register both in `Run`'s `DRILLS` and analyze's `FACTORIES`. Pin `src/daily/def.ts`'s shuffle and its `5`-day block, `ARCADE_DRILLS` (both wins), `SettingsPicker` and `rooms/settings.ts` to `CLASSIC_DRILLS`.
  - Fill the `Record<DrillId, …>` sites `tsc` lists.
- [ ] **Step 4: Run** `npx tsc --noEmit`, then vitest for `src/sim`, `src/daily`, `src/rooms`, `src/stats`. Expected: tsc clean; all pass.
- [ ] **Step 5: Commit** by path: `feat(sim): switch tracking and switch flicking drills, the release event`

### Task 3: Recording, verification and analysis

**Files:**
- Modify: `src/account/wire.ts`, `src/account/verify.ts`, `src/account/plausibility.ts`, `src/account/testing.ts`, `src/stats/analyze.ts`
- Test: `src/account/wire.test.ts`, `src/account/verify.test.ts`, `src/account/plausibility.test.ts`, `src/stats/analyze.test.ts`

**Interfaces:**
- Consumes: `EV_UP`, the drills (Task 2).
- Produces:
  - `WIRE_MAGIC_HOLD = 'AVL3'`.
  - `encodeLog` writes AVL3 exactly when `cfg.drill === 'switchtrack'` (and no arcade), allowing kinds 0, 1, 5. `decodeLog` accepts AVL3 only for a `switchtrack` cfg, and rejects kind 5 anywhere else.
  - `scriptedSwitchTrackRun(seed, …)` in `src/account/testing.ts` (holds and releases, for tests and e2e).
  - In `analyzeRun`:
    - `switchtrack`: kills at their tick times, no `ClickStat`s, misses 0;
    - `switchflick`: as gridshot.
  - In `inputStats`, `switchtrack` kill times are `[]`, as tracking's are.

- [ ] **Step 1: Write the failing tests.**
  - `wire.test.ts` (Review Focus 4):
    - `AVL3 round-trips a switchtrack log with ups`;
    - `a switchtrack log is never AVL1`;
    - `AVL3 with a gridshot cfg is refused`;
    - `kind 5 in an AVL1 or AVL2 log is refused`;
    - `existing AVL1 and AVL2 fixtures decode byte-identical` (use the logs already pinned in `wire.test.ts` and `src/sim/clusters-pinned.test.ts`).
  - `verify.test.ts`: `a scripted switchtrack run verifies with its score`; `an EV_UP in a gridshot log is refused`.
  - `analyze.test.ts`: `switchtrack has kills and no clicks`; `analyzeRun(log).result` deep-equals `replay(log)` for both drills.
  - `plausibility.test.ts`: `switchtrack has no reaction check`; `switchflick reaction check as gridshot`.
- [ ] **Step 2: Run** `npx vitest run src/account --maxWorkers=1`, then `src/stats`. Expected: FAIL on the new tests only.
- [ ] **Step 3: Implement** per the Interfaces.
- [ ] **Step 4: Run** the same, plus `npx tsc --noEmit`. Expected: all pass, tsc clean.
- [ ] **Step 5: Commit** by path: `feat(account): AVL3 logs with releases; verify and analyse the switching drills`

### Task 4: Playing them: input, session, HUD, health, sounds

**Files:**
- Modify:
  - `src/input/types.ts`, `src/input/pointerLock.ts`, `src/input/fake.ts`
  - `src/game/session.ts`, `src/game/setup.ts`
  - `src/render/arena.ts`, `src/app/components/Hud.tsx`
  - `src/app/play/[drill]/PlayClient.tsx` (if the pause panel needs to signal)
- Test: `src/input/pointerLock.test.ts`, `src/input/fake.test.ts`, `src/game/session.test.ts`, `src/game/setup.test.ts`, `src/render/*.test.ts` as touched

**Interfaces:**
- Consumes: `Run.up`, `DrillLogic.liveHealth`, `liveOnTarget`, `EV_UP` (Task 2), `LogWriter.up`.
- Produces:
  - `InputSink.up(ts: number): void`, fired by `pointerup` (button 0, mouse, while the lock is held).
  - `Session.release(ts?: number)`: logs and applies an up now if held. Called on lock loss (the existing lost callback), window `blur`, `visibilitychange` hidden, and the pause panel opening.
  - `Arena.setHealth(health: ((index: number) => number) | null)`: each target's colour mixes from the target colour at 1 to 35% of it at 0. A health change rewrites the instance colours even when positions are unchanged.

- [ ] **Step 1: Write the failing tests** in `session.test.ts` (Review Focus 1, one test each):
  - `pointerup logs EV_UP on switchtrack`;
  - `lock loss while held logs EV_UP at the loss time and damage stops`;
  - `blur while held …`;
  - `hidden tab while held …`;
  - `pause while held …`;
  - `a release when not held logs nothing`;
  - `gridshot logs no EV_UP from pointerup` (logs stay byte-identical);
  - `a switchtrack kill on a tick plays the hit sound and pops the target`;
  - `tracking ticks play while damaging`;
  - `the HUD shows kills and accuracy`;
  - `switchflick's HUD matches gridshot's`.

  In `setup.test.ts`: `formatScore('switchtrack', 12) === '12'`; unit `kills`; `switchflick` as gridshot.
- [ ] **Step 2: Run** `npx vitest run src/game --maxWorkers=1`, then `src/input`. Expected: FAIL on the new tests only.
- [ ] **Step 3: Implement.** Kills happen on ticks: the frame loop compares `liveHits()` before and after advancing, as the session does for clicks, and fires `hit` and `arena.pop` for the killed target. The health display goes through `setHealth(i => drill.liveHealth(i))`, only for `switchtrack`.
- [ ] **Step 4: Run** the same, plus `npx tsc --noEmit`. Expected: pass, clean.
- [ ] **Step 5: Commit** by path: `feat(play): hold to damage, releases on lock loss, health on targets`

### Task 5: Around the app

**Files:**
- Create: `src/app/home/skills.ts`, `src/app/home/skills.test.ts`
- Modify:
  - `src/app/page.tsx` (grouped cards), `src/app/copy.ts`
  - `src/app/play/result/RunDetail.tsx`, `src/app/play/result/geometry.ts`, `src/app/play/result/stats.ts`, `src/app/play/result/share.ts`
  - `src/app/history/logic.ts`, `src/app/history/page.tsx`
  - `src/app/u/parts/*`, `src/app/leaderboards/logic.ts`, `src/app/run/[user]/[id]/og.ts`
  - `src/app/custom/logic.ts`, `src/app/custom/components/StepCard.tsx`
  - `src/preset/rating.ts`, `src/preset/repair.ts`
  - `src/app/play/funbox.ts`, `src/app/funbox/FunboxClient.tsx`
  - `src/app/dev/still/scene.ts`, `src/app/dev/clip/scene.ts`, `src/app/home/stills.ts`, `src/app/home/clips.ts`, plus the generated still and clip files
- Test: the matching `*.test.ts` of each

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `SKILLS: readonly { label: 'clicking' | 'tracking' | 'switching'; drills: readonly DrillId[] }[]`:
    - clicking = gridshot, flicks, precision, clusters;
    - tracking = tracking;
    - switching = switchtrack, switchflick.
  - Ratings:
    - `stepRating('switchtrack', kills, plannedMs)` = `clamp100(100 / (1 + 0.33 / (kills / s)))`;
    - `stepRating('switchflick', points, plannedMs)` = `clamp100(100 / (1 + 60 / (points / s)))`.

- [ ] **Step 1: Write the failing tests:**
  - `skills.test.ts`: `every DRILL_IDS entry is in exactly one skill`.
  - `rating.test.ts`: the two formulas at 0, at 1.3 kills/s (≈80) and at 250 points/s (≈81). Existing ratings unchanged.
  - Result `stats.test.ts` / `geometry.test.ts`:
    - switchtrack: big number kills; secondary accuracy, kills/s, kill ms, consistency; graph `kills/s`; no hit map.
    - switchflick: as gridshot.
  - `custom/logic.test.ts`: the editor offers the bounds from Task 2 and no modifiers for either drill.
  - `history/logic.test.ts` and the leaderboards, profile and og tests: the new drills' rows and labels.
- [ ] **Step 2: Run** vitest per directory: `src/app`, `src/preset`. Expected: FAIL on the new tests only.
- [ ] **Step 3: Implement.** Home renders one `.modes` grid per skill under an `h2.home-h` label. Generate stills and clips with `npm run stills` and `npm run clips` (with `next dev` on port 3100) for the two new drills only. Leave the existing media files untouched.
- [ ] **Step 4: Run** the same, plus `npx tsc --noEmit` and `npm run lint`. Expected: pass, clean.
- [ ] **Step 5: Commit** by path: `feat(app): switching on home, results, history, boards, custom and funbox`

### Task 6: Database and boards

**Files:**
- Create: `supabase/migrations/20261204000027_switching.sql`
- Modify: `src/account/boards.ts`; any `supabase/tests/*.test.ts` that counts boards or lists drills
- Test: `supabase/tests/switching.test.ts`, `src/account/boards.test.ts`

**Interfaces:**
- Consumes: `DRILL_IDS`, `BOARDS`.
- Produces:
  - `BOARDS` with 19 entries (14..19 per the Global Constraints).
  - Migration:
    - `set lock_timeout = '5s'`;
    - replace `runs`' drill check (constraint `runs_drill_check`; confirm its name) to the seven ids;
    - `create or replace function public.boards()` with 19 rows;
    - every other SQL drill list found by `grep -n "'clusters'" supabase/migrations` extended, except the `first-<drill>` badges (non-goal);
    - `reset lock_timeout`.

- [ ] **Step 1: Write the failing tests** (Review Focus 5):
  - `switching.test.ts`:
    - `a switchtrack run inserts`;
    - `boards() has 19 rows matching BOARDS in order`;
    - `an unknown drill is still refused`;
    - `grants on boards() are unchanged` (as the 000026 ACL test checks).
  - `boards.test.ts`: `BOARDS has the six new boards after clusters`.
  - A test that parses the migration's drill list and `boards()` values and equals `DRILL_IDS` / `BOARDS`.
- [ ] **Step 2: Run** `npx vitest run supabase --maxWorkers=1`. Expected: FAIL on the new tests only.
- [ ] **Step 3: Write the migration** per the Interfaces.
- [ ] **Step 4: Run** `supabase`, `src/account` and `src/server` vitest, plus tsc. Expected: pass.
- [ ] **Step 5: Commit** by path: `feat(db): switching drills and their six boards`

### Task 7: End to end

**Files:**
- Modify: `e2e/scripts.ts` (a scripted hold), `e2e/home.spec.ts`, `e2e/play.spec.ts`, `e2e/boards.spec.ts`, `e2e/custom.spec.ts`, `e2e/history-seed.ts`, plus any spec that enumerates drills

- [ ] **Step 1: Write the failing specs:**
  - `home groups drills under clicking, tracking, switching`;
  - `switch tracking: a scripted hold kills targets; the result shows kills and accuracy`;
  - `switch flicking: scripted clicks score like gridshot`;
  - `boards page lists both new drills at 15/30/60`;
  - `the custom editor edits count and killMs`.
- [ ] **Step 2: Run** them with `npx playwright test e2e/home.spec.ts e2e/play.spec.ts e2e/boards.spec.ts e2e/custom.spec.ts --workers=1`. Expected: FAIL on the new specs.
- [ ] **Step 3: Make them pass.** Fix the app, not the specs, unless a spec is wrong.
- [ ] **Step 4: Run** the full Playwright suite (`--workers=1`) once. Expected: no failures beyond known flakes, each re-run alone and passing.
- [ ] **Step 5: Commit** by path: `test(e2e): switching drills`

## Go-live (owner's go needed; not part of execution)

1. Apply 000027 live (same method as 000026: the batch file with the `schema_migrations` insert, its sha256 checked in the editor). Then push to main. Verify `boards()` has 19 rows, and that `npm run live` passes.

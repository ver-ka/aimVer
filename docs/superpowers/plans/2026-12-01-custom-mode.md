# aimver Custom Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Players build, save, share and play their own playlists of drills (presets), each step with its own duration, parameters and modifiers, scored per step plus a combined total.

**Architecture:** Modifiers and tightened bounds go into the pure simulation (`src/sim`), carried in the run config so runs stay exactly replayable. A new pure module (`src/preset`) owns preset data: repair, hashing, share codes, ratings, built-ins. Storage (`src/store`) keeps presets in localStorage and playlist results in IndexedDB. A playlist runner (`src/game`) sequences ordinary sessions with a countdown between them. The app gains a `custom` list, an editor and a playlist play page.

**Tech Stack:** As project 1: Next.js (App Router), React, TypeScript strict, three.js, Vitest, Playwright (Chromium, headless), npm.

**Spec:** `docs/superpowers/specs/2026-11-30-custom-mode-design.md`. It builds on `docs/superpowers/specs/2026-11-30-arena-and-drills-design.md` (with Addendum 1). Read both before any task.

## Global Constraints

- Everything in project 1's Global Constraints still binds: One Dark Pro tokens only; interface copy is labels and numbers only (no explanatory sentences, helper text or tooltips); crisp rendering; static crosshair; the game loop outside React; nothing allocated per frame or per input event; exact replay from a recorded log; raw input; hipfire only.
- Four drills: `gridshot`, `flicks`, `precision`, `tracking`. Modifiers apply to the three clicking drills only.
- With every modifier off, a run must draw exactly the random numbers it draws today and replay identically. `RULES_VERSION` stays 3. Modifier randomness comes from its own seeded stream.
- A preset from anywhere (storage, a pasted code) is untrusted: it is repaired to the bounds deterministically, never rejected for a bad value, and can never produce a target that is off screen at the reference view, inside the floor, behind the wall, overlapping in a grid, or under the crosshair in flicks.
- Reference view for "on screen": 103 degrees horizontal at 16:9. Target centres stay within 40 degrees of yaw and 28 degrees of pitch from centre, less the target's angular radius.
- Limits: 1 to 12 steps per preset; 5 to 120 seconds per step; at most 10 minutes per preset; names 1 to 32 characters; at most 50 saved presets.
- An expired target is a miss in every respect. A step ended early is rated and weighted on its planned duration.
- No accounts, duels, rooms, public preset browser, player-movement modifier, or new drill types.
- Browser tests run headless only, one run at a time (the development machine has 8 GB of memory). `npm run e2e` starts its own server on port 3100. Never touch anything on port 3000.
- Work on branch `overhaul`. Commit after each task. Do not push. No attribution lines in commits.
- `npm test`, `npm run typecheck` and `npm run lint` pass at the end of every task.

## Review Focus

1. **A hostile or damaged share code** (truncated, oversized, wrong version, non-JSON, deeply nested, huge numbers, 10,000 steps): import never throws, never freezes the page, and yields either a valid repaired preset or nothing. Tests in Task C2 and C5.
2. **Storage full, missing or corrupt** for presets and playlist results: the list still loads (built-ins at least), play still works, a failed save never breaks the result view. Tests in Task C3.
3. **Pointer lock lost or `Esc` during a countdown or mid-playlist**: the whole playlist aborts, nothing is saved, and the player can restart or go home. Tests in Task C4.
4. **Editing a preset that has results**: the best resets for the changed preset, old results stay in history, renaming does not reset. Tests in Tasks C2 and C5.
5. **Modifier combinations at the extremes of the bounds** (shortest lifetime with smallest end size, fastest movement with the largest targets, sudden death with lifetime): targets stay visible and reachable, nothing hangs, replay is exact. Tests in Task C1.

## File Structure

```
src/sim/            types.ts, params.ts, run.ts (+ modifiers.ts, behaviours shared by the click drills), drills/*
src/preset/         types.ts  repair.ts  hash.ts  code.ts  rating.ts  builtin.ts  playlist.ts  index.ts
src/store/          presets.ts (localStorage)  playlists.ts (IndexedDB)  history.ts (small change)
src/game/           playlist.ts (runner)  session.ts (small change)  setup.ts (small additions)
src/app/custom/     page.tsx (list)  [id]/page.tsx (editor)  components/*  logic.ts
src/app/play/custom/[id]/   page.tsx  CustomPlayClient.tsx
src/app/components/ Navbar.tsx (custom link), Hud.tsx (step position)
e2e/custom.spec.ts
```

## Task order

C1, C2, C3, C4, C5, in that order. Each task's review may overlap the next task's implementation.

---

### Task C1: Modifiers and tightened bounds in the simulation

**Files:**
- Create: `src/sim/modifiers.ts`, `src/sim/modifiers.test.ts`
- Modify: `src/sim/types.ts`, `src/sim/params.ts`, `src/sim/run.ts`, `src/sim/log.ts`, `src/sim/index.ts`, `src/sim/drills/gridshot.ts`, `flicks.ts`, `precision.ts`, `tracking.ts` and their tests

**Interfaces (produced):**

```ts
// types.ts
export interface Modifiers {
  lifetimeMs: number | null;      // null = off; 300..5000
  shrinkTo: number | null;        // null = off; end size as a fraction of full size, 0.2..0.9
  moveDegPerSec: number | null;   // null = off; 1..60
  suddenDeath: boolean;
}
export const NO_MODIFIERS: Modifiers;   // all off
export interface RunConfig { /* existing fields */ modifiers?: Partial<Modifiers> }
export interface RunResult { /* existing fields */ endedAtMs: number }   // equals durationMs unless the run ended early
export interface DrillLogic { /* existing methods */ over(): boolean }   // true once the drill has ended itself early

// params.ts
export const MODIFIER_BOUNDS: { lifetimeMs: ParamBound; shrinkTo: ParamBound; moveDegPerSec: ParamBound };
export const DEFAULT_SHRINK_LIFETIME_MS = 1500;
export const MOVE_RANGE_DEG = 3;          // a moving target slides within this many degrees of yaw either side of its spawn
export const MIN_TARGET_RADIUS = 0.05;
export const VIEW_YAW_DEG = 40;
export const VIEW_PITCH_DEG = 28;
export function resolveModifiers(drill: DrillId, partial?: Partial<Modifiers>): Modifiers;
```

Rules:
- `resolveModifiers`: for `tracking` always returns `NO_MODIFIERS`. Each field that is non-finite, the wrong type or out of bounds is turned off (not clamped), except that values are otherwise used as given. `shrinkTo` set with `lifetimeMs` off sets `lifetimeMs` to `DEFAULT_SHRINK_LIFETIME_MS`. `suddenDeath` is true only for the literal `true`.
- `Run` resolves modifiers once (`resolveModifiers(cfg.drill, cfg.modifiers)`), passes them to the drill, and `LogWriter` copies `cfg.modifiers` as it copies `cfg.params`.
- **Modifier random stream:** any random draw a modifier needs comes from a second generator seeded from `cfg.seed` (for example `mulberry32((cfg.seed ^ 0x9e3779b9) >>> 0)`), never from the drill's generator. With all modifiers off, no draw is taken from either stream that is not taken today.
- **Lifetime:** every live target has an age in ticks. A target whose age reaches its lifetime expires on that tick: `shots + 1`, the miss penalty of the drill (gridshot and precision `-50` floored at 0), and it is replaced exactly as if it had been hit, without counting a hit. In flicks an expiry advances the sequence (centre to outer, outer to centre) and records no trial. The targets present at the start of the run begin with ages spread evenly across one lifetime (target `i` of `n` starts at age `floor(i * lifetimeTicks / n)`), so they do not all expire together. Targets spawned later start at age 0.
- **Shrink:** a live target's radius is `fullRadius * (1 - (1 - shrinkTo) * age / lifetime)`, floored at `MIN_TARGET_RADIUS`. `targets()` reports the current radius, and a click is judged against the radius and position at the click's tick.
- **Move:** a live target's yaw is `spawnYaw + offset`, where `offset` moves at `moveDegPerSec`, starts at 0 in a direction drawn from the modifier stream at spawn, and reverses at `±MOVE_RANGE_DEG`. Position updates once per tick. The spawn rules place the spawn point so the whole range is on screen and, in gridshot and precision, so two moving targets cannot overlap (treat a moving target as occupying its full range when separating; in gridshot, moving is only applied when `spacingX >= 2 * radius + 2 * (the range's width at the target's distance)`, otherwise the range is reduced deterministically to what fits, possibly to zero).
- **Flicks with moving targets:** the Fitts trial's distance and error are measured against the target's position at the tick of the hit. The no-flick rule (no trial when the distance is at or below the target's angular radius) uses the same position.
- **Sudden death:** the first miss (a missed click or an expiry) ends the run on that tick: `over()` becomes true, `Run.finished` becomes true, later events are ignored, and `result().endedAtMs` is that tick's time. The penalty of that miss is still applied. Without sudden death `endedAtMs === durationMs`.
- **Tightened bounds (global, in `PARAM_BOUNDS` and `resolveParams`):** flicks `maxDeg` max 40 and `maxPitchDeg` max 28; precision `spreadYawDeg` max 35 and `spreadPitchDeg` max 25; tracking `rangeYawDeg` max 40; gridshot: if the grid's half-width angle exceeds `VIEW_YAW_DEG` or its half-height angle exceeds `VIEW_PITCH_DEG` (measured at the outer targets' centres plus their angular radius), reduce `spacingX` / `spacingY` to the largest value that fits; and if `spacingX` or `spacingY` is below `2.2 * radius`, raise it to that; if those two rules conflict, fall back to the defaults for cols, rows, spacingX, spacingY and radius together. In every drill a target centre's yaw and pitch (including a moving target's range) stay within `VIEW_YAW_DEG` / `VIEW_PITCH_DEG` less its angular radius. The default parameters already satisfy all of this; assert that in a test.

- [ ] **Step 1: Write failing tests** for: `resolveModifiers` (each field off by default, out-of-bounds or wrong type turns that field off, shrink implies a lifetime, tracking always none); with all modifiers off, every drill's `result()` and target sequence for several seeds and scripted inputs equals a fixture captured from the current code before your change (capture literal expectations first, as the throughput tests do); lifetime expiry timing, staggered start ages, the miss accounting per drill, and flicks advancing with no trial; shrink radius at ages 0, half and full lifetime and the `MIN_TARGET_RADIUS` floor; a click that would hit the full-size target but misses the shrunk one is a miss; move offset stays within `±MOVE_RANGE_DEG`, reverses at the edge, and a click is judged against the moved position; flicks trial distance measured at the hit tick with moving targets; sudden death ending on a missed click and on an expiry, `endedAtMs`, later events ignored, `finished` true; replay deep-equals the live result for every drill with each modifier alone and with all four together, at default and extreme bounds; the tightened bounds and gridshot repair rules, with every placed target (including moving ranges) inside the view limits, above the floor and in front of the wall over many seeds at the extremes; default parameters unchanged by the new rules; a mutated `modifiers` object after `LogWriter` construction does not change the replay; `liveScore()` never changes a result.
- [ ] **Step 2:** Run `npm test -- src/sim`. Expected: new tests FAIL.
- [ ] **Step 3:** Implement. Put the shared age / shrink / move bookkeeping in `src/sim/modifiers.ts` (pre-sized typed arrays per drill, no allocation in `onDown`, `onTick`, `targets()`, `liveScore()`), used by the three click drills. Tracking's `over()` returns false.
- [ ] **Step 4:** Run `npm test && npm run typecheck && npm run lint`. Outside `src/sim/`, make only the mechanical edits needed for these to pass (for example adding `endedAtMs` where a `RunResult` is constructed in a test, or `over()` to a test drill) and list them in the report.
- [ ] **Step 5:** Commit: `feat(sim): modifiers (lifetime, shrink, move, sudden death) and view-safe bounds`. Include `docs/superpowers/specs/2026-11-30-custom-mode-design.md` and `docs/superpowers/plans/2026-12-01-custom-mode.md` in the commit.

---

### Task C2: Preset data (pure)

**Files:**
- Create: `src/preset/types.ts`, `repair.ts`, `hash.ts`, `code.ts`, `rating.ts`, `builtin.ts`, `playlist.ts`, `index.ts` and a test beside each

**Interfaces:**
- Consumes: `DrillId`, `DRILL_IDS`, `RULES_VERSION`, `RunConfig`, `Modifiers`, `DrillParamsOf`, `resolveParams`, `resolveModifiers` from `src/sim`.
- Produces:

```ts
// types.ts
export interface Step { drill: DrillId; durationMs: number; params: DrillParamsOf[DrillId]; modifiers: Modifiers }
export interface Preset { id: string; name: string; steps: Step[]; createdAt: string; updatedAt: string; builtin?: true }
export const STEP_MIN_MS = 5000; export const STEP_MAX_MS = 120000; export const PRESET_MAX_MS = 600000;
export const MAX_STEPS = 12; export const NAME_MAX = 32; export const MAX_PRESETS = 50;

// repair.ts
export function repairStep(input: unknown): Step;                       // never throws
export function repairName(input: unknown): string;                     // trimmed, 1..NAME_MAX, falls back to 'preset'
export function repairPreset(input: unknown, id: string, now: string): Preset | null;  // null only when there is no usable step at all
export function defaultStep(drill: DrillId): Step;                      // 30 s, default params, no modifiers

// hash.ts
export function presetHash(p: Pick<Preset, 'steps'>): string;           // hex; covers RULES_VERSION and every step field; not the name, id or dates

// code.ts
export const CODE_MAX_LENGTH = 16384;
export function encodePreset(p: Preset): string;                        // text safe to paste anywhere; starts with 'aimver1.'
export function decodePreset(code: string, id: string, now: string): Preset | null;  // never throws

// rating.ts
export const RATING_VERSION = 1;
export function stepRating(drill: DrillId, score: number, plannedMs: number): number;   // 0..100
export function playlistTotal(steps: readonly { rating: number; plannedMs: number }[]): number;  // duration-weighted mean, 0..100

// playlist.ts
export function stepSeed(playlistSeed: number, index: number): number;  // uint32, different for each index
export function stepConfig(p: Preset, index: number, playlistSeed: number, degPerCount: number): RunConfig;

// builtin.ts
export const BUILTIN_PRESETS: readonly Preset[];                        // ids 'builtin-warmup', 'builtin-precision', 'builtin-reflex'
```

Rules:
- `repairStep`: unknown drill becomes `gridshot`; `durationMs` is rounded to a whole second and clamped to `STEP_MIN_MS..STEP_MAX_MS` (non-finite becomes 30000); `params` is `resolveParams(drill, input.params)`; `modifiers` is `resolveModifiers(drill, input.modifiers)`. The result is always fully resolved (every field present).
- `repairPreset`: `steps` must be an array; at most the first `MAX_STEPS` are used, each through `repairStep`; steps are then dropped from the end until the total is at most `PRESET_MAX_MS`; zero steps left returns `null`. `name` through `repairName`. Dates that are not valid ISO strings become `now`. `builtin` is never taken from input.
- `presetHash`: canonical JSON (fixed key order, numbers as written by `JSON.stringify`) of `{ rules: RULES_VERSION, steps }`, hashed with a deterministic non-cryptographic 53-bit string hash, returned as lowercase hex. Equal step lists give equal hashes; any change to a step field changes it.
- Share code: `'aimver1.'` followed by base64url of UTF-8 JSON `{ v: 1, rules, name, steps }`. `decodePreset` rejects (returns `null`) anything longer than `CODE_MAX_LENGTH`, without the prefix, not valid base64url, not JSON, or not an object, and otherwise runs `repairPreset` (so values are repaired, not rejected). It must not use `eval`, and must be safe on pathological input (very long strings are rejected by length before decoding).
- Ratings: tracking `rating = clamp(score, 0, 100)`. Gridshot and precision: `rate = score / (plannedMs / 1000)`, `rating = 100 * rate / (rate + 250)`. Flicks: `rating = 100 * score / (score + 4)`. Negative or non-finite scores rate 0.
- `playlistTotal`: sum of `rating * plannedMs` divided by the sum of `plannedMs`; 0 for an empty list.
- `stepSeed`: a deterministic integer mix of the playlist seed and index returning a uint32; `stepConfig` returns `{ drill, seed: stepSeed(...), durationMs, degPerCount, params, modifiers }` with copies of the step's params and modifiers.
- Built-ins (defined as overrides and resolved through `repairStep` at module load): `warmup` = gridshot 30 s, flicks 30 s, tracking 30 s, all defaults; `precision` = precision 45 s, flicks 45 s with `radius: 0.25`; `reflex` = gridshot 30 s with `lifetimeMs: 900`, flicks 30 s with `shrinkTo: 0.4` (which implies the default shrink lifetime). Each has `builtin: true` and fixed dates.

- [ ] **Step 1: Write failing tests**: `repairStep`/`repairPreset` with `null`, numbers, strings, arrays, missing fields, 10,000 steps, a 20-minute preset, out-of-range and non-finite values, and a fully valid preset passing through unchanged (deep-equal); `repairName` cases; hash stable across key order and unaffected by name/id/dates, changed by any step field, and changed by a different `RULES_VERSION` (stub the constant); `decodePreset(encodePreset(p))` deep-equals `p` apart from id and dates for the three built-ins and a 12-step preset; decode of empty, truncated, over-length, wrong-prefix, non-base64, non-JSON and non-object input returns `null` without throwing; a code whose values are out of bounds decodes to a repaired preset; rating anchors (`stepRating('gridshot', 250 * 30, 30000) === 50`, `stepRating('flicks', 4, 30000) === 50`, tracking passes through and clamps), monotonic in score, 0 for bad input; `playlistTotal` weighting with unequal durations; `stepSeed` deterministic, differs across indices 0..11 and across seeds, always a uint32; `stepConfig` returns copies; every built-in equals its own `repairPreset` (already valid) and has total duration within the limit.
- [ ] **Step 2:** Run `npm test -- src/preset`. Expected: FAIL.
- [ ] **Step 3:** Implement. Pure TypeScript: no DOM, no Node-only APIs (use a small hand-written base64url encoder/decoder over `TextEncoder`/`TextDecoder`, which exist in browsers and Node).
- [ ] **Step 4:** Run `npm test -- src/preset && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(preset): preset repair, hash, share codes, ratings and built-ins`.

---

### Task C3: Preset and playlist storage

**Files:**
- Create: `src/store/presets.ts`, `src/store/presets.test.ts`, `src/store/playlists.ts`, `src/store/playlists.test.ts`
- Modify: `src/store/history.ts` (and its test), `src/store/index.ts`

**Interfaces:**
- Consumes: Task C2; the existing `RunSummary`, `saveRun`, database helpers in `src/store/history.ts`.
- Produces:

```ts
// presets.ts  (localStorage key 'aimver.presets.v1')
export function loadPresets(): Preset[];                      // user presets only, each repaired; [] on any failure
export function savePresets(list: readonly Preset[]): boolean; // false if storage refused; keeps at most MAX_PRESETS (newest updatedAt first)
export function allPresets(): Preset[];                       // BUILTIN_PRESETS followed by loadPresets()
export function findPreset(id: string): Preset | null;

// playlists.ts
export interface PlaylistStepResult { runId: string; drill: DrillId; plannedMs: number; endedAtMs: number; score: number; hits: number; shots: number; accuracy: number }
export interface PlaylistResult {
  id: string; at: string; rules: number; presetId: string; presetHash: string; presetName: string; preset: Preset;
  seed: number; steps: PlaylistStepResult[];
  mouseId: string; mouseName: string; dpi: number; cm360: number; gameId: string | null; raw: boolean;
}
export function savePlaylist(result: PlaylistResult, runs: readonly { summary: RunSummary; log: RunLog }[]): Promise<boolean>;  // never rejects
export function listPlaylists(): Promise<PlaylistResult[]>;   // newest first; [] on failure
export function bestPlaylistTotal(presetHash: string): Promise<number | null>;   // computed from raw scores with the current rating functions; only results whose rules === RULES_VERSION

// history.ts
export interface RunSummary { /* existing fields */ playlistId?: string }
// bestScore(drill, durationMs) ignores summaries that have a playlistId
```

Rules:
- The IndexedDB database gains a `playlists` store: bump the database version and add the store in the upgrade handler without touching existing stores or data. Opening keeps the existing timeout and failure behaviour.
- `savePlaylist` writes the playlist result and every step's run summary and log in one transaction; any failure aborts it and resolves `false` leaving nothing behind. Step logs count toward the existing log pruning.
- Every function keeps the existing storage contract: nothing touches `localStorage` or `indexedDB` at import time; reads resolve to the empty fallback on failure; writes resolve `false`; nothing rejects or throws.
- A stored preset whose id collides with a built-in id is dropped on load.

- [ ] **Step 1: Write failing tests** (fake-indexeddb, stubbed localStorage as the existing store tests do): presets round trip; corrupt JSON, a non-array, and entries that repair to `null` are dropped; more than `MAX_PRESETS` keeps the newest 50; `setItem` throwing returns `false`; `localStorage` undefined returns `[]` and `allPresets()` still returns the built-ins; a stored preset with a built-in id is dropped; `savePlaylist` then `listPlaylists` returns it with its steps; `bestPlaylistTotal` returns the highest total for that hash only, ignores other rules versions, and `null` when none; a forced mid-transaction failure leaves no playlist and no step runs; `indexedDB` undefined resolves the fallbacks; upgrading a version-1 database that already holds runs and logs keeps them readable; `bestScore` ignores step runs saved through a playlist; the open timeout still applies.
- [ ] **Step 2:** Run `npm test -- src/store`. Expected: new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test -- src/store && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(store): presets and playlist results`.

---

### Task C4: Playlist runner and play page

**Files:**
- Create: `src/game/playlist.ts`, `src/game/playlist.test.ts`, `src/app/play/custom/[id]/page.tsx`, `src/app/play/custom/[id]/CustomPlayClient.tsx`
- Modify: `src/game/session.ts` (and test), `src/game/setup.ts` (and test), `src/app/components/Hud.tsx`, `e2e/` (new `e2e/custom-play.spec.ts`)

**Interfaces:**
- Consumes: Tasks C1 to C3; `startSession`, `SessionDeps`, `SessionEnd` from `src/game/session.ts`.
- Produces:

```ts
// playlist.ts
export const COUNTDOWN_MS = 3000;
export type PlaylistEnd =
  | { kind: 'finished'; steps: { result: RunResult; log: RunLog; cfg: RunConfig }[]; raw: boolean }
  | { kind: 'aborted' };
export interface PlaylistHooks {
  onStepStart(index: number, total: number, drill: DrillId): void;       // HUD: step position
  onCountdown(index: number, total: number, drill: DrillId, secondsLeft: number): void;  // called when the whole second changes: 3, 2, 1
}
export function startPlaylist(preset: Preset, playlistSeed: number, degPerCount: number, raw: boolean, deps: SessionDeps, hooks: PlaylistHooks, onEnd: (e: PlaylistEnd) => void): { abort(): void };
```

Behaviour:
- The pointer is locked once for the whole playlist. Steps run in order, each as one ordinary session built from `stepConfig(preset, i, playlistSeed, degPerCount)`.
- A session must end as soon as its run reports `finished`, including an early finish from sudden death that happens inside an input handler (end it on the next frame at the latest; nothing after the ending event may be logged or applied).
- Between steps: a `COUNTDOWN_MS` countdown. Input during the countdown is not delivered to any run and not logged; each step starts with the aim at centre (a new `Run`), and the renderer shows the centre view during the countdown. No countdown before the first step or after the last.
- Lock lost or the page hidden at any time, including during a countdown: stop everything and `onEnd({ kind: 'aborted' })`. Nothing is saved.
- When the last step ends: release the lock and `onEnd({ kind: 'finished', ... })`.
- The session's pre-sized log, allocation-free loop, hit pop and hit sound behave exactly as in a single drill.

Play page (`/play/custom/<presetId>`):
- Loads the preset with `findPreset`; unknown id shows `not found`.
- Start overlay: the preset name, `click to start`, the best total for this preset's hash, `home`. Same readiness rule as the single-drill page (no interactive prompt until the engine is ready).
- HUD during a step: the step's usual numbers plus the step position as `2 / 5`. During a countdown: the next drill's name and the seconds left as a number.
- Result view: one row per step (drill, score with its unit, rating to one decimal) and the total to one decimal, the best total for this exact preset (`new best` when beaten and saved), `restart`, `home`. A failed save still shows the result without `new best`.
- Saving: on finish, build one `RunSummary` per step (with `playlistId`) and a `PlaylistResult` with the preset's hash and a copy of the preset, and call `savePlaylist`. Read the previous best before saving.
- Keys: same as the single-drill page (`Esc` rules including the 300 ms guard, `R`/`Tab` restart from overlay or result, `F` fullscreen, backquote debug overlay).
- Development-only test mode as on the single-drill page: `?e2e=1` uses the fake input exposed on `window`, with `seed` and, to keep tests fast, `ms` overriding every step's duration and `cd` overriding the countdown length.

- [ ] **Step 1: Write failing unit tests** in `playlist.test.ts` and `session.test.ts` (fake input, stub arena, manual clock and frames): a three-step preset runs its steps in order with the right drills and seeds; each step's `replay(log)` deep-equals its result; input sent during a countdown reaches no run and appears in no log; each step starts at aim (0, 0); `onCountdown` fires with 3, 2, 1 and `onStepStart` with the right positions; losing the lock mid-step and mid-countdown both give `aborted` with no further callbacks; `abort()` stops a countdown; the lock is released once, at the end; a sudden-death step that ends early is followed by the countdown and the next step, and its result has `endedAtMs` below its planned duration; a session whose run finishes inside an input handler ends without logging or applying later events.
- [ ] **Step 2:** Run `npm test -- src/game`. Expected: FAIL.
- [ ] **Step 3:** Implement the runner and the session change. Run the tests. Expected: PASS.
- [ ] **Step 4:** Build the play page and HUD additions.
- [ ] **Step 5: Write `e2e/custom-play.spec.ts`** (headless, fake input, short `ms` and `cd`): the built-in `warmup` preset plays through three steps to a result view listing three rows and a total; reloading shows that total as the best; `Esc` during a countdown returns to the overlay and nothing is saved; a second `Esc` goes home; an unknown preset id shows `not found`; a failed save still shows the result without `new best`.
- [ ] **Step 6:** Run `npm test && npm run typecheck && npm run lint`, then `npm run e2e` once. Expected: PASS.
- [ ] **Step 7:** Commit: `feat: playlist runner and custom play page`.

---

### Task C5: Custom list, editor and sharing

**Files:**
- Create: `src/app/custom/page.tsx`, `src/app/custom/[id]/page.tsx`, `src/app/custom/logic.ts`, `src/app/custom/logic.test.ts`, `src/app/custom/components/*`, `e2e/custom.spec.ts`
- Modify: `src/app/components/Navbar.tsx`, `src/app/ui.css`

**Interfaces:**
- Consumes: Tasks C2 to C4; the settings page's `NumberField` and bounds pattern.
- Produces (`logic.ts`, pure, immutable: every function returns a new preset or list and never mutates its argument):

```ts
export function newPreset(id: string, now: string): Preset;                         // name 'preset', one default gridshot step
export function duplicatePreset(p: Preset, id: string, now: string): Preset;        // name '<name> copy' (trimmed to NAME_MAX), no builtin flag
export function renamePreset(p: Preset, name: string, now: string): Preset;
export function addStep(p: Preset, drill: DrillId, now: string): Preset;            // refused (same object) at MAX_STEPS or if it would exceed PRESET_MAX_MS
export function removeStep(p: Preset, index: number, now: string): Preset;          // refused when it is the last step
export function moveStep(p: Preset, index: number, dir: -1 | 1, now: string): Preset;
export function setStepDrill(p: Preset, index: number, drill: DrillId, now: string): Preset;   // resets that step's params and modifiers to the new drill's defaults
export function setStepDuration(p: Preset, index: number, seconds: number, now: string): Preset; // refused if out of range or the preset would exceed PRESET_MAX_MS
export function setStepParam(p: Preset, index: number, key: string, value: number, now: string): Preset;   // goes through repairStep, so the stored step is always valid
export function resetStepParam(p: Preset, index: number, key: string, now: string): Preset;
export function setStepModifier(p: Preset, index: number, patch: Partial<Modifiers>, now: string): Preset; // through repairStep
export function totalMs(p: Preset): number;
export function upsertPreset(list: readonly Preset[], p: Preset): Preset[];
export function deletePreset(list: readonly Preset[], id: string): Preset[];
```

Screens (One Dark Pro, labels and numbers only):
- **Navbar**: add `custom` between `home` and `settings`.
- **List** (`/custom`): built-ins first, then the player's presets. Each row: name, step count, total duration as `m:ss`, best total (a dash when none), and `play`, `edit`, `duplicate`, `copy code`, `delete`. Built-ins have no `edit` or `delete`. `delete` asks once with an inline `delete?` / `yes` / `no` (no browser dialog). Above the list: `new` and `paste code` (a text field plus `import`). An imported or duplicated preset opens in the editor. A code that does not decode leaves the field marked invalid (a red outline) with no message text.
- **Editor** (`/custom/<id>`): the name field; the step list. Each step: its position, drill select, duration in seconds, `up`, `down`, `remove`, then one numeric field per parameter of that drill (labelled with the parameter's name in plain lowercase words, for example `radius`, `distance`, `live targets`, `speed`), each with `reset`, then the modifier controls for clicking drills: `lifetime` (toggle + ms), `shrink` (toggle + end size %), `moving` (toggle + speed), `sudden death` (toggle). Below the list: `add step` with a drill select, the total duration, and `play`. Every change saves immediately. Fields restore the last valid value on bad input, as on the settings page. Because edits go through `repairStep`, a value the simulation would repair is shown as repaired after the edit (for example a spacing raised to fit the radius).
- Opening the editor for a built-in id or an unknown id shows `not found`.
- `copy code` puts `encodePreset(p)` on the clipboard and briefly shows `copied` in place of the label.
- Storage is read after mount with a stable placeholder before that, as elsewhere.

- [ ] **Step 1: Write failing tests** in `logic.test.ts`: each function's normal case; every refusal case returns the same object; arguments are never mutated; `setStepDrill` resets params and modifiers; `setStepParam` with an out-of-range value stores the repaired value; `setStepModifier({ shrinkTo: 0.4 })` also sets the lifetime; `duplicatePreset` of a built-in is editable and keeps the steps; `totalMs`; `upsertPreset` replaces by id and `deletePreset` removes; editing a step changes `presetHash`, renaming does not.
- [ ] **Step 2:** Run `npm test -- src/app/custom`. Expected: FAIL.
- [ ] **Step 3:** Implement `logic.ts`. Run the tests. Expected: PASS.
- [ ] **Step 4:** Build the list, editor, sharing and the navbar link.
- [ ] **Step 5: Write `e2e/custom.spec.ts`** (headless): the list shows the three built-ins with no `edit`/`delete`; `new` creates a preset and opens the editor; add two steps, reorder them, change a parameter and a modifier, reload, and the editor shows the saved values; a parameter field given `abc`, `-1` and `1e308` restores its last valid value; `duplicate` a built-in and edit the copy; `copy code` then `paste code` on the list creates an equal preset (compare the steps shown); pasting `garbage` and an over-long string marks the field invalid and creates nothing; play a custom preset through the fake input to a result, see its best on the list, then edit a step and see the best back to a dash while renaming keeps it; `delete` with `yes` removes it; the navbar shows `custom`; no element contains explanatory sentences (assert the list and editor contain none of a short list of sentence punctuation: `.` followed by a space, `!`, `?` other than the literal `delete?`).
- [ ] **Step 6:** Run `npm test && npm run typecheck && npm run lint`, then `npm run e2e` once. Take headless screenshots of the list and the editor at 1440x900 and 390x844, open them, and describe them in the report. Do not commit screenshots.
- [ ] **Step 7:** Commit: `feat: custom presets list, editor and sharing`.

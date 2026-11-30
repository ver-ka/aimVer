# aimver Project 1: Arena and Drills Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A browser aim trainer (aimver) with a 3D arena, three drills (gridshot, flicks, tracking), per-game sens and FOV, mouse profiles, crosshair settings and local history, playable with no account on a private test link.

**Architecture:** One Next.js app at the repo root. A pure-TypeScript simulation (`src/sim`) owns targets, hit tests and scoring and is exactly replayable from a recorded input log. Input (`src/input`) and rendering (`src/render`) sit behind small interfaces; a game loop outside React (`src/game`) wires them together. Settings and history live in browser storage (`src/store`).

**Tech Stack:** Next.js (App Router, current stable), React, TypeScript (strict), three.js, Vitest, Playwright (Chromium), npm.

**Spec:** `docs/superpowers/specs/2026-11-30-arena-and-drills-design.md`. Read it before any task.

## Global Constraints

- The old code is not a reference. Do not read, port or imitate anything under the old `apps/` or `packages/`, or any old notes. Task 1 deletes them.
- Visual references (appearance only, not code to build on): `docs/superpowers/specs/reference/arena-spike-v3.html` and option A in `docs/superpowers/specs/reference/home-layout.html`.
- Product name is **aimver** (`aimver.gg`), always written in lowercase everywhere: logo, page titles, copy, docs and commit messages.
- One Dark Pro colours only, from `src/theme.ts`: bg `#282c34`, bg2 `#21252b`, bg3 `#2c313a`, line `#3e4451`, fg `#abb2bf`, dim `#5c6370`, hi `#d7dae0`, red `#e06c75`, green `#98c379`, yellow `#e5c07b`, blue `#61afef`, purple `#c678dd`, cyan `#56b6c2`, orange `#d19a66`. Monospace UI font.
- Interface copy: labels and numbers only. No explanatory paragraphs, no helper sentences, no marketing copy.
- Rendering is crisp, full resolution, anti-aliased. No vertex wobble, texture warping or pixelation.
- Targets are smooth spheres. The environment is flat-shaded low-poly.
- The crosshair never changes during play.
- Sounds are low, soft and muted. Nothing bright or high-pitched.
- No sens or FOV value ships without a source link and a unit test. An unverifiable game is left out and reported.
- Hipfire only. No ADS or scope multipliers. No stretched resolutions.
- The game loop runs outside React. Nothing is allocated per frame in the loop. Per-frame HUD numbers are written straight to the DOM.
- No backend, accounts, leaderboards, sens finder, duels or guided practice in this plan.
- Work on branch `overhaul`. Commit after each task. Do not push. Do not add Co-Authored-By or "Generated with" lines to commits.
- `npm test`, `npm run typecheck` and `npm run lint` must pass at the end of every task.

## Review Focus

1. **Pointer lock lost mid-run** (Esc, alt-tab, tab hidden): the run stops, is not saved as a completed run, and the player can restart. Test in Task 9.
2. **Browser without raw input** (Firefox, Safari): lock still works, a warning shows, the run is saved with `raw: false`. Tests in Tasks 5 and 9.
3. **Storage missing, full or corrupt** (private mode, bad JSON, quota): the app loads with defaults and a drill is still playable; a failed save never breaks the result screen. Tests in Task 4.
4. **Bad settings input** (DPI 0, empty or negative sens, non-numbers): rejected at the input, and conversion functions never return `NaN` or `Infinity`. Tests in Tasks 3 and 10.
5. **Window resize, fullscreen or display-scale change mid-run**: aspect and FOV update, the image is never stretched, aim is unaffected. Test in Task 6.

## File Structure

```
package.json, tsconfig.json, next.config.mjs, vitest.config.ts, playwright.config.ts, eslint config
src/theme.ts                 colour tokens (also mirrored as CSS variables in globals.css)
src/sim/                     pure TS, no DOM, no three.js
  rng.ts  math.ts  types.ts  run.ts  log.ts  fitts.ts
  drills/gridshot.ts  drills/flicks.ts  drills/tracking.ts
src/sens/                    games.ts (data + sources)  convert.ts
src/store/                   settings.ts (localStorage)  history.ts (IndexedDB)
src/input/                   types.ts  pointerLock.ts  fake.ts
src/render/                  arena.ts (three.js)  crosshair.ts (DOM)
src/audio/                   sfx.ts
src/game/                    session.ts (loop: input -> sim -> render -> HUD)
src/app/                     layout.tsx  globals.css  page.tsx (home)
                             play/[drill]/page.tsx  settings/page.tsx  components/*
public/sfx/                  sound files
e2e/                         Playwright tests
```

Tests sit beside the code as `*.test.ts`.

## Task order and parallelism

Task 1 first. Tasks 2, 3, 4, 5, 6, 7, 8 touch separate folders and can run in parallel once Task 1 is merged (2b and 2c need 2a). Then 9, then 10, then 11, then 12.

---

### Task 1: Fresh scaffold

**Files:**
- Delete: `apps/`, `packages/`, root `package.json`, `package-lock.json`, `tsconfig.base.json`, `node_modules/`
- Create: project config files, `src/theme.ts`, `src/app/layout.tsx`, `src/app/globals.css`, `src/app/page.tsx`, `docs/superpowers/specs/reference/arena-spike-v3.html`, `docs/superpowers/specs/reference/home-layout.html`
- Test: `src/theme.test.ts`

**Interfaces:**
- Produces: `export const theme = { bg, bg2, bg3, line, fg, dim, hi, red, green, yellow, blue, purple, cyan, orange } as const` (hex strings, values from Global Constraints). npm scripts `dev`, `build`, `test` (vitest run), `typecheck` (tsc --noEmit), `lint`, `e2e` (playwright test).

- [ ] **Step 1:** `git checkout -b overhaul`. Copy `.superpowers/brainstorm/86572-1796070880/content/arena-spike-v3.html` and `home-layout.html` into `docs/superpowers/specs/reference/`.
- [ ] **Step 2:** Delete the old files listed above. Do not open them first.
- [ ] **Step 3:** Scaffold Next.js (App Router, TypeScript strict, `src/` dir, ESLint, no Tailwind) at the repo root. Add `three`, `@types/three`, `vitest`, `@playwright/test`. Add the npm scripts above. Keep `.superpowers/` in `.gitignore`.
- [ ] **Step 4:** Write `src/theme.test.ts`: `expect(theme.bg).toBe('#282c34')`, `expect(theme.blue).toBe('#61afef')`, `expect(Object.keys(theme)).toHaveLength(14)`. Run `npm test`, expect FAIL (module missing).
- [ ] **Step 5:** Create `src/theme.ts`; mirror every token as a CSS variable (`--bg`, `--blue`, ...) in `globals.css`; set body background `--bg`, colour `--fg`, monospace font stack.
- [ ] **Step 6:** `src/app/page.tsx` renders only the word `aimver`. `layout.tsx` sets title `aimver`.
- [ ] **Step 7:** Run `npm test && npm run typecheck && npm run lint && npm run build`. Expected: all pass.
- [ ] **Step 8:** Commit: `chore: fresh scaffold for aimver overhaul`.

---

### Task 2a: Simulation core and gridshot

**Files:**
- Create: `src/sim/rng.ts`, `math.ts`, `types.ts`, `run.ts`, `log.ts`, `drills/gridshot.ts`, `index.ts`
- Test: `src/sim/rng.test.ts`, `run.test.ts`, `log.test.ts`, `drills/gridshot.test.ts`

**Interfaces (produced, used by every later task):**

```ts
// types.ts
export type DrillId = 'gridshot' | 'flicks' | 'tracking';
export interface RunConfig { drill: DrillId; seed: number; durationMs: number; degPerCount: number; }
export interface Aim { yaw: number; pitch: number }            // degrees; pitch clamped to [-89, 89]
export interface Target { id: number; x: number; y: number; z: number; r: number } // world units
export interface RunResult {
  drill: DrillId; durationMs: number; score: number;
  hits: number; shots: number; accuracy: number;                 // accuracy 0..1, 0 when shots = 0
  throughput?: number;                                           // flicks, bits/s
  onTargetPct?: number;                                          // tracking, 0..100
}
export interface DrillLogic {
  targets(): readonly Target[];
  onDown(t: number, aim: Aim): boolean;                          // true if the click hit
  onTick(t: number, aim: Aim): void;                             // called once per fixed tick
  result(durationMs: number): RunResult;
}
export const EYE = { x: 0, y: 2.6, z: 0 } as const;
export const TICK_MS = 2;

// rng.ts
export function mulberry32(seed: number): () => number;         // [0, 1)

// math.ts
export function aimDir(aim: Aim, out: Vec3): Vec3;               // (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch))
export function rayHitsSphere(dir: Vec3, t: Target): boolean;    // ray from EYE
export function anglesTo(x: number, y: number, z: number): Aim;  // aim that points from EYE at a point

// run.ts
export class Run {
  constructor(cfg: RunConfig);
  readonly cfg: RunConfig;
  readonly aim: Aim;
  readonly finished: boolean;
  targets(): readonly Target[];
  move(t: number, dx: number, dy: number): void;                 // advance(t) first, then yaw -= dx*degPerCount, pitch -= dy*degPerCount
  down(t: number): boolean;                                      // advance(t) first; returns hit
  advance(t: number): void;                                      // runs fixed ticks up to min(t, durationMs)
  result(): RunResult;
}

// log.ts
export interface RunLog { cfg: RunConfig; n: number; t: Float64Array; dx: Int32Array; dy: Int32Array; kind: Uint8Array } // kind 0 move, 1 down
export class LogWriter { constructor(cfg: RunConfig); move(t: number, dx: number, dy: number): void; down(t: number): void; finish(): RunLog }
export function replay(log: RunLog): RunResult;
```

Rules: `t` is milliseconds since run start. Events with `t >= durationMs` are ignored. `advance` only ever does work on whole `TICK_MS` boundaries, so calling it at extra times cannot change a result. `Run` builds its drill from `cfg.drill` with `mulberry32(cfg.seed)`.

Gridshot values (from the approved spike): grid 5 columns by 4 rows; cell centre `x = (col - 2) * 1.9`, `y = 1.0 + row * 1.25`, `z = -14`; radius `0.45`; 3 live targets in distinct cells; a hit target respawns in a cell that is neither occupied nor the one it just left. `score = hits * accuracy`.

- [ ] **Step 1: Write failing tests.**
  - `rng.test.ts`: same seed gives the same first 5 values; seeds 1 and 2 differ; 1000 values all in `[0, 1)`.
  - `gridshot.test.ts` (helper `aimAt(run, target, t)` converts `anglesTo(target)` into integer `move` counts with `degPerCount = 0.01`):
    - new run has 3 targets in 3 distinct cells, all `r === 0.45`, `z === -14`.
    - `aimAt` then `down` returns `true`; `result().hits === 1`, `shots === 1`, `accuracy === 1`; the hit target is now in a different cell that no other target occupies.
    - `down` while aiming at `(yaw 0, pitch 80)` returns `false`; `shots` increments, `hits` does not, targets unchanged.
    - 5 hits and 5 misses give `score === 2.5`.
  - `run.test.ts`:
    - `move(10, 100, 0)` with `degPerCount 0.01` gives `aim.yaw === -1`; `move(20, 0, 100000)` clamps `pitch` to `-89`.
    - `advance(durationMs)` sets `finished`; a later `down` returns `false` and does not change `shots`.
    - two runs with the same seed and events, one with extra `advance` calls every 0.7 ms, give deep-equal `result()`.
  - `log.test.ts`: drive a `Run` and a `LogWriter` with the same scripted events (20 hits, some misses), then `replay(writer.finish())` deep-equals `run.result()`; a log of 3000 events round-trips with `n === 3000`.
- [ ] **Step 2:** Run `npm test -- src/sim`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Implement the files to the interfaces above. `LogWriter` grows typed arrays by doubling.
- [ ] **Step 4:** Run `npm test -- src/sim && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(sim): run engine, replay log and gridshot`.

---

### Task 2b: Flicks and Fitts's-law throughput

**Files:**
- Create: `src/sim/fitts.ts`, `src/sim/drills/flicks.ts`
- Modify: `src/sim/run.ts` (register the drill)
- Test: `src/sim/fitts.test.ts`, `src/sim/drills/flicks.test.ts`

**Interfaces:**
- Consumes: Task 2a.
- Produces: `export interface Trial { distanceDeg: number; mtMs: number; errDeg: number }` and `export function throughput(trials: readonly Trial[]): number`.

Throughput: fewer than 2 trials gives 0. `We = 4.133 * sampleSD(errDeg)`, floored at `0.05`. `IDe_i = log2(distanceDeg_i / We + 1)`. Result is `mean(IDe) / mean(mtMs / 1000)`.

Flicks rules: one target at a time, 14 units from `EYE`. Each spawn picks yaw in `[-30, 30]`, pitch in `[-12, 12]` and radius from `{0.25, 0.35, 0.5}`, re-rolling until the centre is at least 8 degrees from the current aim. Every click ends the trial, hit or miss, and spawns the next target. Per trial: `distanceDeg` is the planar (yaw, pitch) distance from the aim at spawn to the target centre; `mtMs` is spawn to click; `errDeg` is the click's signed offset from the centre along that movement axis. `score = throughput`; `result().throughput` is set.

- [ ] **Step 1: Write failing tests.**
  - `fitts.test.ts`: four trials with `distanceDeg 20`, `mtMs 500`, `errDeg` of `-1, 1, -1, 1` give `throughput` `toBeCloseTo(4.752, 2)`; one trial gives `0`; all-zero `errDeg` gives a finite number.
  - `flicks.test.ts`: first target is at least 8 degrees from `(0, 0)` and within the yaw and pitch ranges; a hit and a miss both replace the target; 10 scripted hits give `hits 10`, `accuracy 1`, `throughput > 0`, `score === throughput`; a replayed log gives a deep-equal result.
- [ ] **Step 2:** Run `npm test -- src/sim`. Expected: new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test -- src/sim && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(sim): flicks drill scored by Fitts throughput`.

---

### Task 2c: Tracking

**Files:**
- Create: `src/sim/drills/tracking.ts`
- Modify: `src/sim/run.ts` (register the drill)
- Test: `src/sim/drills/tracking.test.ts`

**Interfaces:**
- Consumes: Task 2a.
- Produces: `export function trackingAngles(seed: number, tMs: number): Aim` (pure function of seed and time).

Motion: `yaw = 18*sin(2π f1 t + p1) + 8*sin(2π f2 t + p2)`, `pitch = 5*sin(2π f3 t + p3)` with `t` in seconds; from the seed, `f1` in `[0.15, 0.3]`, `f2` in `[0.4, 0.7]`, `f3` in `[0.2, 0.4]`, phases in `[0, 2π)`. Target is 14 units from `EYE`, radius `0.5`. Each tick counts as on-target when the aim ray hits the sphere. `onTargetPct = 100 * onTicks / totalTicks`; `score = onTargetPct`. Clicks are ignored (`shots` stays 0).

- [ ] **Step 1: Write failing tests.** `trackingAngles(7, 1234)` called twice is identical; yaw stays within `[-26, 26]` and pitch within `[-5, 5]` over 30 s sampled every 10 ms; a run that never moves the mouse and whose target is off-centre scores below 100; a scripted run that re-aims at `trackingAngles` every tick scores above 95; replay gives a deep-equal result; `down` does not change `shots`.
- [ ] **Step 2:** Run tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test -- src/sim && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(sim): tracking drill`.

---

### Task 3: Sens and field-of-view data

**Files:**
- Create: `src/sens/games.ts`, `src/sens/convert.ts`, `src/sens/index.ts`, `docs/sens-sources.md`
- Test: `src/sens/convert.test.ts`, `src/sens/games.test.ts`

**Interfaces (produced):**

```ts
export interface GameDef {
  id: string; name: string;
  yaw: number;                         // degrees turned per mouse count at in-game sens 1.0
  fov: { axis: 'horizontal' | 'vertical'; refAspect: number; default: number; adjustable: boolean; min?: number; max?: number };
  source: string;                      // URL the yaw and fov values were verified against
}
export const GAMES: readonly GameDef[];
export function getGame(id: string): GameDef | undefined;
export function degPerCount(cm360: number, dpi: number): number;            // 360 / ((cm360 / 2.54) * dpi)
export function cm360FromSens(game: GameDef, sens: number, dpi: number): number;
export function sensFromCm360(game: GameDef, cm360: number, dpi: number): number;
export function verticalFovDeg(fov: number, axis: 'horizontal' | 'vertical', refAspect: number): number;
export const DEFAULT_FOV = { axis: 'horizontal', refAspect: 16 / 9, value: 103 } as const;
export function isValidPositive(n: unknown): n is number;                   // finite and > 0
```

Every convert function throws `RangeError` on a non-finite or non-positive input rather than returning `NaN` or `Infinity`.

Launch list to research: Valorant, CS2, Rainbow Six Siege, Overwatch 2, Marvel Rivals, Apex Legends, Fortnite, Call of Duty (current Warzone/MW), The Finals, Deadlock.

- [ ] **Step 1: Research.** For each game, find its yaw value and FOV convention from two independent sources (official docs, developer statements, or established sensitivity references). Record both URLs and the values in `docs/sens-sources.md`. If the sources disagree, or only one exists, leave the game out of `GAMES` and list it under "Not shipped" with the reason. Siege: confirm how its multiplier setting enters the formula; if it cannot be expressed as a single `yaw` at the game's default multiplier, document that default as an assumption or leave Siege out.
- [ ] **Step 2: Write failing tests.**
  - `convert.test.ts`:
    - `degPerCount(34, 800)` `toBeCloseTo(0.033618, 5)`.
    - with `yaw 0.07` (Valorant), `cm360FromSens(g, 0.35, 800)` `toBeCloseTo(46.65, 1)`.
    - with `yaw 0.022` (CS2), `cm360FromSens(g, 1, 800)` `toBeCloseTo(51.95, 1)`.
    - `sensFromCm360(g, cm360FromSens(g, s, dpi), dpi)` `toBeCloseTo(s, 6)` for several `s` and `dpi`.
    - `verticalFovDeg(103, 'horizontal', 16/9)` `toBeCloseTo(70.53, 1)`; `verticalFovDeg(90, 'horizontal', 4/3)` `toBeCloseTo(73.74, 1)`; `verticalFovDeg(60, 'vertical', 16/9) === 60`.
    - each function throws `RangeError` for `0`, `-1`, `NaN`, `Infinity`.
  - `games.test.ts`: ids are unique; every game has `yaw > 0`, a `source` starting with `https://`, `fov.default > 0`; adjustable games have `min < max` and `min <= default <= max`; for each shipped game, one conversion asserted against a value quoted in its source (write the expected number and the source in the test).
- [ ] **Step 3:** Run `npm test -- src/sens`. Expected: FAIL.
- [ ] **Step 4:** Implement.
- [ ] **Step 5:** Run `npm test -- src/sens && npm run typecheck`. Expected: PASS.
- [ ] **Step 6:** Commit: `feat(sens): verified game sens and fov table`. In the hand-back, list which games shipped and which did not.

---

### Task 4: Settings and history storage

**Files:**
- Create: `src/store/settings.ts`, `src/store/history.ts`, `src/store/index.ts`
- Test: `src/store/settings.test.ts`, `src/store/history.test.ts` (use `fake-indexeddb` as a dev dependency)

**Interfaces (produced):**

```ts
export interface MouseProfile { id: string; name: string; dpi: number }
export interface CrosshairSettings {
  color: string;
  outline: { on: boolean; opacity: number; thickness: number };
  dot: { on: boolean; size: number; opacity: number };
  inner: { on: boolean; length: number; thickness: number; offset: number; opacity: number };
}
export interface Settings {
  gameId: string | null; cm360: number; fov: number;       // fov in the selected game's convention, or DEFAULT_FOV's
  mice: MouseProfile[]; activeMouseId: string;
  crosshair: CrosshairSettings;
  sound: { volume: number; muted: boolean };              // volume 0..1
  durationMs: 15000 | 30000 | 60000;
}
export const DEFAULT_SETTINGS: Settings;                   // gameId null, cm360 34, fov 103, one mouse {name 'mouse', dpi 800},
                                                           // crosshair {color '#98c379', outline {on true, 0.5, 1}, dot {on false, 2, 1},
                                                           // inner {on true, length 5, thickness 2, offset 2, opacity 1}},
                                                           // sound {volume 0.6, muted false}, durationMs 30000
export function loadSettings(): Settings;                  // key 'aimver.settings.v1'
export function saveSettings(s: Settings): boolean;        // false if storage refused
export function activeMouse(s: Settings): MouseProfile;

export interface RunSummary {
  id: string; at: string; drill: DrillId; durationMs: number; seed: number;
  score: number; hits: number; shots: number; accuracy: number;
  mouseId: string; mouseName: string; dpi: number; cm360: number; gameId: string | null; raw: boolean;
}
export function saveRun(summary: RunSummary, log: RunLog): Promise<boolean>;   // false on failure, never rejects
export function listRuns(): Promise<RunSummary[]>;                             // newest first; [] on failure
export function bestScore(drill: DrillId, durationMs: number): Promise<number | null>;
export function getLog(id: string): Promise<RunLog | null>;
export const MAX_LOGS = 50;                                                    // older logs pruned, summaries kept
```

IndexedDB database `aimver`, stores `runs` and `logs`. `loadSettings` merges stored values over `DEFAULT_SETTINGS` field by field, so a missing or wrong-typed field falls back to its default.

- [ ] **Step 1: Write failing tests.**
  - `settings.test.ts`: no stored value returns `DEFAULT_SETTINGS`; save then load round-trips; stored `"{not json"` returns defaults; stored `{"cm360":"abc","mice":[]}` returns default `cm360` and a non-empty `mice`; `activeMouseId` pointing at a missing mouse falls back to the first; `localStorage.setItem` throwing makes `saveSettings` return `false` without throwing; `localStorage` itself being undefined makes `loadSettings` return defaults.
  - `history.test.ts`: `saveRun` then `listRuns` returns the summary; `bestScore` returns the max for that drill and duration only, and `null` when none; saving 55 runs keeps 55 summaries and 50 logs (the newest); `getLog` returns typed arrays equal to the saved ones; with `indexedDB` undefined, `saveRun` resolves `false`, `listRuns` resolves `[]`, `bestScore` resolves `null`.
- [ ] **Step 2:** Run `npm test -- src/store`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test -- src/store && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(store): settings and run history in browser storage`.

---

### Task 5: Raw mouse input

**Files:**
- Create: `src/input/types.ts`, `src/input/pointerLock.ts`, `src/input/fake.ts`, `src/input/index.ts`
- Test: `src/input/fake.test.ts`, `src/input/pointerLock.test.ts` (jsdom, with the lock APIs stubbed)

**Interfaces (produced):**

```ts
export interface InputSink { move(ts: number, dx: number, dy: number): void; down(ts: number): void }  // ts = event.timeStamp (ms)
export interface LockResult { locked: boolean; raw: boolean }
export interface InputSource {
  supportsRaw(): boolean;
  lock(el: HTMLElement): Promise<LockResult>;
  unlock(): void;
  setSink(sink: InputSink | null): void;
  onLockLost(cb: () => void): () => void;       // fires on Esc, alt-tab, or the page becoming hidden
  measuredHz(): number;                         // move events per second over the last second
  dispose(): void;
}
export function createPointerLockInput(): InputSource;
export class FakeInput implements InputSource { /* lock() resolves {locked:true, raw:true}; emitMove(ts,dx,dy); emitDown(ts); loseLock() */ }
```

Behaviour of `createPointerLockInput`:
- `lock` calls `requestPointerLock({ unadjustedMovement: true })`; if that rejects or is unsupported, it retries with no options and reports `raw: false`.
- Movement is read from `pointerrawupdate` when the browser has it, otherwise from `pointermove` using `getCoalescedEvents()`. Each sample is passed to the sink with its own `timeStamp`, in order, inside the handler (no queue, no allocation per event). Left-button `pointerdown` calls `sink.down`.
- Confirm the event choice against current MDN/Chromium documentation before implementing; if `pointerrawupdate` does not deliver `movementX/Y` under pointer lock, use coalesced `pointermove` and say so in the hand-back.
- `onLockLost` fires when `pointerlockchange` shows the lock gone or `visibilitychange` shows the page hidden.

- [ ] **Step 1: Write failing tests.**
  - `fake.test.ts`: emitted moves and downs reach the sink in order with their timestamps; `loseLock()` calls the `onLockLost` callback; after `setSink(null)` nothing is delivered.
  - `pointerLock.test.ts`: when the stubbed `requestPointerLock` rejects for options and resolves without, `lock` resolves `{ locked: true, raw: false }`; when it resolves with options, `raw: true`; a dispatched `pointerlockchange` with no lock element fires `onLockLost`; a dispatched `visibilitychange` to hidden fires `onLockLost`; `measuredHz()` is about 1000 after 1000 moves spread over one second of timestamps; `dispose` removes every listener (no sink calls afterwards).
- [ ] **Step 2:** Run `npm test -- src/input`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test -- src/input && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(input): raw pointer-lock input source`.

---

### Task 6: Arena renderer

**Files:**
- Create: `src/render/arena.ts`, `src/render/view.ts`
- Test: `src/render/view.test.ts`

**Interfaces:**
- Consumes: `Aim`, `Target`, `EYE` from Task 2a; `theme` from Task 1.
- Produces:

```ts
// view.ts (pure, tested)
export function renderSize(cssW: number, cssH: number, dpr: number): { w: number; h: number }; // round(css * min(dpr, 2)), each at least 1
export function aspectOf(cssW: number, cssH: number): number;

// arena.ts
export interface Arena {
  setTargets(targets: readonly Target[]): void;   // reuses pooled meshes, never creates per call
  render(aim: Aim): void;
  resize(): void;                                 // reads canvas client size and devicePixelRatio
  setVerticalFov(deg: number): void;
  dispose(): void;
}
export function createArena(canvas: HTMLCanvasElement): Arena;
```

Scene, matching `docs/superpowers/specs/reference/arena-spike-v3.html`: background and fog `theme.bg2` (fog 22 to 60); camera at `EYE`, rotation order `YXZ`, near 0.1, far 100; hemisphere plus one directional light; floor 60 by 60 in `theme.bg` with a 30-division grid in `theme.line`; back wall 24 by 9 at `z = -18` with a matching grid and a `theme.blue` outline 10.4 by 5.6 centred at `y = 2.85`; six pillars 1.2 by 6 by 1.2 at `x = ±8`, `z = -5, -11, -17`; three low blocks as in the spike. All environment meshes use flat shading. Targets: `SphereGeometry(1, 48, 32)` scaled by `r`, smooth-shaded, `theme.red`, pool of 3. Renderer: `antialias: true`, `powerPreference: 'high-performance'`. `render` sets camera rotation from the aim and draws; it allocates nothing.

- [ ] **Step 1: Write failing tests** in `view.test.ts`: `renderSize(1000, 500, 1)` is `{1000, 500}`; `renderSize(1000, 500, 3)` is `{2000, 1000}` (capped at 2); `renderSize(0, 0, 1)` is `{1, 1}`; `aspectOf(1920, 1080)` `toBeCloseTo(16/9)`; after a simulated resize from 1920x1080 to 1280x1024 the aspect is `1.25` (not the old value).
- [ ] **Step 2:** Run `npm test -- src/render`. Expected: FAIL.
- [ ] **Step 3:** Implement `view.ts` and `arena.ts`. `resize` must set both the drawing-buffer size and the camera aspect so the image is never stretched.
- [ ] **Step 4:** Add a temporary dev page `src/app/dev/arena/page.tsx` that mounts the arena with three fixed targets and a `ResizeObserver` calling `resize`. Run `npm run dev`, open `/dev/arena` in Chrome beside the reference file, and compare. Resize the window and toggle fullscreen: spheres stay round.
- [ ] **Step 5:** Run `npm test && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 6:** Commit: `feat(render): three.js arena`.

---

### Task 7: Crosshair

**Files:**
- Create: `src/render/crosshair.ts`
- Test: `src/render/crosshair.test.ts`

**Interfaces:**
- Consumes: `CrosshairSettings` from Task 4 (if Task 4 is not merged yet, declare the identical interface in `src/render/crosshair.ts` and switch to the import once it is).
- Produces: `export function crosshairRects(s: CrosshairSettings): { x: number; y: number; w: number; h: number; fill: string; opacity: number }[]` (pure; pixel rects centred on 0,0, outlines first) and `export function mountCrosshair(el: HTMLElement, s: CrosshairSettings): void` (replaces `el`'s children with an SVG built from the rects).

Geometry: four inner lines of `length` by `thickness`, starting `offset` pixels from the centre; centre dot is a `size` by `size` square; an outline is the same rect grown by `outline.thickness` on every side, filled `#000` at `outline.opacity`. The crosshair is mounted once per run and never updated during play.

- [ ] **Step 1: Write failing tests.** Default settings give 4 line rects plus 4 outline rects, no dot; the right-hand line is `{x: 2, y: -1, w: 5, h: 2}`; `dot.on` adds a centred `2x2` rect; `inner.on false` with `dot.on false` gives `[]`; `outline.on false` removes every `#000` rect; all rects carry the configured colour and opacity; `mountCrosshair` twice leaves exactly one `svg` child.
- [ ] **Step 2:** Run tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test -- src/render && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(render): static configurable crosshair`.

---

### Task 8: Sound

**Files:**
- Create: `src/audio/sfx.ts`, `public/sfx/README.md`
- Test: `src/audio/sfx.test.ts`

**Interfaces:**
- Produces:

```ts
export type SfxName = 'hit' | 'move' | 'confirm' | 'back';
export interface Sfx { play(name: SfxName): void; setVolume(v: number): void; setMuted(m: boolean): void }
export function createSfx(ctx: AudioContext): Promise<Sfx>;   // never rejects
export function gainFor(volume: number, muted: boolean): number; // 0 when muted, else clamp(volume, 0, 1)
```

`createSfx` tries to fetch and decode `/sfx/hit.ogg`, `move.ogg`, `confirm.ogg`, `back.ogg`. Any that are missing fall back to a synthesized low thud: a sine sweeping from `196 Hz` to `98 Hz` over `0.14 s` for `hit`, and `110 Hz` to `82 Hz` over `0.08 s` for the UI sounds, each with a fast exponential decay. `play` starts a buffer source immediately and does no async work. `public/sfx/README.md` records the intended source (Interface SFX Pack 1 by ObsydianX, CC0, https://obsydianx.itch.io/interface-sfx-pack-1) and that the files are chosen by the owner.

- [ ] **Step 1: Write failing tests.** `gainFor(0.6, false) === 0.6`; `gainFor(0.6, true) === 0`; `gainFor(5, false) === 1`; `gainFor(-1, false) === 0`; with a stub `AudioContext` and a `fetch` that returns 404 for every file, `createSfx` resolves and `play('hit')` creates one source node without throwing.
- [ ] **Step 2:** Run tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test -- src/audio && npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(audio): low-latency sfx with synth fallback`.

---

### Task 9: Game session and play page

**Files:**
- Create: `src/game/session.ts`, `src/app/play/[drill]/page.tsx`, `src/app/play/[drill]/PlayClient.tsx`, `src/app/components/Hud.tsx`, `src/app/components/DebugOverlay.tsx`
- Delete: `src/app/dev/arena/`
- Test: `src/game/session.test.ts`, `e2e/play.spec.ts`

**Interfaces:**
- Consumes: `Run`, `LogWriter`, `RunLog`, `RunResult` (2a); `degPerCount`, `verticalFovDeg`, `getGame`, `DEFAULT_FOV` (3); `loadSettings`, `activeMouse`, `saveRun`, `bestScore` (4); `InputSource`, `FakeInput`, `createPointerLockInput` (5); `createArena` (6); `mountCrosshair` (7); `createSfx` (8).
- Produces:

```ts
export type SessionEnd = { kind: 'finished'; result: RunResult; log: RunLog; raw: boolean } | { kind: 'aborted' };
export interface SessionDeps {
  input: InputSource; arena: Arena; sfx: Sfx | null;
  hud: { time: HTMLElement; primary: HTMLElement; secondary: HTMLElement };
  now(): number;                                   // performance.now
  raf(cb: (t: number) => void): number; cancelRaf(id: number): void;
}
export function startSession(cfg: RunConfig, raw: boolean, deps: SessionDeps, onEnd: (e: SessionEnd) => void): { abort(): void; stats(): { frameMs: number; fps: number; inputHz: number } };
```

Session behaviour:
- Run time is `event.timeStamp - startTs` for input and `now() - startTs` for frames; `startTs` is taken when the session starts.
- The input sink writes each event to the `LogWriter` and the `Run` inside the handler. A hit plays `hit` at once.
- Each frame: `run.advance(now)`, `arena.setTargets`, `arena.render(run.aim)`, write HUD text only when its value changed. No allocation in the frame.
- When `run.finished`: stop, unlock, `onEnd({ kind: 'finished', ... })`.
- `input.onLockLost` before the run finishes: stop and `onEnd({ kind: 'aborted' })`. An aborted run is never saved.

Play page:
- Route `/play/gridshot`, `/play/flicks`, `/play/tracking`; any other value shows `not found`.
- Client-only (`dynamic` with `ssr: false`). Full-window canvas, crosshair, HUD (time, plus hits and accuracy for gridshot and flicks, or on-target percent for tracking). Overlay text is `click to start`.
- Click locks the pointer and starts a session with a fresh random seed, `durationMs` and sens from settings, vertical FOV from the selected game (or `DEFAULT_FOV`).
- When raw input was not granted, a one-line notice `raw input unavailable` stays visible, and the saved summary has `raw: false`.
- On finish: `saveRun`, then the result view: score, accuracy, personal best (`bestScore`, with `new best` when beaten), and `restart`. A failed save still shows the result.
- Keys: `Esc` leaves the lock (browser default), `R` or `Tab` restarts from the overlay or result view, `F` toggles fullscreen, backquote toggles the debug overlay (frame ms, fps, input Hz).
- `?e2e=1` uses `FakeInput` exposed as `window.__aimverInput`, with a fixed seed from `?seed=`.

- [ ] **Step 1: Write failing tests** in `session.test.ts` (FakeInput, a stub arena that counts calls, manual `raf` and `now`):
  - after scripted moves and hits and frames past `durationMs`, `onEnd` gets `kind: 'finished'`, and `replay(log)` deep-equals `result`.
  - `input.loseLock()` mid-run gives `kind: 'aborted'` and no further `arena.render` calls.
  - `raw: false` passed in comes back out in the finished event.
  - HUD time element text changes as frames advance; `abort()` cancels the pending frame.
- [ ] **Step 2:** Run `npm test -- src/game`. Expected: FAIL.
- [ ] **Step 3:** Implement `session.ts`. Run the tests. Expected: PASS.
- [ ] **Step 4:** Build the play page, HUD and debug overlay. Remove `src/app/dev/arena/`.
- [ ] **Step 5: Write `e2e/play.spec.ts`:**
  - `/play/gridshot?e2e=1&seed=1`: click start, drive `window.__aimverInput` with moves and clicks, advance past the duration, and expect the result view with a numeric score and a `restart` control; reload and expect the personal best to equal that score.
  - same route, call `loseLock()` mid-run: expect the start overlay again and no saved run (`listRuns` length unchanged, read via `page.evaluate`).
  - `/play/nope` shows `not found`.
- [ ] **Step 6:** Run `npm test && npm run typecheck && npm run lint && npm run e2e`. Expected: PASS.
- [ ] **Step 7:** Play each drill once in Chrome with a real mouse. Confirm the crosshair never changes and Esc mid-run returns to the overlay.
- [ ] **Step 8:** Commit: `feat: playable drills with result view`.

---

### Task 10: Home, navbar and settings

**Files:**
- Create: `src/app/components/Navbar.tsx`, `src/app/components/DrillCard.tsx`, `src/app/settings/page.tsx`, `src/app/settings/sections/*.tsx`, `src/app/settings/logic.ts`
- Modify: `src/app/page.tsx`, `src/app/layout.tsx`
- Test: `src/app/settings/logic.test.ts`, `e2e/settings.spec.ts`

**Interfaces:**
- Consumes: Tasks 3, 4, 7, 8.
- Produces (`logic.ts`, pure):

```ts
export function parsePositive(input: string): number | null;                       // null for '', non-numbers, 0, negatives
export function applyGameSens(s: Settings, gameId: string, sens: number): Settings; // sets gameId, cm360 from the active mouse's dpi, fov to the game's default
export function switchMouse(s: Settings, mouseId: string): Settings;               // cm360 unchanged
export function displayedSens(s: Settings): number | null;                         // in-game sens for the active mouse; null when gameId is null
export function addMouse(s: Settings, name: string, dpi: number): Settings;
export function removeMouse(s: Settings, mouseId: string): Settings;               // refuses to remove the last mouse
```

Screens (layout from option A in the reference, One Dark Pro, labels and numbers only):
- **Navbar** on every page except play: `aimver` logo, links `home` and `settings`, and a chip `<mouse name> · <dpi> dpi · <cm360> cm/360`. No login, no leaderboard link.
- **Home**: three drill cards (`gridshot`, `flicks`, `tracking`), each with the local best for the selected duration and its unit (`score`, `bits/s`, `% on target`), a dash when there is none, and `start`. A duration switch `15 30 60` above the cards.
- **Settings**, four sections:
  - `sens`: game select (`none` plus `GAMES`), in-game sens, cm/360 (editing either updates the other), FOV (shown only for adjustable games or `none`, clamped to the game's range).
  - `mouse`: list of profiles with name and DPI, add, remove, select active. Selecting another mouse keeps cm/360 and updates the shown in-game sens.
  - `crosshair`: every field of `CrosshairSettings` with a live preview using `mountCrosshair`.
  - `sound`: volume, mute, and a button per sound to hear it.
  Invalid numeric input is not saved; the field shows the last valid value on blur. Every change saves immediately.

- [ ] **Step 1: Write failing tests** in `logic.test.ts`: `parsePositive` returns `null` for `''`, `'abc'`, `'0'`, `'-3'`, `'Infinity'` and `800` for `'800'`; `applyGameSens` with Valorant, sens `0.35`, an 800 DPI mouse gives `cm360` `toBeCloseTo(46.65, 1)`; `switchMouse` from 800 to 1600 DPI leaves `cm360` equal and halves `displayedSens`; `displayedSens` is `null` with no game; `removeMouse` on the only mouse returns settings unchanged; removing the active mouse makes the first remaining one active.
- [ ] **Step 2:** Run `npm test -- src/app`. Expected: FAIL.
- [ ] **Step 3:** Implement `logic.ts`. Run the tests. Expected: PASS.
- [ ] **Step 4:** Build the navbar, home and settings screens.
- [ ] **Step 5: Write `e2e/settings.spec.ts`:** set game Valorant and sens `0.35`, reload, and expect the navbar chip to read `46.7 cm/360` (one decimal); type `0` into DPI and blur, expect the previous DPI restored and the chip unchanged; add a 1600 DPI mouse, select it, expect cm/360 unchanged and in-game sens `0.175`; change the crosshair colour and expect the preview SVG fill to change; the home page shows three drill cards and no element with text `login` or `leaderboard`.
- [ ] **Step 6:** Run `npm test && npm run typecheck && npm run lint && npm run e2e`. Expected: PASS.
- [ ] **Step 7:** Commit: `feat: home dashboard and settings`.

---

### Task 11: Latency and sens verification pass

**Files:**
- Create: `docs/perf-check.md`
- Modify: whatever the checks show needs fixing

No new interfaces. This task is measurement, with fixes only where a check fails.

- [ ] **Step 1: Frame budget.** In Chrome with the debug overlay on, run each drill for 60 s. Record refresh rate, average and worst frame ms, and dropped frames in `docs/perf-check.md`. Pass: no dropped frames; frame work under 4 ms.
- [ ] **Step 2: Allocation check.** Record a 30 s run in the Chrome Performance panel. Pass: no garbage-collection pauses during play and a flat JS heap. Fix any per-frame or per-event allocation found.
- [ ] **Step 3: Input rate.** With a 1000 Hz mouse moving continuously, the overlay's input Hz reads about 1000. If a higher-polling mouse is available, confirm no dropped frames at its top rate. Record the result.
- [ ] **Step 4: Count accuracy.** Check that raw counts are not scaled by display scale or browser zoom: at a known DPI, move the mouse a measured distance (for example 10 cm along a ruler) and compare the total counts logged with `distance_in_inches * dpi`. Repeat at browser zoom 100% and 150%, and on a display with scale factor above 1. Pass: within 3% in every case. If counts scale with zoom or display scale, correct for it in `src/input/pointerLock.ts`, add a unit test for the correction, and record the finding.
- [ ] **Step 5: Turn check.** With sens set to a known cm/360, one full measured mouse sweep of that length turns the view 360 degrees (the same wall feature is centred again). Record the result.
- [ ] **Step 6: Cross-browser.** Open the app in Firefox or Safari: the `raw input unavailable` notice shows, a drill is playable, and the saved run has `raw: false`.
- [ ] **Step 7:** Run the full suite. Commit: `perf: latency and count verification pass` with `docs/perf-check.md`.

Steps 3 to 5 need a person with a physical mouse. If the executor cannot do them, it prepares the on-screen readouts they need (total counts and current yaw in the debug overlay) and reports them as waiting on the owner.

---

### Task 12: Owner hand-offs (needs the owner)

- [ ] **Step 1: Sounds.** The owner downloads Interface SFX Pack 1 (CC0) from https://obsydianx.itch.io/interface-sfx-pack-1 into a folder outside the repo. Shortlist five low, muted candidates per slot (`hit`, `move`, `confirm`, `back`), let the owner choose by ear from the settings page, and save the chosen files as `public/sfx/<name>.ogg`. Commit: `feat(audio): owner-approved sounds`.
- [ ] **Step 2: Drill tuning.** The owner plays each drill; adjust target sizes, distances and tracking speeds in the drill files to their feedback, updating the affected test values. Commit: `tune: drill values`.
- [ ] **Step 3: Private test link.** Ask the owner which host to use and for access. Deploy the `overhaul` branch behind access protection (not publicly listed, not indexed: add `robots.txt` disallowing all). Do not point `aimver.gg` at it. Report the link.

---

## Addendum 1: drill rework (spec Addendum 1)

Runs after Tasks 1-10 and 9b. Task 13a first, then 13b. Global Constraints still bind, with one change: there are now four drills.

### Task 13a: Parameterised drills and the four-drill rework (simulation)

**Files:**
- Modify: `src/sim/types.ts`, `src/sim/run.ts`, `src/sim/index.ts`, `src/sim/drills/gridshot.ts`, `src/sim/drills/flicks.ts`, `src/sim/drills/tracking.ts` and their tests
- Create: `src/sim/params.ts`, `src/sim/drills/precision.ts`, `src/sim/drills/precision.test.ts`, `src/sim/params.test.ts`

**Interfaces (produced):**

```ts
// types.ts
export type DrillId = 'gridshot' | 'flicks' | 'precision' | 'tracking';
export const DRILL_IDS: readonly DrillId[];                       // in that order
export const RULES_VERSION = 2;
export interface RunConfig { drill: DrillId; seed: number; durationMs: number; degPerCount: number; params?: Partial<DrillParamsOf[DrillId]> }

// params.ts
export interface GridshotParams { cols: number; rows: number; spacingX: number; spacingY: number; radius: number; distance: number; live: number }
export interface FlicksParams { radius: number; distance: number; minDeg: number; maxDeg: number; maxPitchDeg: number }
export interface PrecisionParams { live: number; radius: number; distance: number; spreadYawDeg: number; spreadPitchDeg: number; minSepDeg: number }
export interface TrackingParams { radius: number; distance: number; speedDegPerSec: number; rangeYawDeg: number; minHoldMs: number; maxHoldMs: number }
export interface DrillParamsOf { gridshot: GridshotParams; flicks: FlicksParams; precision: PrecisionParams; tracking: TrackingParams }
export const DEFAULT_PARAMS: DrillParamsOf;
export const PARAM_BOUNDS: { [D in DrillId]: { [K in keyof DrillParamsOf[D]]: { min: number; max: number; integer?: boolean } } };
export function resolveParams<D extends DrillId>(drill: D, partial?: Partial<DrillParamsOf[D]>): DrillParamsOf[D];
```

Defaults:
- gridshot `{ cols: 3, rows: 3, spacingX: 1.3, spacingY: 1.3, radius: 0.5, distance: 12, live: 3 }`
- flicks `{ radius: 0.35, distance: 14, minDeg: 8, maxDeg: 28, maxPitchDeg: 12 }`
- precision `{ live: 6, radius: 0.14, distance: 14, spreadYawDeg: 9, spreadPitchDeg: 6, minSepDeg: 2 }`
- tracking `{ radius: 0.5, distance: 14, speedDegPerSec: 22, rangeYawDeg: 24, minHoldMs: 350, maxHoldMs: 1400 }`

`resolveParams` fills missing fields from the defaults and replaces any field that is non-finite or outside `PARAM_BOUNDS` (or non-integer where `integer` is set) with its default, so a drill can never be constructed with a degenerate value. Bounds must make every drill constructible (for example `live <= cols * rows - 1` is enforced by clamping `live` inside the gridshot drill; `minDeg < maxDeg`; `minHoldMs <= maxHoldMs`).

Rules:
- **Gridshot**: the grid is centred on the crosshair's rest direction: cell centre `x = (col - (cols-1)/2) * spacingX`, `y = EYE.y + (row - (rows-1)/2) * spacingY`, `z = -distance`. `live` targets in distinct cells; a hit target respawns in a cell that is neither occupied nor the one it left. Score: `+100` per hit, `-50` per miss, never below 0 (the floor applies as the score changes, not only at the end). `liveScore()` returns the current score.
- **Flicks**: targets sit `distance` from `EYE`. The sequence starts with a centre target at yaw 0, pitch 0. When the centre target is hit, an outer target appears at a seeded random direction: angular distance from centre in `[minDeg, maxDeg]`, with `|pitch| <= maxPitchDeg`. When the outer target is hit, the centre target appears again. A miss counts as a shot and changes nothing else. Each hit ends a trial: `distanceDeg` is the planar (yaw, pitch) distance from the aim when the target appeared to its centre, `mtMs` is from the target appearing to the hit, `errDeg` is the hit's signed offset from the centre along that movement axis. `result().throughput` is `throughputOf` over the trials; `score = throughput * accuracy`; `liveScore()` returns that. Trial storage stays pre-sized (`ceil(durationMs / 20) + 1`), and a hit that arrives when storage is full is ignored with no state change.
- **Precision**: `live` targets at `distance` from `EYE`, each at a seeded random direction with `|yaw| <= spreadYawDeg`, `|pitch| <= spreadPitchDeg`, and at least `minSepDeg` (planar) from every other live target; give up re-rolling after 64 attempts and accept the last candidate so construction always terminates. A hit target respawns under the same rule. Scoring identical to gridshot.
- **Tracking**: one target at `distance`, pitch 0. It moves in yaw at `speedDegPerSec`, starting at yaw 0 in a seeded direction. It reverses when it reaches `±rangeYawDeg`, and also at seeded random times: after each reversal the next spontaneous reversal is `minHoldMs + u * (maxHoldMs - minHoldMs)` later. Position advances once per fixed tick, so it is a deterministic function of seed and tick count. Replace `trackingAngles(seed, tMs)` with `trackingYaw(seed: number, tMs: number, params?: Partial<TrackingParams>): number`, which returns the yaw at the last whole tick at or before `tMs` and must agree exactly with the drill. Score: share of ticks on target, as now. Clicks ignored.
- `Run` passes `resolveParams(cfg.drill, cfg.params)` to the drill. `LogWriter` already copies `cfg`; make sure `params` is copied too (a later mutation of the caller's params object must not change a replay).

- [ ] **Step 1: Write failing tests** covering, per drill, the rules above with the default parameters and with at least one non-default parameter set; `resolveParams` (missing, non-finite, out-of-bounds and non-integer values fall back per field; valid values pass through); gridshot score sequence `hit, hit, miss, miss, miss, miss, miss` ends at `0` not negative, then a hit gives `100`; flicks sequence centre -> outer -> centre with misses not advancing, zero hits scores `0`, and a hand-computed throughput for scripted hits; precision keeps `live` targets separated by `minSepDeg` over 200 hits; tracking reverses at the range edge and never leaves `±rangeYawDeg`, `trackingYaw` equals the drill's target yaw at every tick over 30 s, and a run that re-aims every tick scores 100; replay deep-equals the live result for every drill with default and non-default params; a mutated params object after `LogWriter` construction does not change the replay; `liveScore()` never changes `result()`.
- [ ] **Step 2:** Run `npm test -- src/sim`. Expected: new tests FAIL.
- [ ] **Step 3:** Implement. Keep `onDown`, `onTick`, `targets()` and `liveScore()` allocation-free.
- [ ] **Step 4:** Run `npm test -- src/sim && npm run typecheck`. `src/game`, `src/store` and `src/app` will not typecheck against the new `DrillId` until Task 13b; make the minimum mechanical edits needed there for `npm run typecheck`, `npm run lint` and `npm test` to pass (for example adding the fourth drill to exhaustive switches with the gridshot-style formatting) and list them in the report.
- [ ] **Step 5:** Commit: `feat(sim): parameterised drills, precision drill, reworked gridshot, flicks and tracking`.

### Task 13b: Four drills in the app, hit feedback, rules version

**Files:**
- Modify: `src/render/arena.ts`, `src/game/session.ts`, `src/game/setup.ts`, `src/store/history.ts`, `src/app/play/[drill]/PlayClient.tsx`, `src/app/components/Hud.tsx`, `src/app/page.tsx`, `src/app/components/DrillCard.tsx`, `e2e/play.spec.ts`, `e2e/settings.spec.ts` and their tests

**Interfaces:**
- Consumes: Task 13a.
- Produces: `Arena.pop(x: number, y: number, z: number, r: number): void`; `RunSummary.rules: number`; `bestScore(drill, durationMs)` only considers summaries whose `rules === RULES_VERSION`; `scoreUnit(drill): string` and `formatScoreFigure(drill, score): string` in `src/game/setup.ts`.

Requirements:
- **Hit pop**: `Arena.pop` shows a brief effect at a destroyed target's position: a pooled, flat-coloured (`theme.hi`) sphere or ring that expands from `r` to about `1.6 r` and fades to transparent over 120 ms, then hides. A fixed pool (8) reused round-robin; `pop` and the per-frame update allocate nothing. The session calls it on every hit with the target's position and radius from before the hit. No pop on a miss. The crosshair still never changes.
- **Hit sound**: `hit` plays on every hit in every clicking drill (it already does for gridshot; confirm for flicks and precision).
- **HUD**: gridshot and precision show the running score and accuracy; flicks shows hits and accuracy; tracking shows the on-target percentage. All from `run.liveScore()` and the session's counters, written only on change, with no allocation in the loop.
- **Result and cards**: score formats: gridshot and precision as whole points; flicks two decimals with `bits/s`; tracking one decimal with `%`. `DrillCard` uses `scoreUnit`/`formatScoreFigure` instead of stripping the unit with a regex.
- **Routes and home**: `/play/precision` works; the home page shows four cards in the order gridshot, flicks, precision, tracking, each with its own One Dark Pro accent colour, and still fits at 390 px wide.
- **Rules version**: every saved summary has `rules: RULES_VERSION`; summaries without it, or with another value, are kept in history but ignored by `bestScore`.
- **Tests**: unit tests for the pop pool's pure logic (extract the timing/round-robin into a testable pure helper), `bestScore` ignoring other rules versions, the new formatters; e2e: each of the four drills plays to a result through the fake input; a scripted gridshot run shows the running score going up on hits and down on misses in the HUD; the home page shows four cards. Scripted-input e2e tests use a duration long enough that input cannot race the end of the run.
- Headless browser tests only.

- [ ] **Step 1:** Write the failing unit tests. Run them. Expected: FAIL.
- [ ] **Step 2:** Implement. Run `npm test && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 3:** Update and extend the e2e tests. Run `npm run e2e` three times in a row. Expected: all pass every time.
- [ ] **Step 4:** Take headless screenshots of each drill mid-run and of the home page at 1440x900 and 390x844 through the `?e2e=1` path; open them and describe them in the report (targets visible and sized sensibly, pop visible on a hit frame if captured, four cards). Do not commit screenshots.
- [ ] **Step 5:** Commit: `feat: four drills in the app, hit pop, rules version`.

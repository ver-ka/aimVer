# Framerate Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A higher, steadier frame rate in the arena during a run, with no added input delay:
- measure first (frame stats, a probe, a look check, a baseline);
- remove the wasted work the code shows (B1 to B9);
- give players render scale, anti-aliasing and an fps counter;
- last and separate, an opt-in low latency setting.

**Architecture:**
- **Measure.**
  - `FrameStats` (`src/game/frames.ts`) is owned by the engine and fed by each session's loop.
  - The debug overlay reads it with the arena's draw info and GPU time.
  - The probe (`perf/`) plays scripted runs on a production build made with `NEXT_PUBLIC_AIMVER_PROBE=1`, which honours test mode. It reads a Chromium trace and the sampling heap profiler.
  - The look check (`scripts/look.mts`) compares lossless stills from `/dev/still`.
- **Renderer** (`src/render/arena.ts`): single-pass rings; one `InstancedMesh` per sphere level in use (`src/render/detail.ts` picks the level); a static scene; two scenery meshes; skipped writes for unchanged targets; `needsRender()` for the pause.
- **Around the run:**
  - log buffers lent by a `LogPool` (`src/sim/log.ts`);
  - playlist analysis after paint (`src/app/play/paint.ts`);
  - pointer listeners only while locked;
  - a resize that skips an unchanged size;
  - a crosshair that skips an identical remount.
- **Settings:** `display.performance` in the synced settings, a `performance` group in the display tab. Render scale goes through `renderSize`. Anti-aliasing is a creation option of `createArena`.

**Tech Stack:** Next.js 16 (read `node_modules/next/dist/docs/` before Next code or config), React 19, TypeScript, three.js 0.187 (WebGL2 only), vitest, Playwright (Chromium tracing and CDP for the probe).

**Spec:** docs/superpowers/specs/2026-12-06-framerate-pass-design.md

## Global Constraints

**Git**
- Never push. Commit locally on `overhaul`.
- Stage by path, never `git add -A`.
- No Co-Authored-By or Generated-with lines.
- Never commit `AGENTS.md`.

**Secrets and the live project**
- Never read `.env.local`. Never run `npm run live`. Never deploy.
- The probe build is keyless: its web server sets the three Supabase variables to `''`, and `next.config.mjs` refuses a probe build with a Supabase URL.

**Test runs**
- Browser tests run headless, at most 2 workers, on port 3100, one Playwright run at a time. Never touch port 3000.
- The probe is a production build plus a Playwright run. The look capture runs `next dev` on 3100. Each runs alone: never with vitest, a build, `npm run stills`, another Playwright run, or each other. The machine has 8 GB.
- Before each commit, all clean: `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, and the task's Playwright specs.
- Test first: each task's tests are written and seen failing before the code they test. A test marked (guard) holds today and must still hold after; it is written with the others.

**What must not change**
- The simulation, scoring, replay format and `RULES_VERSION`. At every commit, `git diff d3ababd -- src/sim` shows nothing but `src/sim/log.ts` and `src/sim/log.test.ts` (Task 9), and replay results are unchanged (`determinism.spec.ts` stays green).
- The arena's look with every setting at its default. The look check (Task 4) gates this.
- Input reaches the simulation in the event handler, never through a frame.
- Test mode is never honoured by a normal production build.

**Probe numbers**
- Every probe run for the record uses `PROBE_REPEAT=3` (the default) and is compared with the labels before it through `PROBE_BASE`.
- A metric is worse when its median moves the wrong way by more than 10% and lies outside the base's three runs. If a fix makes any metric worse, stop and report to the controller with both tables. Do not drop or tune the fix alone.

**Copy**
- Interface copy is labels and numbers only, never sentences. Lowercase except proper nouns. The brand is written aimVer.
- `noSentences` and `labelCaseOk` (e2e) hold on every screen touched.

**Code and conventions**
- Do not read or use the code on `main`.
- No synchronous `setState` inside an effect (the `react-hooks` rules).
- Nothing a frame runs allocates: no closures, arrays, objects or strings per frame in the session loop, `FrameStats.frame`, `setTargets`, `render` or the counter.
- Every `Arena` double gets each new method: `src/game/session.test.ts`, `src/game/playlist.test.ts`, `src/game/finder.test.ts`, `src/app/check/turn.test.ts`.

## Review Focus

1. **Repeated R restarts** (log buffers).
   - Expected: one set of log arrays is lent per live session and given back on abort. Every finished log keeps its values after the arrays are reused.
   - Test: Task 9, `session.test.ts` "eight restarts in a row reuse one set of log arrays, and every finished log replays to its result".
2. **Esc, then a quick re-lock** (listeners).
   - Expected: the stale unlock event from the old lock removes nothing. The move listener is attached when the new lock lands.
   - Test: Task 11, `pointerLock.test.ts` "a lock change to none while a lock() is pending leaves the move listener attached".
3. **Fullscreen or resize between runs and during a pause.**
   - Expected: the hulls are rewritten for the new size even when no target moved; the pause draws the resized frame; an unchanged size resets nothing.
   - Test: Task 7, `arena.test.ts` "a resize with unchanged targets rewrites the hulls". Also Task 10, `playlist.test.ts` "the pause draws again after a resize, and not otherwise".
4. **Settings docs from older or newer apps.**
   - Expected: a doc without `performance`, with wrong types or with an unknown scale loads with the defaults for what is wrong and keeps the rest.
   - Test: Task 13, `settings.test.ts` "performance: a doc without it, with wrong types, or with an unknown scale loads the defaults for what is wrong".
5. **Targets at the parameter bounds, and the finder's mixed sizes** (sphere detail).
   - Expected: every target is within half a pixel of a true sphere. Mixed sizes draw one mesh per level, with the right counts.
   - Test: Task 7, `detail.test.ts` "every radius and distance in the parameter bounds gets a level within half a pixel". Also `arena.test.ts` "mixed sizes draw one mesh per level with the right counts".

## File structure

| task | creates | modifies (main) |
|---|---|---|
| 1 | `src/game/frames.ts`, `src/app/play/debug.ts` (+ tests) | `src/game/{session,playlist,finder}.ts`, `src/app/check/turn.ts`, `src/render/arena.ts`, `src/app/play/engine.ts`, `src/app/components/DebugOverlay.tsx`, `src/app/play/ui.tsx`, the four play clients, `e2e/play.spec.ts` |
| 2 | `src/render/gpuTimer.ts` (+ test) | `src/render/arena.ts`, `src/app/play/debug.ts` |
| 3 | `playwright.probe.config.ts`, `tsconfig.probe.json`, `perf/{framerate.probe,scenarios,driver,trace,summary}.ts`, `perf/{trace,summary,config}.test.ts` | `next.config.mjs`, `src/app/play/mode.ts`, `src/app/play/engine.ts`, `vitest.config.mts`, `eslint.config.mjs`, `tsconfig.json`, `.gitignore`, `package.json` |
| 4 | `scripts/look.mts` | `src/app/dev/still/{scene.ts,[name]/page.tsx}`, `src/render/arena.ts`, `package.json` |
| 5 | | the spec's baseline table |
| 6 | | `src/render/arena.ts` |
| 7 | `src/render/detail.ts` (+ test) | `src/render/arena.ts` |
| 8 | | `src/render/arena.ts`, `src/render/blocks.ts` |
| 9 | | `src/sim/log.ts`, `src/game/{session,finder}.ts` |
| 10 | `src/app/play/paint.ts` (+ test) | `src/render/arena.ts`, `src/game/playlist.ts`, `src/app/play/[drill]/PlayClient.tsx`, `src/app/play/custom/[id]/CustomPlayClient.tsx` |
| 11 | | `src/input/pointerLock.ts` |
| 12 | | `src/render/arena.ts`, `src/render/crosshair.ts` |
| 13 | | `src/store/settings.ts`, `src/render/{display,view,arena}.ts`, `src/app/settings/{logic.ts,sections/Display.tsx,sections/DisplayPreview.tsx}`, `src/app/play/engine.ts`, `e2e/display.spec.ts` |
| 14 | | `src/game/frames.ts`, `src/game/session.ts`, `src/app/check/turn.ts`, `src/app/play/{engine.ts,ui.tsx}`, `src/app/globals.css`, `perf/framerate.probe.ts` |
| 15 | | the spec's after table and As built |
| 16 | | `src/store/settings.ts`, `src/render/arena.ts`, `src/app/play/{engine,debug}.ts`, `src/app/components/DebugOverlay.tsx`, `src/app/settings/sections/Display.tsx` |

Each fix task (6 to 12) ends by running the probe on its scenarios and adding its row to the spec's per-fix table.

---

### Task 1: Frame stats and the debug overlay

**Files:**
- Create: `src/game/frames.ts` and `src/game/frames.test.ts`; `src/app/play/debug.ts` and `src/app/play/debug.test.ts`.
- Modify, the loops:
  - `src/game/session.ts` (+ `session.test.ts`): `TaskDeps.frames`; remove `SessionStats`, `Session.stats()`, the fps average and `frameMs`;
  - `src/game/playlist.ts` (+ test) and `src/game/finder.ts` (+ test): remove `stats()`;
  - `src/app/check/turn.ts` (+ `turn.test.ts`): record into `e.frames`; remove `stats()`, `fps`, `frameMs`.
- Modify, the renderer: `src/render/arena.ts` (+ `arena.test.ts`): `drawInfo`.
- Modify, the page:
  - `src/app/play/engine.ts`: `Engine.frames`, `Running` without `stats`, `sessionDeps` passes `frames`;
  - `src/app/components/DebugOverlay.tsx`; `src/app/play/ui.tsx` (`Stage`'s `stats` prop becomes `readDebug`);
  - `src/app/play/[drill]/PlayClient.tsx` (also its ticket-wait `Running`), `src/app/play/custom/[id]/CustomPlayClient.tsx`, `src/app/finder/FinderClient.tsx`, `src/app/check/CheckClient.tsx`;
  - `e2e/play.spec.ts`.

**Interfaces:**
- Consumes: the rAF timestamp passed to `TaskDeps.raf`'s callback; `renderer.info.render.calls` and `.triangles`; `InputSource.measuredHz()`.
- Produces:
  ```ts
  // src/game/frames.ts
  export const FRAME_BIN_MS = 0.05;
  export const FRAME_BINS = 2000; // 0 to 100 ms; one more bin holds longer intervals
  export interface FrameReadout { frames: number; fps: number; low1Fps: number; worstMs: number; refreshHz: number; dropped: number; scriptMs: number }
  export function frameReadout(): FrameReadout; // all zero
  export class FrameStats {
    reset(): void;
    frame(ts: number): void; // first thing in a loop callback, with its rAF timestamp
    work(ms: number): void;  // last thing in the callback, with the callback's own time
    read(out: FrameReadout): boolean; // fills out; false before the first interval
  }
  // src/game/session.ts
  export interface TaskDeps { /* as now */ frames?: FrameStats } // SessionStats and Session.stats() are removed
  // src/render/arena.ts
  export interface DrawInfo { calls: number; triangles: number }
  export function drawInfo(): DrawInfo; // zeros
  // Arena gains:
  drawInfo(out: DrawInfo): DrawInfo; // the last render's renderer.info.render
  // src/app/play/debug.ts
  export interface DebugReadout extends FrameReadout, DrawInfo { inputHz: number; gpuMs: number | null }
  export function debugReadout(): DebugReadout;
  export function debugStats(e: Engine | null, out: DebugReadout): boolean; // false before the page's first run; gpuMs null until Task 2
  // src/app/play/engine.ts
  export interface Engine { /* as now */ frames: FrameStats }
  // Running loses stats(). Stage's prop: readDebug: (out: DebugReadout) => boolean
  ```
- Rules (spec A1): fps `1000 × frames / Σ intervals`; `low1Fps` `1000 / p99`, a percentile being its bin's upper edge, or the longest interval when it falls in the overflow bin; `refreshHz` `1000 / p10`; `dropped` sums `round(dt / refresh) − 1` over intervals ≥ 1.5 refresh intervals; `scriptMs` the mean of `work`. The histogram is one `Uint32Array(FRAME_BINS + 1)` made in the constructor; `read` scans it, `frame` never does.

- [ ] **Step 1: Failing tests** in `src/game/frames.test.ts`. Feed timestamps by summing intervals.
  - `a steady 144 Hz run reads 144 fps, a 144 low, 144 hz and no drops`: 1,000 intervals of 1000/144 ms. fps and refreshHz are close to 144 (±0.5); `low1Fps` is within 1 of 144; dropped 0; worstMs about 6.94.
  - `one skipped refresh counts one drop and is the worst frame`: 999 intervals of 1000/144 and one of 2000/144. dropped 1; worstMs about 13.89.
  - `a hitch of three refreshes counts two drops`.
  - `1% low is 1000 over the 99th-percentile interval`: 98 intervals of 1000/240 and 2 of 1000/60. `low1Fps` is within 0.5 of 60.
  - `an interval over 100 ms lands in the overflow bin, and the worst frame stays exact`: one interval of 250 ms among 50 short ones. worstMs 250.
  - `script ms is the mean of work()`.
  - `read is false before two frames, and reset clears everything`.
- [ ] **Step 2:** `npx vitest run src/game/frames.test.ts` → FAIL (no module).
- [ ] **Step 3: Write `FrameStats`** to the rules above.
- [ ] **Step 4:** the same command → PASS.
- [ ] **Step 5: Failing tests for the wiring.**
  - `session.test.ts`:
    - `the session resets deps.frames when it opens and records each rAF timestamp and its work`: harness rAF stamps 0, 7, 14 ms. After 3 frames, `read` gives `frames` 2 and `worstMs` 7.
    - `a session without deps.frames runs as before` (guard).
  - `arena.test.ts` `drawInfo copies the last render's calls and triangles`: set the FakeRenderer's `info.render` before a render.
  - `debug.test.ts`, with an engine double:
    - `false before the page's first run`;
    - `after a run: the frame readout, the arena's draw info and the input rate; gpu ms null`.
  - `turn.test.ts` `the turn check records its frames into the engine's FrameStats`.
  - `e2e/play.spec.ts` `the debug overlay: dashes before a run, the run's numbers after it`:
    - open gridshot (`?e2e=1&seed=1&ms=3000`) and press backquote;
    - the overlay's labels in order are `fps`, `1% low`, `worst ms`, `dropped`, `refresh hz`, `script ms`, `gpu ms`, `input hz`, `draws`, `tris`, and every value is `—`;
    - play the run to its result (`playScript`). Then fps, 1% low, refresh hz, draws and tris are positive numbers; dropped is a whole number; `noSentences` holds.
- [ ] **Step 6:** `npx vitest run src/game src/render src/app` → FAIL. `npx playwright test e2e/play.spec.ts -g "debug overlay"` → FAIL.
- [ ] **Step 7: Wire it.**
  - `startTask`'s `frame(t)` calls `frames.frame(t)` first and `frames.work(now() − begin)` last, on every path, the finishing frame included. `startSession` calls `frames.reset()` when it opens.
  - `startCheck` does the same with `e.frames`.
  - `usePlayEngine` makes `frames: new FrameStats()`; `sessionDeps` passes `frames: e.frames`.
  - Each page passes `readDebug = useCallback((out) => debugStats(engineRef.current, out), [engineRef])`.
  - The overlay keeps one `DebugReadout` in a ref and writes each value to its span's `textContent` every 250 ms. Formats: fps, 1% low, dropped, refresh hz, input hz, draws and tris as whole numbers; worst ms to 1 decimal; script ms and gpu ms to 2; `—` when `debugStats` is false or `gpuMs` is null.
- [ ] **Step 8:** Step 6's commands → PASS. Then the full checks and `e2e/play.spec.ts`, `e2e/check.spec.ts`, `e2e/finder.spec.ts`, `e2e/custom-play.spec.ts`.
- [ ] **Step 9: Commit** `perf: frame stats and debug overlay`.

---

### Task 2: GPU time on the overlay

**Files:**
- Create: `src/render/gpuTimer.ts` and `src/render/gpuTimer.test.ts`.
- Modify: `src/render/arena.ts` (+ `arena.test.ts`); `src/app/play/debug.ts` (+ `debug.test.ts`); the four `Arena` doubles.

**Interfaces:**
- Consumes: `EXT_disjoint_timer_query_webgl2` (`TIME_ELAPSED_EXT`, `GPU_DISJOINT_EXT`); `renderer.getContext()`.
- Produces:
  ```ts
  // src/render/gpuTimer.ts
  export const GPU_QUERIES = 4;
  export const GPU_AWAKE_MS = 1000; // timing runs this long after each read
  export interface GpuTimer {
    begin(now: number): void; // starts a query if awake and one is free
    end(): void;
    read(now: number): number | null; // mean ms of results since the last read; null if none; keeps timing awake
    dispose(): void;
  }
  export function createGpuTimer(gl: WebGL2RenderingContext): GpuTimer | null; // null without the extension
  // Arena gains:
  gpuMs(now: number): number | null; // null without a timer
  ```

- [ ] **Step 1: Failing tests** in `gpuTimer.test.ts`, with a fake `gl` that records query calls and serves results:
  - `null without the extension`;
  - `times nothing until read, then frames for GPU_AWAKE_MS`: no `beginQuery` before a read; begin at read + 10 ms queries; begin at read + 1001 ms does not;
  - `answers the mean of available results in ms and drops a disjoint frame`: results 2,000,000 and 4,000,000 ns give 3; a frame read while `GPU_DISJOINT_EXT` is true is not counted;
  - `never holds more than GPU_QUERIES queries; a frame with none free is not timed`;
  - `dispose deletes its queries`.

  `arena.test.ts` `render is wrapped in the timer's begin and end when the context has the extension`. `debug.test.ts` `gpu ms comes from arena.gpuMs`.
- [ ] **Step 2:** `npx vitest run src/render src/app/play` → FAIL.
- [ ] **Step 3: Write `GpuTimer`.** `createArena` makes one from `renderer.getContext()`. `render` calls `begin` before `renderer.render` and `end` after. `dispose` disposes it. `debugStats` fills `gpuMs` from `e.arena.gpuMs(performance.now())`.
- [ ] **Step 4:** Step 2's command → PASS. Full checks, and `e2e/play.spec.ts`: headless Chromium has no extension, so `gpu ms` stays `—`.
- [ ] **Step 5: Commit** `perf: gpu time on the debug overlay`.

---

### Task 3: The probe

**Files:**
- Create:
  - `playwright.probe.config.ts`;
  - `tsconfig.probe.json`: extends `tsconfig.json`, with its include plus `.next-probe/types/**/*.ts` and `.next-probe/dev/types/**/*.ts`. A probe build points Next at it (`typescript.tsconfigPath`), so the build never rewrites `tsconfig.json`;
  - `perf/framerate.probe.ts` (the runner), `perf/scenarios.ts`, `perf/driver.ts` (the in-page input driver);
  - `perf/trace.ts` and `perf/trace.test.ts`; `perf/summary.ts` and `perf/summary.test.ts`; `perf/config.test.ts`.
- Modify:
  - `next.config.mjs`;
  - `src/app/play/mode.ts` (+ `mode.test.ts`); `src/app/play/engine.ts` (`readMode`, the `__aimverArena` hooks);
  - `vitest.config.mts` (include `perf/**/*.test.ts`); `eslint.config.mjs` (ignore `.next-probe/**`); `tsconfig.json` (exclude `.next-probe`);
  - `.gitignore` (`.next-probe/`, `perf/results/`);
  - `package.json` (`"probe": "playwright test -c playwright.probe.config.ts"`);
  - `e2e/play.spec.ts`.

**Interfaces:**
- Consumes: `FakeInput.emitMove(ts, dx, dy)` and `emitDown(ts)`; `Run` and `anglesTo` from `src/sim` (Node side, as `e2e/scripts.ts`); `withStart`'s settings shape; `browser.startTracing` and `stopTracing`; CDP `HeapProfiler.startSampling` and `stopSampling`.
- Produces:
  ```ts
  // src/app/play/mode.ts
  export function honoursTestMode(nodeEnv: string | undefined, probe: string | undefined): boolean; // nodeEnv !== 'production' || probe === '1'
  // engine.ts readMode: parseMode(location.search, !honoursTestMode(process.env.NODE_ENV, process.env.NEXT_PUBLIC_AIMVER_PROBE))
  // window.__aimverArena gains (test mode only):
  draws: DrawInfo; // filled after each render; `drawn` keeps its shape, so the e2e equality checks hold
  // perf/trace.ts
  export interface TraceEvent { name: string; ph: string; ts: number; dur?: number; pid: number; tid: number; args?: Record<string, unknown> }
  export interface TraceWindow { frames: number; scriptP50: number; scriptP99: number; scriptMax: number; gcMs: number; longestTaskMs: number }
  export function traceWindow(events: readonly TraceEvent[], startMark: string, endMark: string): TraceWindow; // the page's main thread (CrRendererMain) only
  // perf/summary.ts
  export interface ScenarioResult { name: string; frames: number; scriptP50: number; scriptP99: number; scriptMax: number; draws: number; drawsRingLive: number | null; tris: number; bytesPerFrame: number; gcMs: number; longestTaskMs: number }
  export function median(xs: readonly number[]): number;
  export function percentile(xs: readonly number[], p: number): number; // nearest rank
  export function mergeRuns(runs: readonly (readonly ScenarioResult[])[]): ScenarioResult[]; // per scenario, each metric's median
  export function table(rows: readonly ScenarioResult[]): string; // markdown, the spec's columns in its order, — for null
  export function compareTable(base: readonly ScenarioResult[], after: readonly ScenarioResult[]): string; // each cell "before → after"
  // perf/scenarios.ts
  export const SCENARIOS: readonly Scenario[]; // the spec's seven, by name, in its order
  ```
- Values:
  - viewport 1280 × 720, DPR 1, 1 worker, Chromium only, test timeout 10 min, web server timeout 5 min;
  - web server: `npx next build && npx next start -p 3100`, env `NEXT_PUBLIC_AIMVER_PROBE=1` and the three Supabase variables `''`, `reuseExistingServer: false`;
  - warm-up 2 s; windows A and B 6 s each; draw sampling every 50 ms into preallocated typed arrays;
  - heap `samplingInterval` 1024, collected objects included;
  - trace categories `devtools.timeline`, `blink.user_timing`, `v8`;
  - env: `PROBE_ONLY` (comma-separated names), `PROBE_REPEAT` (default 3), `PROBE_LABEL` (default `probe`), `PROBE_BASE` (comma-separated labels, oldest first; for each scenario the last label holding it is its base);
  - output: the table on stdout, and `perf/results/<label>.json` holding every run and the merged rows.

- [ ] **Step 1: Read** in `node_modules/next/dist/docs/`: `distDir`, `typescript.tsconfigPath`, environment variables (load order, `NEXT_PUBLIC_` inlining at build time), and `next start`. Note in the commit message anything that differs from this plan.
- [ ] **Step 2: Failing tests.** First add `perf/**/*.test.ts` to the vitest include, so the new files run.
  - `mode.test.ts` `a probe build honours test mode; a production build without the flag does not`: `('production', '1')` true; `('production', undefined)` false; `('production', '0')` false; `('development', undefined)` true.
  - `perf/config.test.ts` (fresh module per case):
    - `a probe build with a Supabase URL is refused`: importing `next.config.mjs` with the flag `1` and a URL throws;
    - `a keyless probe build uses .next-probe and tsconfig.probe.json`: `distDir` is `.next-probe` and `typescript.tsconfigPath` is `tsconfig.probe.json`;
    - `a normal build keeps the default distDir and tsconfig`.
  - `perf/trace.test.ts`, on synthetic events:
    - `script percentiles come from FireAnimationFrame on the main thread between the marks`;
    - `events on other threads or outside the marks are ignored`;
    - `GC ms sums MinorGC and MajorGC in the window`;
    - `the longest task is the longest RunTask`.
  - `perf/summary.test.ts`:
    - `median and nearest-rank percentile`;
    - `mergeRuns takes each metric's median across runs`;
    - `table has the spec's columns in order, one row per scenario, and — for null`;
    - `compareTable writes before → after`.
  - `e2e/play.spec.ts` `the test hooks report draws`: after the idle render, `__aimverArena.draws.calls` and `.triangles` are positive.
- [ ] **Step 3:** `npx vitest run src/app/play perf` → FAIL. `npx playwright test e2e/play.spec.ts -g "test hooks"` → FAIL.
- [ ] **Step 4: Write** `honoursTestMode`, `readMode`, the hook, `next.config.mjs` (the throw, `distDir` and `typescript.tsconfigPath` only under the flag), `tsconfig.probe.json`, `trace.ts`, `summary.ts`, and the other config changes (eslint, tsconfig, `.gitignore`, `package.json`).
- [ ] **Step 5:** Step 3's commands → PASS.
- [ ] **Step 6: Write the runner, scenarios and driver** to the spec's A3:
  - scripts built in Node from a mirror `Run` with the page's seed and default settings;
  - the driver on a 4 ms interval (not rAF), sending each due event stamped with its due time, and drift pairs (+1 then −1 counts) at 1 kHz;
  - single-drill scenarios at start `countdown` with `cd=500`; playlist ones at `first shot`, the driver firing each step's first shot when `start-cue` reads `shoot`;
  - window A traced between `performance.mark` calls; window B heap-sampled, its frames counted by the probe's own rAF callback, run only in window B;
  - the per-scenario windows of the spec's A3 (the pause, the end, the restarts);
  - **a scenario fails when it did not reach its state:**
    - `gridshot-hits` sees `drawn.popsVisible > 0` in window A;
    - `clusters-w3` and `-outlines` show 50 visible targets in windows A and B (and 50 hulls with outlines);
    - `playlist-pause`: both windows lie inside the pause;
    - `restarts` counts 16 restarts.
- [ ] **Step 7: Smoke:** `PROBE_REPEAT=1 PROBE_LABEL=smoke npm run probe`. Every scenario passes its state check, and every cell of its row holds a number, except `draws, ring live` where no ring lives and `playlist-end`'s B/frame. `git status` is clean.
- [ ] **Step 8: Production check:** with the keys empty and no flag, `npx next build && npx next start -p 3100`. A one-off headless Chromium script opens `/play/gridshot?e2e=1` and finds `window.__aimverInput` and `window.__aimverArena` undefined once `click to start` shows. Stop the server. Note the result for As built.
- [ ] **Step 9:** full checks. **Commit** `perf: framerate probe`.

---

### Task 4: The look check

**Files:**
- Create: `scripts/look.mts`.
- Modify:
  - `src/app/dev/still/scene.ts` (+ `scene.test.ts`);
  - `src/app/dev/still/[name]/page.tsx`;
  - `src/render/arena.ts` (`ArenaHooks.fullDetail`, no effect yet);
  - `package.json` (`"look": "node scripts/look.mts"`).

**Interfaces:**
- Consumes: `STILL_NAMES`, `stillScene`, `DEFAULT_DISPLAY`, `resolveDisplay`.
- Produces:
  ```ts
  // src/app/dev/still/scene.ts
  export const STILL_LOOKS = ['default', 'outlined', 'flat'] as const;
  export type StillLook = (typeof STILL_LOOKS)[number];
  export function isStillLook(v: unknown): v is StillLook;
  export function lookDisplay(look: StillLook): DisplaySettings; // DEFAULT_DISPLAY; outlined: outline.on true; flat: shading 'flat'
  // page.tsx: reads ?look= (default 'default') and &detail=full from location.search inside its effect
  window.__aimverStillPng?: () => string; // redraws, then canvas.toDataURL('image/png')
  // src/render/arena.ts
  export interface ArenaHooks { /* as now */ fullDetail?: boolean } // pins every sphere at 48 × 32; until Task 7 every sphere is
  ```
- Values: capture size 640 × 360 (the still's); 7 names × 3 looks × 2 detail settings = 42 PNGs, named `<name>-<look>.png` and `<name>-<look>-full.png`; a pixel changes when its largest channel difference is over 8; the full-detail gate is 0.05% of pixels (115). The diff image paints changed pixels red over the after image at 30% brightness. Output goes to `<after>/diff/`. `compare` exits 1 when any full-detail still fails the gate.

- [ ] **Step 1: Failing tests** in `scene.test.ts`:
  - `lookDisplay: default is DEFAULT_DISPLAY; outlined turns the outline on and nothing else; flat sets flat shading and nothing else`;
  - `isStillLook`;
  - `scripts/look.mts has this module's names and looks`, read as text, as the stills script's test does.
- [ ] **Step 2:** `npx vitest run src/app/dev` → FAIL.
- [ ] **Step 3: Write** `lookDisplay`, the page's query reading and `__aimverStillPng`, the hook declaration, and `scripts/look.mts`. It imports no app module (Node type stripping, as `scripts/stills.mts`). It starts `next dev` on 3100 as `stills.mts` does, or uses `LOOK_URL`. `capture <dir>` writes the 42 PNGs. `compare <before> <after>` prints one line per still (changed pixels, largest difference) and writes the diffs.
- [ ] **Step 4:** Step 2's command → PASS.
- [ ] **Step 5: Self-check** (alone, port 3100 free):
  - `npm run look -- capture .superpowers/look/selfcheck`;
  - compare the dir with itself: every still reports 0 changed pixels, exit 0;
  - copy it, overwrite `clusters-default-full.png` with `gridshot-default-full.png`, and compare: that still fails the gate, exit 1.
- [ ] **Step 6:** full checks. **Commit** `perf: look check`.

---

### Task 5: Baseline

**Files:** Modify: the spec's "How success is judged" baseline table.

- [ ] **Step 1:** Clean tree at Task 4's commit. Note its short hash.
- [ ] **Step 2:** `npm run look -- capture .superpowers/look/before` (alone).
- [ ] **Step 3:** `PROBE_LABEL=baseline npm run probe` (alone, 3 runs).
- [ ] **Step 4:** Fill the baseline table and its commit hash in the spec. Check the numbers against the code: `clusters-w3` draws about 50 for targets plus the static scene, tris about 148,800 plus the static scene. Explain any gap in a line under the table.
- [ ] **Step 5: Commit** `docs: framerate baseline` (the spec only).

---

### Task 6: Hit rings in one pass (B1)

**Files:** Modify: `src/render/arena.ts` (+ `arena.test.ts`).

**Interfaces:** none new. Each ring material gains `forceSinglePass: true`; its `side` stays `DoubleSide`.

- [ ] **Step 1: Failing tests** in `arena.test.ts`:
  - `every hit ring material is single-pass and double-sided`;
  - `the warm-up compiles a single-pass ring`: the FakeRenderer's warm-up record holds a ring material with `forceSinglePass` true.
- [ ] **Step 2:** `npx vitest run src/render/arena.test.ts` → FAIL.
- [ ] **Step 3:** Set it.
- [ ] **Step 4:** → PASS. Full checks and `e2e/display.spec.ts`.
- [ ] **Step 5: Probe:** `PROBE_ONLY=gridshot,gridshot-hits PROBE_LABEL=b1 PROBE_BASE=baseline npm run probe`. Expected: `gridshot-hits` B/frame near `gridshot`'s; `draws, ring live` one per live ring. Add the row to the spec's per-fix table.
- [ ] **Step 6: Commit** `perf: hit rings in one pass` (code and spec).

---

### Task 7: Instanced targets, sphere detail, unchanged targets skipped (B2, B4)

**Files:**
- Create: `src/render/detail.ts` and `src/render/detail.test.ts`.
- Modify: `src/render/arena.ts` (+ `arena.test.ts`).

**Interfaces:**
- Consumes: `PARAM_BOUNDS` (radius 0.05 to 1.5, distance 4 to 16); `EYE`; `outlineScale`; `ArenaHooks.fullDetail`.
- Produces:
  ```ts
  // src/render/detail.ts
  export const DETAIL_LEVELS = [8, 12, 16, 24, 32, 48] as const;
  export type DetailLevel = (typeof DETAIL_LEVELS)[number];
  export const DETAIL_ERROR_PX = 0.5;
  export function heightSegments(n: DetailLevel): number; // round(2n / 3)
  export function faceAngle(n: DetailLevel): number; // √((π/n)² + (π/(2·heightSegments(n)))²), radians
  export function edgeStretch(vfovRad: number, aspect: number): number; // 1 + tan²θ, tanθ = tan(vfov/2)·√(1 + aspect²)
  export function projectedRadiusPx(r: number, d: number, vfovRad: number, bufferHeight: number): number; // (r/√(d² − r²)) / tan(vfov/2) · bufferHeight/2; Infinity when d ≤ r
  export function sphereDetail(radiusPx: number, stretch: number): DetailLevel; // smallest n with radiusPx·stretch·(1 − cos faceAngle(n)) ≤ DETAIL_ERROR_PX, else 48
  ```
- Arena internals (spec B2, B4):
  - per level, one target `InstancedMesh` and one hull `InstancedMesh`, each for 100 instances, `frustumCulled = false`, `instanceMatrix` with `DynamicDrawUsage`;
  - instance matrix: position and uniform scale (r for a target, `outlineScale` for a hull), written straight into `instanceMatrix.array`;
  - `count` per mesh, `visible = count > 0`;
  - a target's level uses its hull's radius when outlines are on; target and hull share it;
  - `setTargets` keeps the last written x, y, z, r and count. It writes nothing when they match and no resize, fov or outline change came since. Otherwise it rewrites and uploads only the used range (`addUpdateRange(0, count × 16)`);
  - `ArenaDrawn.visibleTargets` and `visibleHulls` are instance totals;
  - `warm()` draws every level lit with every hull level and a ring, then every level flat.

- [ ] **Step 1: Failing tests** in `detail.test.ts`:
  - `levels: height segments 5, 8, 11, 16, 21, 32 and triangles 64, 168, 320, 720, 1280, 2976`, the triangles counted from `new SphereGeometry(1, n, heightSegments(n))`;
  - `edge stretch at 103° horizontal, 16:9 is 3.08`, with vfov from `verticalFovDeg(103, 'horizontal', 16/9)`;
  - `clusters' smallest target at 720p is 3.27 px`: `projectedRadiusPx(0.09, 14, vfov, 720)`;
  - `picks the coarsest level within half a pixel`:

    | radius px | stretch | level |
    |---|---|---|
    | 3.27 | 3.08 | 16 |
    | 10.9 | 3.08 | 24 |
    | 21.2 | 3.08 | 32 |
    | 31.8 | 3.08 | 48 |
    | 0 | 3.08 | 8 |
    | Infinity | 3.08 | 48 |
  - `every radius and distance in the parameter bounds gets a level within half a pixel` (Review Focus 5):
    - r from 0.05 to 1.5 and d from 4 to 16 in 40 steps each;
    - buffer heights 360, 720, 1080, 1440, 2160; vertical fov 40° to 100°; aspects 4:3, 16:9, 21:9;
    - each level is 48 or meets the bound;
    - each level is either 8 or a coarser level fails the bound.
- [ ] **Step 2: Failing tests** in `arena.test.ts`:
  - `gridshot's five targets draw as one instanced mesh of five`;
  - `mixed sizes draw one mesh per level with the right counts` (Review Focus 5): r 0.1 and 1.0 at d 14 at 720p give two levels with counts 1 and 1;
  - `outlined targets: the hull mesh shares the target's level and count`;
  - `instanced meshes are not frustum-culled`;
  - `ArenaDrawn counts instances` (guard);
  - `unchanged targets write and upload nothing`: the `instanceMatrix` version is unchanged after a second `setTargets` with equal values;
  - `a moved target rewrites and uploads only the used range`;
  - `a resize with unchanged targets rewrites the hulls` (Review Focus 3);
  - `a fov or outline change with unchanged targets rewrites`;
  - `fullDetail pins every target at 48`;
  - `the warm-up draws every level, lit and flat, every hull level and a ring, and leaves the scene as it was`. This replaces today's warm-up test.
- [ ] **Step 3:** `npx vitest run src/render` → FAIL.
- [ ] **Step 4: Write** `detail.ts` and the arena changes. The pool's 100 target and hull meshes and the shared 48 × 32 sphere go.
- [ ] **Step 5:** → PASS. Full checks; `e2e/display.spec.ts`, `e2e/play.spec.ts`, `e2e/determinism.spec.ts`, `e2e/finder.spec.ts`.
- [ ] **Step 6: Look check:**
  - `npm run look -- capture .superpowers/look/b2`;
  - `npm run look -- compare .superpowers/look/before .superpowers/look/b2`;
  - every full-detail still passes the gate;
  - view each default-set diff: changed pixels lie only on target and hull edges;
  - record the counts in the per-fix row.
- [ ] **Step 7: Probe:** `PROBE_ONLY=gridshot,clusters-w3,clusters-w3-outlines PROBE_LABEL=b2 PROBE_BASE=baseline,b1 npm run probe`. Expected at 720p: `clusters-w3` tris about 16,000 plus the static scene, and 49 fewer draws; with outlines about 72,000. Add the row.
- [ ] **Step 8: Commit** `perf: instanced targets with fitted sphere detail`.

---

### Task 8: A static scene and merged scenery (B3, B5)

**Files:** Modify: `src/render/arena.ts` (+ `arena.test.ts`); `src/render/blocks.ts` (+ `blocks.test.ts`).

**Interfaces:**
- Consumes: `BLOCKS`; `mergeGeometries` from `three/addons/utils/BufferGeometryUtils.js`.
- Produces:
  ```ts
  // src/render/blocks.ts
  export function sceneryGeometries(): { pillars: BufferGeometry; low: BufferGeometry }; // the nine boxes translated into place and merged per material
  ```
- Rules: `scene.matrixAutoUpdate = false`, and the same on every object under it, each calling `updateMatrix()` once where it is placed. The camera is not under the scene and keeps updating. A ring updates its matrix when claimed and on each frame it is live.

- [ ] **Step 1: Failing tests:**
  - `arena.test.ts` `the scene and every object under it have matrixAutoUpdate off`;
  - `arena.test.ts` `a render with no live ring composes one matrix, the camera's`: spy on `Matrix4.prototype.compose` during a render;
  - `arena.test.ts` `a live ring updates its matrix each frame`;
  - `arena.test.ts` `scenery is two meshes`;
  - `blocks.test.ts` `the merged scenery has the nine boxes' vertices, normals and triangles`: positions as a sorted multiset, equal to the boxes' world-space vertices within 1e-6.
- [ ] **Step 2:** `npx vitest run src/render` → FAIL.
- [ ] **Step 3: Write it.**
- [ ] **Step 4:** → PASS. Full checks and `e2e/display.spec.ts` (scenery and grid toggles).
- [ ] **Step 5: Look check:** capture `.superpowers/look/b3` and compare with `before`. The full-detail gate passes. The default set's diffs show nothing beyond Task 7's edge pixels. Record the counts.
- [ ] **Step 6: Probe:** `PROBE_ONLY=gridshot,clusters-w3 PROBE_LABEL=b3 PROBE_BASE=baseline,b1,b2 npm run probe`. Expected: 7 fewer draws; script p50 down or level. Add the row.
- [ ] **Step 7: Commit** `perf: static scene and merged scenery`.

---

### Task 9: Log buffers reused (B6)

**Files:** Modify: `src/sim/log.ts` (+ `log.test.ts`); `src/game/session.ts` (+ `session.test.ts`); `src/game/finder.ts` (+ `finder.test.ts`).

**Interfaces:**
- Produces:
  ```ts
  // src/sim/log.ts
  export interface LogArrays { t: Float64Array; dx: Int32Array; dy: Int32Array; kind: Uint8Array }
  export class LogPool {
    take(capacity: number): LogArrays | null; // the kept set if not lent and at least capacity; else null
    give(a: LogArrays): void; // ends the lease; keeps the larger of a and the kept set
    get lent(): boolean;
  }
  export const LOG_POOL: LogPool; // the page's shared pool
  export class LogWriter<C> {
    constructor(cfg: C, capacity?: number, pool?: LogPool); // borrows from pool, else allocates as now
    finish(): RunLog<C>; // copies the used part, then gives the arrays back
    release(): void;     // gives the arrays back with no log; later writes are ignored
  }
  ```
- Rules: a writer gives back once, after `finish` or `release`. A grown writer gives back its grown set. `capacity` reports the arrays' length, which may exceed the request for a pooled writer. Writers without a pool behave exactly as today.

- [ ] **Step 1: Failing tests** in `log.test.ts`:
  - `a pooled writer borrows the kept set and gives it back on finish`;
  - `a finished log keeps its values after the pool's arrays are reused`: finish writer A; writer B on the same pool logs other values; A's log is unchanged and replays to its result;
  - `a second live writer gets fresh arrays`;
  - `release gives the arrays back and later writes are ignored`;
  - `the pool keeps the largest set it is given`;
  - `a pooled writer that grows gives back its grown set and replays exactly`.
- [ ] **Step 2: Failing tests** in `session.test.ts`:
  - `eight restarts in a row reuse one set of log arrays, and every finished log replays to its result` (Review Focus 1): seven aborts, then a finish. A spy on `LOG_POOL.take` sees a set (not null) for sessions 2 to 8. `LOG_POOL.lent` is false after each abort and after the finish. The finished log replays to the session's result;
  - `a lost lock gives the log arrays back`.

  `finder.test.ts` `each block's log comes from the pool and is given back`.
- [ ] **Step 3:** `npx vitest run src/sim src/game` → FAIL.
- [ ] **Step 4: Write it.** `startSession` and the finder pass `LOG_POOL`. `startTask` calls `log.release()` on abort and on lock loss; the finishing frame keeps `log.finish()`.
- [ ] **Step 5:** → PASS. Full checks; `e2e/determinism.spec.ts`, `e2e/play.spec.ts`, `e2e/finder.spec.ts`, `e2e/history.spec.ts`.
- [ ] **Step 6: Probe:** `PROBE_ONLY=restarts,clusters-w3 PROBE_LABEL=b6 PROBE_BASE=baseline,b1,b2,b3 npm run probe`. Expected: `restarts` GC ms and longest task down. Add the row.
- [ ] **Step 7: Commit** `perf: reuse input log buffers`.

---

### Task 10: Playlist end and pause (B7)

**Files:**
- Create: `src/app/play/paint.ts` and `src/app/play/paint.test.ts`.
- Modify:
  - `src/render/arena.ts` (+ `arena.test.ts`): `needsRender`;
  - `src/game/playlist.ts` (+ `playlist.test.ts`);
  - `src/app/play/[drill]/PlayClient.tsx` (imports `afterNextPaint`);
  - `src/app/play/custom/[id]/CustomPlayClient.tsx`;
  - the four `Arena` doubles; `e2e/custom-play.spec.ts`.

**Interfaces:**
- Produces:
  ```ts
  // src/app/play/paint.ts
  export function afterNextPaint(fn: () => void): void; // moved from PlayClient: rAF, then setTimeout 0
  export function eachTask<T>(items: readonly T[], fn: (item: T, i: number) => void, alive: () => boolean): void; // one item per setTimeout(0) task, in order; stops once alive() is false
  // Arena gains:
  needsRender(): boolean; // true after setTargets that wrote, setDisplay, a resize that changed the size, setVerticalFov, setMarker or pop since the last render, or while a ring is live
  ```
- Rules:
  - `onEnd` builds rows with `analysis: null`, shows the result, then `afterNextPaint(() => eachTask(steps, …, () => engineRef.current?.runId === runId))`. Each step's analysis is set into its row with a functional `setResult`.
  - The save's later `setResult` keeps the current rows (a functional update), so landed analyses are not lost.
  - The pause renders on its first frame, then only when `arena.needsRender()`.

- [ ] **Step 1: Failing tests:**
  - `paint.test.ts` (fake timers): `eachTask runs one item per task, in order`; `eachTask stops once alive is false`; `afterNextPaint runs after a frame and a task`;
  - `arena.test.ts`: `needsRender is true after each kind of change and false after a render`; `needsRender stays true while a ring is live`;
  - `playlist.test.ts`: `the pause draws its first frame, then only when the arena needs it`; `the pause draws again after a resize, and not otherwise` (Review Focus 3);
  - `e2e/custom-play.spec.ts` `the playlist result fills every step's graph after it shows` (guard): each row's sparkline gets a path.
- [ ] **Step 2:** `npx vitest run src/app/play src/render src/game` → FAIL. `npx playwright test e2e/custom-play.spec.ts -g "fills every step"` → PASS (guard).
- [ ] **Step 3: Write it.**
- [ ] **Step 4:** → PASS. Full checks; `e2e/custom-play.spec.ts`, `e2e/play.spec.ts`.
- [ ] **Step 5: Probe:** `PROBE_ONLY=playlist-pause,playlist-end PROBE_LABEL=b7 PROBE_BASE=baseline,b1,b2,b3,b6 npm run probe`. Expected: `playlist-pause` script p50 near zero; `playlist-end` script max and longest task down. Add the row.
- [ ] **Step 6: Commit** `perf: playlist analysis after paint, idle pause`.

---

### Task 11: Mouse listeners only while locked (B8)

**Files:** Modify: `src/input/pointerLock.ts` (+ `pointerLock.test.ts`).

**Interfaces:** none new. Internals: the move and down listeners (`pointer`) and the lock-change and visibility listeners (`relay`) attach separately.
- `lock()` attaches both.
- `pointer` detaches on: a lock change to none with no `lock()` pending; the page hidden; `unlock()`; a refused lock.
- `pointer` re-attaches on a lock change to the locked element.
- `relay` stays until `dispose`.
- `setSink(non-null)` and `onLockLost` attach `relay` only.

- [ ] **Step 1: Failing tests** (jsdom):
  - `no move listener before the first lock`;
  - `the move listener goes when the lock does, and returns with the next lock`;
  - `a lock change to none while a lock() is pending leaves the move listener attached` (Review Focus 2);
  - `hiding the page removes the move listener; the lock change listener stays`;
  - `onLockLost still fires after the pointer listeners are gone` (guard);
  - `dispose removes everything` (guard).
- [ ] **Step 2:** `npx vitest run src/input` → FAIL.
- [ ] **Step 3: Write it.**
- [ ] **Step 4:** → PASS. Full checks; `e2e/play.spec.ts`, `e2e/custom-play.spec.ts`, `e2e/check.spec.ts`.
- [ ] **Step 5: Probe:** `PROBE_ONLY=gridshot PROBE_LABEL=b8 PROBE_BASE=baseline,b1,b2,b3,b6,b7 npm run probe`. The probe drives the fake input, so expect no change; record it so. The gain is off-run JavaScript and garbage. Add the row.
- [ ] **Step 6: Commit** `perf: pointer listeners only while locked`.

---

### Task 12: Fresh start (B9)

**Files:** Modify: `src/render/arena.ts` (+ `arena.test.ts`); `src/render/crosshair.ts` (+ `crosshair.test.ts`).

**Interfaces:** none new. Internals:
- `resize()` keeps the last buffer w, h and aspect. It calls `setSize` only when w or h changed, the camera's projection only when the aspect changed, and the hull refresh only when the CSS height changed.
- `mountCrosshair` keeps a `WeakSet` of elements whose computed position was checked, and a `WeakMap` from element to the `JSON.stringify` of the crosshair settings it shows. Equal settings do nothing.

- [ ] **Step 1: Failing tests:**
  - `arena.test.ts`: `resize skips setSize when the buffer size is unchanged`; `a changed size calls setSize once` (guard);
  - `crosshair.test.ts`: `a second mount with the same settings keeps the SVG and reads no style`; `changed settings rebuild the SVG` (guard); `a new element is checked once`.
- [ ] **Step 2:** `npx vitest run src/render` → FAIL.
- [ ] **Step 3: Write it.**
- [ ] **Step 4:** → PASS. Full checks; `e2e/play.spec.ts`, `e2e/settings.spec.ts` (crosshair preview).
- [ ] **Step 5: Probe:** `PROBE_ONLY=restarts PROBE_LABEL=b9 PROBE_BASE=baseline,b1,b2,b3,b6,b7,b8 npm run probe`. Expected: longest task at start down or level. Add the row.
- [ ] **Step 6: Commit** `perf: fresh start skips unchanged resize and crosshair`.

---

### Task 13: Render scale and anti-aliasing settings (C)

**Files:**
- Modify, settings:
  - `src/store/settings.ts` (+ `settings.test.ts`);
  - `src/app/settings/logic.ts` (+ `logic.test.ts`);
  - `src/app/settings/sections/Display.tsx`, `src/app/settings/sections/DisplayPreview.tsx`.
- Modify, render: `src/render/display.ts` (+ test), `src/render/view.ts` (+ test), `src/render/arena.ts` (+ test).
- Modify, page and docs:
  - `src/app/play/engine.ts`;
  - `e2e/display.spec.ts`, `e2e/settings.spec.ts`;
  - `docs/superpowers/specs/2026-12-03-display-settings-design.md`: one line under its non-goals saying the owner's yes on 2026-12-06 put render scale in scope (this pass's spec).

**Interfaces:**
- Produces:
  ```ts
  // src/store/settings.ts
  export type RenderScale = 100 | 75 | 50;
  export const RENDER_SCALES: readonly RenderScale[]; // [100, 75, 50]
  export interface PerformanceSettings { renderScale: RenderScale; antialias: boolean; fpsCounter: boolean }
  // DisplaySettings gains performance; DEFAULT_DISPLAY.performance = { renderScale: 100, antialias: true, fpsCounter: false }; display(v) repairs it
  // src/app/settings/logic.ts
  export function withPerformance(s: Settings, p: Partial<PerformanceSettings>): Settings;
  // src/render/display.ts
  export interface ResolvedDisplay { /* as now */ renderScale: 1 | 0.75 | 0.5 }
  // src/render/view.ts
  export function renderSize(cssW: number, cssH: number, dpr: number, scale?: number): { w: number; h: number }; // round(css × min(dpr, 2) × scale), at least 1; scale defaults to 1
  // src/render/arena.ts
  export interface ArenaOptions { antialias?: boolean } // default true
  export function lowLatencyContext(canvas: HTMLCanvasElement, opts?: ArenaOptions): WebGL2RenderingContext | null;
  export function createArena(canvas: HTMLCanvasElement, hooks?: ArenaHooks, opts?: ArenaOptions): Arena;
  ```
- Rules:
  - `setDisplay` resizes when `renderScale` changed.
  - `usePlayEngine` passes `{ antialias: getSettings().display.performance.antialias }` once, when it makes the arena.
  - The preview's canvas component is keyed on `antialias`, so a change remakes it and its context; the old context is lost first.
  - Display tab: a `performance` group after `map` and before reset, with rows `render scale` (`100%` · `75%` · `50%`), `anti-aliasing` (`on` · `off`), `fps counter` (`off` · `on`), using `Options`.

- [ ] **Step 1: Failing unit tests:**
  - `settings.test.ts`:
    - `the default performance settings are 100%, anti-aliasing on, counter off`;
    - `performance: a doc without it, with wrong types, or with an unknown scale loads the defaults for what is wrong` (Review Focus 4): no key → defaults; `renderScale: 60` → 100 with the rest kept; `antialias: 'yes'` → true; `fpsCounter: 1` → false; an unknown key inside is dropped; the other display keys are unchanged;
  - `logic.test.ts`: `withPerformance sets one key`; `resetDisplay resets performance`;
  - `display.test.ts`: `renderScale resolves 100, 75, 50 to 1, 0.75, 0.5`;
  - `view.test.ts`: `renderSize scales after the dpr cap` (1280 × 720 at dpr 3 and scale 0.5 → 1280 × 720); `scale 0.75 rounds`;
  - `arena.test.ts`:
    - `a render scale change resizes the drawing buffer`;
    - `anti-aliasing off asks for antialias false, and the renderer gets the same`;
    - `the default context attributes are unchanged` (guard): the existing attribute test with no options.
- [ ] **Step 2: Failing e2e tests** in `display.spec.ts`:
  - `the performance group: its labels, the defaults pressed, and reset restores them`;
  - `render scale 50% halves the drawing buffer at the next run start`: canvas width 640 at the 1280 viewport, and 1280 again after 100%;
  - `anti-aliasing off reaches a play page opened after it`: the canvas's `getContextAttributes().antialias` is false;
  - `the preview follows render scale and anti-aliasing at once`.
- [ ] **Step 3:** `npx vitest run src/store src/render src/app/settings` → FAIL; `npx playwright test e2e/display.spec.ts -g "performance|render scale|anti-aliasing|preview follows"` → FAIL.
- [ ] **Step 4: Write it.** Add the line to the 2026-12-03 spec.
- [ ] **Step 5:** → PASS. Full checks; `e2e/display.spec.ts`, `e2e/settings.spec.ts`, `e2e/sync.spec.ts`. `noSentences` and `labelCaseOk` hold on the settings page.
- [ ] **Step 6: Look check:** capture `.superpowers/look/c` and compare with `b3`. Every still is identical: the defaults draw as before.
- [ ] **Step 7: Commit** `feat: render scale and anti-aliasing settings`.

---

### Task 14: Fps counter (C)

**Files:** Modify: `src/game/frames.ts` (+ test); `src/game/session.ts` (+ test); `src/app/check/turn.ts` (+ test); `src/app/play/engine.ts`; `src/app/play/ui.tsx`; `src/app/globals.css`; `e2e/play.spec.ts`; `perf/framerate.probe.ts` (`PROBE_FPS_COUNTER=1` stores the counter on).

**Interfaces:**
- Produces:
  ```ts
  // src/game/frames.ts
  export const COUNTER_MS = 500;
  export const FPS_TEXT: readonly string[]; // 'fps 0' to 'fps 999', made once
  // FrameStats gains:
  counter(el: HTMLElement | null): void; // where the counter writes; null for none
  end(): void; // a session stopped: clears the counter's text; keeps the element for the next session
  ```
- Rules:
  - Inside `frame(ts)`, every `COUNTER_MS` it counts the frames since the last update and writes `FPS_TEXT[min(n, 999)]` only when the number changed.
  - `startTask`'s `stop()` and the turn check's stop call `end()`.
  - `Stage` holds an empty `<div data-testid="fps">` at the bottom right with the HUD's halo.
  - `lockForRun` calls `e.frames.counter(settings.display.performance.fpsCounter ? lockEl.querySelector('[data-testid="fps"]') : null)`.

- [ ] **Step 1: Failing tests:**
  - `frames.test.ts`: `the counter writes fps 144 once per 500 ms, only when the number changes` (a fake element counts `textContent` writes); `end clears the text and keeps the element`; `no element, nothing written`;
  - `session.test.ts` `the session clears the counter when it stops, finished or aborted`;
  - `turn.test.ts` `the turn check clears the counter when it stops`;
  - `e2e/play.spec.ts` `fps counter on: fps and a number during a run, empty on the result; off: empty throughout`: the text matches `^fps \d+$` while playing.
- [ ] **Step 2:** `npx vitest run src/game src/app/check` → FAIL; `npx playwright test e2e/play.spec.ts -g "fps counter"` → FAIL.
- [ ] **Step 3: Write it.**
- [ ] **Step 4:** → PASS. Full checks; `e2e/play.spec.ts`, `e2e/custom-play.spec.ts`, `e2e/check.spec.ts`, `e2e/screens.spec.ts`.
- [ ] **Step 5: Probe:** `PROBE_FPS_COUNTER=1 PROBE_ONLY=gridshot PROBE_LABEL=c-counter PROBE_BASE=baseline,b1,b2,b3,b6,b7,b8,b9 npm run probe`. B/frame and script p50 stay level. Record in As built.
- [ ] **Step 6: Commit** `feat: fps counter`.

---

### Task 15: Full check and As built

**Files:** Modify: the spec (after table, per-fix table, As built).

- [ ] **Step 1:** All suites, one at a time: `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, `npx playwright test` (full, 2 workers), `npm run build`.
- [ ] **Step 2:** `PROBE_LABEL=after PROBE_BASE=baseline npm run probe`. Fill the after table and its commit hash.
- [ ] **Step 3:** `npm run look -- capture .superpowers/look/after` and compare with `before`. The full-detail set passes. View the default set's diffs.
- [ ] **Step 4: Check against the spec's expectations** under "How success is judged". Explain each miss in one line.
- [ ] **Step 5: Write As built:**
  - what changed from the spec, and why;
  - the production check's result (Task 3, Step 8);
  - the look check's counts;
  - the counter's probe result (Task 14);
  - any trace event names that differed;
  - the owner's checklist, unchanged, for the controller to hand on.
- [ ] **Step 6: Commit** `docs: framerate pass as built`.

---

### Task 16: Opt-in low latency (D, separate)

Built only after Task 15 is committed. The owner's check decides whether it stays.

**Files:**
- Modify: `src/store/settings.ts` (+ test); `src/render/arena.ts` (+ test); `src/app/play/engine.ts`; `src/app/play/debug.ts` (+ test); `src/app/components/DebugOverlay.tsx`; `src/app/settings/sections/Display.tsx`; the four `Arena` doubles; `e2e/display.spec.ts`, `e2e/play.spec.ts`; the spec's As built.

**Interfaces:**
- Produces:
  ```ts
  // PerformanceSettings gains lowLatency: boolean (default false, repaired)
  // ArenaOptions gains lowLatency?: boolean // desynchronized: true when set
  // Arena gains:
  desynchronized(): boolean; // getContextAttributes().desynchronized
  // DebugReadout gains desync: boolean; the overlay's last row: desync on · off
  ```
- Rules: the play pages pass `lowLatency` with `antialias` when they make the arena. The preview never asks for it. With it off, the context attributes are exactly today's. Display tab: a `low latency` row (`off` · `on`), last in the performance group.

- [ ] **Step 1: Failing tests:**
  - `settings.test.ts` `lowLatency defaults to false and repairs a non-boolean`;
  - `arena.test.ts`: `low latency asks for desynchronized true and nothing else changes`; `off asks for exactly today's attributes` (guard);
  - `debug.test.ts` `desync comes from the arena`;
  - `e2e/display.spec.ts` `the low latency row: off by default, saved when on`;
  - `e2e/play.spec.ts` `the overlay shows desync`; Task 1's overlay label test gains `desync` last.
- [ ] **Step 2:** `npx vitest run src/store src/render src/app/play` → FAIL; `npx playwright test e2e/display.spec.ts e2e/play.spec.ts -g "low latency|desync|debug overlay"` → FAIL.
- [ ] **Step 3: Write it.**
- [ ] **Step 4:** → PASS. Full checks.
- [ ] **Step 5:** Copy the owner's check from the spec's D into As built, under "waiting on the owner", with an empty result line per item.
- [ ] **Step 6: Commit** `feat: opt-in low latency`.

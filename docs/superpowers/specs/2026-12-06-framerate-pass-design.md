# Framerate pass: design

Date: 2026-12-06. Branch `overhaul` at `d3ababd`.

Input:

- **The owner's ask:** "do a framerate pass". A higher and steadier frame rate in the arena during a run, with the lowest input delay. The owner plays on a Windows PC. Development is on an Apple M1 with 8 GB. Players use every kind of machine.
- **The owner's answer on performance settings** (2026-12-06): "yes and do what else you think would help". This yes replaces the non-goal "render scale" in `docs/superpowers/specs/2026-12-03-display-settings-design.md:30`. FPS caps stay a non-goal (below).
- **A frame map** by another agent (`.superpowers/backlog/2026-12-06-frame-map.md`, local, not in the repo). Every claim used here was checked against the code. "Where the frame map is wrong" lists the corrections.

## Intent

A player feels a dropped frame or a late frame before they can name it. Make the arena hold the display's refresh rate on more machines, with fewer long frames and no added delay:

- Measure first, so each fix shows what it bought.
- Remove the work the code already shows is wasted.
- Let a player on a weak machine trade sharpness for frames.
- Give players and the owner the numbers to see it.

## Goals

1. **In-app measurement.** For each run: average fps, 1% low, worst frame, dropped refreshes. With them on the debug overlay (backquote): script time, GPU time where the browser offers it, input rate, draw calls and triangles.
2. **A probe.** Opt-in. It plays scripted runs on a production build and records, per scenario: script time per frame, draw calls, triangles, bytes allocated per frame, GC time and the longest task. Its first run, before any fix, is the baseline.
3. **A look check.** Lossless stills of the arena before and after, compared pixel by pixel.
4. **Fixes B1 to B9** (below).
5. **Performance settings** in the display tab: render scale 100 / 75 / 50%, anti-aliasing on / off, fps counter off / on.
6. **An opt-in `low latency` setting**, off by default, built last and on its own.

## Non-goals

- A desynchronized canvas by default. It tore on the owner's Windows PC and was removed on purpose (commit 2aa792f). D below is opt-in only.
- Rendering in a worker or an OffscreenCanvas.
- Changing the simulation tick, the scoring, the replay format or `RULES_VERSION`.
- Any change a player can see in the arena with every setting at its default, beyond sub-pixel edge differences from sphere detail (B2).
- FPS caps. The browser paces frames to the display; a cap below it only adds delay.
- Skipping draws during a run when nothing moved. Steady work keeps the GPU clocked and the pacing even.
- An audit of real 1 to 8 kHz mice. The probe drives the fake input; the owner's physical-mouse check stays open.
- Regenerating the home stills.

## Anti-goals (a failure even if it works)

- A run's result depends on the frame rate or on any setting here.
- A saved log changes after its run ended (B6).
- A first hit stalls again because a new shader variant was not warmed (B1, B2).
- The arena looks different with every setting at its default.
- An input event waits for a frame before it reaches the simulation.
- Test mode reachable in a deployed build (A3).

## What is true today

**Frame loop.**
- One loop per session: `frame()` in `startTask` (`src/game/session.ts:405-452`), on `requestAnimationFrame`. It ignores the rAF timestamp and reads `performance.now()`.
- Per frame: advance the run, `arena.setTargets(run.targets())` (always, `:430`), `arena.render(aim)`, then HUD text, written only when it changes.
- Input and scoring run in the event handlers (`sink.move`, `sink.down`, `:353-393`). The frame draws the aim that exists when it starts.
- The pause between playlist steps has its own loop. It draws an unchanged frame every rAF for 3 s (`src/game/playlist.ts:104-120`).

**Measurement.** The debug overlay (`src/app/components/DebugOverlay.tsx`) shows the last frame's script time, an fps moving average (weight 0.1) and the input events of the last second. Nothing else measures frames.

**Renderer** (`src/render/arena.ts`).
- WebGL2, MSAA on, opaque, vsynced (`lowLatencyContext`, `:132-147`). Drawing buffer: CSS size × min(devicePixelRatio, 2) (`src/render/view.ts`).
- 226 objects under the scene: 2 lights, 5 static meshes and line sets, the hidden turn-check marker, a group of 9 scenery boxes (9 draws), 100 target meshes and 100 outline hulls on one `SphereGeometry(1, 48, 32)` (2,976 triangles), and 8 hit rings.
- Every object's local and world matrix is recomputed every frame, hidden ones included.
- One draw per visible target and one more per visible hull. A clusters wave is 50 targets: about 50 draws and 148,800 triangles, twice that with outlines. Wave 3's targets (radius 0.09 at distance 14) are about 3 px in radius at 720p.
- Hit rings are transparent and double-sided. three draws each in two passes and sets `material.needsUpdate` before each pass, so a live ring runs `getProgram` twice a frame: a new parameters object, a cache-key array and a key string each time (`node_modules/three/src/renderers/WebGLRenderer.js:2178-2188`, `:2221-2222`). A ring lives 120 ms after each hit.
- `warm()` draws every material once into one scissored pixel on the first `setDisplay`. It fixed a measured 230 ms first-hit stall.

**Allocation.**
- Each session makes a `LogWriter` of duration × 10 kHz + 1,024 slots at 17 bytes a slot: 2.6 MB for 15 s, 10.2 MB for 60 s, 20.4 MB for clusters (its 120 s cap), 6.8 MB per finder block. A restart with R makes a new one. `finish()` copies the used part.
- `getCoalescedEvents()` makes an array per input event.

**Around the run.**
- Pointer listeners stay attached from the first lock until the page unmounts. On the start and result screens every mouse move still reaches JavaScript at the polling rate.
- A playlist analyses every step's log inside the run's final frame (`src/app/play/custom/[id]/CustomPlayClient.tsx:130-139`). Single drills already wait for the result's first paint (`src/app/play/[drill]/PlayClient.tsx:151-155`).
- Every fresh start calls `arena.resize()`. three's `setSize` assigns `canvas.width` and `canvas.height` even when unchanged, which resets the drawing buffer (`WebGLRenderer.js:685-686`). `mountCrosshair` reads the computed style twice and rebuilds its SVG (`src/render/crosshair.ts:47`).

## Where the frame map is wrong

1. **Static matrices.** The map gives `matrixAutoUpdate = false` as the fix. On the static objects alone it saves nothing: the scene's own `matrixAutoUpdate` makes `updateMatrixWorld` pass `force` to every child, so every world matrix is still recomputed (`node_modules/three/src/core/Object3D.js:1186-1222`). The scene must be static too (B3).
2. **"If WebGL2 is missing, three creates its own context."** three 0.187 supports WebGL2 only. Its own attempt asks for `webgl2` too, and fails.
3. **"5–20 MB is zeroed at every start."** Large typed arrays most likely come from the OS as zero pages, filled on first touch. The cost then lands during the run, as page faults while the log fills, and as GC pressure from external memory. The fix (B6) is the same.
4. **Hit rings (an omission).** A ring always faces the eye, so its back-face pass draws nothing. Today's two passes use the front-side and back-side shader variants. A single pass uses the double-sided variant, a program the warm-up must compile.

## Design

### A. Measure

#### A1. Frame stats

`FrameStats` (new, `src/game/frames.ts`) records one session's frames. Nothing it does per frame allocates.

- `frame(ts)`: at the start of each loop callback, with the rAF timestamp. The interval since the previous frame goes into a histogram of 0.05 ms bins from 0 to 100 ms (2,000 bins), plus one bin for longer intervals. It also keeps the count, the sum and the longest.
- `work(ms)`: at the end of the callback, with the callback's own time (`now() − begin`, as `frameMs` is today). It keeps the sum.
- `reset()`: when a session opens.
- `read(out)`: fills a `FrameReadout`, or answers false before the first interval. The histogram scan happens here, when the overlay polls (4 times a second), never per frame.

| field | meaning |
|---|---|
| `frames` | intervals recorded |
| `fps` | `1000 × frames / sum of intervals` |
| `low1Fps` | `1000 / p99 interval`. A percentile is its bin's upper edge; in the overflow bin, the longest interval |
| `worstMs` | the longest interval |
| `refreshHz` | `1000 / p10 interval`: the display's own interval, estimated from the intervals |
| `dropped` | for each interval of at least 1.5 display intervals, `round(interval / display interval) − 1` |
| `scriptMs` | the mean callback time |

rAF timestamps fall on vsync, so intervals sit near whole multiples of the refresh interval. The 10th percentile is that interval as long as one frame in ten is on time.

**Ownership.**
- The engine owns one (`Engine.frames`), passed to sessions as `TaskDeps.frames`.
- A session resets it when it opens. So it holds the current run, or the last run once it ends. A playlist step is a session. The turn check's loop records into it too.
- `Session.stats()`, `Playlist.stats()`, `FinderRunner.stats()`, `Running.stats()` and `SessionStats` are removed: nothing else reads them. So are the fps moving average and `frameMs` in `session.ts` and `src/app/check/turn.ts`.

#### A2. Debug overlay

The overlay polls `debugStats(engine, out)` every 250 ms, as now. Its rows, in order, labels and numbers only:

`fps`, `1% low`, `worst ms`, `dropped`, `refresh hz`, `script ms`, `gpu ms`, `input hz`, `draws`, `tris`.

- Dashes before the page's first run. After a run ends the overlay keeps that run's numbers until the next run starts, so a whole run can be read from the result screen. The exception is `gpu ms`, `draws` and `tris`: nothing renders after a run ends, so `gpu ms` is a dash on the result screen on any GPU, and `draws` and `tris` are the last frame's, which for clusters has no targets left. Those three are read during the run (see "How success is judged", item 5.1).
- `draws` and `tris`: the last render's `renderer.info.render.calls` and `.triangles`, through `Arena.drawInfo(out)`.
- `gpu ms`: the render wrapped in a `TIME_ELAPSED_EXT` query, where `EXT_disjoint_timer_query_webgl2` exists.
  - `GpuTimer` (new, `src/render/gpuTimer.ts`) reuses at most 4 queries. It reads a result once available, drops it if the GPU reported a disjoint, and answers the mean of the results since the last read.
  - It runs only while read: each read keeps timing on for 1 s. So frames are timed only while the overlay is open.
  - Without the extension (headless Chromium included) the row shows a dash.

#### A3. The probe

Opt-in: `npm run probe`. It is never part of `npm test` or the e2e suite.

**How it runs.**
- `playwright.probe.config.ts`: test dir `perf`, files `*.probe.ts`, 1 worker, Chromium, viewport 1280 × 720 at DPR 1, base URL on port 3100.
- Its web server builds and serves production: `npx next build && npx next start -p 3100`, with `NEXT_PUBLIC_AIMVER_PROBE=1` and the three Supabase variables set empty, as `playwright.config.ts` sets them.
- A probe build honours test mode (`?e2e=1`): the fake input, a fixed seed, length and countdown overrides, and the `__aimverArena` hooks.
  - `readMode` passes `production` false when the build has `NEXT_PUBLIC_AIMVER_PROBE === '1'` (`honoursTestMode`, in `src/app/play/mode.ts`).
  - Next inlines the variable at build time. A normal build compiles the check to "production", as today.
- `next.config.mjs`, when the variable is `1`:
  - `distDir` is `.next-probe`, so a probe build never sits where a real build does;
  - `typescript.tsconfigPath` is `tsconfig.probe.json`, which already lists `.next-probe`'s types, so a probe build never rewrites `tsconfig.json`;
  - the config throws if `NEXT_PUBLIC_SUPABASE_URL` is non-empty. A probe build is always keyless, so its simulated runs reach only that browser's local store.
- `.gitignore` gains `.next-probe/` and `perf/results/`.

**Input.**
- Each scenario's script is built in Node from a mirror `Run` with the page's seed and the default settings, as `e2e/scripts.ts` builds its scripts: a move onto a target, then a click.
- An in-page driver, on a 4 ms interval timer (not rAF), sends each event when its time comes, stamped with that time.
- Between events it sends drift moves at 1 kHz, in pairs that cancel (+1 then −1 counts). The log then grows as a real mouse's does, and the aim at each click is the script's.
- Settings: the defaults, stored before the page loads (as `withStart` does). The single-drill scenarios use start `countdown` with `cd=500`, so the clock starts at a known time after the session opens, as `playScript` assumes. The playlist scenarios keep `first shot`, the default: the pause between steps exists only there. The driver fires each step's first shot when the cue reads `shoot`.

**Scenarios.** Each on a fresh page. Windows begin after 2 s of play.

| name | what plays | what it shows |
|---|---|---|
| `gridshot` | gridshot, drift only, no clicks | the steady state |
| `gridshot-hits` | gridshot, a hit every 60 ms | hit rings always live |
| `clusters-w3` | clusters: waves 1 and 2 cleared at a hit every 40 ms, then wave 3 with drift only | 50 small targets |
| `clusters-w3-outlines` | the same, outlines on | 50 targets and 50 hulls |
| `playlist-pause` | `builtin-precision` with 10 s steps (`ms=10000`) and a 14 s pause (`cd=14000`) | the pause between steps |
| `playlist-end` | `builtin-precision` at its real lengths (45 s steps, the default 3 s pause) | the final frame and the tasks after it, with real-sized logs |
| `restarts` | clusters, restarted with R every 1.5 s | starts |

**Metrics.** Two consecutive windows of 6 s, or the named moment.

- **Window A**, a Chromium trace (`browser.startTracing`, categories `devtools.timeline`, `blink.user_timing` and `v8`), bounded by two `performance.mark` calls:
  - `script p50`, `p99`, `max`: the durations of `FireAnimationFrame` events on the page's main thread, in ms;
  - `frames`: how many there were;
  - `GC ms`: the summed duration of the window's GC events (`MinorGC`, `MajorGC`);
  - `longest task ms`: the longest `RunTask` on the main thread.
- **Window B**, the CDP sampling heap profiler (`HeapProfiler.startSampling`, `samplingInterval` 1024, objects collected by minor and major GC included):
  - `B/frame`: the profile's summed `selfSize`, divided by the frames in the window. The probe counts those frames with its own rAF callback, run only in window B. Window B is not traced, so that callback never enters the script numbers.
- **Throughout**, every 50 ms into preallocated arrays: `calls` and `triangles` from `__aimverArena.draws` (new, filled after each render; `drawn` keeps its shape, so the e2e equality checks hold), and `drawn.popsVisible`. `draws` and `tris` are the medians while no ring is live; `draws, ring live` is the maximum while one is.
- `playlist-pause`: both windows lie in the pause, after 2 s of it. `playlist-end`: window A runs from 4 s before the final frame to 2 s after it; `script max` is the final frame and `longest task` covers the tasks after it; it has no window B (B/frame `—`). `restarts`: window A covers 8 restarts and window B 8 more.
- Each scenario runs 3 times (`PROBE_REPEAT`, default 3). The table shows each metric's median. `PROBE_ONLY` names a subset. `PROBE_BASE` names earlier labels; the table then shows each cell as before → after.
- Output: a markdown table on stdout, and the raw numbers in `perf/results/<PROBE_LABEL>.json`.

**What it cannot see.** Headless Chromium draws with SwiftShader, on the CPU. The probe measures the CPU side (script time, allocation, GC, long tasks) and the draw load (draws, triangles). It does not measure GPU fill, the real frame rate or the input-to-photon delay. Those come from the overlay on a real machine: the owner reads them on the Windows PC ("How success is judged").

#### A4. Look check

`scripts/look.mts`, run by Node as `scripts/stills.mts` is, importing no module of the app. `npm run look -- capture <dir>` and `npm run look -- compare <before> <after>`.

- **Capture.**
  - It starts `next dev` on port 3100, or uses `LOOK_URL`.
  - It opens `/dev/still/<name>?look=<look>` for the 7 still names × 3 looks: `default`; `outlined` (outline on); `flat` (flat shading).
  - It saves `canvas.toDataURL('image/png')` from a new `window.__aimverStillPng()`.
  - A second set adds `&detail=full`, which pins every sphere at today's 48 × 32 (B2).
- **Compare.** It loads each pair in a blank Chromium page. It counts the pixels whose largest channel difference is over 8 (of 255), records the largest difference, and writes a diff image: changed pixels red over a dimmed copy.
- **Gates.**
  - The `detail=full` set: at most 0.05% of a still's pixels change (115 of 640 × 360). Instancing moves the transform maths to the GPU in 32-bit floats, which can flip an MSAA sample on an edge. More than that is a bug.
  - The default set has no number. The reviewer views each before, after and diff image; changed pixels may lie only on target and hull edges. B2's error bound is proven by unit tests.
- Captures live in `.superpowers/look/<label>/` (gitignored). `npm run stills` is not run, and the home stills are not regenerated.

#### A5. Baseline

The probe and the look capture run on the commit before any fix. The numbers replace the dashes in the baseline table ("How success is judged").

### B. Fixes

Each removes work the code shows is wasted. Each stays unless the probe shows it made a number worse. The relevant scenarios run after each fix, and the numbers go in the per-fix table under "How success is judged".

**B1. Hit rings in one pass.**
- `forceSinglePass: true` on each ring material. In three 0.187 it skips the two-pass branch in `prepareMaterial` and `renderObject` (`WebGLRenderer.js:1368`, `:2178`). So no `needsUpdate`, no version bump, no `getProgram`, and one draw.
- The pixels are the same: the ring faces the eye, so the back pass drew nothing, and the ring is unlit.
- The ring now uses the double-sided program. `warm()` draws the real materials, so it compiles that one.
- Expected: `gridshot-hits` B/frame falls to `gridshot`'s; draws fall by one per live ring.

**B2. Targets instanced, with sphere detail that fits the screen.**
- **Levels.** Six spheres, by width segments N = 8, 12, 16, 24, 32, 48, with height segments round(2N/3) = 5, 8, 11, 16, 21, 32. Triangles: 64, 168, 320, 720, 1,280 and 2,976. The last is today's sphere; no target gets more.
- **A target's level** is the coarsest whose silhouette is within 0.5 drawing-buffer pixels of a true sphere anywhere on the screen:
  - projected radius `R = (r / √(d² − r²)) / tan(vfov / 2) × bufferHeight / 2`, with d the distance from the eye (R is unbounded when d ≤ r);
  - edge stretch `k = 1 + tan²θ`, where `tanθ = tan(vfov / 2) × √(1 + aspect²)`. A flat projection draws a sphere at the frame's corner up to k times larger than at the centre;
  - face angle `γ(N) = √((π / N)² + (π / (2h))²)`, with h the level's height segments. The sphere's vertices lie on the true sphere, so the mesh's worst gap from it is at the centre of a face triangle, `R × (1 − cos γ)` in pixels. γ is that triangle's angular circumradius;
  - the level is the smallest N with `R × k × (1 − cos γ(N)) ≤ 0.5`, else 48.
  - With outlines on, R is the hull's, and a target and its hull share the level.
  - The level depends on the target, the fov and the buffer size, never the aim. A shrinking target may change level; the change is under half a pixel.
- **Draws.**
  - Per level, one `InstancedMesh` for targets and one for hulls, each with room for 100 (today's pool).
  - Both have `frustumCulled = false`: their cached bounding sphere would go stale as targets move.
  - A target's instance matrix is its position and uniform scale r. A hull's scale is its outline scale.
  - Only levels in use draw (`visible = count > 0`). At default settings every drill has one level at a time: one draw for all targets, one for all hulls.
- **Examples** at 1280 × 720 and a 103° fov (k = 3.08):
  - clusters wave 3 (R 3.3 px) takes N = 16: 16,000 triangles for the wave, from 148,800;
  - with outlines (hull R about 5.6 px) both take N = 24: 72,000, from 297,600. N = 16 misses the bound by under 1%;
  - gridshot takes N = 32 at 720p (R 21 px) and keeps 48 at 1080p (R 32 px).
- **Warm-up.** `warm()` draws every level with the lit material, then every level with the flat material (two scissored renders), with every hull level and a ring in the first. No level or variant compiles mid-run.
- `ArenaDrawn` keeps its meaning: visible targets and hulls are instance counts.
- `ArenaHooks.fullDetail` (a test hook) pins every sphere at 48, for the look check.

**B3. A static scene.**
- `matrixAutoUpdate = false` on the scene and on every object under it. Each calls `updateMatrix()` once, where it is placed. The camera is not under the scene and keeps updating.
- The instanced meshes stay at the origin. A hit ring updates its matrix when it is claimed, and each frame while it is live.
- After B2 the scene holds about 30 objects, and none recomputes a matrix unless it moved.

**B4. Unchanged targets cost nothing.**
- `setTargets` compares each target's x, y, z and r, and the count, with what it last wrote.
- When nothing changed, and no resize, fov change or outline change came since, it writes nothing and uploads nothing.
- Otherwise it rewrites the instance matrices and uploads each changed mesh's buffer whole (6.4 KB). An update range for the used part would leave garbage on every write in three 0.187, against the rule that nothing a frame runs allocates.
- A moving or shrinking target writes every frame (tracking). Still targets write only after a hit.

**B5. Scenery in two draws.** The 9 boxes are translated into place and merged into one geometry per material, pillars and low blocks (`mergeGeometries` from `three/addons/utils/BufferGeometryUtils.js`). Two draws instead of nine, with the same vertices, normals and flat shading. The function lives in `src/render/scenery.ts`, not `blocks.ts`: `blocks.ts` is imported by the settings code and must stay free of three.js, which loads only with the arena.

**B6. Log buffers reused.**
- `LogPool` (new, in `src/sim/log.ts`) lends one set of the four arrays to one writer at a time. It keeps the largest set it has been given. `LOG_POOL` is the page's shared pool.
- `LogWriter` takes an optional pool. With one, it borrows arrays of at least its capacity. If the pool's set is lent, it allocates its own, as today.
- `finish()` copies the used part (`slice`, as now), then gives the arrays back. A saved log never shares memory with the pool.
- `release()` gives the arrays back without a log, for an aborted session (R, Esc, a lost lock). Later writes to that writer are ignored. `startTask` calls it on abort and on lock loss.
- Sessions and finder blocks use `LOG_POOL`. Every other writer (replays, scripts, tests) keeps its own arrays.
- Cost: the largest log so far (20.4 MB after a clusters run) stays allocated for the page's life instead of becoming garbage.

**B7. Playlist end and pause.**
- **Analysis.** It waits for the result's first paint, then runs one step per task. Each step's row is updated as its analysis lands. It stops if another run has started. Until then a row shows no graph, as a failed analysis already does.
- **Pause.** It draws its first frame, then draws only when `arena.needsRender()` says the next frame would differ: something changed since the last render (targets, display, size, fov, marker), or a hit ring is live. So a fullscreen toggle during the pause, or the last hit's ring, still draws.
- `afterNextPaint` moves from `PlayClient.tsx` into a new `src/app/play/paint.ts`, shared by both play pages, with `eachTask` for the one-step-per-task loop.

**B8. Mouse listeners only while locked.**
- `lock()` attaches the move and click listeners. They are removed when the lock goes: a lock change to none, the page hidden, `unlock()`, or a refused lock. A lock change to none while a `lock()` is pending is a stale event from the old lock and removes nothing. They return when a lock change reports the locked element again.
- The lock-change and visibility listeners stay from the first lock until `dispose`. A playlist pause and the lost-lock callbacks need them.
- They follow the lock, not the sink: Chromium sends raw updates only to a page with a listener, so the listener is attached when the lock is asked for, as today.
- On the start and result screens a mouse move no longer runs JavaScript or makes garbage that a later GC, perhaps mid-run, must collect.

**B9. Fresh start.**
- `resize()` calls `setSize` only when the drawing-buffer size changed, and updates the camera only when the aspect changed.
- `mountCrosshair` reads an element's computed position once for that element's life, and does nothing when the element already shows the same settings.

**Dropped candidates:** none of the nine. Considered and left as they are:
- `getCoalescedEvents()`'s array per event: the API makes it, and skipping the call loses samples.
- three's object sorting: a few items after B2, and the order can change the blending of overlapping rings.
- The turn check's loop: it is not a run.

### C. Performance settings

**Shape.** *Replaced: see "As built", change 1.* `Settings.display.performance = { renderScale: 100 | 75 | 50; antialias: boolean; fpsCounter: boolean }`. Default `{ renderScale: 100, antialias: true, fpsCounter: false }`, so nothing changes for a player who touches nothing. Repaired like the rest: any other `renderScale` is 100, a non-boolean takes its default, and settings without the key load with the defaults.

**Store and sync.** *Replaced: see "As built", change 1. The performance settings are kept per device in their own key and are not in the synced settings; only the reset below still applies. The list is the design as first written.* Carried as every display setting is:
- in the one settings object, saved by `updateSettings`;
- synced as the `settings` doc. The doc is the whole object, with no schema, and it is repaired on the way in (`replaceSettings`);
- reset with the rest by the display tab's `reset`.

An app from before this pass rebuilds the display settings without `performance` when it saves. A player on both then gets the defaults back here: the safe direction.

**Display tab.** A `performance` group after `map`, with the tab's `Options` buttons:

```
performance
  render scale   100% · 75% · 50%
  anti-aliasing  on · off
  fps counter    off · on
```

Test ids follow the tab's rule: `display-render-scale-100%`, `display-anti-aliasing-off`, `display-fps-counter-on`, and so on.

**Render scale.**
- The drawing buffer is CSS size × min(DPR, 2) × scale. The canvas still fills the screen; the browser scales the image up.
- *Replaced: see "As built", change 1.* `ResolvedDisplay.renderScale` is 1, 0.75 or 0.5. `setDisplay` resizes when it changes.
- It applies at page load and at each run start (both call `setDisplay`), and live in the preview.
- Sphere detail (B2) follows the buffer, so a smaller scale also draws fewer triangles.

**Anti-aliasing.**
- MSAA is fixed when a WebGL context is made, so a change needs a new canvas and context.
- A play page makes its arena when it opens, with the setting as it is then. So the setting applies when a play page opens, which going from settings to a drill does. A change made in another tab applies when the play page is next opened.
- The preview is remade when it changes (keyed on it), so it shows at once. The page still holds one context: the old one is released before the new one is made.
- *Replaced: see "As built", change 1.* `createArena(canvas, hooks, { antialias })`. `lowLatencyContext(canvas, { antialias })`, and the `WebGLRenderer` is given the same value.

**Fps counter.**
- When on: `fps 143` at the bottom right of the stage during a run, in the HUD's halo. Empty otherwise.
- `FrameStats` writes it inside the session's own frame. Every 500 ms it counts the frames since the last update and writes the text only if the number changed, from strings made once (`fps 0` to `fps 999`). No timer, no React, no allocation per frame.
- It is cleared when the session stops. The element sits in `Stage`. `lockForRun` gives it to `Engine.frames` when the setting is on, else gives none.

### D. Opt-in low latency (last, separate)

*Replaced: see "As built", change 1.* `Settings.display.performance.lowLatency: boolean`, default false. A `low latency` row, `off · on`, at the end of the performance group.

- **On:** the play pages ask for `desynchronized: true`. Where the browser grants it, frames reach the screen without waiting for the compositor: about a frame less delay, with tearing. It applies when a play page opens. The preview ignores it.
- **Off** asks for exactly today's attributes. `lowLatencyContext`'s existing test holds for the default.
- The overlay gains a `desync` row, `on` or `off`, from `getContextAttributes().desynchronized`, so the owner can see whether the browser granted it.
- **The owner's check on the Windows PC,** before this setting is kept (recorded in As built):
  1. With it on, `desync` reads `on`. If it reads `off`, the browser ignored it, and the setting is removed.
  2. Turning fast in gridshot, in fullscreen (F) and windowed: how much tearing shows, and whether the image ever flickers, goes black or stutters.
  3. After alt-tab away and back, and after a fullscreen toggle: the arena draws normally.
  4. Fps, 1% low and dropped on the overlay, on and off, over a 60 s gridshot run.
  5. Whether it feels faster. The owner decides to keep the setting or remove it.

## Calls made

1. **Frame intervals go into a histogram** of 0.05 ms bins up to 100 ms, with percentiles worked out at read time. Fixed memory for any run length, nothing allocated per frame.
2. **1% low is 1000 divided by the 99th-percentile interval.** It is the common benchmark meaning, and a single number.
3. **The display interval is the 10th-percentile interval, and a drop is each refresh an interval skipped** (`round(interval / refresh) − 1`, from 1.5 refreshes). rAF timestamps fall on vsync.
4. **Stats cover the whole session, free aim and countdown included.** A start hitch is felt while aiming.
5. **The engine owns the recorder, and the overlay keeps the last run's numbers after it ends.** A whole run can then be read from the result screen, except `gpu ms`, `draws` and `tris` (see A2).
6. **`stats()` and `SessionStats` are removed.** Nothing else reads them once the overlay reads the engine.
7. **`script ms` is the run's mean, not the last frame's.** A last-frame value polled four times a second is noise.
8. **GPU time on the overlay** (a further measure). It tells a GPU-bound machine from one that is not, and runs only while the overlay reads it. If wrong: a dash where the extension is missing, or a mean skewed by coarse timer precision; nothing else depends on it.
9. **The probe turns on test mode in a production build through a build-time variable,** in its own `distDir`, refusing Supabase keys. Only test mode can script runs with known seeds.
10. **Script time comes from the trace's `FireAnimationFrame`, not the app's own timer.** It is independent of the code under test, and the same trace gives GC time and long tasks.
11. **Bytes per frame come from the sampling heap profiler, with collected objects included.** Short-lived garbage counts.
12. **The probe runs at 1280 × 720, DPR 1, each scenario 3 times, reporting medians.** Sphere detail depends on the buffer size, so the size is fixed and stated.
13. **Seven scenarios,** adding playlist pause, playlist end and restarts to the brief's three, so B6, B7 and B9 are measured too (a further measure). If wrong: a longer probe run, nothing else.
14. **The look check is lossless PNGs:** an exact gate with sphere detail pinned, and a reviewer's eye for sphere detail. A pixel count cannot tell a sub-pixel edge shift from a real change.
15. **The sphere detail rule:** at most 0.5 drawing-buffer pixels between the mesh and a true sphere anywhere on screen, measured at a face triangle's centre (not an edge's midpoint, which is 1.5 times smaller) and with corner stretch, six levels, never above today's 48 × 32. Sub-pixel by construction; levels change only when targets, fov or size do.
16. **One instanced mesh per level in use, not one for all targets.** Sizes can differ in a run (the finder, shrinking targets); at default settings it is one draw.
17. **Instanced meshes are not frustum-culled.** A stale bounding sphere would hide targets; the GPU clips off-screen ones.
18. **`forceSinglePass` rather than `FrontSide` for the rings.** It keeps today's double-sided semantics and is the documented switch.
19. **The scene itself is static** (map correction 1).
20. **`setTargets` compares values instead of reading a version from the simulation.** The simulation stays untouched.
21. **`LogPool` lends one set at a time and falls back to fresh arrays.** Two live writers can never share arrays; the cost is one set kept for the page's life.
22. **The playlist analyses one step per task after the first paint.** One long task would stall the result's count-up.
23. **The pause draws through `arena.needsRender()`.** A resize or a live ring during the pause still draws.
24. **Listeners follow the lock, not the sink** (B8).
25. **The crosshair skips an identical remount** (a further measure). It removes the SVG rebuild as well as the style reads. If wrong: a stale crosshair after a change; it compares the whole crosshair settings, and its test covers a change.
26. *Replaced: see "As built", change 1. The performance settings are per device and do not sync; the text below is the design as first written.* **Performance settings sync with the account, like every other display setting,** as the brief for this pass directed. The alternative was a per-browser key, as the site's mode and themes have (`src/app/mode.ts`). If wrong: a player with two machines carries one machine's render scale to the other; the fix is moving the keys to a per-browser key.
27. **Render scale multiplies after the DPR cap, and applies at page load and each run start.** The same place resize already runs.
28. **Anti-aliasing applies when a play page opens.** A context's MSAA cannot change; remaking the play page's engine mid-page would tear down input and sound.
29. **The display tab's `reset` resets the performance settings too.** They sit in the display settings.
30. **The fps counter updates every 500 ms inside the session's frame and clears when the session stops.** Readable, with no timer and no allocation.
31. **FPS caps stay a non-goal.** A cap below the display only adds delay.
32. **Low latency is an opt-in last task, with a `desync` overlay row** (a further measure). It is the browser's only lever on presentation delay. If wrong: a player who turns it on sees tearing, or nothing changes; the default is today's context.
33. **The probe runs after each fix,** on the scenarios that fix touches. A regression is found at its own task.

## Left to the builder

- Private helper names and internal shapes not named in the plan's Interfaces blocks.
- The probe's script details within the scenario table: drift pattern, the target order, the exact wave-clearing schedule.
- The trace parsing details, within the event names above. If the installed Chromium names GC events differently, use its names and say so in As built.
- The diff image's styling and the look tool's console output.
- The fps counter's exact offsets and font size, within "bottom right, HUD halo".
- Code comments, as long as they are true.

## How success is judged

**1. The probe tables.** Viewport 1280 × 720, DPR 1, medians of 3 runs. The baseline table is filled by the baseline task, before any fix; the after table by the full check, after B1 to B9.

Baseline (commit: 62f5a78, clean tree; the probe's compare rule with no tolerance on exact columns is already in it). Each cell is the median of 3 runs, then (min–max) where they differ. Raw results: `perf/results/baseline.json` (pass it to `PROBE_BASE=baseline` or `npm run probe:compare -- baseline <new>`; `perf/results/` is git-ignored, but this file was force-added (e08bff2) and is committed, so it survives a fresh clone; most other results files there are local only). Look captures, 56 stills: `.superpowers/look/before/` (also git-ignored).

| scenario | frames | script p50 ms | script p99 ms | script max ms | draws | draws, ring live | tris | B/frame | GC ms | longest task ms |
|---|---|---|---|---|---|---|---|---|---|---|
| gridshot | 357 (351–360) | 0.18 (0.17–0.19) | 0.35 (0.35–0.39) | 0.51 (0.39–0.64) | 17 | — | 9040 | 5566 (5492–5702) | 0.41 (0.32–0.82) | 39.96 (19.55–68.39) |
| gridshot-hits | 327 (316–355) | 0.28 (0.28–0.29) | 0.84 (0.49–1.27) | 3.14 (0.55–4.37) | 17 | 24 (23–33) | 9040 | 29672 (28925–31488) | 3.25 (1.04–5.36) | 96.57 (32.99–147.04) |
| clusters-w3 | 89 (85–94) | 0.31 (0.29–0.32) | 0.62 (0.46–1.25) = max | 0.62 (0.46–1.25) | 64 | — | 148912 | 27013 (26517–28949) | 0.00 (0.00–4.66) | 164.69 (72.81–184.50) |
| clusters-w3-outlines | 52 (49–54) | 0.39 (0.35–0.41) | 2.01 (0.69–2.83) = max | 2.01 (0.69–2.83) | 114 | — | 297712 | 47163 (46403–49406) | 1.07 (0.31–1.37) | 156.62 (129.01–212.58) |
| playlist-pause | 360 (331–360) | 0.17 (0.15–0.19) | 0.35 (0.29–0.85) | 1.02 (0.33–18.33) | 14 | — | 112 | 2843 (2754–3387) | 0.68 (0.51–6.34) | 26.80 (19.55–72.32) |
| playlist-end | 266 (266–267) | 0.15 | 0.33 (0.24–0.38) | 22.57 (14.29–22.61) | 14 | 17 | 3076 | — | 3.29 (2.41–3.76) | 33.91 (26.61–33.97) |
| restarts | 195 (178–206) | 0.27 (0.26–0.30) | 1.46 (1.32–1.87) | 2.27 (2.26–2.41) | 64 | — | 148912 | 36412 (35482–36801) | 5.52 (5.11–8.00) | 143.84 (90.04–157.11) |

Draws, draws while a ring is live and tris are counted from the renderer and are the same every run: one run settles them. Every timing column (frames, script ms, B/frame, GC ms, longest task) varies widely between identical runs under headless Chromium with no real GPU (longest task 20 to 68 ms in `gridshot` alone; GC from 0 to 4.66 ms in `clusters-w3`), so judge a timing change only against the (min–max) range, never on one run; `clusters-w3` and `clusters-w3-outlines` run at 50 to 90 frames in window A, so their p99 is their slowest frame (= max). Check against the code: `clusters-w3` draws 64 = 50 targets + 14 static (floor, wall, 2 grids, frame, 9 scenery blocks) and tris 148,912 = 50 x 2,976 (a 48 x 32 sphere) = 148,800 + 112 static (2 planes x 2 + 9 boxes x 12), the same as `playlist-pause`'s 112, so there is no gap. The static scenery is 9 draws now; B5 merges them into 2, saving the 7 the "After" notes below count.

After (commit: 733144d, clean tree, 3 runs, 11.8 minutes; the owner's own apps running; the load average was not noted at the start, and `uptime` read 8.18, 8.83 and 10.82 (1, 5 and 15 minutes) at 10:52, soon after it ended). Raw results: `perf/results/after.json` (committed, force-added like the baseline's, although the folder is git-ignored). Same columns and form as the baseline table.

| scenario | frames | script p50 ms | script p99 ms | script max ms | draws | draws, ring live | tris | B/frame | GC ms | longest task ms |
|---|---|---|---|---|---|---|---|---|---|---|
| gridshot | 330 (321–360) | 0.18 (0.16–0.20) | 0.29 (0.27–0.34) | 0.32 (0.30–0.35) | 8 | — | 3952 | 3637 (3063–4009) | 0.00 (0.00–0.23) | 28.68 (25.27–49.89) |
| gridshot-hits | 300 (275–337) | 0.22 (0.22–0.26) | 0.35 (0.33–0.43) | 0.59 (0.41–0.79) | 8 | 12 (11–12) | 3952 | 7412 (6123–8145) | 0.44 (0.00–0.53) | 50.54 (28.02–64.98) |
| clusters-w3 | 281 (216–282) | 0.18 (0.18–0.21) | 0.33 (0.30–0.36) | 0.36 (0.35–1.92) | 8 | — | 16112 | 4198 (3768–5656) | 0.00 (0.00–1.62) | 55.10 (50.35–213.77) |
| clusters-w3-outlines | 106 (106–135) | 0.24 (0.20–0.25) | 0.35 (0.31–0.48) | 0.35 (0.32–0.54) | 9 | — | 72112 | 8818 (8192–9098) | 0.00 | 168.12 (112.89–185.37) |
| playlist-pause | 360 (359–360) | 0.07 (0.07–0.08) | 0.19 (0.15–0.23) | 0.23 (0.22–0.26) | 7 | — | 112 | 280 (249–322) | 0.00 | 1.28 (1.00–2.02) |
| playlist-end | 262 (187–266) | 0.14 (0.13–0.20) | 0.25 (0.22–0.90) | 8.10 (2.20–25.19) | 8 | 9 | 832 | — | 7.86 (2.70–31.21) | 29.27 (27.54–107.07) |
| restarts | 388 (320–399) | 0.19 (0.18–0.22) | 0.30 (0.27–0.36) | 0.56 (0.45–1.08) | 8 | — | 36112 | 9874 (6032–11701) | 0.51 (0.37–1.10) | 50.48 (46.31–74.66) |

The probe's own comparison with the baseline printed one worse line: `playlist-end` GC 3.29 → 7.86 ms (base runs 2.41–3.76). As built ("How the expectations came out") says what a rerun and same-session runs of earlier commits showed.

What the after table should show, from the code:
- `clusters-w3`: tris about 16,000 plus the static scene, from about 148,800 plus the same; draws down by 56 (49 target draws and 7 scenery draws).
- `clusters-w3-outlines`: tris about 72,000 plus the static scene; one more draw than `clusters-w3`.
- `gridshot-hits`: B/frame near `gridshot`'s; `draws, ring live` one per live ring above `draws`, not two.
- `playlist-pause`: script p50 near zero (no draw).
- `playlist-end`: script max down by the analysis time; the longest task no longer holds every step's analysis.
- `restarts`: GC ms down; no new log arrays after the first clusters start.

**2. Per fix.** Each fix task adds its row here: the probe scenarios it ran (`PROBE_ONLY`) and the metrics that moved, median before → after, against the latest earlier run of each scenario (`PROBE_BASE`). The rows' result labels (`b1`, `b2c`, `parent-now`, ...) are defined at the start of "As built". What each row compares with differs, and each row says which: B1, B2 (except `b2c`), B3 and B7 compare with the stored baseline or earlier fixes' runs, which were taken hours or a day apart; B6, B8, B9 and the fps counter also name a same-session run of the parent's code.

| fix | commit | scenarios | what moved | look check |
|---|---|---|---|---|
| B1 hit rings in one pass | perf: hit rings in one pass | gridshot, gridshot-hits (b1, 3 runs, vs baseline) | gridshot-hits: B/frame 29672 → 9297 (gridshot 5808); draws with a ring live 24 → 21; script p50 0.28 → 0.20 ms, script max 3.14 → 0.53 ms, GC 3.25 → 0.74 ms. Draws 17 and tris 9040 unchanged. A second run (b1b) was noisy on this machine (frames 154–356): gridshot-hits B/frame 13078, ring-live draws 22. At this commit gridshot-hits B/frame had fallen to about a third but was not yet near gridshot's (9.3k against 5.8k in the first run, 13k in the second); the 4 live rings cost one draw each (17 → 21) | 56 of 56 stills identical (0 changed pixels) |
| B2 instanced targets with sphere detail, B4 unchanged targets skipped | perf: instanced targets with fitted sphere detail | gridshot, clusters-w3, clusters-w3-outlines (b2, 3 runs; clusters-w3 and clusters-w3-outlines vs baseline, gridshot vs b1) | clusters-w3: draws 64 → 15, tris 148912 → 16112 (50 × 320 at N = 16, + 112); frames 89 → 222, B/frame 27013 → 8806. clusters-w3-outlines: draws 114 → 16, tris 297712 → 72112 (target and hull at N = 24); frames 52 → 97, script p99 2.01 → 0.52 ms, B/frame 47163 → 11743. gridshot: draws 17 → 15, tris 9040 → 3952 (N = 32; baseline and b1 both 17 and 9040). Against the stored bases, gridshot script p50 (vs b1 0.20 → 0.22; baseline 0.18) and clusters-w3 script p99 and max (vs baseline 0.62 → 2.08, 4.40) were flagged, again in a rerun (b2b, load average near 40). The parent's code probed in the same session (parent-now) was flagged on the same metrics, and this code against it (b2c) had no worse line: clusters-w3 script p50 0.40 → 0.23, p99 3.13 → 0.40 ms, B/frame 30066 → 5803 (B/frame also falls as frames rise) | Full-detail set: 19 of 28 identical; the other 9 differ by float32 rounding of the instance transform: 1 changed pixel in clusters-outlined-full and ring-outlined-full (gate 115), none over the threshold in the other 7 (largest 1–5). Default set: 69 to 2473 changed pixels a still, all on target and hull silhouettes |
| B3 static scene, B5 scenery in two draws | perf: static scene and merged scenery (merge in `src/render/scenery.ts`) | gridshot, clusters-w3 (b3, 3 runs, vs baseline, b1, b2) | Draws 15 → 8 in both (7 fewer: 9 boxes → 2); tris unchanged (gridshot 3952, clusters-w3 16112). gridshot script p50 0.22 → 0.14 ms, p99 0.37 → 0.23, B/frame 5504 → 3154; clusters-w3 script p50 0.26 → 0.13, p99 2.08 → 0.21, B/frame 8806 → 3753. No worse line | Identical to b2 in all 56 stills (0 changed pixels, largest channel difference 0). Against before: full-detail set 0 or 1 changed pixel a still (gate 115), the gate passes; default set 69 to 2473 changed pixels, on target and hull silhouettes, as at Task 7 |
| B6 log buffers reused | perf: reuse input log buffers | restarts, clusters-w3 (b6, 3 runs; compared with b6-parent, the parent's code probed in the same session) | restarts: GC 4.42 (4.20–4.61) → 0.95 (0.24–2.13) ms; B/frame 11119 → 6928; longest task 33.30 → 32.49 ms (not lower, although the plan expected it to); frames 496 → 516. Draws and tris unchanged (8, 36112). clusters-w3: GC 0.96 (0.83–0.97) → 1.08 (0.00–1.08) ms, flagged worse; in a rerun (b6-rerun) 1.35 (0.99–1.47), flagged again. Per-run values: parent 0.97, 0.83, 0.96; b6 1.08, 0, 1.08; rerun 0.99, 1.47, 1.35. Each window holds one young-generation collection or none; the controller accepted the flag as one collection of slightly different length (the stored baseline's runs range 0 to 4.66 ms). The probe does not see typed arrays, so the fall in restarts B/frame is not explained by the arrays alone | Not a rendering change; not run |
| B7 playlist end and pause | perf: playlist analysis after paint, idle pause | playlist-pause, playlist-end (b7, 3 runs; compared with baseline, b1, b2, b3, b6; no flag) | playlist-pause: draws 14 → 7, B/frame 2843 → 272, longest task 26.80 → 1.96 ms, script p50 0.17 → 0.08 ms, script max 1.02 → 0.28 ms, GC 0.68 → 0.00 ms; tris 112 unchanged (the pause draws its first frame, then only when something changed). playlist-end: script max 22.57 → 2.15 ms, longest task 33.91 → 13.61 ms, draws 14 → 8, ring-live draws 17 → 9, tris 3076 → 832. Every number in this row is against the stored baseline, so the draws and tris moves of both scenarios (14 → 7 and 14 → 8 draws, 3076 → 832 tris) are most likely B5 (the nine scenery boxes merged into two draws, 7 fewer) and, for `playlist-end`'s triangles, B2 (its targets become fitted instanced spheres; `playlist-pause` has no targets), and not B7; of the rest, frames, B/frame, longest task, script p50 and GC are the ones plausibly B7's (the pause stops drawing, the end stops analysing in one frame). `worse: none` | Not a rendering change; not run |
| B8 mouse listeners only while locked | perf: pointer listeners only while locked | gridshot (b8, 3 runs; compared with baseline, b1, b2, b3, b6, b7; parent-now, the parent's code probed in the same session) | The probe and the e2e suites drive `FakeInput`, which goes around these listeners, so the probe cannot show this fix; the jsdom unit tests in `pointerLock.test.ts` are its only guard. Draws and tris identical (8, 3952). Script max ms was flagged worse: 0.28 → 0.32 (base runs 0.26–0.28) in the first run, and 0.25 → 0.32 against parent-now in the last (parent-now's three runs 0.28, 0.25, 0.22; b8's own three 0.23, 0.32, 0.41; GC 0.22 → 0.26 flagged there too); a run under load flagged more (script max 0.28 → 26.64 ms, p99 0.23 → 0.50, p50 0.14 → 0.16, GC 7.17 ms, longest task 78 ms; frames 350). Those values are from that task's rerun under load, recorded in `task-11-report.md` (the plan workspace); `b8.json` holds only the final run and the rerun's file was not kept. The controller accepted the flags as noise, since the probe never runs this code. The gain is JavaScript no longer run on mouse moves outside a run; nothing here measures it | Not a rendering change; not run |
| B9 fresh start | perf: fresh start skips unchanged resize and crosshair | restarts (b9, 3 runs; compared with baseline, b1, b2, b3, b6, b7, b8; parent-now, the parent's code probed in the same session at similar load) | Draws 8 and tris 36112 identical to every base. The first run, at low load, matched b8: frames 520 vs 516, longest task 31.24 vs 32.49 ms, script p50 0.15 unchanged; it flagged only B/frame (8095 vs 6928, base runs 4880–7499). Three reruns ran under external load (load average 6 to 18) and flagged timing columns in all of them (longest task 82 to 1168 ms), with run-to-run spread of 80 to 1,600 ms inside one run. Against parent-now in the same session (frames 260, B/frame 18511, longest task 311.70 ms) the last run of this code was better on all three (319, 7906, 100.12 ms), so per the timing-drift ruling it is not worse than its parent. The start's own saving is a `setSize` and a projection per run and a style read per crosshair mount, below what the probe resolves in this scenario | Not a rendering change; not run |

**3. The look check.** The `detail=full` set passes its gate for every still and look. The reviewer has viewed the default set's diffs. Both results, with counts, go in As built.

**4. The suites.** `tsc`, lint, vitest and the full Playwright suite are green. `npm run build` succeeds.

**5. The owner, by hand, on the Windows PC.** The controller arranges a build of the baseline commit and one of the final commit; the builder deploys nothing.
1. Debug overlay on (backquote). The baseline build is commit 62f5a78 (the build the baseline table above was measured on; 5f05f96 has none of the overlay's rows). For each build: gridshot 60 s; clusters at default display; clusters with outlines on. Read `gpu ms`, `draws` and `tris` during the run with the overlay open: for gridshot at any time; for clusters during wave 3 (the 50 small targets), with outlines off and then on. Read fps, 1% low, worst ms, dropped, refresh hz and script ms from the result screen at the run's end. Why the split: nothing renders after a run ends, so `gpu ms` is a dash on the result screen on any GPU, and a clusters run's last frame has no targets left, so its `draws` and `tris` count only the static scene and the last ring. `refresh hz` and 1% low read the upper edge of their histogram bin, so a steady 240 Hz display reads 238 and a 360 Hz one 357; that is not a missed refresh.
2. The original arena bar (`docs/superpowers/specs/2026-11-30-arena-and-drills-design.md:236-240`): no dropped frames over a 60 s gridshot run at the display's refresh rate, and script ms within about 4 ms.
3. On the final build: render scale 75% and 50%, and anti-aliasing off, on clusters with outlines. Note fps, 1% low and dropped, and how it looks.
4. The fps counter on: it reads near the overlay's fps, shows only during a run, and the run feels the same.
5. Anything that feels worse than the baseline build.
6. D's own check, if D is built.
7. After a fresh page load on the final build, the first hit shows no hitch. Check three times: with lit targets, with flat targets, and with outlines on.
   Result:
8. Under a real pointer lock: a playlist's second step takes aim and a click at once; the finder goes from its turn check into its first block without a second click; switching to another tab mid-run and back, then starting a run, works.
   Result:
9. With low latency on, the pause between playlist steps keeps showing the arena.
   Result:

## As built

Tasks 1 to 14 are commits efaa52e to 733144d on `overhaul` (`git log --oneline 5f05f96..733144d`). The full check below ran on 733144d on 2026-12-07 (Task 15), except where a line says it is carried from an earlier task. Task 16 (the opt-in low-latency setting) has its own subsection, D, at the end; the owner's check on the Windows PC is not recorded here.

**Terms used below.**
- **Window A and window B.** The probe plays each scenario and measures two consecutive 6-second windows. Window A is traced (frames, script ms, GC ms, longest task). Window B is heap-sampled (B/frame). `playlist-end` has no window B, so its B/frame is a dash.
- **Result labels.** Every probe run is saved as `perf/results/<label>.json` (`b1`, `b1b` and `b2c` are runs after fixes B1 and B2, `parent-now`, `b6-parent` and `c-parent` are runs of a fix's parent code in the same session as the fix, `c-counter` is the fps counter's run, and so on). `perf/results/` is git-ignored: only `baseline.json`, `after.json` and `playlist-end-ab.json` are committed (by `git add -f`); the others stay on the machine that ran them, and a number cited from one of them cannot be re-checked from a fresh clone. `npm run probe:compare -- <base> <new>` compares two of them.
- **Call N** is item N of "Calls made" above.
- **P-numbers (P1, P12, P22, ...)** are the numbered findings of the review of the plan before it was built. They live in `preflight.md` in the plan workspace (`.superpowers/sdd/2026-12-06-framerate-pass/`, local, not in the repository). Each time one is named here, the sentence says what it decided.

**The full check (733144d).**
- `npx tsc --noEmit` and `npm run lint`: clean.
- `npx vitest run`: 171 files passed, 2 skipped; 3065 tests passed, 30 skipped.
- `npx playwright test`, headless, 2 workers, port 3100: 345 passed, 118 skipped, 0 failed, 8.7 minutes, no rerun needed. None of the waits that timed out once under load in Tasks 8 and 13 (custom-play "click to start", a settings preview wait, the supabase "20000 players" unit test) recurred.
- `npm run build`: succeeds.
- Production check (Task 3, Step 8), carried from Task 3's report and **not repeated at 733144d**: a normal build (`NEXT_PUBLIC_AIMVER_PROBE` unset, keys blank) served by `next start -p 3100` has `window.__aimverInput` and `window.__aimverArena` undefined on `/play/gridshot?e2e=1&seed=1`, both plainly and with `window.process = { env: { NEXT_PUBLIC_AIMVER_PROBE: '1' } }` planted by an init script. The name `NEXT_PUBLIC_AIMVER_PROBE` is in 0 client chunks. A probe build with a Supabase URL set is refused at config load (exit 1), also when the URL comes from `.env.local`. Found and fixed in Task 3: Next inlines only the `NEXT_PUBLIC_` variables that are set, so an unset flag compiled to a runtime lookup on Next's client `process` polyfill and the planted `process` turned test mode on in a production build. `next.config.mjs` now always sets `env.NEXT_PUBLIC_AIMVER_PROBE` (`'1'` in a probe build, `''` otherwise); `perf/config.test.ts` guards it. (`task-3-report.md`, "Security finding".)

**The after table and what can be concluded from it.** The table above was measured on 733144d on 2026-12-07 at about 10:26, with the owner's own apps running. The load average was not noted at its start; `uptime` read 8.18, 8.83 and 10.82 (1, 5 and 15 minutes) at 10:52, soon after it ended. Draws, draws with a ring live and triangles are counted from the renderer and identical every run: trust them. Every timing column (frames, script ms, B/frame, GC ms, longest task) varies between identical runs by a factor of 2 to 10, and the baseline's timing columns were measured about 18 hours before (2026-12-06 16:13), on a machine whose load drifts; a timing cell compared with the baseline's is evidence of direction at best. Where this section says a timing improved, the stronger evidence is a comparison with a run of the parent's code in the same session, which the per-fix table has for B2 (`b2c`), B6 (`b6-parent`), B8, B9 (`parent-now`) and the fps counter (`c-parent`) and not for B1, B3 and B7 (those compare with the stored baseline or earlier runs). The numbers here agree with the direction of the rows but are not independent proof. The probe runs headless Chromium's software renderer (SwiftShader) at 1280 × 720, DPR 1. It is not the owner's PC, and it measures script time, not GPU time: the timer-query extension is absent there (the debug overlay's `gpu ms` shows a dash in that browser, asserted in `e2e/play.spec.ts`), so GPU time was never measured in this pass and the on-GPU gain from fewer draws and triangles is unmeasured. Its long tasks are mostly the main thread waiting on the compositor while SwiftShader rasterises (`Commit` events, `task-3-report.md`), so the longest-task column mostly measures the software renderer.

**How the expectations came out** (the five under "What the after table should show", then the rest of "How success is judged").
- `clusters-w3`: met. Tris 148,912 → 16,112 (50 × 320 + 112 static); draws 64 → 8, down 56 (49 target draws and 7 scenery draws). Frames 89 → 281, B/frame 27,013 → 4,198 (timing, baseline about 18 hours earlier).
- `clusters-w3-outlines`: met. Tris 297,712 → 72,112 and 9 draws, one more than `clusters-w3`'s 8. Frames 52 → 106, script p99 2.01 → 0.35 ms.
- `gridshot-hits`: partly met. Draws with a ring live are 4 above `draws` (12 against 8): one per live ring, as Task 6 measured (4 rings live on average, 17 → 21 then; 7 above before, two passes each). B/frame did not reach `gridshot`'s: 7,412 (6,123–8,145) against `gridshot`'s 3,637 (3,063–4,009), about twice, from 29,672. The cause of the remaining difference was not investigated; from reading the code, not measured, it plausibly comes from what a hit does outside the renderer: the score and accuracy strings written per hit (`src/game/session.ts`), the hit sound's audio nodes, and the respawned target.
- `playlist-pause`: met in kind, not "near zero". Script p50 0.17 → 0.07 ms (both ranges tight: 0.15–0.19 and 0.07–0.08), draws 14 → 7 (the pause draws its first frame, then only when something changed), B/frame 2,843 → 280, longest task 26.80 → 1.28 ms, GC 0.68 → 0.00 ms.
- `playlist-end`: **partly met; one number is a miss and one flag is unresolved.** Script max 22.57 → 8.10 ms in the table's median (its three runs 2.20, 8.10 and 25.19 ms), which agrees with B7's own 2.15 ms only when the machine is quiet; in 12 interleaved runs of the final code the median was 4.26 ms (range 0.95 to 22.09), against 5.02 ms (0.96 to 12.65) for the commit before the settings, so the fall from 22.57 is real and the code since B7 has not moved it. Longest task 33.91 (26.61–33.97) → 29.27 (27.54–107.07) ms in the table and 20.26 (15.79–552.15) in the interleaved runs: not lower than the baseline's range in the table (a miss against the plan, which expected the analysis no longer to sit in one task); the interleaved runs, taken on a quieter machine, are lower (15.8 to 55.7 ms but for one 552 ms run under external load). GC 3.29 → 7.86 ms flagged worse than the baseline's 2.41–3.76 and again in a rerun (5.17); the interleaved runs say what that is (open flag, below).
- `restarts`: met. GC 5.52 → 0.51 ms (the baseline's runs 5.11–8.00, after's 0.37–1.10), B/frame 36,412 → 9,874, frames 195 → 388, longest task 143.84 → 50.48 ms. "No new log arrays after the first clusters start" is held by the `LogPool` unit tests (`src/sim/log.test.ts`, `session.test.ts`), not by the probe (the probe does not see typed arrays).
- Per fix, judged in each task against its own parent: no unresolved worse line except the ones listed under "Flags the controller accepted" and `playlist-end` below.
- The look check, the suites and the build: met (this section, above and below).
- Not judged here, as they need the owner's machine: the owner's checklist (item 5 below), and the original arena bar (60 s of gridshot with no dropped frame at the display's refresh rate and script ms within about 4 ms). The probe's script p50 is 0.07 to 0.24 ms in every scenario, far inside 4 ms, but it is measured on an M1 with a software renderer, which says nothing about dropped frames on the PC.

**Open flag: `playlist-end` GC, measured (not settled).** The first look (three runs per commit, one commit after the other) suggested the rise in GC and script max started at d2f016b, the render-scale and anti-aliasing commit. That was not proven: three runs per commit cannot separate commits whose own runs range from 0.8 to 31 ms, and d2f016b's diff gives no cause (`setRenderScale` returns at once when the scale is unchanged; `loadPerformance()` is one `localStorage` read and parse per run start). So it was measured again: `playlist-end` only, `PROBE_REPEAT=6`, four blocks alternating between **9058a5e** (the older code, before the settings) and **733144d** (the finished code): 9058a5e, 733144d, 9058a5e, 733144d, between 11:21 and 12:01 on 2026-12-07, 12 runs per commit, each commit built in its own scratch worktree. The 1-minute load average at the start of the four blocks was 2.60, 7.70, 5.56 and 3.42. The probe was patched in the worktrees only (not in the repository) to save every GC event of window A with its kind and heap sizes.

**Where the data is.** `perf/results/playlist-end-ab.json` (committed with `git add -f`) holds, for each of the 24 runs: the commit, the block, GC ms, script max ms, longest task ms, frames, window A's length, and each collection in the window with its kind (minor or major), duration, heap size before and after and V8's reason; plus the load average per block and the two bundle sizes. Its GC, script max, longest task, frames and window length come from the probe's printout for each block (the block's own result file was in a scratch worktree, since removed); its collections are rebuilt from the raw per-run GC logs, which are local and git-ignored: `.superpowers/backlog/2026-12-07-playlist-end-gc/gc-<block>.jsonl`, with the scripts `an.mjs` and `cmp.mjs` that print the per-run lines and the comparison. The table below, the counts of major collections and the heap sizes were recomputed from the summary file and agree with it, except where the next sentence says otherwise. Corrections made in that recomputation: the older code's quiet runs (no major collection) number 8, not 7; the finished code's first collection starts at 8.42 to 9.36 MB, not 8.42 to 8.60 (the top three are block-2 runs under external load); the medians are the file's rounded values (GC 2.60 and longest task 20.25 for the finished code, where an earlier draft had 2.61 and 20.26).

| metric (12 runs each, sorted) | 9058a5e | 733144d |
|---|---|---|
| GC ms | 0.8 0.8 0.9 1.0 1.1 2.5 2.8 2.8 3.0 4.2 6.4 11.2: median 2.60 | 1.1 1.1 1.2 3.0 4.0 4.2 4.3 4.4 4.6 4.9 6.7 22.0: median 4.26 |
| script max ms | 1.0 1.1 1.2 1.3 2.3 5.0 5.1 5.2 5.8 7.2 11.7 12.7: median 5.02 | 1.0 1.0 1.1 1.3 3.4 3.6 4.9 5.5 6.2 8.1 11.9 22.1: median 4.26 |
| longest task ms | 13.8 14.0 15.2 15.3 17.3 17.4 17.7 18.0 19.3 22.0 23.6 36.8: median 17.55 | 15.8 17.1 17.1 18.0 18.7 19.9 20.6 21.0 24.4 49.4 55.7 552.2: median 20.25 |
| frames in window A | 266 to 268 | 151 to 268 (151, 189, 192 in three runs of block 4, which also holds the 552 ms task: external load) |
| minor collections, sum of their ms | median 1.23 (0.14–3.53) | median 1.07 (0.15–12.81) |
| runs with a major collection in the 6 s window | 4 of 12 | 8 of 12 |
| a major collection's ms | 1.9 2.6 5.0 7.7 | 2.8 2.8 3.3 3.4 3.8 4.2 4.8 9.2 |

- **The high GC runs are the ones with a major collection.** Without one, 9058a5e's GC was 0.8 to 3.0 ms (8 runs) and 733144d's 1.1 to 4.9 ms (4 runs). With one it was 2.8 to 11.2 ms (9058a5e) and 3.0 to 22.0 ms (733144d; the 22.0 run also had minor collections adding to 12.8 ms, under external load). Every major collection fell 4.0 to 4.1 s into the window, when the playlist ends and its result is built, and every one was the finishing step of an incremental marking (V8's reason `finalize incremental marking via task` or `via stack guard`). A major collection costs about 3 to 5 ms either way.
- **What the data support.** A major collection costs the same on both commits (medians 3.8 and 3.6 ms), so the finished code does not pay an added cost on every run. But it had a major collection in the window in 8 of 12 runs against 4 of 12 for the older code (Fisher's exact test, two-sided, p = 0.22), which 12 runs each do not separate from chance. Script max does not differ between the commits (each figure is the share of the 144 pairs (a run of the finished code against a run of the older code) in which the finished code's run is higher, ties counted half, from the 12 + 12 values in `playlist-end-ab.json`: script max 0.49); total GC leans to the finished code (0.73, 0.729 from the file's values rounded to 0.01 ms; a recomputation from unrounded values can give 0.72) and longest task too (0.71, 0.705), the latter mostly through the runs under external load. So "no difference between the commits" is not ruled out, and "the finished code reaches a major collection in the window more often" is not established either. The final code's longest task, 29.27 ms in the after table and 20.25 ms here, is also above B7's own 13.61 ms (`b7`, taken at another time); that was not investigated.
- **One explanation that fits, not tested:** after their collections, the heap the finished code keeps is a little larger. In runs without a major collection, the last collection's heap size was 7.97 to 8.15 MB for the older code (8 runs) and 8.18 to 8.26 MB for the finished code (4 runs). A heap about 0.2 MB higher could reach V8's threshold for starting incremental marking more often by the playlist's end. Nothing here measured that link. Against it as a cause: the production JS is 2,036,224 bytes in 45 chunks at 9058a5e and 2,042,577 bytes in 44 at 733144d (6 KB more; sums of `.next-probe/static/chunks/*.js` in the two worktrees, in the summary file). Why the finished code would keep 0.2 MB more was not found. The code that differs between the commits on a play page is the settings read and `setRenderScale` at each run start (`engine.ts`, `arena.ts`), the fps counter's element and its per-frame window (`frames.ts`, `session.ts`, `ui.tsx`, `turn.ts`) and the render-size rule in `view.ts`; the deferred analyses, the save and React's commit of the result are the same code in both. None of these was isolated. The probe's heap sampling covers window B, which `playlist-end` does not have, so there is no per-function allocation profile for it.
- **Smallest fix, if one is wanted:** none is justified yet. A fix would need the cause first: a heap snapshot at the end of a playlist on each commit, diffed, to name the 0.2 MB. Two cheap tests to run in the same interleaved form: the finished code with the counter's element absent, and with `loadPerformance()` read once per page instead of at each run start. No product code was changed.
- **What it means for the owner:** on this machine's software renderer a playlist's end costs a few ms of garbage collection once, on the frame that builds the result screen; that is not a frame-rate cost during a run. It is listed for the controller to accept or to look at; the simulation's results, draws and triangles do not depend on it.

**The look check.** `npm run look -- capture .superpowers/look/after` (56 stills, 640 × 360; exit 0), compared three ways:
- Against `before` (the baseline): the gate passes (exit 0). Full-detail set (28 stills, every sphere pinned at 48 × 32): 26 stills have 0 changed pixels; `clusters-outlined-full` and `ring-outlined-full` have 1 changed pixel each (largest channel difference 57); the gate is 115. The remaining pixels' largest channel differences are 0 to 5.
- Default set (28 stills, the app's own sphere detail): 69 (`flicks-default`) to 2,473 (`ring-outlined`) changed pixels a still, largest channel difference 78 to 124. Viewed in the diff images (`clusters-default`, `gridshot-default`, `ring-outlined`, `white-room-ring`): the red marks are one-pixel dots and short arcs along target silhouettes, and along the outline hulls where outlines are on, nowhere else. In those four, the floor, walls, grids, lighting, the lit and outlined hit rings and the white room's ring show no difference, and target shading and size look the same. The marks are what Call 15 predicts: edges that move by under a pixel because the spheres have fewer segments. The largest still, `ring-outlined`, is 2,473 of 230,400 pixels, about 1%, all on the 50 targets' rims.
- Against `.superpowers/look/c` (captured at Task 13): 56 of 56 identical (0 changed pixels, largest channel difference 0). Nothing after Task 13 changed how the arena looks.
- The reviews of Tasks 7 and 8 viewed default-set diffs and found red only on silhouettes and hull rims (`task-7-review.md`); the four viewed here agree.

The look check's per-still printouts were not kept as files; the counts above come from the Task 15 run's output. The captures are local (`.superpowers/look/before`, `c`, `after`, git-ignored) and `npm run look -- compare <before> <after>` reproduces them.

**The fps counter's probe (Task 14).** `c-counter` (gridshot, counter on via `PROBE_FPS_COUNTER=1`): script p50 0.14 ms, equal to its base; B/frame 3,090 (base 3,215). One worse line, GC 0.26 → 0.29 ms (base runs 0.20–0.27); the parent's same-session run (`c-parent`) had GC 0.49 (0.23–0.57) and B/frame 3,392, so it is noise, not the counter.

**What changed from the spec and the plan, and why.**
1. **Performance settings are per device, not synced (ruling P22, the decision to keep these per device; replaces Call 26).** `src/store/performance.ts`, key `aimver.performance.v1`, beside the mode and themes' per-browser keys. A render scale suits a machine, not an account. Call 29 (the display tab's `reset` also resets them) stands, through the new store. The stored shape is `{ renderScale: 1 | 0.75 | 0.5; antialias; fpsCounter; lowLatency }` (`src/store/performance.ts`), not `Settings.display.performance` with `100 | 75 | 50`. The render scale reaches the arena through `Arena.setRenderScale`, called at page load and at each run start in `src/app/play/engine.ts` and live in `DisplayPreview`, not through `ResolvedDisplay.renderScale`; `createArena`'s third argument carries `antialias` and `lowLatency`.
2. **Instance buffers upload whole (B4).** The design said "upload only the used range". In three 0.187 the update-range path leaves 150 to 250 bytes of garbage on every upload (the range object, the regrown list, three's sort closure), which broke the rule that `setTargets` and `render` allocate nothing. Dropping the ranges costs 6.4 KB a changed mesh and allocates nothing (707bae8). The B4 text was reworded at Task 7. A second allocation was found and fixed there: `projectedRadiusPx` returned the global `Infinity`, which V8 boxes (it now returns `Number.POSITIVE_INFINITY`).
3. **The merged scenery lives in `src/render/scenery.ts`, not `blocks.ts` (B5).** In `blocks.ts` it pulled three.js into the static import graph of every page (settings and the navbar read `blocks.ts` for colours). Found when `e2e/settings.spec.ts:291` failed during Task 12; fixed in 9058a5e, with a new guard, `src/app/importGraph.test.ts`.
4. **A static ring needs `faceEye()` (Task 8).** `Object3D.lookAt` read a stale world matrix once the scene stopped auto-updating, and rings drew edge-on in the first look capture. `warm()` also calls `updateMatrix()` on what it moves (P14: a hidden ring's matrix must be updated for the warm-up to draw it), or three culls the warm-up ring and the double-sided program compiles on the first hit, the 230 ms stall the spec forbids.
5. **How a worse result was judged.** The probe's own rule (`worse` in `perf/summary.ts`) is: an exact column (draws, draws with a ring live, tris) is worse on any change the wrong way, with no 10% bar; a timing column is worse when its median moves the wrong way by more than 10% and lies outside the base's runs. That rule was changed to this form during the pass. On top of it the controller ruled, for deciding whether a task had to stop (these are not in the probe's code): a timing flag counts only if it appears again in a rerun, and a repeated timing flag counts only if the new code is also worse than a run of its parent's code in the same session, because the stored baseline's timing columns drift with the machine within hours. The consequence is the one stated above: timing cells compared with a stored run are weak evidence, and the same-session parent runs are the stronger evidence where a row has one.
6. **The probe gained** per-run raw window data, min–max beside each median, the commit and a dirty flag, a compare mode (`npm run probe:compare -- <base> <new>`), a note that p99 equals max under 100 frames, and `PROBE_FPS_COUNTER`.
7. **The look check gained** hit-ring stills at fixed ages (lit, flat, outlined) and a `white room` still, with `ArenaHooks.clock` so a ring's age never comes from the real clock: 56 stills in all (28 default, 28 pinned).
8. **The fps counter** shows only during a run (P18, the turn check is not a run: it takes the element off and `stop()` gives it back; the finder's drills are runs and show it), computes `round(n × 1000 / window)` (P17: at 144 Hz, 72 frames in 500 ms must read 144, so the count is scaled to a second), and `counter(el)` returns the previous element.
9. **`resize()` calls `setSize` only when the buffer size changed (B9),** which also closed a possible blank frame in a playlist pause after a same-size resize (Task 10's review). A change of buffer size marks the next render needed, and P12 (a render-scale or pixel-ratio change moves the buffer without moving the CSS size) required that a render-scale change re-pick sphere levels (an arena test in Task 13 holds it).
10. **The finder** had an early return that would have kept the pooled log's lease forever; fixed in Task 9. The lease rule is P16: only the borrower ends the lease, and a writer with its own arrays does not.
11. **Corrections to the plan taken from preflight** (each a fact in the code, not a design change): the overlay's empty value is the app's `DASH`, `-` (P1); `frames.reset()` runs in `startTask`, so finder blocks reset too (P2); `work` is recorded where `frameMs` is computed, before `stop()` and `onEnd` (P3); `LOG_POOL` is imported from `'../sim/log'`, leaving `src/sim/index.ts` untouched, so `git diff d3ababd -- src/sim` shows only `log.ts` and `log.test.ts` (P15; checked again at 733144d); the probe's `bytesPerFrame` is nullable (P9); `tsconfig.probe.json` has its own `exclude` (P7).
12. **Trace events** (Task 3): the event names are the spec's (`FireAnimationFrame`, `MinorGC`, `MajorGC`, `RunTask`), but with the spec's three categories this Chromium (Playwright's 1255) writes no task events, so the probe adds `disabled-by-default-devtools.timeline`, under which the task event is `RunTask`. Window B stops 50 ms before its planned end (`playlist-pause`'s 14 s would otherwise spill into the next step); B/frame still divides by the frames of the same interval. `next.config.mjs` sets the probe variable in every build (the security finding above).
13. **GPU time** (Task 2): reads `EXT_disjoint_timer_query_webgl2`, makes no queries while the overlay is closed, and shows a dash where the extension is absent. Task 2's review noted that `collect` reads the disjoint flag per query, so after a disjoint only the first finished query of a batch is dropped; the code at 733144d still reads it per query (a debug-only number). It has run only against a fake GL, never on a real GPU.

**Flags the controller accepted** (each with the values; all are timing columns, none an exact column).
- Task 6 (B1): `gridshot` script p99 0.35 → 0.43 ms and GC 0.41 → 0.86 ms in the first run; in the second (noisy, load) p50 0.18 → 0.20, p99 0.35 → 0.55, max 0.51 → 1.01, B/frame 5,566 → 6,743, longest task 39.96 → 120.87 ms. `gridshot` draws no ring, so the change cannot touch it; the pre-fix code showed the same flags (machine drift).
- Task 9 (B6): `clusters-w3` GC 0.96 (0.83–0.97) → 1.08 (0.00–1.08) ms, and 1.35 in the rerun: one young-generation collection per window, 0.1 to 0.5 ms longer. `restarts`' longest task did not fall as the plan expected (33.30 → 32.49 ms); GC (4.42 → 0.95 ms) and B/frame did.
- Task 11 (B8): script max 0.28 → 0.32 ms and 0.25 → 0.32 ms against the parent, GC 0.22 → 0.26; the probe drives `FakeInput` and never runs the changed code.
- Tasks 12 and 14 (B9, the counter): timing flags settled against the parent's same-session run (B9's `restarts`: 82 to 1,168 ms longest task under load; against parent-now's 311.70 the last run was better on frames, B/frame and longest task; the counter's GC above).

**Known gaps.**
- No real browser's pointer lock has exercised Task 11's change (B8, listeners only while locked). The e2e suites and the probe drive `FakeInput` around those listeners; the jsdom unit tests in `pointerLock.test.ts` are the only guard. The owner's checklist items 8, 10 and 11 below are the first real test.
- The probe is software-rendered at 1280 × 720, DPR 1 (see the after table's note). Draws and triangles are exact; timing is not the owner's machine; GPU time was never measured.
- `gridshot-hits` B/frame is about twice `gridshot`'s (7,412 against 3,637), and `playlist-end` is open (above).
- The test-hook guard is a build-time inline, not a runtime check; it is covered by `perf/config.test.ts` and by Task 3's one-off browser check, which is not a committed test.

**The owner's checklist (by hand, on the Windows PC; the controller arranges the two builds).** The spec's list is kept as it stands under "How success is judged", item 5, items 1 to 9, with item 1 as corrected there: read `gpu ms`, `draws` and `tris` during the run with the overlay open (gridshot at any time; clusters during wave 3, the 50 small targets, with outlines off and then on) and fps, 1% low, worst ms, dropped, refresh hz and script ms from the result screen, because nothing renders after a run ends (`gpu ms` is a dash there on any GPU) and a clusters run's last frame has no targets left; the baseline build is commit 62f5a78; `refresh hz` and `1% low` read the upper edge of their bin, so a steady 240 Hz display reads 238 and a 360 Hz one 357, which is not a missed refresh. Items 7 to 9 are the real-GPU and real-lock checks:
7. After a fresh page load on the final build, the first hit shows no hitch. Check three times: with lit targets, with flat targets, and with outlines on.
   Result:
8. Under a real pointer lock: a playlist's second step takes aim and a click at once; the finder goes from its turn check into its first block without a second click; switching to another tab mid-run and back, then starting a run, works.
   Result:
9. With low latency on, the pause between playlist steps keeps showing the arena.
   Result:
Added by the controller:
10. Press Esc mid-run, then click back in: aim and clicks work at once.
11. Press R from the result screen: the next run starts and takes input.
12. Toggle fullscreen during a playlist pause: the picture stays.
13. Render scale 75% and 50%, and anti-aliasing off: the look and the fps (this extends item 3).
14. The fps counter against the debug overlay's fps (extends item 4).

### D. Low latency: waiting on the owner

The opt-in `low latency` setting is built (Task 16), off by default. It is a fourth key in the per-device performance store (`aimver.performance.v1`, `lowLatency`; ruling P22, so not in the synced settings), a `low latency` row (`off`, `on`) last in the display tab's performance group, and `desynchronized: true` in the play pages' WebGL context request when it is on; off, the request is exactly what it was. The debug overlay's last row, `desync`, reads `getContextAttributes().desynchronized` from the context the page was given. Headless Chromium 159 on this machine (macOS, software GL) grants `desynchronized: false` even when it is asked for `true`, so `desync` reads `off` there with the setting on; the e2e tests assert what the page asked for (a recorded `getContext` call) and that the row shows the granted value, not that it was granted. The look check with it off: 56 of 56 stills identical to `after`. It has not been tried on a real display, and the Windows check below is open.

The owner's check on the Windows PC, before this setting is kept:
1. With it on, `desync` reads `on`. If it reads `off`, the browser ignored it, and the setting is removed.
   Result:
2. Turning fast in gridshot, in fullscreen (F) and windowed: how much tearing shows, and whether the image ever flickers, goes black or stutters.
   Result:
3. After alt-tab away and back, and after a fullscreen toggle: the arena draws normally.
   Result:
4. Fps, 1% low and dropped on the overlay, on and off, over a 60 s gridshot run.
   Result:
5. Whether it feels faster. The owner decides to keep the setting or remove it.
   Result:

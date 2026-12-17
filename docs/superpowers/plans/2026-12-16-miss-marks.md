# Miss Marks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each missed click leaves a small × where the shot landed (back wall, floor, or sky in that direction). It fades out over 1 s and can be turned off in settings.

**Architecture:** A pure module (`src/render/miss.ts`) decides where a miss ray lands and how a mark fades. The arena keeps a pool of 8 × meshes next to its hit rings and gains `miss(dir)`. The session calls it in the existing miss branch, the same place the miss sound fires. A new display setting, `target.missMarks`, flows through `resolveDisplay` as `missMark: string | null`, where the value is the colour, or null for off.

**Tech Stack:** TypeScript, three.js, Next.js, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-miss-marks-design.md`

## Global Constraints

- The mark is a flat **×** lying on the surface it hit: facing +z on the back wall, flat on the floor, facing the eye in the sky.
- About 8 CSS px across on screen whatever the distance: half-size = `MISS_PX / 2 * pxToWorld * dist`, with `MISS_PX = 8`.
- Colour: `MODE_MARKS[colourBlind].miss`.
- Timing: full strength (opacity `MISS_OPACITY = 0.9`) for `MISS_HOLD_MS = 400`, then linear to 0 at `MISS_MS = 1000`. `MISS_POOL = 8`, oldest reused first.
- Marks respect fog (material `fog` left on).
- Setting: label `miss marks`, hint `a missed shot leaves a mark where it landed`, stored `display.target.missMarks`, default `true`, a missing key parses as `true`.
- A miss is exactly the miss-sound condition in `session.ts` (`run.liveShots() > shotsBefore` without a hit). There is no mark for an expired target.
- No allocation per click or per frame. The mark material is drawn in `warm()`.
- Interface copy: labels and numbers only.

## Review Focus

- A miss straight up into the sky, or past the wall's side edge. Expected: a mark is still drawn, in the sky, at the back wall's distance. Tested in Task 1 (`missSpot` sky cases).
- A miss low enough to hit the floor in front of the wall. Expected: a floor mark at y = `FLOOR_LIFT`, not a wall mark. Tested in Task 1.
- More than 8 misses within 1 s (spamming clicks into the wall). Expected: at most 8 marks, the oldest reused, no growth. Tested in Task 3.
- The miss marks setting turned off mid-session (Esc settings panel). Expected: live marks vanish on the next render and new misses draw nothing. Tested in Task 3.
- Old saved settings without `missMarks`. Expected: on. Tested in Task 2.

---

### Task 1: Pure miss geometry and timing

**Files:**
- Create: `src/render/miss.ts`
- Modify: `src/render/pop.ts` (`PopTimes` takes its duration)
- Test: `src/render/miss.test.ts`, `src/render/pop.test.ts`

**Interfaces:**
- Produces:
  - `MISS_MS = 1000`, `MISS_HOLD_MS = 400`, `MISS_OPACITY = 0.9`, `MISS_POOL = 8`, `MISS_PX = 8`, `WALL_LIFT = 0.08`, `FLOOR_LIFT = 0.03`, `FLOOR_HALF = 30`
  - `type MissSurface = 'wall' | 'floor' | 'sky'`
  - `interface MissSpot { x: number; y: number; z: number; dist: number; surface: MissSurface }`
  - `missSpot(dir: Vec3, out: MissSpot): MissSpot`: `dir` is a unit vector from `EYE`, and the function writes into `out` without allocating.
  - `missOpacity(age: number): number`
  - `PopTimes` constructor becomes `constructor(readonly size: number, readonly ms: number = POP_MS)`. `live()` uses `this.ms`.

- [ ] **Step 1: Write failing tests** in `src/render/miss.test.ts`:
  - `straight ahead lands on the back wall`: dir `aimDir({yaw:0,pitch:0})` → surface `'wall'`, `z === WALL.z + WALL_LIFT`, `x ≈ EYE.x`, `y ≈ EYE.y`, `dist ≈ EYE.z - WALL.z - WALL_LIFT` (or the distance to the point: assert `dist ≈ hypot(x-EYE.x, y-EYE.y, z-EYE.z)`).
  - `a wall hit is exactly along the ray`: for yaw 20 and pitch 10, the point minus EYE, normalised, equals dir (1e-9).
  - `low enough lands on the floor`: pitch −30, yaw 0 → `'floor'`, `y === FLOOR_LIFT`, `z > WALL.z`.
  - `above the wall is sky`: pitch 60 → `'sky'`, `dist ≈ EYE.z - WALL.z`, and the point is along the ray.
  - `past the wall's side, level, is sky`: yaw 80, pitch 0 → `'sky'`.
  - `past the wall's side, downward, is floor while on the floor`: yaw 60, pitch −20 → `'floor'`, `|x| <= FLOOR_HALF`.
  - `missOpacity`: `missOpacity(0) === MISS_OPACITY`, `missOpacity(MISS_HOLD_MS) === MISS_OPACITY`, `missOpacity(700) ≈ MISS_OPACITY * 0.5`, `missOpacity(MISS_MS) === 0`, `missOpacity(-1) === 0`.
  - In `pop.test.ts`: `PopTimes with its own duration`: `new PopTimes(2, 1000)`, claim at 0 → `live(i, 999)` true, `live(i, 1000)` false. The existing default stays `POP_MS`.
- [ ] **Step 2:** `npx vitest run src/render/miss.test.ts src/render/pop.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement.** Order of tests in `missSpot`: the wall first (`dir.z < 0`, hit within `|x| <= WALL.halfWidth`, `0 <= y <= WALL.height`, then put at `z = WALL.z + WALL_LIFT`), then the floor (`dir.y < 0`, hit within `|x|,|z| <= FLOOR_HALF`, put at `y = FLOOR_LIFT`), else sky at `t = EYE.z - WALL.z`. Compute `dist` from the final point. Points are on the ray through `EYE`.
- [ ] **Step 4:** Re-run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(render): where a missed shot lands and how its mark fades`.

### Task 2: The miss marks setting

**Files:**
- Modify: `src/store/settings.ts` (`DisplaySettings.target.missMarks`, default, parse), `src/render/display.ts` (`ResolvedDisplay.missMark`), `src/app/settings/labels.ts` (`missMarks` hint), `src/app/settings/sections/Display.tsx` (the control after hit effect)
- Test: `src/store/settings.test.ts`, `src/render/display.test.ts`, `e2e/settings.spec.ts`, plus any object literal of `DisplaySettings` that `npm run typecheck` flags.

**Interfaces:**
- Produces: `DisplaySettings['target']['missMarks']: boolean`. `ResolvedDisplay.missMark: string | null`, which is `MODE_MARKS[d.colourBlind].miss` when on and `null` when off.

- [ ] **Step 1: Failing tests:**
  - settings: `DEFAULT_DISPLAY.target.missMarks === true`. Parsing stored settings whose target lacks `missMarks` gives `true`. `missMarks: false` round-trips. `missMarks: 'no'` gives `true`.
  - display: `resolveDisplay(DEFAULT_DISPLAY).missMark === theme.red`. With `colourBlind: 'protanopia'` it gives `theme.orange`. With `missMarks: false` it gives `null`.
  - e2e `settings.spec.ts`: add `'miss marks'` to the label list, `pressed(page, 'display-miss-marks-on')` at defaults, click `display-miss-marks-off` in the persistence test, `missMarks: false` in `want`, `pressed(page, 'display-miss-marks-off')` after reload.
- [ ] **Step 2:** `npx vitest run src/store/settings.test.ts src/render/display.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use `bool(t.missMarks, d.target.missMarks)`. Display.tsx: `<Setting id="missMarks" name="miss marks" className="in">` with `<Options hint="missMarks" id="miss-marks" label="miss marks" options={ON_OFF} …withTarget(cur, { missMarks })>`, placed right after hit effect.
- [ ] **Step 4:** Run unit tests plus `npm run typecheck`. Expected: PASS. Then run `npx playwright test e2e/settings.spec.ts -g "display"`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(settings): miss marks on or off`.

### Task 3: The arena draws miss marks

**Files:**
- Modify: `src/render/arena.ts`
- Test: `src/render/arena.test.ts`

**Interfaces:**
- Consumes: Task 1 (`missSpot`, `missOpacity`, `PopTimes(size, ms)`, constants). Task 2 (`ResolvedDisplay.missMark`).
- Produces:
  - `Arena.miss(dir: Vec3): void`. It marks a missed shot along the unit vector `dir` from the eye. With miss marks off it does nothing. It doesn't allocate.
  - `ArenaDrawn.missesVisible: number`, with `arenaDrawn()` initialising it to 0.

- [ ] **Step 1: Failing tests** (`arena.test.ts`, using the existing `arena()` and `ready()` helpers):
  - `draws a miss mark only with miss marks on`: for on and off, `a.miss(aimDir({yaw:0,pitch:0}, v))`, then `render`, then `drawn.missesVisible` is `1` when on and `0` when off.
  - `a miss mark fades out by MISS_MS`: with `ready()` and its clock, miss at `clock.now`. At +500 the visible mark's material opacity is `≈ missOpacity(500)`. At +`MISS_MS` none is visible, and `a.needsRender()` is false after that render.
  - `keeps needing renders while a mark is live`: right after `miss`, `needsRender()` is true.
  - `never more than MISS_POOL marks`: 12 misses, then `render`, gives `drawn.missesVisible === MISS_POOL`.
  - `turning miss marks off hides live marks`: miss, then `setDisplay` with `missMarks: false`, then `render`, gives `missesVisible === 0`.
  - `a wall mark faces the eye's wall, a floor mark lies flat, a sky mark faces the eye`: check each visible mark's world normal (local +z through `matrixWorld`). Expect +z on the wall, +y on the floor, and toward EYE in the sky.
  - `a mark is MISS_PX across on screen`: project the mark's two arm tips with the test camera. The pixel distance along x is ≈ `MISS_PX` (±1) at 1280×720 for a wall hit.
  - Update the two existing `toEqual(drawn)` expectations to include `missesVisible: 0`. The `matrixAutoUpdate` and "drawn where placed" tests must still pass with a live mark, so add `a.miss(...)` to the "drawn where placed" test.
- [ ] **Step 2:** `npx vitest run src/render/arena.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **Geometry:** one `ShapeGeometry` of the 12-point × outline, in the XY plane, arms reaching ±1 on the diagonals, bar width 0.3. Use a single outline, not two overlapping quads, so the transparent centre isn't blended twice.
  - **Material:** the same flags as the hit rings (`MeshBasicMaterial`, `transparent`, `depthWrite: false`, `DoubleSide`, `forceSinglePass`), one per mesh.
  - **Placing a mark:** in `miss`, set the position from `missSpot`. Set the scale to `MISS_PX / 2 * pxToWorld * dist`, using the arena's current `pxToWorld` per unit of distance. Set the rotation from the surface: identity on the wall, `x = -π/2` on the floor, `faceEye` in the sky. Then call `updateMatrix`, since the scene has `matrixAutoUpdate` off.
  - **Per frame:** an `updateMisses(now)` mirrors `updatePops`. `needsRender` returns `dirty || ringsShown || marksShown`. `report()` counts `missesVisible`.
  - **Display:** `setDisplay` paints every mark's colour with `missMark` when it isn't null. Off hides them.
  - **Warm-up:** `warm()` draws one mark too, then restores its state.
  - **Clock:** `popNow()` is the clock.
- [ ] **Step 4:** Re-run `arena.test.ts`. Expected: PASS. Then `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(arena): a missed shot leaves a mark where it lands`.

### Task 4: The session marks misses

**Files:**
- Modify: `src/game/session.ts` (miss branch, about line 554)
- Test: `src/game/session.test.ts`, plus the fake arenas in `src/game/finder.test.ts`, `src/game/playlist.test.ts` and `session.test.ts` (about line 1382), which gain `miss() {}` or a recorder

**Interfaces:**
- Consumes: `Arena.miss(dir: Vec3)` from Task 3.

- [ ] **Step 1: Failing test** in `session.test.ts`, next to `pops at the hit target…`: `marks a miss along the aim, never on a hit`. Record `miss` calls in the harness's fake arena as copies of `dir`. A hit gives no mark. A click aimed straight up (as in the pop test) gives one mark whose dir equals `aimDir(run aim)` (`y ≈ 1`). A click during the countdown, or before the clock starts with the first-shot guard, gives no mark. A tracking run gives no mark.
- [ ] **Step 2:** `npx vitest run src/game/session.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** In the miss branch: `deps.sfx?.fire('miss'); arena.miss(dir);`. `dir` was set by `captureAimed()` for this click.
- [ ] **Step 4:** Run `npm test`, `npm run typecheck` and `npm run lint`. Expected: all pass. The known environmental failure, the supabase `daily_days` perf timing, may appear; check that it's the only one.
- [ ] **Step 5: Commit** `feat(play): a missed shot is marked where it went`.

### Task 5: See it in the real app

- [ ] Drive a real drill page the way the e2e gameplay specs do (find how `e2e/` takes the lock and sends clicks). Miss on purpose at the wall, at the floor and above the wall in gridshot and precision. Take screenshots right after each miss, and again at +1.1 s.
- [ ] Check: the × sits under the crosshair, it's gone by about 1 s, and it doesn't read as a target with the default red. Then set miss marks to off and check that a miss draws nothing.
- [ ] Run `npx playwright test e2e/display.spec.ts e2e/settings.spec.ts`. Expected: PASS.
- [ ] Show the owner the screenshots. Don't push. The owner chooses merge, PR or keep.

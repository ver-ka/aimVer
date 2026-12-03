# Display Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Target colour, colour blind modes, outlines, flat shading, hit effect toggle, map themes and colours, grid and scenery toggles, with a live preview in a new `display` settings tab.

**Architecture:** `Settings.display` (stored, repaired) is turned by a pure resolver into concrete colours and flags (`ResolvedDisplay`); the arena gains `setDisplay(resolved)`, called wherever the arena's look is set today (idle view and run start). Colour blind marks outside the arena are CSS variables switched by a root attribute.

**Tech Stack:** Next.js 16 (read node_modules/next/dist/docs/ before Next code), React 19, TypeScript, three.js 0.187, vitest, Playwright.

**Spec:** docs/superpowers/specs/2026-12-03-display-settings-design.md

## Global Constraints

- No change to the simulation, scores, logs, replay or `RULES_VERSION` (stays 5); pinned fixtures stay green.
- Interface copy: labels and numbers only — no sentences, helper text, tooltips or `title=`; lowercase labels; menus keep One Dark Pro tokens (src/app/globals.css). Arena/target colours are the player's own and exempt.
- Defaults reproduce today's look exactly (red `#e06c75` lit targets, no outline, hit effect on, theme `aimver`, grid and scenery on).
- No per-frame allocation added to a run; `setDisplay` is not called per frame.
- Browser tests: headless, at most 2 workers, one Playwright run at a time, port 3100 (never 3000).
- Before each commit: `npx tsc --noEmit`, `npm run lint`, `npx vitest run` clean. Commits on `overhaul`, no Co-Authored-By/"Generated with" lines, no push, never read `main`.

## Review Focus

1. Stored settings from before this feature (no `display`) load with today's look — Task 1 test `loads settings without display as defaults`.
2. A custom colour typed as `#FFF`, `red`, `#12345g` or `""` repairs to the default and never reaches three — Task 1 test `repairs invalid hex`.
3. A light theme with the default red/white targets or a white outline stays visible: target vs walls/floor contrast is checked for every theme × mode default — Task 2 test `target colours stand out on every theme`.
4. Changing display settings, then starting a run without reloading, uses the new look (settings read at run start, not page load) — Task 3 e2e `a run uses display changed in another tab`.
5. Returning to a drill after disabling scenery and grid, the idle view behind the overlay already shows them hidden — Task 3 e2e asserts on the idle screenshot via `window.__aimverArena` debug flags (test mode only).

---

### Task 1: Display settings shape and repair

**Files:**
- Modify: `src/store/settings.ts`
- Test: `src/store/settings.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type ColourBlind = 'none' | 'protanopia' | 'deuteranopia' | 'tritanopia';
  export const COLOUR_BLIND: readonly ColourBlind[];
  export type MapTheme = 'aimver' | 'dark' | 'grey' | 'light' | 'white room';
  export const MAP_THEMES: readonly MapTheme[];
  export interface DisplaySettings {
    colourBlind: ColourBlind;
    target: { colour: string; shading: 'lit' | 'flat'; outline: { on: boolean; colour: string; width: number }; hitEffect: boolean };
    map: { theme: MapTheme; walls: string | null; floor: string | null; grid: string | null; accent: string | null; gridOn: boolean; scenery: boolean };
  }
  // Settings gains: display: DisplaySettings
  export const DEFAULT_DISPLAY: DisplaySettings; // colourBlind 'none', target { '#e06c75', 'lit', { false, '#ffffff', 2 }, true }, map { 'aimver', null x4, true, true }
  export function isHex(v: unknown): v is string; // /^#[0-9a-f]{6}$/i, stored lowercased
  ```

- [ ] **Step 1: Failing tests** in settings.test.ts:
  - `loads settings without display as defaults`: `merge`-path via `loadSettings` with stored JSON lacking `display` → `toEqual(DEFAULT_DISPLAY)`.
  - `repairs invalid hex`: target.colour each of `'#FFF'`, `'red'`, `'#12345g'`, `''`, `5` → `'#e06c75'`; `'#ABCDEF'` → `'#abcdef'`; map.walls `'nope'` → `null`.
  - `repairs enums and width`: colourBlind `'x'` → `'none'`; theme `'__proto__'` → `'aimver'`; shading `'x'` → `'lit'`; outline.width `0`, `5`, `2.5`, `NaN` → `2`, `4` accepted, `1` accepted (integers 1..4 only).
  - `round-trips display through save and load`.
- [ ] **Step 2:** `npx vitest run src/store/settings.test.ts` → FAIL.
- [ ] **Step 3:** Implement types, `DEFAULT_DISPLAY`, `isHex`, `display(v)` repair inside `merge` (pattern of `crosshair()`; enums via `.find` like `hitSound`).
- [ ] **Step 4:** Tests pass; full vitest green (other tests building Settings literals may need `display` added).
- [ ] **Step 5:** Commit `feat(settings): display settings shape and repair`.

### Task 2: Palettes, themes, colour blind modes and the resolver

**Files:**
- Create: `src/render/colour.ts` (hex↔rgb, sRGB→Lab, CIEDE2000, colour blind simulation), `src/render/display.ts` (themes, mode palettes, resolver)
- Test: `src/render/colour.test.ts`, `src/render/display.test.ts`

**Interfaces:**
- Consumes: Task 1 types.
- Produces:
  ```ts
  // colour.ts
  export function deltaE2000(a: string, b: string): number;
  export function simulate(hex: string, mode: Exclude<ColourBlind, 'none'>): string; // Machado et al. 2009, severity 1.0
  // display.ts
  export interface ThemeColours { walls: string; floor: string; grid: string; accent: string; sky: string /* background + fog */; scenery: [pillar: string, low: string] }
  export const THEMES: Record<MapTheme, ThemeColours>; // 'aimver' = today's colours exactly (theme.ts bg, bg2, line, blue; blocks.ts PILLAR/LOW)
  export const MODE_TARGET: Record<Exclude<ColourBlind, 'none'>, string>;   // safe target colour per mode
  export const MODE_MARKS: Record<ColourBlind, { hit: string; miss: string }>; // 'none' = theme green/red
  export const TARGET_SWATCHES: readonly string[]; // red, orange, yellow, green, cyan, blue, purple (theme.ts) + '#ffffff'
  export interface ResolvedDisplay { target: string; flat: boolean; outline: { colour: string; width: number } | null; hitEffect: boolean; map: ThemeColours; gridOn: boolean; scenery: boolean }
  export function resolveDisplay(d: DisplaySettings): ResolvedDisplay; // theme + non-null overrides
  ```
  Colour blind mode choice in the UI sets `target.colour = MODE_TARGET[mode]` (Task 5); the resolver itself just uses `target.colour`.

- [ ] **Step 1: Failing tests:**
  - colour.test: `deltaE2000('#ffffff','#ffffff') === 0`; a published CIEDE2000 pair (Sharma et al. 2005 test data, pair 1: Lab(50, 2.6772, -79.7751) vs Lab(50, 0, -82.7485) → 2.0425, via an exported `deltaE2000Lab`) within 1e-4; `simulate('#808080', m)` stays grey (±2 per channel) for each mode.
  - display.test:
    - `aimver theme reproduces today's arena colours` (equals theme.ts / blocks.ts values).
    - `resolveDisplay(DEFAULT_DISPLAY)` → target `#e06c75`, flat false, outline null, hitEffect true, gridOn/scenery true.
    - `overrides replace theme colours` (walls set → walls changed, others from theme).
    - `hit and miss marks are distinct under each mode`: for each mode m ≠ none, `deltaE2000(simulate(MODE_MARKS[m].hit,m), simulate(MODE_MARKS[m].miss,m)) > 20`.
    - `target colours stand out on every theme`: for every theme t and every mode (none uses `#e06c75`; others `MODE_TARGET[m]`, simulated), ΔE2000 vs simulated `THEMES[t].walls` and `.floor` > 20.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Theme palettes and mode colours are your call within the tests (e.g. protan/deutan marks blue `#61afef` / orange `#d19a66`). If no single target colour passes on all five themes for a mode, pick per theme via `MODE_TARGET` being the colour that passes everywhere — adjust theme colours rather than weakening the test.
- [ ] **Step 4:** Tests pass.
- [ ] **Step 5:** Commit `feat(display): themes, colour blind palettes and resolver`.

### Task 3: Arena draws the display, everywhere

**Files:**
- Modify: `src/render/arena.ts`, `src/render/blocks.ts` (blocks expose which are pillar/low so the theme can colour them), `src/app/play/engine.ts` (apply at idle and in `lockForRun`), `src/app/check/CheckClient.tsx` (idle + lock), `src/app/play/[drill]/PlayClient.tsx` and `src/app/play/custom/[id]/CustomPlayClient.tsx` only if their `showIdle` needs the settings
- Test: `src/render/arena.test.ts` (pure parts), `e2e/display.spec.ts` (new)

**Interfaces:**
- Consumes: `resolveDisplay`, `ResolvedDisplay` (Task 2).
- Produces: `Arena.setDisplay(d: ResolvedDisplay): void` — recolours shared materials, toggles visibility (grid helpers, blocks, outline meshes, pops), swaps target material between `MeshLambertMaterial` and `MeshBasicMaterial` (both created once), sets `scene.background` and fog colour; allocation-free when called again with the same values. The turn-check marker uses `d.map.accent` when its blue would not stand out (ΔE2000 < 20 vs walls). Outline: one back-face hull mesh per pooled target (`side: BackSide`, `MeshBasicMaterial`, scale `r * (1 + 0.04 * width)`, positioned with its target in `setTargets`), hidden when `outline` is null. Pop rings use the target colour; `hitEffect` false → `pop()` does nothing.
  In e2e mode only (`mode.e2e`), expose `window.__aimverArena = { display: ResolvedDisplay | null }` updated by `setDisplay`, for tests.

- [ ] **Step 1: Failing tests:** arena.test: an exported pure helper `outlineScale(r: number, width: number): number` (→ `r * (1 + 0.04 * width)`) and `markerColour(d: ResolvedDisplay): string`. e2e/display.spec.ts:
  - `a run uses display changed in another tab`: open `/play/gridshot?e2e=1`, then in a second page set settings (flat, outline on, theme 'white room', scenery off, grid off) via the settings UI or localStorage; start a run on the first page; `window.__aimverArena.display` equals the resolved display (flat true, scenery false, gridOn false, map.walls = white room walls).
  - `idle view reflects display on load` (reload a drill page after changing settings; `__aimverArena.display.scenery === false` before starting).
  - `hit effect off`: a scripted hit leaves no visible pop (assert via `__aimverArena`-exposed pop count or the flag; builder's call) .
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement; call `arena.setDisplay(resolveDisplay(settings.display))` in `showIdle` paths (with the settings read on page load) and in `lockForRun` (settings read at start).
- [ ] **Step 4:** `npx playwright test e2e/display.spec.ts e2e/play.spec.ts e2e/check.spec.ts --workers=2` pass; vitest green.
- [ ] **Step 5:** Commit `feat(display): arena draws targets and map from display settings`.

### Task 4: Colour blind marks outside the arena

**Files:**
- Create: `src/app/components/DisplayMarks.tsx` (client component in layout: sets `document.documentElement.dataset.cb` from `useSettings()`)
- Modify: `src/app/layout.tsx`, `src/app/ui.css` (`.rv-maphit`, `.rv-mapmiss`, `.rv-miss` use `var(--hit)` / `var(--miss)`; `:root { --hit: var(--green); --miss: var(--red) }` and `[data-cb='protanopia'] { --hit: …; --miss: … }` etc. from `MODE_MARKS` values)
- Test: `src/render/display.test.ts` (CSS values equal `MODE_MARKS` — read ui.css text in the test), `e2e/display.spec.ts`

**Interfaces:**
- Consumes: `MODE_MARKS` (Task 2), `ColourBlind` (Task 1).

- [ ] **Step 1: Failing tests:** display.test `ui.css mark colours match MODE_MARKS` (parse the `[data-cb=…]` blocks); e2e `colour blind mode recolours the hit map`: set `colourBlind: 'deuteranopia'`, play a scripted gridshot run (pattern from e2e/play.spec.ts), computed `fill` of a `[data-testid=hitmap-hit]` equals `MODE_MARKS.deuteranopia.hit` as rgb.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit `feat(display): colour blind hit and miss marks`.

### Task 5: Display settings tab with live preview

**Files:**
- Create: `src/app/settings/sections/Display.tsx`, `src/app/settings/sections/DisplayPreview.tsx`
- Modify: `src/app/settings/page.tsx` (tab `display` after `crosshair`), `src/app/settings/logic.ts` (pure setters), `src/app/ui.css` (swatch styles), `e2e/settings.spec.ts`, `e2e/screens.spec.ts` (display screenshots)
- Test: `src/app/settings/logic.test.ts`, `e2e/settings.spec.ts`

**Interfaces:**
- Consumes: Task 1 types/defaults, Task 2 `TARGET_SWATCHES`, `MODE_TARGET`, `resolveDisplay`, Task 3 `createArena` + `setDisplay`.
- Produces (logic.ts, pure): `setColourBlind(s: Settings, m: ColourBlind): Settings` (also sets `target.colour` to `MODE_TARGET[m]`, or `'#e06c75'` for none), `resetDisplay(s: Settings): Settings`.
- Layout and labels exactly as the spec's sketch: `preview`, `colour blind`, `targets` (`colour`, `shading`, `outline` with `colour` and `width`, `hit effect`), `map` (`theme`, `walls`, `floor`, `grid`, `accent` each with a native colour input and a `theme` button that sets it back to null, `grid`, `scenery`), `reset`. Options are buttons like the sound `hit` row (`btn on`), `aria-pressed`. Test ids `display-<field>`.
- Preview: one canvas, one arena (`createArena`), three targets straight ahead at gridshot-like spacing, redrawn on settings change only (no rAF loop), disposed on unmount.

- [ ] **Step 1: Failing tests:** logic.test `setColourBlind sets the mode's target colour`, `resetDisplay restores DEFAULT_DISPLAY only` (other settings untouched). settings.spec: each control persists across reload; `preview` canvas present; `noSentences` on the display panel; `reset` restores defaults; custom colour input `#123456` saves; a map colour `theme` button clears its override.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Look at screenshots (`SCREENS=<scratchpad>/screens-display npx playwright test e2e/screens.spec.ts -g display --workers=1`) of the tab at 1440x900 and 390x844 and of a drill's idle view in each theme; polish until calm and nothing overlaps.
- [ ] **Step 4:** All pass; full `npm run e2e` once.
- [ ] **Step 5:** Commit `feat(settings): display tab with live preview`.

# Share Menu and Themed Result Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The result screen and every other opaque screen on the play stage wear the player's colour theme; sharing a counted run is an icon that opens a menu with X, Discord, copy link and the system share sheet.

**Architecture:**
- **Stage.** `[data-sky]` leaves the ice block in `src/app/globals.css`, so the stage inherits the page's palette. Everything drawn over the arena takes its colours from `--hud-*` and `--overlay-*` variables, defined for both sky tones from fixed values that do not depend on the page theme.
- **Share.** Pure functions in `src/app/play/result/share.ts` build the message, the X link and run the actions; `ShareMenu` replaces `ShareButton`; the play result, the run page and history's opened run place it.
- **The arena is untouched.** No file under `src/render` changes; the look check proves it.

**Tech Stack:** Next.js 16 (read `node_modules/next/dist/docs/` before Next code or config), React 19, TypeScript, vitest (node environment), Playwright.

**Spec:** docs/superpowers/specs/2026-12-07-share-theme-map-design.md. A builder's check with file and line facts is `.superpowers/backlog/2026-12-07-share-theme-map-builder-check.md` (git-ignored, on this machine; its points about the map no longer apply); the code map behind both is `.superpowers/backlog/2026-12-06-theme-share-map.md`.

## Global Constraints

**Git**
- Never push. Commit locally on `overhaul`.
- Stage by path, never `git add -A`.
- No Co-Authored-By or Generated-with lines, and no other attribution lines.
- Never commit `AGENTS.md`.

**Secrets and the live project**
- Never read `.env.local`. Never run `npm run live`. Never deploy. No database migration and no change under `supabase/migrations`.

**Test runs**
- Browser tests run headless, at most 2 workers, on port 3100, one Playwright run at a time. Never touch port 3000.
- The look capture, a build, vitest and Playwright each run alone, never two together. The machine has 8 GB.
- Before each commit, all clean: `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, and the task's Playwright specs. A Playwright test that fails on a 5 s wait for a page's first load while the machine is loaded is rerun once alone; report both runs.
- Test first: each task's tests are written and seen failing before the code they test. A test marked (guard) holds today and must still hold after.

**What must not change**
- Anything under `src/render`, `src/sim` or `src/store` (`git diff 58d08a1 -- src/render src/sim src/store` shows nothing), the stored and synced shape of settings, and the arena's pixels (the look check, Task 1 and Task 5).
- What the HUD, the start overlay and the pause screens look like under the default theme with the default map.
- three.js loads only with the arena (`src/app/importGraph.test.ts`).

**Copy**
- Interface copy is labels and numbers only, never sentences. Lowercase except proper nouns (`X`, `Discord`, `aimVer`).
- The share message never appears in the DOM as text, a `title`, a placeholder or an `aria-label`. `noSentences` and `labelCaseOk` (`e2e/helpers.ts`, `src/app/copy.ts`) hold on every screen touched.

**Code and conventions**
- Do not read or use the code on `main`.
- No synchronous `setState` inside an effect (the `react-hooks` rules).

## Review Focus

Inputs the spec implies that no feature test would otherwise exercise. Each has its test in the task named.

1. **A player's own wall or floor colour against HUD ink** (white walls under a dark sky): every ink set defines `--hud-halo`, and the halo contrasts with that set's value ink by 4.5:1. Task 1.
2. **The clipboard or share sheet refusing** (no `navigator.clipboard`, a rejected `writeText`, a cancelled or rejected `navigator.share`): no throw, no unhandled rejection, the label does not say `copied`, the menu stays usable. Tasks 2 and 3.
3. **Text that must be encoded in the X link:** a score with `%`, `bits/s` with its slash, a handle with characters outside letters and digits. The link's `text` and `url` decode back to exactly the message and the run link. Task 2.
4. **A saved status that belongs to another account** (signed out, or signed in as someone else on a shared device): history shows no share. Task 4.
5. **A light colour theme with a dark map, and a dark colour theme with a light map:** HUD and overlay text over the arena is the same as it is today under ice for that map, whatever the page theme. Task 1 (browser test under `frost` with the default map and under `ice` with `white room`).

---

### Task 1: The stage wears the theme

**Files:**
- Modify: `src/app/globals.css`, `src/app/ui.css`, `src/app/play/ui.tsx`, `src/app/components/Hud.tsx`, `src/app/components/DebugOverlay.tsx`, `src/app/check/turn.ts`, `src/app/finder/views.tsx` if its styles are inline, `src/app/palettes.test.ts`, `src/app/og/ice.test.ts`, `e2e/nav.spec.ts`, `e2e/sync.spec.ts`, `e2e/display.spec.ts`, `e2e/helpers.ts`, `e2e/screens.spec.ts`, `e2e/account-screens.spec.ts`, `docs/superpowers/specs/2026-12-05-quick-wins-design.md`

**Interfaces:**
- Consumes: `data-sky` on the stage (set by `applyDisplay` in `src/app/play/engine.ts`, unchanged); `THEMES` and `skyTone` from `src/render/display.ts` (read only, in tests).
- Produces: CSS only. The ink variables, each defined in both sets (`[data-sky='dark']` and `[data-sky='light']`): the `--hud-*` and `--overlay-*` names the code has today, plus `--hud-accent` (new, for the turn check's big value).

- [ ] **Step 1: Capture the look reference before any change:** `.superpowers/look/st-before` with the look check's capture command (`scripts/look.mts` header).
- [ ] **Step 2: Write the failing tests** in `palettes.test.ts` (it already parses the CSS and has `contrast`):
  - "the stage inherits the page's palette": no selector list in `globals.css` that declares a theme's 16 colours contains `[data-sky]` (replaces "the play stage keeps ice").
  - "ink over the arena, per map": for each of the five map themes (`THEMES`), take the ink set its `skyTone` selects and resolve each variable to a hex (the sets hold fixed values or ice's tokens, never the page theme's). `aimver`, `dark`, `light`, `white room`: every HUD and overlay ink has contrast ≥ 4.5 against that map's sky, walls and floor, and overlay text ≥ 4.5 against the overlay panel composited at its alpha over each of those three. `grey`: `--hud-value` ≥ 4.5 against sky and walls, and every ink ≥ 3 against sky, walls and floor.
  - "the ink sets do not depend on the page theme": no value in either set references a palette token except through ice's fixed hexes (the test resolves the set under `frost` and under `ice` and expects equal results).
  - "every ink set has a halo that contrasts with its ink" (Review Focus 1).
  - "under a dark sky the ink is what ice showed": each variable in the `[data-sky='dark']` set equals the value the same element resolved to before this change (ice's token for that fallback; list them in the test from today's fallbacks in `Hud.tsx`, `ui.tsx` and `ui.css`).
  - "colour-blind marks on light themes": for each colour-blind mode and each light theme, `--hit` and `--miss` as declared under `[data-mode='light'][data-cb=…]` have contrast ≥ 3 against that theme's `bg2`, and the two differ from each other by a ΔE within 25% of the dark-side pair's.
  - Update `og/ice.test.ts` so it still finds the ice block (now without `[data-sky]`).
- [ ] **Step 3: See them fail; then change the CSS.**
  - Remove `[data-sky]` from the ice block's selectors (and with it the stage's forced `color-scheme`).
  - `[data-sky='dark']`: the light ink set, from ice's hex values, and today's fixed dark overlay panel. `[data-sky='light']`: today's set with the label ink deepened to pass on `grey`.
  - Give the fps counter, the playlist countdown, the start cue, the finder's turn HUD and keys, the finder pause screens, the raw-input notice and the debug overlay (which gains the halo) these variables wherever they use a bare token today; `CHECK_HUD.big` uses `--hud-accent`.
  - Colour-blind marks: light-side values.
  - The quick-wins spec: a "Replaced: see 2026-12-07-share-theme-map-design.md" note at its non-goal "themed play stages" and at "the play stage keeps ice".
- [ ] **Step 4: Update the browser tests that pinned ice, and add the new ones.** `e2e/nav.spec.ts`: the stage's `--bg` under frost, ember and paper is now that theme's. `e2e/sync.spec.ts` "one ink across themes" becomes "the share control's ink is the theme's blue under each theme" (Task 3 changes the control itself). `e2e/display.spec.ts` overlay colours stay as they are (guard). The comment in `e2e/helpers.ts`. New: "the result screen wears the theme": under `moss` and under `paper`, after a run, the result panel's background is that theme's `bg2` and a hit-map hit dot is that theme's green. New (Review Focus 5): under `frost` with the default map, mid-run, the HUD value's colour and the start overlay's panel colour equal what they are under `ice`; under `ice` with the `white room` map they equal today's light-sky values.
- [ ] **Step 5: Run tsc, lint, vitest, then the browser specs touched plus `e2e/play.spec.ts`, `e2e/custom-play.spec.ts`, `e2e/check.spec.ts`, the finder specs, `e2e/screens.spec.ts`, `e2e/account-screens.spec.ts`, `e2e/ui-screens.spec.ts`.** Screenshot baselines that change because an opaque screen now wears the theme are regenerated only for those screens; look at each regenerated image and list them in the report.
- [ ] **Step 6: Look check:** capture `.superpowers/look/st-stage` and compare with `st-before`: all stills identical.
- [ ] **Step 7: Commit** (`feat: the result screen wears the colour theme`).

---

### Task 2: Share logic

**Files:**
- Modify: `src/app/play/result/share.ts`, `src/app/play/result/share.test.ts`

**Interfaces:**
- Consumes: `formatScore` (`src/game/setup.ts`), `lengthLabel` (`src/app/play/result/stats.ts`), `isBoard`/board lengths (`src/account/boards.ts`), `RunStatus`.
- Produces:
  - `export interface ShareRun { drill: DrillId; durationMs: number; score: number; handle: string | null }` (`handle` null means the viewer's own run)
  - `export function shareMessage(run: ShareRun): string`: `i got 1234 in gridshot 30 s on aimVer`; `vex got 912 in clusters on aimVer`. The length is left out for a board with no time length (clusters); never `runLabel`'s `150 kills`.
  - `export function shareLine(run: ShareRun, url: string): string`: the message, `: `, the link (what Discord's item copies).
  - `export function xIntentUrl(message: string, url: string): string`
  - `export function shareShown(s: RunStatus | undefined): boolean`: true for `state === 'verified'`, new best or not.
  - `export type ShareOutcome = 'done' | 'failed'`; `export function copyText(text: string, nav: ShareNav): Promise<ShareOutcome>`; `export function systemShare(message: string, url: string, nav: ShareNav): Promise<ShareOutcome>` (a cancelled sheet is `done`); `export function canSystemShare(nav: ShareNav): boolean`. None rejects. `runShareUrl` stays.

- [ ] **Step 1: Write the failing tests.**
  - `shareMessage`: gridshot 30 s score 1234 own → `i got 1234 in gridshot 30 s on aimVer`; flicks 60 s score 4.48 own → `i got 4.48 bits/s in flicks 60 s on aimVer`; a percent-scored drill → `… 81.9% …`; clusters with handle `vex` → `vex got 912 in clusters on aimVer`.
  - `shareLine`: message + `: ` + url.
  - `xIntentUrl` (Review Focus 3): for a message with `%`, `/` and a handle `a_b-c.d`, `new URL(result).searchParams.get('text')` equals the message and `.get('url')` equals the run link; the origin and path are X's documented post intent (read X's developer documentation for web intents and use the address it gives today; record the page consulted in the report).
  - `shareShown`: verified with `newBest: false` → true; `queued`, `held`, `unverified`, undefined → false.
  - `copyText` (Review Focus 2): no `clipboard` → `failed`; `writeText` rejects → `failed`, no unhandled rejection; resolves → `done` with the exact text.
  - `systemShare`: called with `{ text: message, url }`; an `AbortError` → `done`; another rejection → `failed`; `canSystemShare` false without `navigator.share`.
- [ ] **Step 2: See them fail; implement; run the tests, tsc, lint, vitest.** Keep the old `shareRun` only if something still calls it after Task 3; otherwise Task 3 removes it.
- [ ] **Step 3: Commit** (`feat: share message, X link and share actions`).

---

### Task 3: The share menu

**Files:**
- Create: `src/app/play/result/ShareMenu.tsx`
- Modify: `src/app/components/icons.tsx` (a share glyph; X and Discord glyphs are in `src/app/u/parts/icons.tsx`, reuse them or move them where both can import), `src/app/ui.css`, `src/app/play/result/RunDetail.tsx`, `src/app/play/engine.ts` (`usePlayKeys`), `src/app/play/ui.tsx` (keys line), `src/app/play/[drill]/PlayClient.tsx`, `e2e/sync.spec.ts`, `e2e/ui-screens.spec.ts`
- Delete: `src/app/play/result/ShareButton.tsx` (and its test) once nothing imports it

**Interfaces:**
- Consumes: Task 2's functions; `COPIED_MS`.
- Produces:
  - `export function ShareMenu(props: { run: ShareRun; url: string; openKey?: boolean }): ReactElement`. The trigger: `<button data-testid="result-share" aria-label="share" aria-haspopup="menu" aria-expanded>` with the share glyph. The menu: `role="menu"`, items `role="menuitem"` with `data-testid="share-x"` (an `<a target="_blank" rel="noopener noreferrer">`), `share-discord`, `share-copy`, `share-more` (rendered only when `canSystemShare`). Visible labels `X`, `Discord`, `copy link`, `more`; a copy item reads `copied` for `COPIED_MS` after a `done` outcome, with the polite status the copy buttons use.
  - `ResultNumbers` takes `share?: { run: ShareRun; url: string } | null` in place of `shareUrl`.
  - On the play result, `S` opens the menu when the control is shown, and the keys line shows `S share` then.

- [ ] **Step 1: Write the failing tests** (`e2e/sync.spec.ts`, signed in, a verified run):
  - "share is an icon that opens a menu": the trigger has no text, its accessible name is `share`; a click shows the four or three items in order with their labels; `noSentences` passes with the menu open; the page's text nowhere contains the message or the link.
  - "X": the item's `href`, parsed, carries the message as `text` and the run link as `url`; it has `target="_blank"` and `rel` containing `noopener`.
  - "Discord copies the line": after a click the clipboard holds `shareLine`; the item reads `copied`, the menu is still open; after `COPIED_MS` the menu is closed and the trigger has focus.
  - "copy link": the clipboard holds the link alone.
  - "more, where the device has a share sheet" (replaces "share uses the system share sheet where there is one"): with a stubbed `navigator.share`, it is called with `{ text, url }`; without one, no `share-more` item.
  - "the menu's keys do not reach the play page": with the menu open, Escape closes it and the page is still the result (not home); ArrowDown and ArrowUp move focus between items; Enter on `copy link` copies; Tab with the menu open does not restart the run; R with focus in the menu does not restart.
  - "S opens the menu on the play result", and the keys line shows `S share` only when the control is shown.
  - "a clipboard that refuses" (Review Focus 2): with `navigator.clipboard.writeText` rejecting, the item never reads `copied` and no page error is logged.
  - `e2e/ui-screens.spec.ts`: the "result with share" screen now shows the icon (update the assertion and its screenshot baseline; list it in the report).
- [ ] **Step 2: See them fail; build the menu** on `ThemeButton`'s pattern (outside press and Escape close; focus returns to the trigger). The menu's key handler stops propagation for Escape, Tab, ArrowUp, ArrowDown, Enter and Space while open; `usePlayKeys` ignores a key event whose target is inside the share control. Style: the trigger in the theme's blue like `.icon-btn`; the menu like `.theme-pop`; it opens toward the side with room.
- [ ] **Step 3: Run tsc, lint, vitest, `e2e/sync.spec.ts`, `e2e/ui-screens.spec.ts`, `e2e/play.spec.ts`.**
- [ ] **Step 4: Commit** (`feat: share is an icon with a menu`).

---

### Task 4: Where share shows

**Files:**
- Modify: `src/app/play/[drill]/PlayClient.tsx`, `src/app/run/[user]/[id]/RunClient.tsx`, `src/app/history/Recent.tsx`, `src/sync/db.ts` only if `getStatus` needs exporting, `e2e/sync.spec.ts`, `e2e/history.spec.ts` (name as in the repo), the run page's browser spec

**Interfaces:**
- Consumes: `ShareMenu`, `ResultNumbers`'s `share` prop, `shareShown`, `runShareUrl`, `getStatus(runId)` (`src/sync/db.ts`, answers `{ userId, status }` or nothing), `getAccount()`/`useAccount()`.
- Produces: no new exports.

- [ ] **Step 1: Write the failing tests.**
  - Play result: "a verified run below the player's best has share" (replaces "a run below the player's best has no share"); (guard) no share while `queued`, when `held`, when `unverified`, signed out, and on a playlist result.
  - Run page: "a counted run's page has share"; signed out or viewing someone else's run, the X item's text starts with the run's handle and ` got `; viewing one's own run signed in, it starts with `i got `; "share shows even when the bests read fails" (stub that read to fail: the board line still renders with the control and a `-` rank).
  - History: "an opened run with a saved verified status has share" (play a verified run, open it in history: the control is there and its link is the run page); "no share for a playlist step, a run with no saved status, or a status saved under another account" (Review Focus 4: seed the status store with another user id).
- [ ] **Step 2: See them fail; implement.**
  - `PlayClient`: pass `share` when `result.run && shareShown(result.board)`, with `handle: null`.
  - `RunClient`: pass a verified `board` as soon as the run read succeeds (rank null until the bests read answers); `handle` is null when `getAccount()` is signed in as the run's user, else the run's handle.
  - `Recent.tsx`'s `RunOpen`: when the run has no `playlistId` and is a current-rules board run, read `getStatus(run.id)` once on open (an effect with the alive flag the component already uses for the analysis); when it answers `verified` with the signed-in account's id, pass `board` built from it and `share`.
- [ ] **Step 3: Run tsc, lint, vitest, `e2e/sync.spec.ts`, the history and run page specs.**
- [ ] **Step 4: Commit** (`feat: share on any counted run, the run page and history`).

---

### Task 5: Full check, screenshots and As built

**Files:**
- Modify: `docs/superpowers/specs/2026-12-07-share-theme-map-design.md` (As built)

- [ ] **Step 1: Full check on the final tree, one at a time:** `npx tsc --noEmit`, lint, `npx vitest run`, the full Playwright suite (2 workers), `npm run build`. Rerun once, alone, any spec that failed on a first-load wait under load, and report both runs.
- [ ] **Step 2: Look check** against `.superpowers/look/st-before`: all stills identical.
- [ ] **Step 3: Screenshots for the owner,** saved as PNG under `.superpowers/look/st-sheet/`: the result screen after a short test-mode run under each of the 8 colour themes; a mid-run HUD and the start overlay under `ice` and under `frost`; the share menu open on a result; the run page with the menu open. Take them with a browser test or script; Read every image and check each result screen wears its theme and that the HUD and overlay under `frost` match those under `ice`.
- [ ] **Step 4: Write As built** in the spec: what was built against each design section; the two ink sets' values and the contrast each rule measured; every change from the design with its reason; the X intent address used and the documentation page it came from; tests updated that pinned the old behaviour; known gaps; the owner's check (item 5 of "How success is judged") with an empty result line per item.
- [ ] **Step 5: Commit the spec** (`docs: share menu and themed result screen as built`).

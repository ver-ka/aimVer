# Clarity Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new player can tell at a glance what each screen is, what they can click and what each setting does: sentence case everywhere, buttons that look like buttons, icons for common actions, settings hints, graph legends, and the parked small fixes, while the site still looks like aimVer.

**Architecture:**
- **Rule first.** `labelCaseOk` (`src/app/copy.ts`) becomes a sentence-case check against one fixed allowlist, and `noSentences` (`e2e/helpers.ts`) checks each text node, skips player content (`[data-player]`), bounds hint lines (`[data-hint]`) and, with `strict`, requires headings, buttons, tabs and labels to start with a capital. Every screen is then swept area by area, each area turning `strict` on for its own screens; the last sweep makes `strict` the default.
- **Ids never change, labels map from them.** Drill ids, theme ids, settings values (`first shot`, `countdown`, `white room` …), tab ids (`playlists`) and URLs stay as stored and routed; what the player reads comes from label maps (`drillName`, `themeLabel`, `START_LABEL` …).
- **Shared pieces.** `Button`, `ButtonLink` and `IconButton` (`src/app/components/Button.tsx`) in three kinds over one CSS rule set; new icons in `src/app/components/icons.tsx` on its existing 16 px grid and 1.5 stroke.
- **The arena is untouched.** No file under `src/render` or `src/sim` changes; the look check proves the pixels.

**Tech Stack:** Next.js 16 (read `node_modules/next/dist/docs/` before Next code: `Link`, metadata), React 19, TypeScript, vitest (node environment), Playwright (Chromium).

**Spec:** docs/superpowers/specs/2026-12-08-clarity-pass-design.md, including "Answers to the builder check", which overrides the goals where they differ. Background: `.superpowers/backlog/2026-12-06-next-update-feedback.md`; the parked share fixes are in `.superpowers/backlog/2026-12-08-share-theme-ledger-extract.md` (M1 at line 67, the residual minors at line 22).

**Size.** About 650 visible strings and 55 `aria-label`s across about 30 screens and states (home, play stage, result, run page, history, custom list and editor, settings' six tabs, leaderboards, seasons, profile, account and sign-in, finder, check, convert, privacy, not found, navbar, footer), plus the finder's 110 strings in `src/finder/view.ts`. About 550 Playwright assertions and a few dozen unit assertions pin today's lowercase copy; each sweep task updates the ones in its area.

## Global Constraints

**Git**
- Never push. Never deploy. Never run `npm run live`. Commit locally only.
- Another agent may be working in this checkout: do not start while `git status` shows changes that are not yours. Work on a local branch `clarity-pass` cut from the branch the owner names (ask before Task 1 if it is not stated).
- Stage by path, never `git add -A` or `git add .`.
- No Co-Authored-By, Generated-with or any other attribution line.
- Never commit `AGENTS.md` (`next dev` re-adds a block to it; leave that change unstaged).

**Secrets and the live project**
- Never read `.env.local`. No database migration and no change under `supabase/`.

**Test runs (8 GB machine)**
- Browser tests run headless, at most 2 workers, on port 3100. Never touch port 3000.
- One heavy process at a time: the look capture, `npm run build`, vitest and Playwright never run together, and never two Playwright runs at once.
- Before each commit, all clean: `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, and the task's Playwright specs. A test that fails on a 5 s wait for a page's first load while the machine is loaded is rerun once, alone; report both runs.
- Test first: each task's tests are written and seen failing before the code they test. A test marked (guard) holds today and must still hold after.

**What must not change**
- Nothing under `src/render` or `src/sim` (`git diff <BASE> -- src/render src/sim` is empty, BASE recorded in Task 1). `src/store` is expected not to change either; if a task needs it to, stop and ask.
- The stored and synced settings shape (keys, value strings, key order) and the theme ids (`ice`, `frost`, `ember`, `moss`, `dusk`, `graphite`, `paper`, `mint`) in storage and in `data-theme`.
- The arena's pixels (look check: Task 1 captures, Tasks 5 and 14 compare), the HUD's layout and its in-run labels.
- three.js loads only with the arena (`src/app/importGraph.test.ts`).
- The share message never appears in the DOM as text, a `title`, a placeholder, a `data-*` attribute or an `aria-label`.

**Copy**
- Sentence case: only the first word and allowlisted names get a capital; never Title Case, never ALL CAPS. Drill names are names (`Gridshot`). The brand stays `aimVer`. Units stay lowercase (`ms`, `cm/360`, `s`, `dpi`, `bits/s`). Numbers and player content (handles, bios, mouse names, custom preset names) are unchanged and sit inside `[data-player]`.
- Labels and numbers only. One-line muted hints are allowed in settings and in the sens finder only, no ending full stop.
- No `title` attributes (tooltips are CSS, from `data-tip`). No emoji. No new fonts, shadows, gradients or colours beyond the theme tokens.

**Code and conventions**
- Do not read or use the code on `main`.
- No synchronous `setState` inside an effect (the `react-hooks` rules).
- Owner screenshots go under `.superpowers/look/cp-sheet/<theme>/` (git-ignored): every changed screen in `ice` (aimVer dark) and `frost` (aimVer light). Read every image you write and say in the report what you checked.

## Review Focus

1. **Player text with capitals** (a handle `VexAim`, a bio `GG EZ`, a mouse `Logitech G Pro X`, a custom preset `Warmup B`): shown exactly as typed, and the copy guard passes because it sits in `[data-player]`. Tests in Task 1 (guard) and Tasks 9 and 10 (fixtures with capitals).
2. **Stored settings from before the pass** (`start: 'first shot'` or `'countdown'`, `durationMs: 15000`): load and show as `Shoot to start` / `3, 2, 1`; with General's length row gone, home's picker, Restart and the result still use the stored length; after toggling Start method the stored JSON keeps every key in the same order. Task 7.
3. **A playlist under Shoot to start with no `shoot` cue:** between steps the note still names the next drill, the first shot still starts the step, and the waiting state is readable by tests (`data-waiting`), never by the cue's text. Task 5.
4. **Closing the share menu with the pointer, then pressing a key:** R restarts and Esc goes home at once; a keyboard close still returns focus to the icon. Task 6 (result).
5. **A 360 px wide phone** with capitalised labels, hints, icon buttons and legends: no horizontal page scroll, settings tabs wrap, a graph's legend never overlaps its plot. Tasks 7 and 8 (`scrollWidth <= clientWidth` at 360 px, legend box clear of the plot box).

---

### Task 1: The case rule and the copy guards

**Files:**
- Modify: `src/app/copy.ts`, `src/app/copy.test.ts`, `e2e/helpers.ts`, `e2e/custom.spec.ts` (its local `noSentences` goes; it calls the shared one), `src/finder/view.test.ts` (if its `labelCaseOk` calls need the new signature)
- Create: `e2e/clarity.spec.ts` (contrast sweep shell), `e2e/clarity-screens.spec.ts` (owner sheet shell, skipped without `SCREENS`)

**Interfaces:**
- Consumes: `DrillId`, `DRILL_IDS` (`src/sim/types.ts`, read only); `Theme`, `DARK_THEMES`, `LIGHT_THEMES`, `themeLabel` (`src/app/mode.ts`).
- Produces:
  - `export const DRILL_NAME: Readonly<Record<DrillId, string>>` (`Gridshot`, `Flicks`, `Precision`, `Tracking`, `Clusters`) and `export function drillName(d: DrillId): string`.
  - `export const FIXED_WORDS: readonly string[]` = `['aimVer', 'Firefox', 'FPS']`. Add an acronym only with a one-line reason in the commit message and in As built.
  - `export const UNIT_WORDS: readonly string[]` = `['ms', 's', 'cm/360', 'dpi', 'bits/s', 'kills', 'x']` (words a label may start with in lowercase).
  - `export const CAPITALISED: readonly string[]`: `PROPER_NOUNS`, drill names, every `themeLabel`, `FIXED_WORDS`; longest first.
  - `labelCaseOk(text: string, extra?: readonly string[]): boolean`: sentence case. The first letter of `text` may be a capital; after removing `CAPITALISED` and `extra` as whole words, no other capital is left.
  - `export function startsCapital(label: string, extra?: readonly string[]): boolean`: true when the label's first letter is a capital, or it starts with a digit, a symbol, a `CAPITALISED`/`extra` name, or a `UNIT_WORDS` word.
  - `noSentences(page, testId = 'result', extra = [], opts: { strict?: boolean; hints?: boolean } = {})`: walks the view's visible text nodes, skipping `[data-player]` subtrees; each trimmed node passes the punctuation rule (a full stop only inside a number; no `!`, `?`, `;`) and `labelCaseOk`. `aria-label`s and placeholders: the existing pattern and `labelCaseOk`. No `[title]`. Without `hints`, the view holds no `[data-hint]`; with it, each hint is at most 64 characters with no ending full stop. With `strict`, the own text of every `h1, h2, h3, button, [role=tab], [role=menuitem], label, th, legend` and `.btn` passes `startsCapital`.
  - `export const SHEET_THEMES` = `[{ theme: 'ice', mode: 'dark' }, { theme: 'frost', mode: 'light' }]`.

- [ ] **Step 1: Record BASE and capture the look reference.** `git rev-parse HEAD` (write it in the task report as BASE); with nothing on port 3100, `npm run look -- capture .superpowers/look/cp-before`.
- [ ] **Step 2: Write the failing tests** in `copy.test.ts`:
  - "labelCaseOk is sentence case": true for `Start method`, `Shoot to start`, `3, 2, 1`, `Gridshot`, `Best in Gridshot`, `Average of 10`, `aimVer dark`, `Sign in with Discord`, `30 s`, `cm/360`, `Counter-Strike 2 · 800 dpi`, `R`; false for `Start Method`, `START`, `Sign In`, `AimVer`, `Leaderboard Best`, `shoot To start`.
  - "startsCapital": true for `Restart`, `15`, `cm/360`, `aimVer light`, `#3`; false for `restart`, `history`.
  - "the allowlist": `CAPITALISED` holds every drill name, every theme label, `aimVer`, `Firefox`; `DRILL_NAME` covers `DRILL_IDS`.
  - Keep `labels` and `gameLabel` (guard).
- [ ] **Step 3: See them fail; implement** in `copy.ts` (update its header comment to the new rule).
- [ ] **Step 4: Rewrite `noSentences`** as above, then fold `e2e/custom.spec.ts`'s local copy into calls of the shared one. Create `e2e/clarity.spec.ts` with an empty `CLARITY_SCREENS: { name: string; path: string; ready: (page: Page) => Promise<void>; selector: string }[]` and one test per entry of `THEMES` that visits each screen under `withTheme` and asserts every `textContrasts` read ≥ 4.5 and every `iconContrasts` read (Task 2) ≥ 3; create `e2e/clarity-screens.spec.ts` with the same list shape, writing `<SCREENS>/<theme>/<name>.png` for each of `SHEET_THEMES`.
- [ ] **Step 5: Run tsc, lint, vitest and every spec that calls `noSentences`** (account, affordance, avatar, boards, check, convert, custom-play, custom, display, finder-setup, finder, history, home, nav, play, profile, settings, sync, theme-button). Today's lowercase copy passes the new rule (guard).
- [ ] **Step 6: Commit** (`test: sentence-case copy guard`).

---

### Task 2: Buttons and icons

**Files:**
- Create: `src/app/components/Button.tsx`
- Modify: `src/app/components/icons.tsx`, `src/app/ui.css`, `src/app/palettes.test.ts`, `e2e/helpers.ts`

**Interfaces:**
- Produces:
  - `type ButtonKind = 'primary' | 'secondary'`.
  - `export function Button(props: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: ButtonKind; icon?: ReactNode }): ReactElement` (default `secondary`; `type="button"` unless given).
  - `export function ButtonLink(props: ComponentProps<typeof Link> & { kind?: ButtonKind; icon?: ReactNode }): ReactElement`.
  - `export function IconButton(props: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: ReactNode }): ReactElement` and `IconLink` (same over `Link`): `aria-label={label}` and `data-tip={label}`, no visible text.
  - Icons, each `({ size }: { size?: number }) => ReactElement` on the file's `Svg` (16 grid, stroke 1.5): `PlayIcon`, `EditIcon` (pencil), `DeleteIcon` (bin), `BackIcon` (arrow left). Lucide (ISC) shapes redrawn to the 16 grid are allowed; note the source in a comment.
  - CSS: `.btn` (secondary: outlined, `--line` edge, `--fg` ink), `.btn.primary` (filled `--blue`, ink `--bg`, no edge), `.btn-icon` (square, 28 px, ink `--blue`), `[data-tip]` tooltip (shown on hover and `:focus-visible`, `--bg3` panel, `--hi` ink, 12 px, above the control, no shadow). `.mini-btn`, `.ac-btn`, `.go`, `.fd-quiet`, `.icon-btn` stay until the sweep moves their users, then go in Task 13.
  - `export function iconContrasts(page: Page, selector: string): Promise<{ label: string; ratio: number }[]>` in `e2e/helpers.ts`: each `svg` inside a button or link, its computed `color` against the composited fills behind it (the machinery `textContrasts` uses).
- [ ] **Step 1: Write the failing tests** in `palettes.test.ts` (it parses the CSS and has `contrast`): "primary buttons read in every theme": for each of the 8 themes, `--bg` on `--blue` ≥ 4.5; "icon ink in every theme": `--blue` against `--bg`, `--bg2` and `--bg3` ≥ 3; "the button rules use tokens only": `.btn`, `.btn.primary`, `.btn-icon` and `[data-tip]` declarations hold no hex, `rgb(`, `box-shadow` or `gradient`.
- [ ] **Step 2: See them fail; implement** the components, icons and CSS. Disabled: `.btn:disabled` keeps today's look; a disabled primary is outlined, not filled.
- [ ] **Step 3: Run tsc, lint, vitest, `e2e/custom.spec.ts` and `e2e/sync.spec.ts`** (guard: existing `.btn` users look the same; list every `.btn.primary` user, now filled, in the report).
- [ ] **Step 4: Commit** (`feat: button kinds and the action icons`).

---

### Task 3: Firefox aiming fallback

**Files:**
- Modify: `src/input/pointerLock.ts`, `src/input/pointerLock.test.ts`

**Interfaces:**
- Produces: `export const RAW_ZERO_LIMIT = 8`. No other API change.

- [ ] **Step 1: Write the failing tests** (synthetic events, window with `onpointerrawupdate`):
  - "falls back to pointermove when raw updates carry no movement while pointermove moves": 8 `pointerrawupdate` with zero movement interleaved with `pointermove` of (5, 0); then `pointermove` (3, 2) reaches the sink, and a later `pointerrawupdate` with movement does not.
  - "never falls back while raw updates move" (the Chromium case): raw and pointermove both moving: only raw reaches the sink, once; after the first moving raw update the `pointermove` watch listener is removed (spy on `removeEventListener`).
  - "zero raw updates with a still mouse do not fall back": 20 zero raw updates, no pointermove.
  - "fewer than RAW_ZERO_LIMIT zero updates then a moving one do not fall back".
  - "the fallback lasts across a relock": after it, unlock and lock again attach `pointermove`, not `pointerrawupdate`.
  - Coalesced samples: a zero parent with a moving coalesced list counts as moving (guard with the existing coalesced tests).
- [ ] **Step 2: See them fail; implement** at `attachPointer` (`pointerLock.ts:102`): while on raw updates and not yet proven, a counting-only `pointermove` listener; the switch happens only after `RAW_ZERO_LIMIT` consecutive zero raw updates with a moving `pointermove` since the last moving raw update. Rewrite the comment at `:197`: Chromium and Firefox 140+ both have `pointerrawupdate`; only Chromium honours `unadjustedMovement`, so before the first lock this is a guess that the lock's answer replaces.
- [ ] **Step 3: Run tsc, lint, vitest, `e2e/play.spec.ts`.**
- [ ] **Step 4: Real Firefox.** No desktop Firefox is installed and Playwright's Firefox does not launch on macOS 27 (`playwright.engines.config.ts`); record the gap in the report, with the owner's one-minute hand check (Firefox 140–147: aim moves in a run) for As built.
- [ ] **Step 5: Commit** (`fix: fall back to pointermove when raw updates carry no movement`).

---

### Task 4: Chrome and theme names

**Files:**
- Modify: `src/app/mode.ts`, `src/app/mode.test.ts`, `src/app/components/chrome.ts`, `src/app/components/chrome.test.ts`, `src/app/components/Navbar.tsx`, `src/app/components/Footer.tsx`, `src/app/components/ThemeButton.tsx`, `src/app/components/ModeToggle.tsx`, `src/app/not-found.tsx`, `src/app/privacy/page.tsx`, `src/app/layout.tsx` and the page `metadata` titles (`privacy`, `leaderboards/layout.tsx`, `leaderboards/seasons/page.tsx`, `run/[user]/[id]/page.tsx`, `u/og.ts`), `e2e/nav.spec.ts`, `e2e/theme-button.spec.ts`, `e2e/privacy.spec.ts`, `e2e/clarity.spec.ts`, `e2e/clarity-screens.spec.ts`

**Interfaces:**
- Produces: `themeLabel(t: Theme): string` answers `aimVer dark`, `aimVer light`, `Ember`, `Moss`, `Dusk`, `Graphite`, `Paper`, `Mint`. `NavLink.label` and `FooterLink.label` become `'History' | 'Leaderboard' | 'Settings'` and `'Convert' | 'Privacy'`. Titles: `Privacy · aimVer`, `Leaderboard · aimVer`, `Past seasons · aimVer`, `Run · aimVer`, `Not found · aimVer`.
- [ ] **Step 1: Write the failing tests.** `mode.test.ts`: the eight labels; (guard) `MODE_SCRIPT`, `parseDarkTheme('ember')`, the storage keys and `themeAttr` unchanged. `theme-button.spec.ts`: the footer button shows the palette icon and `aimVer dark`, then `Ember` after a pick, with `aimver.theme.dark` still `ember` in storage; `noSentences(page, 'footer', [], { strict: true })` and on `theme-pop`. `nav.spec.ts`: the link names; `noSentences` strict on the navbar and footer; the privacy and not-found titles.
- [ ] **Step 2: See them fail; implement.** The chip and the account end of the navbar follow sentence case; the wordmark is untouched. Add the navbar, footer with the theme panel open, privacy and not found to `CLARITY_SCREENS` and the sheet.
- [ ] **Step 3: Run tsc, lint, vitest, `e2e/nav.spec.ts`, `e2e/theme-button.spec.ts`, `e2e/privacy.spec.ts`, `e2e/clarity.spec.ts`; then `SCREENS=.superpowers/look/cp-sheet npx playwright test e2e/clarity-screens.spec.ts --workers=2` and Read the new images.**
- [ ] **Step 4: Commit** (`feat: sentence case in the navbar, footer and theme names`).

---

### Task 5: Home and the play stage

**Files:**
- Modify: `src/app/page.tsx`, `src/app/components/DrillCard.tsx`, `src/app/components/WeekStrip.tsx`, `src/app/home/FinderCard.tsx`, `src/app/home/CustomCard.tsx`, `src/app/home/ConvertCard.tsx`, `src/app/play/ui.tsx`, `src/app/play/[drill]/PlayClient.tsx`, `src/app/play/custom/[id]/CustomPlayClient.tsx`, `src/app/components/Hud.tsx` (`StartCue` comment and `shootCue` style only), `src/game/session.ts`, `src/game/session.test.ts`, `src/game/playlist.test.ts`, `src/app/globals.css`, `src/app/palettes.test.ts`, `e2e/helpers.ts`, `e2e/home.spec.ts`, `e2e/play.spec.ts`, `e2e/custom-play.spec.ts`, `e2e/screens.spec.ts`, `e2e/check.spec.ts`, `e2e/history.spec.ts`, `e2e/custom.spec.ts`, `e2e/display.spec.ts`, `e2e/finder-setup.spec.ts`, `e2e/ui-screens.spec.ts`, `e2e/clarity.spec.ts`, `e2e/clarity-screens.spec.ts`

**Interfaces:**
- Consumes: `drillName`, `Button`/`ButtonLink`, `PlayIcon`.
- Produces:
  - `export const START_PROMPT: Readonly<Record<StartMode, string>>` = `{ 'first shot': 'Click a circle to start', countdown: 'Click to start' }` in `src/app/play/ui.tsx`; `StartOverlay` takes `start: StartMode`. The finder's and the check's overlays say `Click to start`.
  - The session writes `data-waiting="first shot" | "countdown"` on the cue element while a run waits and removes it when the clock runs; under first shot the cue's text is empty (no `shoot`); under countdown it shows the seconds as today.
  - `firstShotWhenWaiting` waits on `[data-testid="start-cue"][data-waiting="first shot"]`, then for the attribute to go. `export const CLICK_TO_START = /^Click (a circle )?to start$/` replaces the ~40 `getByText('click to start')` waits.
  - Keys line: `R Restart`, `S Share`, `F Fullscreen`, `Esc Exit` / `Esc Home` (key caps in `<b>`, words sentence case). HUD labels inside a run are not changed.
  - `--stage-ground` in both ink sets of `globals.css` (dark: ice's `#151b27`; light: the light panel's ground), used as the play stage's background in `ui.tsx:67` (fixes M1).
- [ ] **Step 1: Write the failing tests.**
  - `session.test.ts` / `playlist.test.ts`: replace the `toBe('shoot')` assertions: cue text `''` and `data-waiting` `first shot` while waiting; no attribute once the clock runs; countdown digits unchanged (guard).
  - `play.spec.ts`: the overlay reads `Click a circle to start` under first shot and `Click to start` under countdown; no `start-cue` text under first shot; keys line text `R Restart` … ; result heading `Gridshot`.
  - `custom-play.spec.ts` (Review Focus 3): a two-step playlist under first shot: between steps the note names the next drill (`Clusters`), the first shot starts the step, `firstShotWhenWaiting` works for both steps.
  - `palettes.test.ts` (M1): for each ink set, `--overlay-dim` and `--overlay-fg` on `--overlay-bg` composited over `--stage-ground` ≥ 4.5. `e2e/play.spec.ts`: under `frost`, `paper` and `mint`, with the canvas hidden by an injected style, every `textContrasts` read on `overlay` ≥ 4.5.
  - `home.spec.ts`: headings `Drills`, `Tools`; each drill card's heading is its `drillName` and its action a button link named `Play` with the play icon; `noSentences(..., { strict: true })` on each card and `week`.
- [ ] **Step 2: See them fail; implement.** Drill cards and tool cards use secondary `ButtonLink`s (no primary on home: five filled buttons would be louder than today). The overlay's `home` link becomes `Home`.
- [ ] **Step 3: Update the copy waits and assertions** in the listed specs (helpers first, then each spec).
- [ ] **Step 4: Run tsc, lint, vitest, then the listed specs; add home, the start overlay in both start methods and the keys line to `CLARITY_SCREENS` and the sheet; run them and Read the images.**
- [ ] **Step 5: Look check:** `npm run look -- capture .superpowers/look/cp-stage`, then `npm run look -- compare .superpowers/look/cp-before .superpowers/look/cp-stage`: exit 0.
- [ ] **Step 6: Commit** (`feat: home and the play stage in sentence case, the start prompt names the start`).

---

### Task 6: Result, share and the run page

**Files:**
- Modify: `src/app/play/result/RunDetail.tsx`, `PlaylistResult.tsx`, `RunGraph.tsx`, `HitMap.tsx`, `stats.ts`, `stats.test.ts`, `share.ts`, `share.test.ts`, `ShareMenu.tsx`, `src/app/play/engine.ts` (only if a key guard reads `data-share-open`), `src/app/run/[user]/[id]/RunClient.tsx`, `src/app/run/[user]/[id]/og.ts` and `src/app/og/*` text, their tests, `src/app/ui.css`, `e2e/play.spec.ts`, `e2e/sync.spec.ts`, `e2e/boards.spec.ts` (run page), `e2e/clarity.spec.ts`, `e2e/clarity-screens.spec.ts`

**Interfaces:**
- Produces:
  - `export function runGraphLegend(m: GraphModel, drill: DrillId): { name: string; mark: 'line' | 'raw' | 'miss' }[]`: empty without a raw line (clusters); else `Average`, then `Each second` (`Each flick` for flicks), then `Miss` when the model has misses. Rendered as `<ul className="rv-legend" data-testid="graph-legend">` outside the SVG, each item a swatch drawn like its series.
  - `shareMessage` is sentence case: `I got 1234 in Gridshot 30 s on aimVer`; `vex got 912 in Clusters on aimVer` (a handle stays as typed).
  - `ShareMenu`: labels `X`, `Discord`, `Copy link`, `More`, `Copied`; trigger `aria-label="Share"`; a pointer close blurs the trigger; `data-share-open` is gone.
  - Restart is the result's one primary `Button`.
- [ ] **Step 1: Write the failing tests.** `share.test.ts`: the messages above; X link decoding (guard). `stats.test.ts`: `runLabel`, `boardText` and stat labels in sentence case. A `runGraphLegend` test per drill. `play.spec.ts`: legend names on a gridshot result, none on clusters; Restart is filled (`background-color` equals `--blue`); `noSentences(page, 'result', [], { strict: true })`. `sync.spec.ts` (Review Focus 4): open the menu, close it by clicking outside, press R: a new run starts; open it, Escape: focus on the trigger; no element carries `data-share-open`; the page text, attributes and labels never hold the message (guard). Run page: strict guard and legend.
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, vitest, `e2e/play.spec.ts`, `e2e/sync.spec.ts`, `e2e/boards.spec.ts`, `e2e/custom-play.spec.ts`; add the result (single and playlist), the open share menu and the run page to `CLARITY_SCREENS` and the sheet; run them and Read the images.**
- [ ] **Step 4: Commit** (`feat: result and run page in sentence case, a legend on the run graph`).

---

### Task 7: Settings

**Files:**
- Create: `src/app/settings/labels.ts`, `src/app/settings/labels.test.ts`, `src/app/settings/Setting.tsx`
- Modify: `src/app/settings/page.tsx`, `src/app/settings/sections/{General,Sens,Mouse,Crosshair,Display,DisplayPreview,Sound,ThemePicker}.tsx`, `src/app/settings/NumberField.tsx`, `src/app/ui.css`, `e2e/settings.spec.ts`, `e2e/display.spec.ts`, `e2e/affordance.spec.ts`, `e2e/screens.spec.ts` (`start setting row`), `e2e/clarity.spec.ts`, `e2e/clarity-screens.spec.ts`

**Interfaces:**
- Produces:
  - In `labels.ts`: `TAB_LABEL: Record<SettingsTab, string>` (`General`, `Sens`, `Mouse`, `Crosshair`, `Display`, `Sound`); `START_LABEL: Record<StartMode, string>` = `{ 'first shot': 'Shoot to start', countdown: '3, 2, 1' }`; `MAP_THEME_LABEL: Record<MapTheme, string>` (`aimver` → `aimVer`, `white room` → `White room` …); `COLOUR_BLIND_LABEL`, `HIT_SOUND_LABEL`, `MODE_LABEL` and one for each other option list the sections render; `SETTING_HINTS: Record<SettingId, string>`, one per row (`start: 'How a run begins'`, the rest the builder's wording), `type SettingId` a union of the rows' ids.
  - `export function Setting(props: { id: SettingId; name: string; as?: 'div' | 'label'; className?: string; children: ReactNode }): ReactElement`: the row (`.field`), its name with the hint under it (`<span className="hint" data-hint>`), then the control.
- [ ] **Step 1: Write the failing tests.** `labels.test.ts`: every label map covers its value list; every hint is ≤ 64 characters, passes `labelCaseOk`, has no ending full stop. `settings.spec.ts`: General shows `Start method` with `Shoot to start` and `3, 2, 1` and its hint, and no length row (`getByTestId('length')` count 0); `noSentences(page, '<tab>-panel', [], { strict: true, hints: true })` on all six tabs; tab names. Review Focus 2: with stored `{ start: 'countdown', durationMs: 15000 }`, General shows `3, 2, 1` pressed; home's `15` is pressed; after picking `Shoot to start` the stored JSON's keys equal the old keys in the same order and only `start` changed; a gridshot run then lasts 15 s. Review Focus 5: at 360 px wide each tab has `scrollWidth <= clientWidth` on `document.documentElement`. `display.spec.ts`: map theme option `aimVer`; theme pickers show the new names.
- [ ] **Step 2: See them fail; implement.** Remove General's length row (the `durationMs` value stays in settings, written by home).
- [ ] **Step 3: Run tsc, lint, vitest, the listed specs; add the six tabs to `CLARITY_SCREENS` and the sheet; run them and Read the images.**
- [ ] **Step 4: Commit** (`feat: settings in sentence case with a hint per setting; start method; length leaves general`).

---

### Task 8: History and the progress graph

**Files:**
- Modify: `src/app/history/page.tsx`, `Recent.tsx`, `ProgressGraph.tsx`, `logic.ts`, `logic.test.ts`, `src/app/u/parts/ProfileGraph.tsx` (uses `ProgressGraph`), `src/app/ui.css`, `e2e/history.spec.ts`, `e2e/screens.spec.ts` (history), `e2e/clarity.spec.ts`, `e2e/clarity-screens.spec.ts`

**Interfaces:**
- Produces: `export const HISTORY_TAB_LABEL = (t: Tab): string` (`drillName` for a drill; `Custom` for `playlists`); the tab id, state and URL stay `playlists`. `ProgressGraph` renders `<ul className="rv-legend" data-testid="hist-legend">` with `Run` (dot), `Average of 10` (the blue line's swatch) and `Best` (the yellow step's swatch), outside the SVG; the SVG's `aria-label` becomes `Progress graph`.
- [ ] **Step 1: Write the failing tests.** `history.spec.ts`: the last tab reads `Custom` and selects the playlists view (its id unchanged in the page's state and any query); the legend reads `Run`, `Average of 10`, `Best`, each swatch's colour equals its series' stroke; Review Focus 5 at 360 px: the legend's box does not intersect the plot's; `noSentences(page, 'history', [], { strict: true })`. Profile graph: the same legend (in Task 9's spec if the profile fixture is needed).
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, vitest, `e2e/history.spec.ts`; add history (a drill tab and Custom) to `CLARITY_SCREENS` and the sheet; run them and Read the images.**
- [ ] **Step 4: Commit** (`feat: history in sentence case, Custom tab, a legend on the progress graph`).

---

### Task 9: Custom list and editor

**Files:**
- Modify: `src/app/custom/page.tsx`, `src/app/custom/[id]/page.tsx`, `src/app/custom/components/{PresetRow,StepCard,CopyCode}.tsx`, `src/app/custom/logic.ts` and test, `src/preset/builtin.ts` and test, `e2e/custom.spec.ts`, `e2e/custom-play.spec.ts`, `e2e/screens.spec.ts` (playlist results), `e2e/clarity.spec.ts`, `e2e/clarity-screens.spec.ts`

**Interfaces:**
- Produces: built-in names `Warm-up`, `Precision`, `Reflex` (ids and step lists unchanged; `presetHash` ignores the name, guard). A custom preset's name sits in `[data-player]`. `PresetRow` actions: `IconLink` `Play` (play icon), `IconLink` `Edit` (pencil, custom only), `IconButton` `Duplicate` (copy icon), `IconButton` `Delete` (bin) with its `Delete` / `Yes` / `No` confirm as secondary buttons. `New` is the page's primary `Button`. The editor's back link uses `BackIcon`.
- [ ] **Step 1: Write the failing tests.** `custom.spec.ts`: the three built-ins named as above with Play and Duplicate only; a custom preset's row has the four icon buttons, each with its accessible name and `data-tip`, and its icon's colour equals `--blue`; a preset named `Warmup B` (Review Focus 1) shows as typed and the strict guard passes on `main`; the editor's labels and step cards in sentence case. (guard) `presetHash` of each built-in equals its value before the rename.
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, vitest, `e2e/custom.spec.ts`, `e2e/custom-play.spec.ts`; add the list and the editor to `CLARITY_SCREENS` and the sheet; run them and Read the images.**
- [ ] **Step 4: Commit** (`feat: custom in sentence case with icon actions`).

---

### Task 10: Leaderboards, seasons and profile

**Files:**
- Modify: `src/app/leaderboards/{BoardsClient,BoardTable,SeasonsClient}.tsx`, `src/app/leaderboards/logic.ts`, `seasons.ts` and tests, `src/app/u/[handle]/ProfileClient.tsx` and test, `src/app/u/logic.ts` and test, `src/app/u/parts/*.tsx`, `src/account/fake/fixtures.ts` (one capitalised handle, bio and mouse name, only if the fixture shapes allow it without touching other specs' expectations), `e2e/boards.spec.ts`, `e2e/profile.spec.ts`, `e2e/account-screens.spec.ts`, `e2e/clarity.spec.ts`, `e2e/clarity-screens.spec.ts`

**Interfaces:**
- Produces: board and period labels via `drillName` and sentence-case maps in `leaderboards/logic.ts`; handles, bios, mouse names and socials' handles in `[data-player]`.
- [ ] **Step 1: Write the failing tests.** `boards.spec.ts` and `profile.spec.ts`: labels and headings in sentence case, strict guard on `boards`, `seasons`, `profile` and its sections; Review Focus 1: a player with handle `VexAim`, bio `GG EZ` and mouse `Logitech G Pro X` shows them exactly and the strict guard passes; the profile graph's legend.
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, vitest, `e2e/boards.spec.ts`, `e2e/profile.spec.ts`; add the board, seasons and a profile to `CLARITY_SCREENS` and the sheet; run them and Read the images.**
- [ ] **Step 4: Commit** (`feat: leaderboards and profiles in sentence case`).

---

### Task 11: Account and sign-in

**Files:**
- Modify: `src/app/account/{page,SignIn,ClaimHandle,Editor,AvatarPicker,BannerPicker}.tsx`, `src/app/account/logic.ts` and test, `src/app/components/useAccount.ts` (status words only) and test, `src/app/auth/callback/page.tsx`, `e2e/account.spec.ts`, `e2e/avatar.spec.ts`, `e2e/account-screens.spec.ts`, `e2e/clarity.spec.ts`, `e2e/clarity-screens.spec.ts`

**Interfaces:**
- Produces: sign-in buttons `Sign in with Discord` / `Google` / `X`; the editor's Save is its primary `Button`; field values the player typed in `[data-player]`.
- [ ] **Step 1: Write the failing tests.** `account.spec.ts` (127 copy assertions) and `avatar.spec.ts`: names and texts in sentence case; strict guard on `account`, `callback`, `avatar-picker`, the banner picker; (guard) countries still passed as `extra`.
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, vitest, `e2e/account.spec.ts`, `e2e/avatar.spec.ts`; add sign-in, claim and the editor to `CLARITY_SCREENS` and the sheet; run them and Read the images.**
- [ ] **Step 4: Commit** (`feat: account and sign-in in sentence case`).

---

### Task 12: Finder, check and convert

**Files:**
- Modify: `src/finder/view.ts`, `src/finder/view.test.ts`, `src/finder/diagnostics.ts` (words only) and test, `src/app/finder/{FinderClient,views,Dashboard,EstimateGraph}.tsx`, `src/app/check/CheckClient.tsx`, `src/app/check/turn.ts` (labels only) and test, `src/app/convert/ConvertClient.tsx`, `src/app/convert/logic.ts` and test, `e2e/finder.spec.ts`, `e2e/finder-setup.spec.ts`, `e2e/finder-screens.spec.ts`, `e2e/check.spec.ts`, `e2e/convert.spec.ts`, `e2e/clarity.spec.ts`, `e2e/clarity-screens.spec.ts`

**Interfaces:**
- Produces: the finder's words in sentence case (method and numbers unchanged); its existing short explanations become `[data-hint]` lines where they are hints; Start is the finder's primary `Button`; the finder HUD inside a block is not changed (in-run HUD).
- [ ] **Step 1: Write the failing tests.** `view.test.ts`: its `labelCaseOk` loop uses the sentence-case rule and every phrase passes `startsCapital`. Finder specs: strict guard with `hints: true` on `finder-start`, `finder-result`, `finder-paused`, `finder-check`, `finder-check-actions`, `finder-nomatch` (`KEY_CAPS` stays as `extra`). `check.spec.ts`, `convert.spec.ts`: strict guard.
- [ ] **Step 2: See them fail; implement.**
- [ ] **Step 3: Run tsc, lint, vitest, the listed specs; add the finder dashboard, result, check and convert to `CLARITY_SCREENS` and the sheet; run them and Read the images.**
- [ ] **Step 4: Commit** (`feat: finder, check and convert in sentence case`).

---

### Task 13: Strict everywhere and the contrast sweep

**Files:**
- Modify: `e2e/helpers.ts`, every spec still calling `noSentences` without `strict`, `src/app/ui.css`, `e2e/clarity.spec.ts`

- [ ] **Step 1: Make `strict` the default** and remove the option; run every spec that calls `noSentences`. Any failure is a string the sweep missed: fix it in the source.
- [ ] **Step 2: Remove the old button classes** (`.mini-btn`, `.ac-btn`, `.go`, `.fd-quiet`, `.icon-btn`, `.share-btn` if unused) once `grep -rn` finds no user; keep any still used and say why.
- [ ] **Step 3: Run `e2e/clarity.spec.ts`** (every screen in `CLARITY_SCREENS` under all 8 themes): text ≥ 4.5, icons ≥ 3. Fix failures in CSS with theme tokens only.
- [ ] **Step 4: Run tsc, lint, vitest; commit** (`test: sentence-case guard is strict on every screen`).

---

### Task 14: Full check, look check, owner screenshots and As built

**Files:**
- Modify: `docs/superpowers/specs/2026-12-08-clarity-pass-design.md` (As built)

- [ ] **Step 1: Full check on the final tree, one at a time:** `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, `npx playwright test --workers=2` (port 3100), `npm run build`. Rerun once, alone, any spec that failed on a first-load wait; report both runs.
- [ ] **Step 2: What must not change:** `git diff <BASE> -- src/render src/sim src/store` is empty; `git diff <BASE> -- src/store/settings.ts` empty; theme ids in `src/app/mode.ts` unchanged.
- [ ] **Step 3: Look check:** capture `.superpowers/look/cp-after`, compare with `cp-before`: exit 0.
- [ ] **Step 4: Owner sheet:** `SCREENS=.superpowers/look/cp-sheet npx playwright test e2e/clarity-screens.spec.ts --workers=2`, plus the existing `SCREENS` specs for the result, finder and account screens under the same directory. Read every image; list them by screen and theme.
- [ ] **Step 5: Write As built** in the spec: what was built against each goal; the allowlist (`FIXED_WORDS`, `UNIT_WORDS`) with a reason per entry; every hint's wording; the legend names; the contrast lows per theme from Task 13; changes from the design with reasons; tests that pinned the old copy; known gaps (the real Firefox check, in-run HUD labels left as they were); the owner's check, one empty result line per screen in the sheet.
- [ ] **Step 6: Commit the spec** (`docs: clarity pass as built`).

## Controller rulings on the planner's notes (2026-12-08, owner asleep, decisions delegated)

- Ruling: the theme button already shows the theme name (09dce75); Task 4 only capitalises the other six names — cost if wrong: none.
- Ruling: `data-player` marks player content, as the plan says; the spec's "as today" was wrong — cost if wrong: one attribute.
- Ruling: primary button text uses each theme's `--bg` (dark text on dark themes, light on light), so all 8 reach 4.5:1 — cost if wrong: a colour token.
- Ruling: the in-run HUD labels are recased too (text only, no layout, no new per-frame work) — the owner asked for normal capitalisation everywhere, and a half-lowercase run screen would look unfinished — cost if wrong: revert a few strings.
- Ruling: the start prompt is two steps that say what they mean: before the lock **Click to start**; once locked and waiting under Shoot to start, a small cue **Shoot a circle to start** where `shoot` was (playlists keep a cue); under 3, 2, 1 the countdown. `data-waiting` is added for the tests either way — cost if wrong: two strings.
- Ruling: the share message becomes sentence case (`I got 1234 in Gridshot 30 s on aimVer`) — cost if wrong: one string.
- Ruling: Firefox stays a known gap for the owner's one-minute hand check; `supportsRaw()` is also made to answer by observed movement after the first lock, not by `'onpointerrawupdate' in window` alone, where the fallback has triggered — cost if wrong: a Firefox player sees raw input reported as on.
- Ruling: the `clarity-pass` branch is cut from `main` after the send-queue work ships (no question to the owner) — cost if wrong: none.

# Clarity pass: design

Date: 2026-12-08. Status: built on `clarity-pass` (not pushed); waiting on the owner's check of the sheet and the Firefox hand check.

## Why

Testers (relayed by the owner, 2026-12-06; full list in `.superpowers/backlog/2026-12-06-next-update-feedback.md`) said parts of aimVer are hard to read: some settings and text don't make sense without context, everything lowercase hides what is a title and what can be clicked, buttons look like words, and some graphs are unclear. The owner's decision on 2026-12-08: "Normal capitalisation but keep it aesthetic." Success: a new player can tell at a glance what each screen is, what they can click and what each setting does, and the site still looks like aimVer (clean, Monkeytype-like, One Dark colours, the same type).

## Goals

1. **Normal capitalisation.** Sentence case everywhere the player reads: page titles, headings, buttons, tabs, labels, setting names and options, the start overlay, the result screen and the keys line (`R Restart`). Only the first word and proper nouns get a capital; never Title Case Every Word, never ALL CAPS. Drill names are names and get a capital (`Gridshot`, `Clusters`). The brand stays `aimVer`. Units stay lowercase (`ms`, `cm/360`, `s`). Numbers and player content (handles, bios) are unchanged.
2. **Buttons look like buttons.** One shared button style in three kinds: primary (filled, signature light blue `--blue`, dark text), secondary (outlined) and icon (square, icon only, with an accessible name and a tooltip). Plain text links stay for navigation only (footer, profile links).
3. **Icons for common actions** in the signature light blue: play, edit (pencil), copy, delete, share (already an icon), theme (palette), back. One small inline-SVG icon set drawn to one stroke width; Lucide (ISC licence) is allowed as the source.
4. **Settings make sense.**
   - `Start` becomes **Start method**, with **Shoot to start** and **3, 2, 1**.
   - The **length** setting leaves General: length is chosen where you pick a drill. The stored value stays in settings (the synced shape does not change); the menu's last choice keeps feeding it.
   - Each setting gets a one-line muted hint under its name, saying what it does in plain words (for example, under Start method: "How a run begins"). Short hint lines are allowed in settings and in the sens finder only.
5. **History:** the `playlists` tab is renamed **Custom**.
6. **Start overlay:** **Click a circle to start** under Shoot to start, and the countdown under 3, 2, 1. The separate `shoot` word at the top goes.
7. **Clearer graphs.** The progress chart gets a visible legend naming each line (for example **Run**, **Average of 10**, **Best**), so the yellow and blue lines explain themselves. The result graph gets the same treatment where it has more than one line.
8. **Theme button.** Bottom left of the footer: a palette icon plus the current theme's name. Clicking it opens the theme picker in place. Themes are renamed: ice → **aimVer dark**, frost → **aimVer light**; the other six keep their names, capitalised (**Dusk**, **Ember** …). Stored theme ids do not change.
9. **Firefox aiming safety.** Firefox 140–147 may fire `pointerrawupdate` with zero movement (unverified). Defensive fix: if raw updates arrive with no movement while the mouse is moving, fall back to `pointermove` (`src/input/pointerLock.ts:102`), and fix the stale comment at `:197`.
10. **Parked small fixes:** after closing the share menu, focus leaves the icon so R and Esc work at once (blur on a pointer close); remove the dead `data-share-open` attribute; the start overlay's dim text under light themes reaches 4.5:1 (review finding M1).

## Non-goals

- Routines, badges and in-game drills (the next projects).
- New themes or changes to theme colours, and themes changing the playing map (owner, 2026-12-07: they don't).
- Changing the sens finder's method; only its words follow the new casing.

## Anti-goals

- A busier look. No new fonts, no shadows or gradients on buttons, no emoji, no extra colours beyond the theme tokens. If a screen looks heavier after the pass, it's wrong.
- Long text. Hints are one short line; the rest stays labels and numbers.
- Any change to the arena, HUD layout or a live run's frames.

## Constraints

- The copy guards change with the rule: `labelCaseOk` (src/app/copy.ts) becomes a sentence-case check (first letter may be a capital; elsewhere only proper nouns and drill names), and `noSentences` allows the hint lines in settings and the finder. Every screen keeps one of the two checks in the browser tests.
- The share message still never appears in the DOM.
- Contrast: every text and button meets 4.5:1 (3:1 for large text and icons) in all 8 themes, both maps' skies where it sits over the arena.
- Stored and synced settings shapes unchanged; theme ids unchanged.

## Approaches

1. **One pass with shared pieces (picked).** Add the button and icon components and the new case rule first, then sweep every screen. Consistent result, and the copy tests enforce it everywhere at once. Costs one larger change.
2. **Screen by screen, shipping each.** Testers see progress sooner, but the site is half lowercase and half not for days, and the shared components get reworked as each screen asks for something new.
3. **Only the spots testers named.** Smallest, but leaves the rest lowercase, which is the actual complaint.

The owner handed over the how ("you pick, do it all for me"); approach 1 is Claude's call.

## Left to the builder

The exact hint wording per setting (short, plain, no ending full stop is fine), the icon drawings, button sizes and spacing that keep each screen's current rhythm, the order of the sweep, and how the legend sits on each graph.

## Answers to the builder check (2026-12-08)

- **Start method** is a label change only: stored `first shot` shows as **Shoot to start**, `countdown` as **3, 2, 1**. No migration.
- **Length** is already picked on the home page beside the drills (`src/app/page.tsx`, writes `settings.durationMs`). General's length row is a duplicate and simply goes; Restart, the result screen and custom playlists keep doing what they do today.
- **Case check** (Claude's call): a fixed allowlist, not a heuristic: `PROPER_NOUNS` plus drill names, theme names and a few fixed words (`aimVer`, `Firefox`). Player text (handles, bios, mouse names) sits in elements marked as player content and is skipped by the check, as today.
- **Firefox fallback** (Claude's call): gated and conservative. Switch to `pointermove` only after several consecutive `pointerrawupdate` events with zero movement while `pointermove` reports movement in the same window; Chromium never meets that condition. Covered by unit tests with synthetic events; a real Firefox check is noted as a gap if no Firefox is available.
- **Theme button** already exists (`src/app/components/ThemeButton.tsx`, the footer palette panel). This pass adds the theme's name beside the palette icon and the new names; the panel stays as it is.
- **Graph legend:** the progress graph plots the runs (dots), the average of 10 (blue line) and the running best (yellow step line): legend **Run**, **Average of 10**, **Best**. The result graph's lines get labels the same way, matching what it plots.
- **History tab:** the id stays `playlists` in state and URLs; only the label reads **Custom**.

## As built (2026-12-08)

Branch `clarity-pass`, cut from `main` at be7ba10 (after the send-queue work shipped); plan commit 84366c4; 22 commits from `0dc8c89` (copy guard) to `bd76739` (last fix round), one task per commit plus a fix round where review asked. Not pushed. The owner delegated every decision overnight, so the controller's rulings below stand in for the owner's and are listed where they changed the design.

### Against each goal

1. **Normal capitalisation.** Done on every screen: navbar, footer, theme panel, privacy, not found, home, start overlay, keys line, result, share menu, run page, all six settings tabs, history, custom list and editor, leaderboards, past seasons, profile, account, sign in, the finder, /check and the converter, plus page titles and the share images (run card, profile card, converter card). Drill names come from one map (`DRILL_NAME` / `drillName` in `src/app/copy.ts`); leaderboard names from `boardName` (`Gridshot 30 s`), periods `All time` / `This month` / `This week` / `Today`, months `Dec 2026`. The share message is `I got 1234 in Gridshot 30 s on aimVer` and still never reaches the DOM. Player content (handles, bios, mouse names, custom preset names, website and Discord names, handle inputs) sits in `[data-player]` and is shown exactly as typed. Built-in presets are renamed `Warm-up`, `Precision`, `Reflex`; a run stored under an old built-in name shows the current name (`presetNameOf`). The old defaults `mouse` and `preset` now seed as `Mouse` and `Preset`, and a stored name that is exactly the old default shows capitalised (`mouseLabel`, `presetLabel`).
2. **Buttons look like buttons.** `src/app/components/Button.tsx`: `Button` / `ButtonLink` (secondary, outlined, the default), `kind="primary"` (filled `--blue`, text in the theme's `--bg`: dark on dark themes, light on light themes, 4.5:1 or more in all 8; a disabled primary is outlined), and `IconButton` / `IconLink` (28 px square, `--blue` icon, accessible name, CSS tooltip from `data-tip`, no `title`). One primary per screen. The old one-off classes are gone (`.ac-btn`, `.icon-btn`, `.mini-btn`, `.fd-quiet`, `.rv-restart`, the old `.fd-quit`); `.go` is layout only and `.share-btn` is a modifier on the share `IconButton`, not a second style. Every raw button left in the navbar (menu, sign out, light mode, theme) now uses the shared components. Navigation stays plain links.
3. **Icons.** `PlayIcon`, `EditIcon`, `DeleteIcon`, `BackIcon` added to `src/app/components/icons.tsx` (Lucide, ISC, redrawn to the 16 grid at stroke 1.5), beside the existing copy, share, palette, check and sign-out icons. Used on home (Play), the custom list (Play, Edit, Duplicate, Delete, with placeholders so the columns line up between built-in and custom rows), the editor (Back, Remove step), the result (Home/Board with back), the profile owner actions (Copy link, Edit), Copy Discord, the board pager (Previous page, Next page), Delete account and the finder (Back, In use).
4. **Settings make sense.** `Start method` with `Shoot to start` / `3, 2, 1` (label only, stored values unchanged); the length row is gone from General (home's Duration still writes `durationMs`); one muted hint per setting, linked to its control with `aria-describedby` (wording below). All option names and tab names are in `src/app/settings/labels.ts`; the three modes come from `MODE_LABEL` in `src/app/mode.ts`, shared with the navbar.
5. **History.** The tab reads `Custom` (`historyTabLabel`); the id stays `playlists`.
6. **Start overlay.** Under Shoot to start the overlay says `Click a circle to start` and the cue box is empty (it carries `data-waiting` for the tests); under 3, 2, 1 it says `Click to start` and then counts down. The separate `shoot` word is gone. /check's overlay says `Click to start`.
7. **Clearer graphs.** One shared `Legend` (`src/app/components/Legend.tsx`, marks line / raw / miss / dot / step / dash / band) on the run graph, the progress graph (history and profile) and the finder's estimate graph; each names only what that graph draws at the time (names below).
8. **Theme button.** Footer palette button shows the theme name; ice and frost read `aimVer dark` and `aimVer light`, the other six are capitalised. Theme ids unchanged.
9. **Firefox aiming safety.** `src/input/pointerLock.ts`: while raw input is unproven, a counting-only `pointermove` watch runs; after 8 consecutive zero-movement `pointerrawupdate` events while `pointermove` moves (`RAW_ZERO_LIMIT`), input switches to `pointermove` for the rest of the page, `supportsRaw()` answers false and `lock()` reports `raw: false`, so the raw-input mark and the saved last-raw tell the truth. The first moving raw update ends the watch, so Chromium pays one boolean compare per event. Unit tests with synthetic events only (see gaps).
10. **Parked fixes.** The share menu's trigger is the shared `IconButton`; an outside press or a second press on the icon blurs it, so R and Esc work at once; `data-share-open` is removed. The overlay's dim text reaches 4.5:1 on every theme and on both map skies (palettes test composites the overlay over `--stage-ground` and each sky).

### The allowlist

`FIXED_WORDS = ['aimVer', 'Firefox', 'FPS']` (words kept in their case besides `PROPER_NOUNS`, drill names and theme names):
- `aimVer`: the brand, capital V, never a sentence-start capital A.
- `Firefox`: a browser's proper name, for the raw-input notes.
- `FPS`: an acronym, in the Display tab's `FPS counter`.

`UNIT_WORDS = ['ms', 's', 'cm/360', 'dpi', 'bits/s', 'kills', 'x']` (words a label may start with in lowercase):
- `ms`, `s`: time units (`30 s`, flick `ms`).
- `cm/360`: the sens unit, a column and setting label.
- `dpi`: the mouse unit (the profile setup row `dpi`, the converter label).
- `bits/s`: the Flicks score unit.
- `kills`: the Clusters score unit.
- `x`: the multiplier sign, kept from the plan; no label starts with it today.

### Every hint's wording

Settings (`SETTING_HINTS`, one line under each setting, at most 64 characters, no full stop): Start method "How a run begins"; Game "Converts your sens to and from this game"; Sens "Sets your cm/360 from your in-game sens"; cm/360 "How far your mouse moves for a full turn"; Field of view "The field of view in your game"; Mice "Your active mouse, whose dpi sets your in-game sens"; New mouse "Adds a mouse you can switch to"; Crosshair colour "Colour of the lines and dot"; Inner lines "The four lines around the centre", length "How long each line is", thickness "How thick each line is", offset "The gap between the lines and the centre", opacity "How solid the lines are"; Dot "A dot at the centre", size "How big the dot is", opacity "How solid the dot is"; Outline "A dark edge so it shows on any map", thickness "How thick the edge is", opacity "How solid the edge is"; Preview "Your targets and crosshair as set here"; Mode "Light, dark, or whatever your device uses"; Dark theme "The colours used in dark mode"; Light theme "The colours used in light mode"; Colour blind "Changes target colours to stay easy to tell apart"; Target colour "The colour of the targets"; Shading "Lit targets look round, flat ones look like discs"; Target outline "An edge around each target"; Hit effect "A flash when you hit a target"; Map theme "The look of the room you shoot in"; Map colours "Your own colours for the room"; Grid lines "Lines on the walls and floor"; Scenery "Extra objects around the room"; Render scale "A lower scale gives more frames per second"; Anti-aliasing "Smooths jagged edges, but costs frames"; FPS counter "Shows your frames per second while you play"; Low latency "Cuts display lag, if your browser supports it"; Volume "How loud the game is"; Mute "Silences every sound"; Hit sound "The sound a hit makes"; Sound preview "Plays each game sound once".

Sens finder (`src/finder/view.ts`, `[data-hint]` lines):
- How it works: "A 5 minute test at 5 hidden sens values" · "The sens changes between rounds on purpose" · "About 4 sessions to find your best sens".
- Score help: Throughput "Speed and accuracy together · higher is better"; Corrections "Extra adjustments before the click · lower is better"; Overshoot "Flicks that went past the target · lower is better"; Click "Crosshair speed at the click · lower is steadier".
- Result reasons: "Your scores peak here in 1 session" / "… across n sessions"; "The fastest (slowest) sens tested scored best"; "Your sens is outside the range that scored best so far"; "The sens values tested scored about the same so far"; "Your sens is just outside the range that scores best for you"; "Any sens in this range scores about the same for you".
- Progress: "Session n of about 4"; "The next session tests faster (slower) sens"; dashboard "No sessions with this setup yet".
- Turn check: "Move the mouse 34 cm · you should turn once" and "This checks your dpi setting".
- Fix screen: "The turn did not match so your dpi setting is off" and "Raw input was off here so acceleration can also change the turn".

### Legend names

- Run graph (result and run page): `Average` (line), `Every second` / `Every 2 s` / `Every 4 s` (the dim raw line, named by its real grouping: runs over 30 points are grouped), or `Each flick` on Flicks, and `Miss` (crosses) when there are misses. No legend where no raw line is drawn (Clusters, one-bucket playlist steps).
- Progress graph (history and profile): `Run` (dot), `Average of 10` (line) and `Best` (step) once there are 2 or more runs; the profile shows the two lines only from 5 runs, and its legend follows.
- Finder estimate graph: `Estimate` (dot), `Likely range` (the 80% band, faint fill with a blue edge) and `Your sens` (dashed, the settings' cm/360); `Estimate` and `Likely range` drop out when every point is an edge, `Your sens` when there is no settings value.

### Contrast lows per theme

From Task 13's sweep (`e2e/clarity.spec.ts`, 36 screens × 8 themes, each test records its lowest reads):

| Theme | Lowest text | Lowest icon |
|---|---|---|
| aimVer dark (ice) | 4.61 (Mouse tab, `dpi`) | 4.61 (Mouse tab, Remove) |
| Ember | 5.18 (start overlay) | 4.93 (Mouse tab, Select) |
| Moss | 5.18 (start overlay) | 4.93 (Mouse tab, Select) |
| Dusk | 5.18 (start overlay) | 5.06 (Mouse tab, Select) |
| Graphite | 5.18 (start overlay) | 4.71 (Mouse tab, Select) |
| aimVer light (frost) | 4.54 (board rank `1`) | 4.15 (Mouse tab, Select) |
| Paper | 4.64 (result, `New best`) | 4.66 (share menu, X) |
| Mint | 4.63 (theme panel, `Dark`) | 4.42 (Mouse tab, Select) |

Every text reads 4.5:1 or more and every icon 3:1 or more; the thinnest margins are aimVer light's board rank (4.54) and Mint's theme panel label (4.63). The hovered tooltip reaches 4.5:1 on its own panel in every theme. No colour was added or changed.

### Changes from the design, and why

- **The start prompt stays one step** (`Click a circle to start`, empty cue). The controller first ruled a two-step prompt (`Click to start`, then `Shoot a circle to start` in the cue); the spec's goal 6 won (F11), as testers asked for this wording.
- **In-run HUD labels stay lowercase** (F25). A controller ruling had recased them, but the anti-goal and the look check forbid any change to a live run's frames. The HUD rule followed from it: any small label over a live number is HUD and stays lowercase this pass (the drill HUD, /check's `turned` / `counts` / `cm` / `hz` / `pitch`, the finder's turn check `turned` / `goal`, the block start-note `block 1 / 10`, and the between-steps `next <drill>` note); every sentence or control over the arena is sentence case. Recasing the HUD group (with `Hz`) is in the owner's backlog.
- **Primary text uses the theme's `--bg`**, not always dark text: light themes get light text on the blue. Every theme reaches 4.5:1 with it and no new colour was needed.
- **The delete confirmation** reads `Delete forever` with the delete icon, not `Confirm`, so it says what it does; its hover keeps light text on red. When armed, `Cancel` sits at the end of a strip as wide as the old `Delete account` button, and a click anywhere in the strip cancels, so a double click on Delete account can never confirm. The strip leaves a small empty gap before Cancel; that is the guard's cost.
- **Mouse and Preset defaults.** The default names are app copy, so they seed capitalised (`src/store/settings.ts` changes one seed value; the stored shape, keys and order do not change), and a stored name that is exactly the old default shows capitalised. Other stored names are player text and are shown as saved.
- **Built-in preset names** (`Warm-up`, `Precision`, `Reflex`) changed in Task 5, earlier than planned, because the play overlay renders them first (F14); the `presetHash` guard is pinned.
- **Handles stay lowercase** (F17): the handle rule forbids capitals; player-text tests use bios and mouse names (`GG EZ`, `Logitech G Pro X`).
- **More legends than asked.** Goal 7 named the progress and result graphs; the finder's estimate graph got one too (Task 12's review).
- **The finder's quiet text actions** (Reset, What these mean, the pause Quit) are now outlined buttons as goal 2 asks. The pause Quit is kept smaller and dimmer so `Click to resume` and the check's answers lead; the reset confirm's `Yes` keeps its red.
- **FIX_SETUP.rawOff** is "Raw input was off here so acceleration can also change the turn" (63 characters) to fit the 64-character hint limit.
- **The copy guard is always strict**: `noSentences` checks the start of every heading, button, tab, label, table header, legend and `.btn` on every screen, with one shared `STRICT = { hints: true }` for settings and the finder; the not-found page is under it too.
- **Unused code removed**: `boardLabel` (the profile card now uses `boardName` and carries the drill id for its colour), `PERIOD_LABEL`, `seasonLabel`, `bannerLabel`.

### Tests that pinned the old copy

Updated to the new copy (each change only moves the expected text, names or classes, never the behaviour): unit tests `copy`, `mode`, `chrome`, `og` (run and profile cards), `share`, `stats`, `geometry`, `history/logic`, `leaderboards/logic`, `seasons`, `u/logic`, `ProfileClient`, `account/logic`, `convert/logic`, `home/finder`, `finder/view`, `game/finder`, `playlist`, `session`, `setup`, `builtin`, `code`, `repair`, `custom/logic`, `settings/logic`, `store/settings` (default mouse name), `profile`; and e2e `nav`, `privacy`, `theme-button`, `home`, `play`, `custom-play`, `custom`, `sync`, `screens`, `ui-screens`, `settings`, `display`, `affordance`, `history`, `boards`, `profile`, `account`, `account-screens`, `avatar`, `finder`, `finder-setup`, `finder-screens`, `check`, `convert`. Removed with the code they tested: the `PERIOD_LABEL` / `seasonLabel` and `bannerLabel` cases.

New tests: `copy-guard.spec`, `clarity.spec` (contrast, 36 screens × 8 themes), `clarity-screens.spec` (the owner sheet), `run-graph-legend.spec`, `Button.test`, `labels.test`, `finder/graph.test` and `finder/views.test` additions, the Firefox fallback cases in `pointerLock.test`, and the primary/overlay/tooltip cases in `palettes.test`.

### The full check (final tree, bd76739)

Run one at a time on the 8 GB machine, headless Chromium, port 3100:
- `npx tsc --noEmit`: clean. `npm run lint`: clean.
- `npx vitest run`: 3196 passed, 30 skipped (181 files, 2 skipped).
- `npx playwright test --workers=2`: 705 passed, 188 skipped (the SCREENS-gated screenshot specs), 0 failed, 0 flaky, 13.0 min. No first-load rerun was needed.
- `npm run build`: exit 0.
- `git diff 84366c4 HEAD -- src/render src/sim`: empty. Under `src/store` only the default mouse name's seed value changed (`mouse` to `Mouse`, ruled above). Theme ids in `src/app/mode.ts` unchanged.
- Look check: `npm run look -- compare .superpowers/look/cp-before .superpowers/look/cp-after` exits 0, with all 56 stills at 0 changed pixels.
- Sheet runs with `SCREENS` set: `clarity-screens` 70/70 and `finder-screens` 10/10. `screens` gave 41 passed and 6 failed, and `account-screens` gave 8 passed and 1 failed. The 7 failures are stale assertions in screenshot-only specs: the result-diff wait after `seedBest`, home's `.mode` count (the 3 tool cards share the class), and an old One Dark body colour. The same tests fail on the base commit 84366c4 (checked in a throwaway worktree), so this pass did not cause them; every screenshot before each failing step was still written.

### Known gaps and deferred items

- **Real Firefox.** The fallback is tested with synthetic events only; no Firefox was available. Owner hand check (one minute): Firefox 140–147, start a run, confirm the aim moves.
- **In-run HUD labels** stay lowercase (above), including the finder and /check numbers under recased instruction lines.
- `top n%` stays lowercase mid-line after the rank (`#12 · top 3%`); the share card capitalises it.
- The sign-in callback page keeps its old bare layout (heading and button top left), only recased.
- The check pause gives `It matches` and `It does not` equal weight (both secondary), as before.
- `--stage-ground` stays a literal like the other over-arena inks, pinned by palettes test.
- Minor review leftovers: two Firefox-fallback tests (counter reset, lock pending) and `getCoalescedEvents` called twice while raw is unproven (once per page in Chrome); a screen reader may hear `Copied` twice on Copy Discord; the finder's `Yes` reuses the account's `ac-danger` class; the Task 5 "start cue clears the HUD" geometry test is vacuous under Shoot to start (the cue is empty).

- Found while reading the final sheet. All are small; none was fixed in this task, which only writes the record:
  - The in-run HUD's `SCORE` / `ACC` / `TIME` show in capitals over the arena. This belongs to the HUD group above.
  - The progress graph's x-axis label reads `run` in lowercase, beside a capitalised `Score` / `Total`.
  - The Mouse tab removes a mouse with a `×` glyph, not the shared delete icon.
  - The custom editor's Back arrow sits directly beside the `Name` label.
  - The crosshair `Colour` hint ("Colour of the lines and dot") mostly repeats its label.
  - On light themes the profile/account avatar letter is pale on its fill. The avatar colours are unchanged, and this was not part of the contrast sweep.
  - The Display tab's preview was still loading when its sheet shot was taken.
  - The play targets show through the start panel behind the heading. These are arena pixels, unchanged by this pass.

### Final review fixes

The final review (`.superpowers/sdd/2026-12-08-clarity-pass/final-review.md`) found no Critical issues. These four items were fixed before merge:
- **I1.** A custom preset still saved under the old default `preset` now shows as `Preset` everywhere. `presetLabel` is used in both custom-play headings (start overlay and result) and in History via `presetNameOf` (Custom tab and Recent). Stored names are still never rewritten. A new unit test covers `presetNameOf`.
- **I2.** The data export downloads as `aimVer-<handle>-<yyyy-mm-dd>.json`, not `aimver-…`. Nothing reads the name back.
- **M1.** The progress graph's x-axis label reads `Run`, not `run`. This closes that item in the list above.
- **M2.** The Mouse tab's Remove button uses the shared trash `DeleteIcon`, not `×`. Its accessible name `Remove` and its test id are unchanged. This closes that item in the list above.

Everything else in the review (M3–M14) stays in the backlog as listed there.

### The owner's check

One line per screen in the sheet (`.superpowers/look/cp-sheet/`, aimVer dark and aimVer light at 1440 px, plus 390 px shots); write a result on each.

At 1440 px in `ice/` (aimVer dark) and `frost/` (aimVer light). The 390 px shots are in `result/`, `finder/` and `account/` (`*-390.png`).

| Screen | aimVer dark | aimVer light |
|---|---|---|
| Navbar (`navbar`) | | |
| Footer with theme panel (`footer-themes`) | | |
| Privacy (`privacy`) | | |
| Not found (`not-found`) | | |
| Home (`home`) | | |
| Start overlay, Shoot to start (`start-first-shot`) | | |
| Start overlay, 3, 2, 1 (`start-countdown`) | | |
| Keys line (`keys`) | | |
| Result (`result`) | | |
| Result with share menu (`share-menu`) | | |
| Run page (`run-page`) | | |
| Playlist result (`playlist-result`) | | |
| Settings: General (`settings-general`) | | |
| Settings: Sens (`settings-sens`) | | |
| Settings: Mouse (`settings-mouse`) | | |
| Settings: Crosshair (`settings-crosshair`) | | |
| Settings: Display (`settings-display`) | | |
| Settings: Sound (`settings-sound`) | | |
| History drill (`history-drill`) | | |
| History Custom (`history-custom`) | | |
| Custom list (`custom-list`) | | |
| Custom editor (`custom-editor`) | | |
| Leaderboard (`board`) | | |
| Past seasons (`seasons`) | | |
| Profile (`profile`) | | |
| Sign in (`sign-in`) | | |
| Choose a handle (`claim`) | | |
| Account editor (`account-editor`) | | |
| Delete armed (`delete-armed`) | | |
| Finder dashboard (`finder-dashboard`) | | |
| Finder result (`finder-result`) | | |
| Fix your setup (`finder-nomatch`) | | |
| Finder turn check (`finder-check`) | | |
| /check (`check`) | | |
| Converter (`convert`) | | |
| 390 px: result, finder, profile, boards, account | | |

# Share menu and a themed result screen: design

Date: 2026-12-07. Branch: `overhaul`. Follows the framerate pass (`2026-12-06-framerate-pass-design.md`).

**History of this document.** Its first version (commit a63c2a3) also made the arena follow the colour theme. The owner dropped that the same day: "the themes dont need to be in the map because we can change the map with the setting already". The map, the targets and the arena's colours are therefore untouched here, and everything that existed only for that part (a palette table in code, a derived map, a theme re-read at run start, new home stills) is gone from the design.

The owner gave the feedback below on 2026-12-06 and, asked about the details on 2026-12-07, answered "you pick do it all for me". Every decision the owner did not state is the controller's call, marked **(call)** and listed under "Calls made".

## Intent

1. "share (sharing runs) should be an icon - not word that says share (can do both) but also it should allow you to select like, discord, x, and prefill in the message, ('i got (score) on aimVer: link') or smth"
2. "the end screen doesn't match theme - it defaults to aimVer dark."

A player who picks a colour theme expects the screen that shows their score to wear it, and a player with a score they like wants to post it where their friends are in one or two clicks.

## Goals

- Sharing a run is an icon that opens a small menu: X, Discord, copy link, and the system share sheet where there is one. X and Discord get a ready message with the score and the link.
- Share is offered on any counted run that has a public page, not only on a new best: on the play result, on the run page, and on a run opened in history.
- The result screen, and every other opaque screen on the play stage, wears the player's colour theme.

## Non-goals

- The arena, the map themes, the targets and the crosshair. They keep their own settings.
- A Discord integration (bot, webhook, opening the Discord app). Discord has no link a website can open with a prefilled message.
- Share for playlists, the finder and `/check`. They have no public page.
- A new share card image. The run page's card stays as it is.
- New colour themes, or a change to any theme's colours.
- A theme change reaching an open play page without a reload.
- A change to the stored or synced shape of settings, a database migration, or anything on the live project.
- The rest of the tester-feedback update (copy and casing, buttons, routines, in-game drills, badges).

## Anti-goals (a failure even if it works)

- HUD or overlay text over the arena that cannot be read under some pair of colour theme and map theme. Today it is always readable because the stage is always ice; that must stay true when the stage stops being ice.
- Any change to what the arena, the HUD or the start overlay look like under the default theme (ice) with the default map.
- A sentence, a URL or a colon appearing as text on a page. The share message exists only in a link target, the clipboard and the share sheet's data.
- A share control on a run that has no public page.
- three.js reaching a page that is not the arena, or anything allocating per frame during a run.

## What is true today

The code map is `.superpowers/backlog/2026-12-06-theme-share-map.md`; a builder's check of the first version of this design, with file and line facts, is `.superpowers/backlog/2026-12-07-share-theme-map-builder-check.md` (its points about the map no longer apply; its points about the stage and share do).

- **Themes.** Eight colour themes, each 16 CSS custom properties in `src/app/globals.css`: dark `ice` (default), `ember`, `moss`, `dusk`, `graphite`; light `frost` (default), `paper`, `mint`. `<html>` carries `data-mode="light"` for the three light ones and `data-theme` for any but the two defaults.
- **Why the stage is ice.** The play stage's root carries `data-sky="dark|light"` (from the map's sky), and `[data-sky]` is one of the selectors of the ice block in `globals.css`, so the stage re-declares all 16 ice colours and `color-scheme: dark` on itself. That was deliberate (quick-wins spec, non-goal "themed play stages") and tests pin it. `[data-sky='light']` additionally sets `--hud-*` and `--overlay-*` variables so HUD text is dark over a light sky; under a dark sky those variables are unset and the HUD falls back to tokens, which are ice's.
- **A real bug beside it.** `--hit` and `--miss` are resolved on `<html>` from the page theme's green and red and are not re-declared on the stage, so hit-map dots and graph miss marks use the page theme's colours on an otherwise ice panel.
- **Share.** `ShareButton` is the word `share`; a click calls `navigator.share({ url })` or copies the URL. It shows only on a single drill's play result when the run is verified and a new best. The link is the run page, `/run/<userId>/<runId>`, which answers any counted run (not only a best) and has a share card; a run that is not the player's best has no stored log there, so its page shows the numbers alone and no rank. A run's board status is kept in page memory and also saved on the device: `getStatus(runId)` (`src/sync/db.ts`) answers `{ userId, status }`. A local `RunSummary.id` is the server's run id.
- **Keys on the play result.** `usePlayKeys` (`src/app/play/engine.ts`) is a window key handler: Escape goes home, Tab and R restart, F is fullscreen. Tab is prevented from moving focus.
- **Icons.** In-house inline SVG: `src/app/components/icons.tsx` (16 px set), `src/app/u/parts/icons.tsx` (X and Discord glyphs). `ThemeButton` is the pattern for a pop-up that closes on an outside press or Escape.

## Approaches

**Share.** A (picked): an icon button that opens a menu listing X, Discord, copy link, and `more` where the system sheet exists; it matches "allow you to select" and takes more targets later. B: a row of icons on the result line, which is already full. C: the system share sheet only, which desktop browsers lack or do poorly and which cannot prefill X.

**The stage's theme.** A (picked): the stage stops re-declaring the palette, so every opaque screen on it inherits the page theme; everything drawn over the arena gets its colours from a fixed set chosen by the sky's tone, defined for both tones, so it never depends on the page theme. B: keep the stage ice and re-declare the page theme on the result panel only; every new opaque screen would need the same patch, and the hit and miss mark bug would stay.

## Design

### 1. Share

**The control.** An icon button (a share glyph in the 16 px set, stroke `currentColor`, the theme's blue) with the accessible name `share`. It replaces the word wherever the word shows today. Pressing it opens a menu anchored to it, built like `ThemeButton`'s pop-up: `aria-haspopup="menu"`, `aria-expanded`, closes on an outside press and on Escape (focus returns to the button). X and `more` close it at once; the two copy items keep it open while their label reads `copied`, then close it. Arrow keys move between items; Enter or Space activates.

On a play result the page's own keys must not fire for a key pressed while the menu is open or while focus is on the share control: the menu stops those keys, and the play key handler ignores events from inside the share control. Because Tab restarts a run there, the menu on the play result also opens with the `S` key, shown on the keys line as `S share` when the control is shown **(call)**.

**The items, in order:**

| item | label | what it does |
|---|---|---|
| X | glyph + `X` | A link (`<a target="_blank" rel="noopener noreferrer">`) to X's post intent with the message as `text` and the run link as `url`. The builder confirms the current intent address against X's developer documentation and uses the documented one. |
| Discord | glyph + `Discord` | Copies the message and the link, as one line, to the clipboard. The label reads `copied` for 2 s (`COPIED_MS`), with the polite status the copy buttons use. It does not open Discord. |
| copy link | copy glyph + `copy link` | Copies the run link alone; `copied` for 2 s. |
| more | share glyph + `more` | Only where `navigator.share` exists. Calls it with `{ text: message, url }`. A cancelled sheet is not an error. |

**The message (call).** The player's own run: `i got <score> in <drill> <length> on aimVer`. Someone else's run on the run page: `<handle> got <score> in <drill> <length> on aimVer`. `<score>` is `formatScore` (`1234`, `4.48 bits/s`, `81.9%`); `<drill>` is the drill's name; `<length>` is the board's time length (`30 s`) and is left out for a board without one (clusters). Examples: `i got 1234 in gridshot 30 s on aimVer`, `vex got 912 in clusters on aimVer`. For Discord the clipboard holds the message, a colon, a space and the link. For X the link travels in the `url` parameter. One pure function builds it; it never appears in the DOM as text, a title or an `aria-label`.

**Where it shows (call).**
- **Play result, single drill:** when the run's board status is `verified`, new best or not. As today it appears when the status arrives.
- **Run page:** always, since the page renders only counted runs. The page passes a verified board line as soon as the run read succeeds, so the control shows even if the second read (bests, for the rank) fails. The viewer being the run's owner decides "i got" or "<handle> got"; a signed-out viewer gets the handle form.
- **History, a run opened from recent runs:** when the device's saved status for that run (`getStatus(run.id)`) is `verified` and its `userId` is the signed-in account's id. No network read. A playlist step (`playlistId` set), a run under older rules, a run played on another device and a run with no saved status get no share.
- Never on playlists, the finder or `/check`.

**Copy rule.** The menu's visible text is `X`, `Discord`, `copy link`, `more`, `copied`. `noSentences` runs on a result with the menu open.

### 2. The stage wears the colour theme

**The palette.** `[data-sky]` leaves the ice block's selector list in `globals.css`. The stage then inherits the 16 colours and the `color-scheme` from `<html>` like every other page. The result panel, the playlist result and the keys line under the result already use tokens only and need no other change.

**Ink over the arena.** These are drawn over the arena, whose colours belong to the map, not to the page theme: HUD values and labels, the start cue, the playlist countdown, the start overlay's text and panel, the finder's pause screens (they sit over the arena at 72% and use the `--overlay-*` variables), the keys line while playing, the finder's turn HUD and its keys, the turn check's HUD, the raw-input notice, the fps counter and the debug overlay.

- Each gets its colours from the `--hud-*` and `--overlay-*` variables, and those variables are defined for both sky tones, from fixed values that do not depend on the page theme: `[data-sky='dark']` gets a light ink set made of ice's values (exactly what a dark sky shows today, since today the stage is ice) with today's fixed dark overlay panel; `[data-sky='light']` keeps today's dark ink set, with its label ink deepened so it passes on the mid-tone `grey` map.
- Any of those elements that uses a bare palette token today gets a variable instead. The turn check's `big` value (`CHECK_HUD.big` in `src/app/check/turn.ts`, a plain `var(--blue)` today) gets a new variable, `--hud-accent`. The debug overlay gains the HUD variables and halo.
- Under ice with the default map nothing changes to the eye.

**Rule to test:** for each map theme, with the ink set its sky tone selects: `dark`, `light`, `white room` and the default `aimver` map give contrast of at least 4.5:1 for every HUD and overlay ink against that map's sky, walls and floor, and overlay text against the overlay panel; for the mid-tone `grey` map, value ink at least 4.5:1 against its sky and walls and every ink at least 3:1 against sky, walls and floor. Every set defines `--hud-halo`, and it contrasts with that set's value ink by 4.5:1 (the halo is what covers a player's own wall or floor colour). `src/app/palettes.test.ts` holds the contrast helpers.

**Hit and miss marks.** With one palette on the stage the mismatch disappears. The colour-blind modes' fixed hexes (`ui.css`) are all under 3:1 on every light theme's `--bg2` (1.9 to 2.7), on the result screen now and already today in history and on the run page: each gets a deeper value for the light side (`[data-mode='light'][data-cb=…]`) that reaches 3:1 and keeps its hue family.

**The quick-wins spec** gets a one-line note at its non-goal "themed play stages" and at "the play stage keeps ice": replaced by this spec.

## Calls made (the controller's; the owner can change any)

1. Share is an icon alone, with no word beside it. The owner said either was fine.
2. The menu has `copy link` and, where the device has a share sheet, `more`, besides X and Discord.
3. "Discord" copies the message and link to the clipboard and says `copied`. It does not try to open Discord.
4. The message is `i got <score> in <drill> <length> on aimVer`, and `<handle> got …` on someone else's run. No rank in it.
5. Share shows on any counted run: play result, run page, and a run opened in history. A shared run that is not the player's best opens a page with its numbers alone: no graph, no hit map, no rank.
6. On the play result the share menu also opens with the `S` key, because Tab restarts a run there.
7. Text drawn over the arena (HUD, start overlay, pause screens) does not take the colour theme: it has to be readable over whatever map the player chose. Only the opaque screens (the result, the playlist result) take the theme.

## Left to the builder

- The share glyph's drawing, the menu's CSS, and where the menu opens when the button is near a screen edge.
- The exact values of the two ink sets, within the tested rules.
- Updating the tests that pin today's behaviour: `src/app/palettes.test.ts` ("the play stage keeps ice"), `src/app/og/ice.test.ts`, `e2e/nav.spec.ts`, `e2e/sync.spec.ts` (share text, one ink across themes), `e2e/display.spec.ts`, `e2e/ui-screens.spec.ts`, `e2e/helpers.ts` (the "always dark" comment), `e2e/screens.spec.ts`, `e2e/account-screens.spec.ts`, `src/app/play/result/share.test.ts`.
- The builder check's smaller points (part C of the file named above) that concern the stage and share.

## How success is judged

1. Unit tests, lint, type check, the browser suite and the production build pass.
2. The contrast rules hold as tests.
3. The look check (`scripts/look.mts`): all stills identical before and after. Nothing in this work may change the arena's pixels.
4. Screenshots: the result screen under each of the 8 colour themes; the start overlay and a mid-run HUD under `ice` and under `frost` (both must look as they do today under ice); the share menu open. The controller looks at every image before the work is called done and sends them to the owner.
5. The owner, on the test site: pick three themes, finish a run under each, and say whether the result screen matches; share one run to X and one to Discord.

## As built

Written 2026-12-08, against HEAD of branch `overhaul` after Tasks 1 to 4 (commits e041039, d3a5d61, c0ce870, 5394388, 38e6518) and 82b7e08 (a test helper). Nothing under `src/render`, `src/sim` or `src/store` changed (the guard diff against 58d08a1 is empty).

### Against each design section

**1. Share.**
- The control is `ShareMenu` (`src/app/play/result/ShareMenu.tsx`): an icon-only button (`data-testid="result-share"`, `aria-label="share"`, `aria-haspopup="menu"`, `aria-expanded`, the theme's `--blue`) that opens a `role="menu"` with `X`, `Discord`, `copy link` and, only where `navigator.share` exists, `more`. It replaces the old `ShareButton`, which is deleted along with the old `shareRun`.
- X is an `<a target="_blank" rel="noopener noreferrer">`. Discord and copy link copy (the message and the link as one line, or the link alone) and read `copied` for `COPIED_MS` with a polite status, then the menu closes and focus returns to the icon. A refused clipboard leaves the label alone and the menu open. `more` calls `navigator.share({ text, url })`; a cancelled sheet is not an error.
- Keys: the menu stops Tab, the arrows (they wrap), Enter and Space while open; Escape is handled on `document`; the play key handler (`usePlayKeys`, `engine.ts`) ignores events from inside `[data-share-open]`. `S` opens the menu on the play result and `S share` shows on its keys line only while the control shows.
- Message (`share.ts`, `shareMessage`): `i got <score> in <drill> <length> on aimVer`, or `<handle> got ...`; the length is left out for clusters. It exists only in the X link, the clipboard and the share sheet's data. `shareLine` is the Discord form (message, colon, space, link). `shareShown` is true for any verified run.
- Where it shows: the play result of a single drill on any verified run (new best or not); the run page always, with a verified board line passed whether or not the bests read succeeds (the page still renders nothing until that read settles, so "as soon as the run read succeeds" is one phase, not two); a run opened in history when `getStatus(run.id)` is `verified` and its `userId` is the signed-in account's. The run page says `i got` only when the viewer is the run's owner (account state in, claim or offline), `<handle> got` otherwise, including while the account loads. Never on playlists, the finder or `/check`.
- X address: `https://x.com/intent/tweet` with `text` and `url` parameters, from X's web intent guide, https://docs.x.com/x-for-websites/post-button/guides/web-intent (read 2026-12-07; the `developer.x.com` pages answered 402 and 404). The query is built with `URLSearchParams`, so spaces are written `+`; the browser's parse of the link returns the message exactly.

**2. The stage wears the colour theme.**
- `[data-sky]` is out of the ice block in `globals.css` (and its forced `color-scheme`), so the stage inherits the page palette, and hit and miss marks now use the page theme's green and red.
- Two fixed ink sets, each of written-out colours with no token: `:root, [data-sky='dark']` (also on `:root` so nothing is unset before the engine marks the stage) and `[data-sky='light']`. Both define `--hud-value`, `--hud-key`, `--hud-word`, `--hud-label`, `--hud-warn`, `--hud-halo`, `--hud-accent`, `--overlay-bg`, `--overlay-veil`, `--overlay-hi`, `--overlay-key`, `--overlay-fg`, `--overlay-dim`.
- Elements moved onto the variables: `Hud.tsx` (HUD, countdown, start cue), `play/ui.tsx` (overlay, keys line, raw-input notice), `ui.css` (fps counter, finder pause screens, turn-check keys), `check/turn.ts` (`CHECK_HUD`, the big value on `--hud-accent`), `finder/views.tsx` (the turn HUD's instruction and why lines, action keys), `DebugOverlay.tsx` (gains `--hud-label`, `--hud-value` and the halo).
- Colour-blind marks on the light themes: `[data-mode='light'][data-cb=...]` in `ui.css` (protan and deutan `#1a6ab2` and `#9a561f`, tritan `#167282` and `#b93a48`), 3:1 on every light theme's `--bg2`, with a delta E within 25% of the dark pair's.
- The quick-wins spec carries "Replaced: see 2026-12-07-share-theme-map-design.md" at both places.

### The two ink sets

| variable | dark sky (ice's light ink) | light sky |
|---|---|---|
| `--hud-value` | `#e6f1fb` | `#0f1420` |
| `--hud-key` | `#a9bad0` | `#1b2230` |
| `--hud-word` | `#8394ad` | `#1b2230` |
| `--hud-label` | `#8394ad` | `#1c2434` |
| `--hud-warn` | `#e5c07b` | `#1b2230` |
| `--hud-halo` | `#151b27` | `#e6f1fb` |
| `--hud-accent` | `#5cc2ff` | `#082052` |
| `--overlay-bg` | `rgb(33 37 43 / 0.72)` | `rgb(250 250 250 / 0.72)` |
| `--overlay-veil` | `rgb(21 27 39 / 0.72)` | `rgb(250 250 250 / 0.72)` |
| `--overlay-hi` | `#e6f1fb` | `#1b2230` |
| `--overlay-key` | `#5cc2ff` | `#1b2230` |
| `--overlay-fg` | `#a9bad0` | `#1b2230` |
| `--overlay-dim` | `#8394ad` | `#1c2434` |

Contrast measured on the final tree (lowest over every map of that tone, against sky, walls and floor; computed with the helpers `palettes.test.ts` uses):
- Dark sky (maps `aimver` and `dark`), lowest on the `aimver` floor: value and `--overlay-hi` 13.41; key, overlay fg and accent and overlay key 7.76 to 7.77; warn 8.89; word, label and overlay dim 4.98. Every ink against the halo: 15.06, 8.72, 5.59, 9.98 (value, key and accent, word and label, warn). The rule (4.5:1 everywhere) holds.
- Light sky, maps `light` and `white room`: 4.5:1 or more everywhere (asserted by the test). Map `grey`, lowest on its floor: value 3.65, key, word, warn and overlay text 3.16, label and overlay dim 3.08, accent 3.11. The grey rule (value 4.5:1 on sky and walls, every ink 3:1 on sky, walls and floor) holds as a test. Every ink against the light halo: 13.57 to 16.07.
- Overlay text against both panels (each at its alpha over each ground) is 4.5:1 or more on every map.

### Changes from the design, with reasons

1. New variable `--overlay-veil`. The finder's pause screens used ice's `--bg2` at 72% while the start overlay used a fixed `rgba(33,37,43,.72)`; one shared variable would have changed the finder pause under the default theme. Dark is `rgb(21 27 39 / 0.72)` (the old colour); light equals `--overlay-bg`.
2. Light-sky `--hud-value` is `#0f1420`, not today's `#1b2230`. The design's rule (value 4.5:1 on grey's sky and walls) cannot hold with `#1b2230` (5.11 on the sky, 3.97 on the walls); the controller ruled for the deeper value, the one deliberate change to a light-sky HUD, a barely visible shade. Key, word, warn and the overlay text inks stay `#1b2230`.
3. Light-sky `--hud-accent` is `#082052`, a very dark navy (needed 3:1 on grey's floor). Against the value ink it is 1.17:1, so the turn check's big number is told apart from the small ones by its 44 px size, not its colour. Ruled as is.
4. Light-sky `--hud-label` and `--overlay-dim` went from `#33405a` to `#1c2434` (grey map), as the design said ("deepened").
5. `shareShown` widened to any verified run in Task 2, before the menu existed, so the old button briefly showed on non-best runs between those two commits.
6. The run page's board status is passed without waiting on a second phase; see section 1 above.
7. The Discord and copy items show `copied` and then close the menu, as designed; the X item closes it at once, as does `more` (the sheet's outcome does not change that).

### Tests updated or added

Updated because they pinned the old behaviour: `src/app/palettes.test.ts` ("the play stage keeps ice" became "the stage inherits the page's palette", plus the ink-set and colour-blind tests); `src/app/og/ice.test.ts` and `og/ice.tsx` (find the ice block by `[data-theme='ice']`); `e2e/nav.spec.ts` (the stage wears the theme); `e2e/display.spec.ts` (the ink over the arena is the map's, with the light-sky value now `rgb(15, 20, 32)`); `e2e/play.spec.ts` (the result screen wears the theme under moss and paper); `e2e/sync.spec.ts` (the old share tests and "one ink across themes" replaced by the `share menu` group; "a run below the player's best has no share" became "a verified run below the player's best has share"); `e2e/ui-screens.spec.ts` ("result with share" opens the menu); `e2e/boards.spec.ts` (two read-only "no buttons" assertions now exclude the share control); `e2e/helpers.ts`; `src/app/play/result/share.test.ts` (old `shareRun` test removed). Added: share logic tests, the menu's keys, copy, clipboard-refusal and `more` tests, the run page and history share tests (including the account and status guards, a status under another account, a held status and the playlist guard), `e2e/history-seed.ts` `seedStatus`. Commit 82b7e08 changes the screens specs' `settle()` to skip lazy images that have not loaded.

### Verification on the final tree (2026-12-08)

- `npx tsc --noEmit` clean; `npm run lint` clean; `npx vitest run` 177 files passed, 2 skipped; 3133 tests passed, 30 skipped.
- Full Playwright suite, 2 workers: 367 passed, 118 skipped (the screens specs skip without `SCREENS`), 1 failed: `e2e/play.spec.ts:373` "a failed save still shows the result, without a new best", a 5 s first-load wait on `click to start`. Rerun alone: passed.
- `npm run build` succeeded.
- Look check (`npm run look -- compare .superpowers/look/st-before .superpowers/look/st-final2`): all 56 stills 0 changed pixels, exit 0. The stills show the arena only, so they prove the arena is untouched, not the HUD; the HUD's inks are held by the unit and browser tests above.
- Screenshots in `.superpowers/look/st-sheet/` (PNG, 1440 x 900, not committed): `result-<theme>.png` for ice, ember, moss, dusk, graphite, frost, paper and mint (each wears its theme: page, panel, hit dots and the keys line); `overlay-ice.png`, `overlay-frost.png`, `hud-ice.png`, `hud-frost.png` (the frost pair match the ice pair pixel for pixel by eye: the same HUD and overlay ink over the same arena); `result-menu.png` (menu open on a ranked result); `run-page-menu.png` (menu open on a run page).

### Known gaps

- The open menu overlaps content (the stats row at 1440, the score area at 390), as `ThemeButton`'s pop-up does; there is no reflow.
- Space on the X item does nothing (a link activates on Enter only). A copy that lands after Escape closed the menu still sets `copied`, and its timer later returns focus to the icon. No test for closing by an outside press or a second press on the icon. These are the Task 3 review's Minor findings, not fixed.
- The two negative history tests wait a fixed 400 ms (nothing signals the end of the status read). `seedStatus` repeats the sync database's schema inline.
- The run page and history repeat the same three-state account check.
- On a light sky the turn check's big number differs from the small ones by size only (change 3).
- Under a dark sky over a light page theme the HUD stays light-on-dark by design (call 7); the result and playlist result are the screens that take the theme.
- `npm run e2e` is sensitive to machine load: 5 s first-load waits fail on a loaded machine and pass on a rerun.

### Final review fixes

- History shows share alone, never the board line: the saved rank is the one from the day the run was sent and can be stale, so `ResultNumbers` renders the share control without the board text when it has none.
- Keys with focus on the share control, open or closed, no longer reach the play page (the guard is the `.share-wrap` container, not only the open state). After Escape closes the menu with focus on the icon, R and Escape do nothing until focus moves; Enter and Space press the icon.
- A copy that lands after the menu closed shows no `copied` and sets no timer.
- The menu is named `share` (`aria-label`), a lowercase label; the message is never a label.
- Left as is: the start overlay before the arena draws under a light page theme, Space on the X item, the other review minors.

### The owner's check (item 5 of "How success is judged")

On the test site:
1. Pick three colour themes, finish a run under each, and say whether the result screen matches the theme. Result:
2. Share one run to X: the post opens with the message and the run link. Result:
3. Share one run to Discord: `copied` shows, and the pasted line reads as the message and the link. Result:

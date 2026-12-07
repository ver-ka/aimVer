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

(Written when the work is finished.)

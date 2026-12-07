# Share menu, themed play stage and themed map: design

Date: 2026-12-07. Branch: `overhaul`. Follows the framerate pass (`2026-12-06-framerate-pass-design.md`).

The owner gave this feedback on 2026-12-06 and, asked two questions about it on 2026-12-07, answered "you pick do it all for me". So every decision below that the owner did not state is the controller's call, marked **(call)**, and listed again under "Calls made" so the owner can change any of them.

## Intent

Three things the owner noticed while using the test site:

1. "share (sharing runs) should be an icon - not word that says share (can do both) but also it should allow you to select like, discord, x, and prefill in the message, ('i got (score) on aimVer: link') or smth"
2. "the end screen doesn't match theme - it defaults to aimVer dark."
3. "also color themes should also change the actual playing map (grid walls circles etc)"

The why is the same for all three: a player picks a colour theme and expects the whole product to wear it, including the part they spend their time in, and a player who gets a score they like wants to post it where their friends are in one or two clicks.

## Goals

- Sharing a run is an icon that opens a small menu: X, Discord, copy link, and the system share sheet where there is one. X and Discord get a ready message with the score and the link.
- Share is offered on any counted run that has a public page, not only on a new best: on the play result, on the run page, and on a run opened in history.
- The play stage (result screen, start overlay, keys line, pause screens, HUD) wears the player's colour theme.
- The arena (walls, floor, grid, frame, sky, scenery, targets) wears the colour theme by default. The four other map themes and the per-colour overrides still work and still win.

## Non-goals

- A Discord integration (bot, webhook, rich presence, opening the Discord app). Discord has no link a website can open with a prefilled message.
- Share for playlists, the finder and `/check`. They have no public page.
- A new share card image. The run page's card (`opengraph-image.tsx`, drawn in ice) stays as it is.
- New colour themes, or a change to any theme's 16 colours.
- A footer theme button on play pages, or theme changes while a run is in progress.
- Crosshair colour following the theme. The crosshair is the player's own setting.
- A change to the stored or synced shape of settings, a database migration, or anything on the live project.
- The rest of the tester-feedback update (copy and casing, buttons, routines, in-game drills, badges). Those are later projects.

## Anti-goals (a failure even if it works)

- HUD or overlay text that cannot be read over the arena under some pair of colour theme and map theme.
- A target that is hard to see against the walls or floor under any colour theme.
- The arena or the stage changing colour in the middle of a run.
- An existing player's saved settings being rewritten, or a player on an older build of the site seeing a broken arena because a newer build saved something it cannot read.
- A sentence, a URL or a colon appearing as text on a page (the copy rule: labels and numbers only). The share message exists only in a link target, the clipboard and the share sheet's data.
- three.js reaching a page that is not the arena, or anything allocating per frame during a run (the framerate pass's rules).
- A share control on a run that has no public page (the link would say "missing").

## What is true today

The full code map is `.superpowers/backlog/2026-12-06-theme-share-map.md`. The facts the design rests on:

- **Themes.** Eight colour themes, each 16 CSS custom properties in `src/app/globals.css`: dark `ice` (default), `ember`, `moss`, `dusk`, `graphite`; light `frost` (default), `paper`, `mint`. `src/app/mode.ts` stores the side and each side's theme per browser (not synced) and sets `<html data-mode="light">` and `<html data-theme="…">`. A play page mounts neither the navbar nor the footer, so nothing on it subscribes to theme changes.
- **Why the stage is ice.** The play stage's root carries `data-sky="dark|light"` (`applyDisplay` in `src/app/play/engine.ts`), and `[data-sky]` is one of the selectors of the ice block in `globals.css`, so the stage re-declares all 16 ice colours on itself. That was deliberate (quick-wins spec, non-goal "themed play stages") and tests pin it. `[data-sky='light']` additionally sets the `--hud-*` and `--overlay-*` variables so HUD text is dark over a light sky.
- **A real bug beside it.** `--hit` and `--miss` are resolved on `<html>` from the page theme's green and red, and the stage does not re-declare them, so hit-map dots and graph miss marks use the page theme's colours on an otherwise ice panel.
- **The arena's colours.** `src/render/display.ts` holds five map themes (`aimver`, `dark`, `grey`, `light`, `white room`) as hex tables and `resolveDisplay(display)` turns the player's display settings into colours; `Arena.setDisplay` paints them at idle and at each run start. The `aimver` map uses the old One Dark values from `src/theme.ts`, not the ice colours. Nothing links the site theme to the arena.
- **Settings are saved whole and synced.** `saveSettings` writes the entire `Settings` object (`aimver.settings.v1`), and it syncs to the account. So every existing player who ever changed a setting has `map.theme: 'aimver'` and `target.colour: '#e06c75'` stored explicitly, and a default cannot be told from a choice.
- **Share.** `ShareButton` is the word `share`; a click calls `navigator.share({ url })` or copies the URL. It shows only on a single drill's play result when the run is verified and a new best (`shareShown`). The link is the run page, `/run/<userId>/<runId>`, which answers only counted runs and has a share card. A run's board status is kept in page memory (`src/sync/hooks.ts`) and also saved on the device: `recordStatus` (`src/sync/send.ts`) writes `{ id, userId, status }` to the IndexedDB `status` store, and `getStatus(runId)` (`src/sync/db.ts`) reads it back. Nothing in product code reads it yet. A local `RunSummary.id` is the server's run id. Every verified run gets a public run page, not only a best (`src/server` writes a row per verified run and the public read answers any counted run); a run that is not the player's best has no stored log there, so its page shows the numbers alone and no rank.
- **Icons.** In-house inline SVG. `src/app/components/icons.tsx` has the 16 px set; `src/app/u/parts/icons.tsx` already has X and Discord glyphs. `ThemeButton` is the pattern for a pop-up that closes on an outside press or Escape.

## Approaches

### Share

- **A. Icon button that opens a menu (picked).** One icon on the result; the menu lists X, Discord, copy link, and `more` where the system share sheet exists. It scales to more targets later and matches the owner's words ("allow you to select").
- B. A row of icons on the result line. One click fewer, but the result line is already full (score, best, board place), and each new target widens it.
- C. The system share sheet only. On desktop Chrome and Firefox there is none or a poor one, and it cannot prefill X.

### The stage's theme

- **A. The stage stops re-declaring the palette; only HUD and overlay ink depend on the sky (picked).** Everything opaque (result panel, pause screens) inherits the page theme. Text drawn over the arena takes the theme's own colours when the sky's tone matches the theme's side and a fixed set otherwise.
- B. Keep the stage ice and re-theme only the result panel. The start overlay, keys line and finder pause would still mismatch, which is the same complaint one screen earlier.

### The map

- **A. The existing `aimver` map theme now means "follow the colour theme" (picked).** No stored value changes, no migration, older builds read the same settings, and every existing player gets the behaviour the owner asked for. The old One Dark arena is no longer selectable; `dark` and `grey` remain as neutral choices.
- B. A new stored value `theme` as the default, with a one-time rewrite of stored `aimver`. It changes the synced shape (an older build repairs the unknown value back), and a rewrite cannot tell a choice from a default either.
- C. Remove the separate map themes. It deletes a feature players use and the white room some rely on for visibility.

## Design

### 1. Share

**The control.** An icon button (a share glyph in the 16 px set, stroke `currentColor`, the signature blue) with the accessible name `share`. It replaces the word everywhere the word shows today. Pressing it opens a menu anchored to it, built like `ThemeButton`'s pop-up: `aria-haspopup="menu"`, `aria-expanded`, closes on an outside press and on Escape (focus returns to the button). X and `more` close it at once; the two copy items keep it open while their label reads `copied`, then close it. Arrow keys move between items; Enter or Space activates. On a play result the page's own keys (Escape goes home, Tab and R restart, F is fullscreen) must not fire for a key pressed while the menu is open or while focus is on the share control: the menu stops those keys and the play key handler ignores events from inside the share control. Because Tab restarts a run on the play result, the share menu there also opens with the `S` key, shown on the keys line as `S share` when the control is shown.

**The items, in order:**

| item | label | what it does |
|---|---|---|
| X | glyph + `X` | A link (`<a target="_blank" rel="noopener noreferrer">`) to X's post intent with the message as `text` and the run link as `url`. The builder confirms the current intent address against X's developer documentation (`https://x.com/intent/post`, formerly `twitter.com/intent/tweet`) and uses the documented one. |
| Discord | glyph + `Discord` | Copies the message and the link, as one line, to the clipboard. The label reads `copied` for 2 s (`COPIED_MS`), with the same polite status the copy buttons use. It does not open Discord. |
| copy link | copy glyph + `copy link` | Copies the run link alone; `copied` for 2 s. |
| more | share glyph + `more` | Only where `navigator.share` exists. Calls it with `{ text: message, url }`. A cancelled sheet is not an error. |

**The message (call).** For the player's own run: `i got <score> in <drill> <length> on aimVer`. For someone else's run on the run page: `<handle> got <score> in <drill> <length> on aimVer`. `<score>` is `formatScore` (so `1234`, `4.48 bits/s`, `81.9%`); `<drill>` is the drill's name; `<length>` is the board length for timed boards (`30 s`) and is left out for boards without a time length (clusters). Examples: `i got 1234 in gridshot 30 s on aimVer`, `i got 4.48 bits/s in flicks 60 s on aimVer`, `vex got 912 in clusters on aimVer`. For Discord the clipboard holds the message, a colon, a space and the link. For X the link travels in the `url` parameter and X appends it. The message is built by one pure function with tests; it never appears in the DOM as text, a title or an `aria-label`.

**Where it shows (call).**
- **Play result, single drill:** when the run's board status is `verified`, whether or not it is a new best. As today it appears when the status arrives.
- **Run page (`/run/<user>/<id>`):** always, since the page renders only counted runs. Whether the viewer is the run's owner decides "i got" or "<handle> got"; a signed-out viewer gets the handle form.
- **History, a run opened from recent runs:** when the device's saved status for that run (`getStatus(run.id)`) is `verified` and its `userId` is the signed-in account's id. No network read. A run that is a playlist step (`playlistId` set), a run under older rules, a run played on another device and a run with no saved status get no share. `RunOpen` passes a board line built from the saved status so the control has its place on the line.
- Never on playlists, the finder or `/check`.

**Copy rule.** The menu's visible text is `X`, `Discord`, `copy link`, `more`, `copied`: labels only. `noSentences` (`e2e/helpers.ts`) runs on a result with the menu open.

### 2. The play stage wears the colour theme

**The palette.** `[data-sky]` leaves the ice block's selector list in `globals.css`. The stage then inherits the 16 colours from `<html>` like every other page. The result panel, the playlist result and the keys line under the result need no other change: they already use tokens only. The stage also stops forcing `color-scheme: dark`, so under a light theme its scrollbars and controls turn light with the page.

**Ink over the arena.** HUD values, the start cue, the start overlay's text and panel, the keys line while playing, the turn check's HUD and the raw-input notice are drawn over the arena, so what they need depends on the sky's tone, which a map theme or override can set against the page theme's side.

The elements are: HUD values and labels, the start cue, the playlist countdown, the start overlay's text and panel, the finder's pause screens (they sit over the arena at 72% and use the `--overlay-*` variables), the keys line while playing, the finder's turn HUD and its keys, the turn check's HUD (its `big` value gets a new variable, `--hud-accent`), the raw-input notice, the fps counter and the debug overlay (which gains the HUD variables and halo).

- **On the derived map (`site theme`)** the sky, walls and floor come from the theme, so these elements use the theme's own colours, and the start overlay's and pause screens' panel is the theme's `--bg2` at 72% (today a fixed One Dark value). The engine marks the stage `data-ink="theme"`.
- **On the four fixed maps** the arena's colours have nothing to do with the page theme, so these elements use a fixed set chosen by the sky's tone alone: dark ink over a light sky (today's `[data-sky='light']` set, with its label ink deepened so it passes on the mid-tone `grey` map) and light ink over a dark sky (from ice's colours, with today's fixed overlay panel). The stage has no `data-ink` then.
- No script computes ink; the selectors key on the stage's `data-ink` and `data-sky`.

**Rule to test:** (a) for each of the 8 colour themes on its derived map, every HUD and overlay ink has contrast of at least 4.5:1 against the derived sky, walls and floor, and the overlay text against the overlay panel; (b) for the `dark`, `light` and `white room` maps with their fixed set, the same 4.5:1 against that map's sky, walls and floor; (c) for the mid-tone `grey` map, value ink at least 4.5:1 against its sky and walls and every ink at least 3:1 against sky, walls and floor (the halo carries the rest). `src/app/palettes.test.ts` already holds the contrast helpers. A player's own wall or floor override can break any rule; the halo is what covers that.

**Hit and miss marks.** With one palette on the stage the mismatch disappears. The colour-blind modes' fixed hexes (`ui.css`) are kept; all four are under 3:1 on every light theme's `--bg2` (1.9 to 2.7), so each gets a deeper value for the light side (`[data-mode='light'][data-cb=…]`) that reaches 3:1, keeping its hue family so the two marks stay distinguishable in that mode.

**When the theme is applied on a play page (call).** At page load and at each run start, never during a run. At each run start, before the display is resolved, the play engine re-reads the stored mode and themes and applies them through a new lean function in `src/app/mode.ts` (`syncMode()`: it writes an attribute only when it differs, and is not the listeners' `applyMode(readMode())`, which rewrites both attributes each call), so a change made in another tab, or a system light/dark switch, takes effect at the next run start. Nothing subscribes while a run is in progress.

**The quick-wins spec** gets a one-line note at its non-goal "themed play stages" and at "the play stage keeps ice": replaced by this spec.

### 3. The map wears the colour theme

**The palette in code.** A new module, free of three.js, `src/render/palette.ts` (in `src/render` so `display.ts` does not import from `src/app`), holds the 8 themes' 16 colours as hex. `src/app/mode.ts` gains one function that gives the current theme's name from the document. A unit test parses `globals.css` and fails if any value differs, so the CSS stays the source the eye checks and the table cannot drift.

**The derived map (call).** `themeMap(colours)` returns the same slots a map theme table has: `walls`, `floor`, `grid`, `accent`, `sky`, `scenery [pillar, low]`. Starting point, which the builder tunes by eye within the rules below:

| slot | from |
|---|---|
| sky (background and fog) | `bg2` |
| floor | `bg` |
| walls | `bg2` moved a little toward black (dark themes) or toward `line` (light themes) |
| grid | `line` |
| accent (the wall frame) | `blue` |
| scenery pillar, low | between `bg3` and `line`; between `line` and `edge` |

Rules that are tests, for all 8 themes:
- `skyTone(sky)` is `dark` for the five dark themes and `light` for the three light ones.
- The default target colour (below) differs from the walls and from the floor by at least the ΔE that `display.test.ts` already demands of every map theme.
- Grid lines differ from the floor and from the walls enough to be seen and stay quieter than the target: the builder picks a contrast band, states it, and tests it.
- Under `ice` the derived map is in the family of today's default (dark blue-grey, blue frame), since that is what most players see.

**How it is selected.** The stored map theme `aimver` now means the derived map. `resolveDisplay` takes the current theme's colours as a required second argument (no default, so a missed caller fails the type check) and uses `themeMap` for `aimver`; the resolved display also carries what `markerColour` needs from the theme, since the arena has no document, and the arena's construction-time uses of `THEMES.aimver` take the ice palette's derived map; `dark`, `grey`, `light` and `white room` keep their tables. The `THEMES.aimver` table is removed. Overrides (`walls`, `floor`, `grid`, `accent`) win over the derived values exactly as they win over a table today. In the display tab the option is shown first, labelled `site theme` (the stored value stays `aimver`), and the preview redraws when the colour theme changes.

**Targets (call).** The stored target colour `#e06c75`, the old default, now means "the theme's red": it is drawn with the current theme's `red`. The swatch row's first swatch shows the theme's red and stores `#e06c75`, and the custom colour input shows the colour actually drawn; the other swatches and any custom hex are drawn as stored. The colour-blind modes' target colours must also clear the ΔE rule against all 8 derived maps (a constraint on `themeMap`, not on those colours). A colour-blind mode replaces the target colour as today. The hit pop takes the same colour as the target, as today. The outline's colour (default white) is unchanged; under the light themes the builder checks the default outline still reads and, if it does not, derives the default outline (`#ffffff` stored) the same way, from the theme's `hi`.

**Lights.** The hemisphere light's sky colour is a constant today (`theme.hi`). The builder checks lit targets under the light themes; if they wash out, the light's colours are derived too, and the look is judged on the contact sheet below.

**When.** Wherever the display is resolved today: engine start and each run start (after the theme is re-read, section 2), the settings preview, the dev still page and the probe. The still page passes the ice palette explicitly, so the look check and the home stills do not depend on a stored theme. The probe drives the real play page under Playwright, whose default colour scheme is light: its config gains `colorScheme: 'dark'` and `measure()` stores the dark mode, so its scenes stay the dark arena.

**Marker.** `markerColour` keeps its rule (furthest of a few candidates from the walls) and takes its candidates from the current theme's `blue`, the map's accent, `hi` and `bg`.

**Home stills.** The seven stills are regenerated once from the derived ice map (`scripts/stills.mts`), so the home cards match the arena a player enters. Light themes keep the existing invert filter.

**`src/theme.ts`** (One Dark) stays only for what still uses it after this (the colour-blind marks and target swatches); anything left unused is removed.

### 4. What the framerate pass's rules mean here

- `Arena.setDisplay` is still called only at idle and at run start, and stays allocation-free when values are unchanged; a theme change marks the arena dirty through the same path a display change does.
- The palette module, `display.ts` and the settings code never import three.js; `src/app/importGraph.test.ts` guards it.
- The look check's reference stills change wherever the default map or target changes. The gate for this work is therefore: stills whose inputs did not change (the `dark`, `grey`, `light`, `white room` maps with a non-default target) are identical before and after; the default-map stills are recaptured as the new reference after the owner-facing review below.

## Calls made (the controller's; the owner can change any)

1. Share is an icon alone, with no word beside it. The owner said either was fine.
2. The menu has `copy link` and, where the device has a share sheet, `more`, besides X and Discord.
3. "Discord" copies the message and link to the clipboard and says `copied`. It does not try to open Discord.
4. The message is `i got <score> in <drill> <length> on aimVer`, and `<handle> got …` on someone else's run. No rank or percentile in it.
5. Share shows on any counted run: play result, run page, and a run opened in history (decided by the status saved on the device). Not only on a new best. A shared run that is not the player's best opens a page with its numbers alone: no graph, no hit map, no rank.
6. The play stage follows the colour theme everywhere, not only on the result screen.
7. A theme change applies on a play page at load and at the next run start, never mid-run.
8. The `aimver` map theme becomes "follow the colour theme", shown as `site theme`; the old One Dark arena is no longer a choice. No stored value changes.
9. The stored default target colour `#e06c75` is drawn as the theme's red; every other target colour is drawn as chosen.
10. Light colour themes get a light arena by default (light sky, dark HUD ink). A player who wants a dark arena on a light site picks the `dark` map.
11. The crosshair does not follow the theme.
12. The home stills are regenerated from the new ice map.
13. On the play result the share menu also opens with the `S` key, because Tab restarts a run there.
14. On the four fixed maps the HUD's colours come from a fixed set chosen by the sky, not from the colour theme.

## Left to the builder

- The exact mixes in `themeMap`, within the tested rules, judged on stills.
- The share glyph's drawing, the menu's CSS, and where the menu opens when the button is near a screen edge.
- How the current theme's colours reach `resolveDisplay`'s callers.
- The builder check's smaller points (`.superpowers/backlog/2026-12-07-share-theme-map-builder-check.md`, part C).
- Updating the tests that pin today's behaviour: `src/app/palettes.test.ts` ("the play stage keeps ice"), `src/app/og/ice.test.ts`, `e2e/nav.spec.ts`, `e2e/sync.spec.ts` (share text, one ink across themes), `e2e/display.spec.ts`, `e2e/settings.spec.ts`, `e2e/ui-screens.spec.ts`, `e2e/home.spec.ts`, `src/render/display.test.ts`, `src/render/arena.test.ts`, `src/app/play/result/share.test.ts`, `e2e/helpers.ts` (the "always dark" comment and its `[data-sky]` callers), `e2e/screens.spec.ts` and `e2e/account-screens.spec.ts` (loops over map themes), `src/theme.test.ts` and `src/app/importGraph.test.ts` if `theme.ts` moves, the stills tests.

## How success is judged

1. Unit tests, lint, type check, the browser suite and the production build pass.
2. The contrast and ΔE rules above hold for all 8 themes as tests.
3. A contact sheet: one gridshot still and one result-screen screenshot per colour theme (8 of each), plus the start overlay under one dark and one light theme, and the share menu open. The controller looks at every image before the work is called done and sends the sheet to the owner.
4. The look check: unchanged-input stills identical; new reference captured for the rest.
5. The owner, on the test site: pick three themes, play a run under each, and say whether the arena and the result feel like the theme; share one run to X and one to Discord.

## As built

(Written when the work is finished.)

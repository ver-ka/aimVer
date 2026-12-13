# a2 redesign: today's cards, fixed, with hover clips

Date: 2026-12-12. Branch `redesign-a3` (from main 365e1b0, plus the display-test fix b2b4ba7).

> The owner first picked a3 (hero + list), then switched: "actually do 2a but with the preview when you hover
> over it". This document now describes a2. The file and branch names keep "a3" so the build ledger stays
> linked. Work already done on the branch is kept where a2 uses it: the shared look and font (realigned to a2
> below) and the clip recorder (clips now sized for the cards).

## Intent

The owner asked for a more professional, cleaner UI and picked direction **a2** from the design canvas
(https://claude.ai/artifact/NGtCtpn4hooedJacoGWrdz, page "a · iterations", boards "a2 · home" and
"a2 · crosshair settings"; the board sources are `A2-home.dc.html` and `A2-crosshair.dc.html`). a2 is "closest
to today: same cards and colours, fixed". On top of it the owner wants **a video preview when you hover a drill**.
They said "do whatever you recommend, we can tweak later" and invited improvements.

a2 keeps today's identity and layout (monospace UI, the 12 themes, lowercase copy, the cat mark and wordmark,
the card grid) and tidies it: one consistent card (edge, coloured top, figure, action at the bottom), a quiet
navbar with a rule under it, and a crosshair tab that shows the crosshair large and at real size while you edit.

The mock's hex values are ice's tokens: #1b2230 `--bg`, #151b27 `--bg2`, #222b3b `--bg3`, #33405a `--line`,
#647797 `--edge`, #a9bad0 `--fg`, #8394ad `--dim`, #e6f1fb `--hi`, #5cc2ff `--blue`, #98c379 `--green`,
#e5c07b `--yellow`, #c678dd `--purple`, #56b6c2 `--cyan`, #d19a66 `--orange`. The build uses the tokens.

## Goals

1. Home in the a2 look: week strip and daily (as today), the drills row of five cards, the tools row of five cards.
2. Hovering (or keyboard-focusing) a drill card plays a short real clip of that drill inside the card.
3. Clips are recorded from aimVer's own arena by a script (`npm run clips`), deterministic and re-runnable.
4. Settings: the crosshair tab in the a2 layout (large and real-size previews left, grouped controls right).
5. One shared card look across every page, so pages not redesigned here still read as the same product.

## Non-goals

- No change to the play screen, the arena's look, the result view's layout, or game logic.
- No new pages, routes or settings fields synced to the server.
- No phone redesign: the owner works at desktop 1440 only. Existing phone fallbacks keep working.
- Ranked, routines and in-game drills stay deferred.

## Anti-goals (a failure even if it works)

- The home page loading three.js or any WebGL (importGraph.test.ts forbids it; clips are video files).
- Clips that download before anyone hovers (home's first paint must stay as fast as today).
- Text over a clip or still that fails contrast in any theme, or any new hex colour in the CSS.
- Copy that breaks the house rules: lowercase, no sentences/full stops, aria-labels to `[A-Za-z0-9 %'/-]{1,32}`.

## Constraints (from the code)

- 12 themes (7 dark, 5 light), 16 colour tokens each. New non-colour tokens go in a `:root` block that declares
  no `--bg` (palettes.test.ts counts `--bg` blocks).
- `.btn`, `.btn.primary`, `.btn-icon`, `[data-tip]` rules: tokens only, no hex/rgba/gradient/box-shadow.
- Drill colours: `DRILL_COLOR` (DrillCard.tsx), removed by the colour amendment (one accent per theme). Units: `scoreUnit`, figures: `formatScoreFigure`, clusters'
  count `DEFAULT_PARAMS.clusters.total` (150), clusters' best is at its own length (`runLengthMs`).
- Length is a setting (`durationMs`, buttons 15/30/60, `aria-pressed`); play links are plain `/play/<drill>`.
- Stills: `src/app/home/stills/<drill>.webp`, 640×360, drawn by `/dev/still/<name>` and `npm run stills`; a home
  card shows its still as a faint background layer (`.mode::before`, `center / cover`, opacity 0.3 since the
  colour amendment, precision 0.4; the daily 0.25 for every drill, its text and buttons spanning the card over
  whichever drill's still the day brings) under a `--bg2` gradient (`.mode::after`), tinted to the card's colour
  (see Colour, below).
- `/dev/*` pages are dev-only; `createArena` takes a fixed `clock`; Runs are seeded; `e2e/scripts.ts` builds
  realistic scripted input for every drill.
- Next.js 16.4.6 with its own docs in `node_modules/next/dist/docs/` (read before writing Next code, per AGENTS.md).
- e2e tests pin today's markup. They are updated deliberately in the task that changes the markup; a test is
  never deleted to make a change pass without a replacement that checks the new behaviour.

## Approaches considered (for the clips)

1. **Recorded clips of the real arena (chosen).** A dev page drives a seeded Run with scripted input under a
   fixed clock, a script captures every frame and ffmpeg encodes an MP4. Real footage, loaded only on hover.
2. Live arena on hover: puts three.js and WebGL on home (forbidden) and costs seconds on first hover.
3. Animated drawings: instant and tiny but not the real game.

Where the clip plays (a2 has no hero): **inside the hovered card, in place of its still (chosen)** — the card
"comes alive", nothing moves around it. A pop-out larger preview over the grid was considered and rejected:
it covers the neighbouring cards and fights the play button.

## Design

### Shared look (every page)

- Cards: `--bg2` ground, `1px solid var(--line)` edge, radius 10 px. Tokens in ui.css:
  `--card-radius: 10px; --card-edge: 1px solid var(--line)`. Home's drill and tool cards keep a 3 px top edge
  in their colour.
- Settings panel (`.panel`): `--bg2`, no edge, radius 12 px, padding 20 px (the a2 board).
- Navbar: 60 px tall, a `--line` bottom rule, the same links; the active link is `--hi` (no underline).
  Footer: no rule (as the board).
- Font: JetBrains Mono (SIL OFL) self-hosted with `next/font` as `--font-ui`, 400/500/600, latin, falling back to
  `ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace`.
- Segmented controls (`.seg`, `.tabs`): a `--bg2` track with no edge (the board); the pressed option keeps
  today's style (affordance.spec).

### Home

Top to bottom, as today: week strip (signed in), daily card, drills, tools. Same widths and breakpoints as today.

- **Drills** (`h2` "drills", the length control `role=group aria-label="duration"` 15/30/60 on the same line,
  right-aligned — today's `.home-line`). Five cards (`data-testid="drill-card"`, `data-drill`) in one row at
  1440, equal height (min 186 px), each:
  - 3 px top edge in the theme's accent (see Colour); the name (`h3`); clusters: "150 kills" at the right of the name;
  - best figure in the accent (24 px) with "best <unit>" under it, or the dash; the board rank tag when
    signed in and ranked (as today);
  - the "play" button (secondary `ButtonLink`, a small ▶ icon, → `/play/<drill>`) pinned to the bottom
    (`margin-top: auto`);
  - the still as today's faint background layer.
- **Hover clip** (the owner's request):
  - A pointer resting on a card for 150 ms, or keyboard focus inside it, plays that drill's clip in the card's
    art layer, in place of the still; leaving (or blur) stops it and the still shows again. One card plays at a
    time.
  - While the clip plays the art layer is stronger than the still (start at opacity 0.5 and tune by eye) and
    the card's `--bg2` gradient strengthens so the name, figure, unit, rank and play button keep 4.5:1 (3:1
    for the button's edge) against what is behind them. A test measures this on a paused frame.
  - The `<video>` (`muted loop playsInline preload="none"`, `data-testid="clip"`) gets its `src` only when a
    preview starts; the still stays visible until the video is actually playing, then a short fade. A rejected
    `play()` keeps the still.
  - Never plays with `prefers-reduced-motion: reduce` or on devices without hover (`(hover: none)`).
  - The video wears the still's tint filter (see Colour), so its targets are the card's colour in any theme.
  - No clip is requested before the first preview.
  - The daily card plays its drill's clip too (owner's amendment), on a rest or focus inside it as a drill card,
    sharing the one-at-a-time rule. Its text runs across the whole card, so its clip shows faintly (0.2, see
    Colour) and keeps the resting gradient rather than the drill cards' stronger veil.
  - On a phone (600 px and under) the daily card stacks its three parts: name and tags, figures, buttons.
    Side by side they overflowed the card below about 590 px (signed in).
- **Tools** (`h2` "tools"): five cards in one row (finder, custom, funbox, rooms, convert), each with a 3 px top
  edge in `--tool` (the body text colour, see Colour), the name, one or two figures in that colour with a label
  under each (finder: cm/360 and sessions; custom:
  presets and playlists; funbox: twists; rooms: "2–8" players; convert: cm/360), and an "open" link, using the
  data the cards read today.

### Clips

- Files: `public/previews/<drill>.mp4`, H.264 (yuv420p, `+faststart`), **640×360** (the stills' size), 60 fps,
  4 s loop (tracking and clusters 5 s), no audio. Byte cap 600 KB each, enforced by a vitest test.
- Same camera, field of view and display as the stills (`dev/still/scene.ts`). Gridshot, precision and clusters
  start on their still's exact frame; flicks and tracking start near it (tracking's still is not a state its
  seamless loop passes through), and the fade from the faint still to the clip covers the difference. The cards
  crop the centre of the frame, so the action stays central.
- Page `/dev/clip/[drill]` (dev-only, like `/dev/still`): `createArena` with a fixed `clock`, no crosshair, no
  HUD; a seeded Run driven by a scripted player; exposes `window.__aimverClip = { frames, step(): string }`.
  Targets are up from frame 0; the last frame lands near the first so the loop seam is soft.
- Script `scripts/clips.mts` (`npm run clips`), modelled on `scripts/stills.mts`: pulls every frame and pipes it
  to ffmpeg (`-c:v libx264 -pix_fmt yuv420p -crf 28 -preset slow -movflags +faststart`); exits 1 over the cap.
  Run by hand; the MP4s are committed.
- Shared constants and `clipSrc(drill)` live in `src/app/home/clips.ts` (no three.js), imported by the home.

### Colour (owner's amendment, after seeing the build)

The owner disliked the one-colour-per-drill rainbow ("drills all one colour, tools all white") and asked for
the colour to follow the theme, with flat targets in the card art.

- Approaches shown: (a) **each theme's own accent (chosen)**; (b) the colour opposite each theme's background on
  the wheel, from the theme's own set, never its red (shown side by side, owner went back to (a)); (c) keep a
  colour per drill with grey tools (offered, not taken).
- `--accent` (globals.css, after the theme blocks): the theme's blue, except ember `--orange`, moss and mint
  `--green`, dusk `--purple`. Pink noir's, pink berry's, nebula's and sand's blue already is their accent.
  `--tool`: `--fg`. Declared on `:root, [data-theme]`, so a picker's theme strip resolves its own.
- What wears `--accent`: the drill cards and the daily (edge, figures, tags), the logo, the leaderboard and daily
  page titles and own-row tint, and every button, link, focus ring, toggle, checkbox, slider and picked state that
  wore `--blue` as the site's main colour. What keeps its own colour: graphs (run graph, review line, finder
  graph and its best marks), the profile heatmap, badges (ayk's), the supporter banner placeholder.
- The share images draw a drill in their palette's blue (ice's accent).
- Card art: the stills and clips are recorded with flat targets in a pure red marker over pure greys
  (`cardDisplay`, dev/still/scene.ts). Per card colour (accent, tool) and mode, one SVG filter (`TintFilters.tsx`,
  plain markup on home) maps the marker to `flood-color: var(--<colour>)` and leaves the greys, or inverts them in
  a light theme (ui.css picks the filter by `[data-mode='light']`). The colour is CSS, so the art is right from
  the first paint and follows a theme change at once. This replaces the light themes' invert filter.
- The settings crosshair tab's map tile keeps the game's own look: `npm run stills` also writes `map.webp`, the
  gridshot scene drawn with the default display (`MAP_STILL`), beside the cards' stills.
- The clips' targets are flat discs in the card's colour, which is also the figures' colour, so where text sits
  a clip may lend at most about a fifth of that colour (ice is the tightest theme: every card text holds 4.5:1 up
  to 0.21). Drill cards play their clip at 0.7 under a 72% `--bg2` scrim over their upper 58% and the play
  corner; the daily, with text across its width, plays its clip at 0.2. Its play and leaderboard buttons sit on
  `--bg` with a `--dim` edge from the start, which holds 3:1 over the still's and the clip's targets.
- The custom still is aimed a little lower (pitch 0.1°) so its top row clears the card's figures.
- The clips are encoded in BT.709 and tagged so (the MP4's colr box and the stream's VUI): untagged, Chrome
  decoded the red marker as BT.601 and Safari as BT.709, which gave the marker a green cast in Safari and a
  paler tint than the still's.

### Settings

- Tabs keep their order, roles and testids; the tab bar and every tab's panel share one column width and left
  edge (settings.spec checks this), wide enough for the crosshair tab's two columns.
- **Crosshair tab** (the a2 board), inside its panel (`flex-wrap`, stacking under ~820 px):
  - Left column, 248 px: the crosshair at 8× (`mountCrosshair`, crisp) on `--bg` with a faint `--bg3` grid,
    248 × 248, the caption "8× · real size below", then three real-size tiles in a row, each with a caption:
    map (the gridshot still), white room (the arena's light room colour, as data in TSX), target (a target
    disc in the arena's target colour, as data). All four previews redraw on every change.
  - Right column: rows 40 px high.
    - colour: a swatch (the existing `<input type=color data-testid="color">`, styled as the swatch) and a hex
      text field (`aria-label="hex"`) that applies a valid `#rrggbb` and ignores anything else.
    - each part (inner lines, dot, outline, and any other part today's tab has): a header row with the name, its
      info mark and a switch (the existing checkbox as `role="switch"`, same testid `<part>-on`); then its
      number rows indented 16 px: label, the existing `NumberField` (56 px, same testids), and a range slider
      with the same bounds and step, kept in sync. While a part is off its rows dim and their inputs disable.
    - thin `--bg3` separators between groups.
- Other tabs: the same panel look, the same rows; no structural change.

## Improvements included (Claude's calls, flagged for the owner)

1. The clips: real footage recorded from the game by `npm run clips`, re-recordable in one command; a test caps
   their size.
2. A 150 ms hover delay so sweeping across the cards does not flash clips; keyboard focus previews too.
3. Reduced motion and touch devices keep stills; clips are tinted like the stills.
4. JetBrains Mono as the UI font everywhere (the a2 board already uses it).

Dropped from the board: "reset crosshair" (destructive with no undo today). Dropped from the a3 plan: the
player's crosshair over clips (it would sit on a small card's figures) and the remembered picked drill (a2 has no
hero).

## Left to the builder

Exact spacing within the reference boards; the clip layer's opacity and scrim (within the contrast rule); the
scripted aim per clip (a competent player: snaps for gridshot, long flicks, small settles for precision, smooth
follow for tracking, quick in-cluster taps for clusters); how test files are reorganised.

## Done means

- `npm test` (vitest) and the e2e suite pass on the branch; tests that pinned old markup are rewritten for the
  new markup and behaviour (hover clips, switches, sliders, hex, previews).
- Every screen passes clarity.spec contrast in all open themes.
- `npm run clips` produces five MP4s under the cap; home makes no clip request before a hover.
- Screenshots of home (rest, a card previewing), settings crosshair and a few other pages at 1440×900 in ice and
  frost are shown to the owner before anything is pushed to main.

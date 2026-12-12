# a3 redesign: hero + list home, hover clips, two-pane crosshair

Date: 2026-12-12. Branch `redesign-a3` (from main 365e1b0, plus the display-test fix b2b4ba7).

## Intent

The owner asked for a more professional, cleaner UI and picked direction **a3** from the design canvas
(https://claude.ai/artifact/NGtCtpn4hooedJacoGWrdz, page "a · iterations", boards "a3 · home (hover a drill)"
and "a3 · crosshair settings"). They asked for a video preview when a drill is hovered, said "do whatever
you recommend, we can tweak later", and invited improvements. The canvas boards are the visual reference;
this document is what gets built.

a3 keeps today's identity (monospace UI, the 12 themes, lowercase copy, the cat mark and wordmark) and
changes the hierarchy: one big "picked drill" card you start from, the other drills in a list beside
it, the tools in one slim strip, and settings that show the crosshair large while you edit it.

## Goals

1. Home in the a3 layout: week strip and daily (as today), then a hero card + drill list row, then a tools strip.
2. Hovering (or keyboard-focusing) a drill plays a short real clip of that drill in the hero.
3. Clips are recorded from aimVer's own arena by a script (`npm run clips`), deterministic and re-runnable.
4. Settings: the crosshair tab becomes two panes (grouped controls left, sticky zoomable preview right).
5. One shared card look across every page (edges, radii, navbar, footer), so pages not redesigned here
   still read as the same product.

## Non-goals

- No change to the play screen, the arena's look, the result view's layout, or game logic.
- No new pages, routes or settings fields synced to the server.
- No phone redesign: the owner works at desktop 1440 only. Existing phone fallbacks keep working
  (stack instead of side by side; the e2e checks at 390 px keep passing).
- Ranked, routines and in-game drills stay deferred.

## Anti-goals (a failure even if it works)

- The home page loading three.js or any WebGL (importGraph.test.ts forbids it; clips are video files).
- Clips that download before anyone hovers (home's first paint must stay as fast as today).
- Text over a clip or still that fails contrast in any theme, or any new hex colour in the CSS: everything
  is theme tokens (palettes.test.ts, clarity.spec.ts).
- Copy that breaks the house rules: lowercase, no sentences/full stops, aria-labels to `[A-Za-z0-9 %'/-]{1,32}`.

## Constraints (from the code)

- 12 themes (7 dark, 5 light), 16 colour tokens each (`--bg --bg2 --bg3 --line --edge --fg --dim --hi --silver
  --red --green --yellow --blue --purple --cyan --orange`). New non-colour tokens may go in a `:root` block that
  declares no `--bg` (palettes.test.ts counts `--bg` blocks).
- `.btn`, `.btn.primary`, `.btn-icon`, `[data-tip]` rules: tokens only, no hex/rgba/gradient/box-shadow.
- Drill colours: `DRILL_COLOR` (DrillCard.tsx). Units: `scoreUnit`, figures: `formatScoreFigure`, clusters'
  count `DEFAULT_PARAMS.clusters.total` (150), clusters' best is at its own length (`runLengthMs`).
- Length is a setting (`durationMs`, buttons 15/30/60, `aria-pressed`), read by the play page; play links are
  plain `/play/<drill>`.
- Stills: `src/app/home/stills/<drill>.webp`, 640×360, drawn by `/dev/still/<name>` and `npm run stills`.
- `/dev/*` pages are dev-only; `createArena` takes a fixed `clock`; Runs are seeded (`Run({drill, seed,
  durationMs, degPerCount})`); `e2e/scripts.ts` builds realistic scripted input for every drill.
- Next.js 16.4.6 with its own docs in `node_modules/next/dist/docs/` (read before writing Next code, per AGENTS.md).
- e2e tests pin today's home and settings markup (home.spec, settings.spec, affordance.spec, nav.spec,
  screens.spec). They are updated with the redesign, deliberately, in the task that changes the markup;
  a test is never deleted to make a change pass without a replacement that checks the new behaviour.

## Approaches considered (for the clips)

1. **Recorded clips of the real arena (chosen).** A dev page drives a seeded Run with scripted input under a
   fixed clock, the script captures every frame and ffmpeg encodes an MP4. Real footage, tiny runtime cost,
   loaded only on hover, re-recorded by one command when the arena changes.
2. Live arena on hover: always matches the player's theme, but puts three.js and WebGL on home (forbidden by
   importGraph.test.ts unless dynamic) and costs 2–4 s on first hover on the dev machine.
3. Animated drawings (the canvas mock): instant and tiny but not the real game.

The owner agreed to 1 ("yes do what ever you recommend").

## Design

### Shared look (every page)

- Cards and panels: `--bg2` ground, `1px solid var(--line)` edge, radius 12 px (the hero 14 px). Applies to the
  existing card classes (`.tool`-like cards, `.panel`, `.wk`, `.dc`, the finder/history/account cards that share
  them). Two non-colour tokens in ui.css: `--card-radius: 12px; --card-edge: 1px solid var(--line)`.
- Navbar: 64 px tall, a `--line` bottom rule, the same links (aimVer, history, leaderboard, settings); the active
  link gets a 2 px `--blue` underline at the navbar's bottom edge. Footer: a `--line` top rule.
- Font (improvement): JetBrains Mono (SIL OFL) self-hosted with `next/font` as `--font-ui`, weights 400/500/600,
  latin subset, falling back to today's `ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace`.
  Same metrics class as today, so layouts hold; the same look on Mac and Windows.
- Segmented controls (`.seg`, `.tabs`): `--bg2` track with a `--line` edge; the pressed option keeps today's
  `--bg3` fill and `--blue` ring (affordance.spec).

### Home

Top to bottom, in one column 1200 px max (today's `.page` width rules):

1. Week strip (signed in only) and daily card: unchanged behaviour, new card look.
2. **Hero row**: a grid `minmax(0,1.6fr) minmax(0,1fr)`, gap 20 px; under 820 px it stacks (hero first).
   - **Hero** (`section`, `data-testid="hero"`):
     - Preview area, aspect ratio 8:3, `--bg` behind. At rest it shows the shown drill's still (the existing
       WebP, `object-fit: cover`, full opacity, the light-theme invert filter the cards use today) and a chip
       "hover a drill to preview it". While previewing it shows the clip, the player's own crosshair at the
       centre (`mountCrosshair`, real settings), and a chip "preview" + the drill name.
     - Body: the drill's colour dot and name (`h3`, the drill id), "best" + figure + unit (or the dash) and the
       board rank tag when signed in and ranked (as the card shows today), the length segmented control
       (`role=group aria-label="duration"`, 15/30/60, moved here from the "drills" line), and the page's one
       primary action: `ButtonLink` primary "play" → `/play/<drill>`. Clusters shows "150 kills" beside its name
       and its best at its own length (as today).
   - **Drill list** (`section` with `h2` "drills"; a "best" column label): five `button` rows (`data-testid=
     "drill-row"`, `data-drill`), each: colour dot, name, unit line (clusters: "points · 150 kills"), best figure
     or dash, rank tag if any, chevron. `aria-pressed` on the picked row.
   - Behaviour: clicking a row picks it. Hover or focus on a row shows that drill in the hero (name, best,
     rank, clip) after a 150 ms delay (no flashing while the mouse sweeps the list); leaving the list returns
     the hero to the picked drill. Hovering the hero's preview area plays the picked drill's clip.
   - The picked drill is remembered in localStorage `aimver.home.drill` (a per-browser convenience, like the
     theme keys); with none stored it is the drill of the most recent run in the local history, else gridshot.
3. **Tools strip** (`section`, `h2` "tools"): one bordered row of five link cells (finder, custom, funbox, rooms,
   convert), each an icon in the tool's colour, the name, and one line from the data the cards read today:
   - finder: its `finderCardView` state (e.g. "find your best sens in about 4 sessions" before any session,
     else its progress/result line);
   - custom: "<n> presets · <m> playlists"; funbox: "<n> twists on any drill" (the funbox count);
   - rooms: "play live with 2–8 players"; convert: "<cm/360> cm/360 in other games".
   The whole cell is the link (no separate "open" button). Under 820 px the cells wrap two or three to a row.

The old drill cards and tool cards (`DrillCard`, `.modes`, `.tools` grid of cards) are replaced. `DRILL_COLOR`,
`cardStyle` and the stills stay (moved if DrillCard.tsx goes; og and boards import `DRILL_COLOR`).

### Clips

- Files: `public/previews/<drill>.mp4`, H.264 (yuv420p, `+faststart`), 960×360, 60 fps, 4 s loop (tracking and
  clusters may take 5 s), no audio. Byte cap 600 KB each, enforced by a vitest test like stills.test.ts.
- Page `/dev/clip/[drill]` (dev-only, like `/dev/still`): `createArena` on a 960×360 canvas with default display,
  no crosshair, no HUD, a fixed `clock`; a seeded Run driven by a scripted player for that drill (the script
  builders move from `e2e/scripts.ts` into `src/` so both e2e and the dev page import them, or the dev page gets
  its own; the implementer picks the smaller change). It exposes `window.__aimverClip = { frames, step(): string }`
  returning each frame as a PNG data URL after advancing the clock by 1000/60 ms and applying the input due.
  The scene opens with targets already up and the aim already moving (no countdown), and the loop's last frame
  should land close to its first (aim returns near its start) so the loop seam is soft.
- Script `scripts/clips.mts` (`npm run clips`), modelled on `scripts/stills.mts` (starts `next dev` on 3100 or
  uses `CLIPS_URL`): for each drill opens the page in Playwright Chromium, pulls every frame, pipes them to
  `ffmpeg -f image2pipe -framerate 60 -i - -c:v libx264 -pix_fmt yuv420p -crf 28 -preset slow -movflags +faststart`,
  writes the MP4, prints sizes, exits 1 over the cap. Run by hand; the MP4s are committed.
- Player `DrillPreview` (client component): one `<video muted loop playsInline preload="none">` in the hero,
  its `src` set to the shown drill's clip only while previewing; `play()` on start (a rejected play keeps the
  still), pause and drop back to the still on stop. `prefers-reduced-motion: reduce` never plays (still only).
  Light themes get the stills' invert filter on the video too. Nothing is fetched until the first hover.

### Settings

- Tabs keep their order, roles and testids; the tab bar and every tab's `.panel` share one column width and left
  edge as today (settings.spec checks this), widened to fit the crosshair tab's two panes.
- **Crosshair tab**, two panes inside its panel (`flex-wrap`, so it stacks under ~820 px):
  - Left: grouped cards with small headings: colour, inner lines, then dot and outline side by side.
    - colour (improvement): six preset swatches (the theme-independent crosshair colours #98c379, #e5c07b,
      #56b6c2, #5cc2ff, #e0717a, #ffffff as data, not CSS) + the existing colour input + a hex text field.
    - toggles: the existing checkboxes, styled as switches (`role="switch"`, same testids `<part>-on`).
    - numbers: the existing `NumberField`s with −/+ stepper buttons (step 1 for sizes, 0.1 for opacity, clamped
      to the existing bounds; aria-labels like "less length"/"more length"). A part's fields dim and disable
      while it is off.
  - Right: a sticky preview card: the crosshair (`mountCrosshair`) over a chosen ground — map (the gridshot
    still), white room (the light room colour), target (a target sphere) — and a zoom of 1×, 4× or 8× (CSS scale
    of the crisp SVG). Ground and zoom are local UI state (8× and map by default).
- Other tabs: same panel and card look, same rows; no structural change.

## Improvements included (Claude's calls, flagged for the owner)

1. Clips show the player's own crosshair, drawn live over the footage.
2. Reduced motion shows stills instead of clips; light themes invert clips like the stills.
3. A 150 ms hover delay so sweeping the list does not flash clips; keyboard focus previews too.
4. The picked drill is remembered; a first visit picks the drill last played.
5. The hero shows best and board rank for the picked drill at the chosen length.
6. JetBrains Mono as the UI font everywhere.
7. Crosshair colour presets + hex field, −/+ steppers, switches, a zoomable preview on three grounds.
8. `npm run clips` re-records every clip; a test caps their size.

Dropped from the mock: "reset crosshair" (destructive with no undo today) and the a3 nav's "play" link (the logo
is home; nav.spec pins the link list).

## Left to the builder

Exact spacing within the reference boards; icon shapes for the tools strip (reuse `icons.tsx` where possible);
the scripted aim per clip (it must look like a competent player: snaps for gridshot, long flicks, small settles
for precision, smooth follow for tracking, quick in-cluster taps for clusters); how test files are reorganised
when the home markup changes.

## Done means

- `npm test` (vitest) and the e2e suite pass on the branch; tests that pinned the old home/settings markup are
  rewritten for the new markup and behaviour (hover preview, picked drill memory, steppers, switches, grounds).
- Every screen passes clarity.spec contrast in all open themes.
- `npm run clips` produces five MP4s under the cap; home makes no clip request before a hover.
- Screenshots of home (rest, previewing), settings crosshair and a few other pages at 1440×900 in ice and frost
  are shown to the owner before anything is pushed to main.

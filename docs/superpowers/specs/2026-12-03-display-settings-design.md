# aimver — Display settings

Date: 2026-12-03
Status: approved (owner: "just add all the accessibility setting that most aim trainers have including the ability to change the map color"; then "yes" to the sketched scope below)

## Intent

Competitive KovaaK's and Aim Labs players tune how targets and the map look:
a target colour that pops for their eyes (colour blindness included),
outlines, flat unlit targets, and a plain map in their own colours. aimver
has one look today (red lit spheres in a One Dark Pro arena). This adds the
visual settings most aim trainers have, in a new `display` settings section.

## Goals

- Colour blind modes: `none`, `protanopia`, `deuteranopia`, `tritanopia`.
- Targets: colour (palette swatches + custom), shading `lit` / `flat`,
  outline `off` / `on` with its colour and width 1-4, hit effect `on` / `off`.
- Map: theme presets `aimver`, `dark`, `grey`, `light`, `white room`; custom
  colours for `walls`, `floor`, `grid`, `accent` overriding the theme; grid
  `on` / `off`; scenery (pillars and low blocks) `on` / `off`.
- A live mini arena preview at the top of the section that updates as
  settings change.
- `reset` puts every display setting back to its default.

## Non-goals

Changing the menus' colours (the interface keeps One Dark Pro), skyboxes or
textures, target shapes, weapon effects, brightness/contrast/gamma, render
scale or FPS caps, per-drill looks.

Render scale has since come into scope: the owner said yes on 2026-12-06, and the framerate pass's spec (`2026-12-06-framerate-pass-design.md`, part C) has it.

## Anti-goals

- Anything that changes the simulation, scores, logs, replay or
  `RULES_VERSION` (stays 5): display is purely how things are drawn.
- Sentences, helper text, tooltips, `title=` attributes in the UI. Labels and
  numbers only, lowercase labels.
- Any per-frame cost during a run from these settings beyond drawing the
  chosen look (no per-frame allocation; outlines must stay cheap).

## Approaches

- **A. Settings + live preview (chosen).** Stored in the settings object
  like the crosshair, with repair; the arena reads them when a run starts
  and when the idle view is drawn; a small preview arena on the settings
  page shows them live.
- B. Theme presets only. Rejected: cannot serve colour blindness or
  personal colours.
- C. Colour pickers without a preview. Rejected: picking colours blind is
  slow and error-prone.

## Design

### Settings shape

`Settings.display`, repaired like the rest (missing or invalid fields take
defaults; stored settings without `display` load unchanged otherwise):

```
display: {
  colourBlind: 'none' | 'protanopia' | 'deuteranopia' | 'tritanopia',
  target: { colour: '#rrggbb', shading: 'lit' | 'flat',
            outline: { on: boolean, colour: '#rrggbb', width: 1..4 },
            hitEffect: boolean },
  map: { theme: 'aimver' | 'dark' | 'grey' | 'light' | 'white room',
         walls: '#rrggbb' | null, floor: '#rrggbb' | null,
         grid: '#rrggbb' | null, accent: '#rrggbb' | null,
         gridOn: boolean, scenery: boolean },
}
```

Colours are 6-digit hex; anything else repairs to the default. `null` map
colours mean "the theme's". Defaults reproduce today's look exactly: red
`#e06c75` lit targets, no outline, hit effect on, theme `aimver`, grid and
scenery on.

### Colour blind modes

Picking a mode sets the target colour to that mode's safe colour (the player
can still change it after) and, while the mode is on, recolours the hit and
miss marks outside the arena: the result screen's hit map dots and miss
marks, and history's opened result views (green/red today) become a pair
that mode can tell apart (e.g. blue / orange for protanopia and
deuteranopia). The pairs and target colours are the builder's call but must
be checked: simulate each mode (e.g. Machado et al. 2009 matrices) and
require a clear colour difference (e.g. CIEDE2000 > 20) between the pair,
and between the target colour and the map's walls and floor of every
theme, in a unit test.

### Targets

- Colour swatches: the One Dark Pro accents (red, orange, yellow, green,
  cyan, blue, purple) plus white, and `custom` (native colour input).
- `flat`: unlit solid colour (no shading); `lit`: today's look.
- Outline: a thin edge in the outline colour around each target, width 1-4
  (thin to thick, roughly constant on screen at default distances). Must
  not allocate per frame; one extra mesh per pooled target is fine.
- Hit effect: the pop ring on a hit; drawn in the target colour (so it
  stays visible on light themes); `off` hides it.

### Map

- Themes set walls, floor, grid, accent (the blue frame) and the
  background/fog together. `aimver` is today's; `dark` near-black; `grey`
  mid grey (KovaaK's-like); `light` pale; `white room` almost white walls
  and floor, dim grid.
- Each of walls, floor, grid, accent can override the theme.
- Grid off hides the floor and wall grids; scenery off hides pillars and
  blocks.
- The turn-check page's marker keeps its own colour but must stay visible
  on every theme (use the accent if needed; builder's call).

### Where it applies

Every arena: drills, playlists, the idle view behind the start overlay and
the turn-check page; changed settings apply at the next run start or
page load, like the other settings. The preview applies them live.

### Settings page

New tab `display` (after `crosshair`). Layout as sketched with the owner:

```
display
 preview      [ live mini arena with 3 targets ]
 colour blind none · protanopia · deuteranopia · tritanopia
 targets
   colour     swatches · custom
   shading    lit · flat
   outline    off · on   colour   width 1-4
   hit effect on · off
 map
   theme      aimver · dark · grey · light · white room
   walls  floor  grid  accent   (each custom, with reset to theme)
   grid       on · off
   scenery    on · off
 reset
```

The preview is a small canvas with its own arena showing three targets
(one outlined example of each look), straight ahead, redrawn on change
(not continuously). Only one WebGL context while on the page.

## Testing

- Unit: settings repair for every field (invalid hex, unknown theme, width
  out of range, missing `display`); theme resolution (theme + overrides);
  colour blind contrast checks as above; arena applies a display config
  (materials, visibility) without allocating per frame (fake renderer as in
  existing arena tests).
- Browser (headless, 2 workers, port 3100): the display tab's controls
  persist across reload; the preview canvas exists; `noSentences`; a drill
  runs with flat + outline + `white room` + scenery off; a colour blind mode
  recolours the result screen's hit map; reset restores defaults.
- Screenshots (skipped unless SCREENS): the display tab, and a drill's idle
  view in each theme, at 1440x900 and 390x844.

## Left to the builder

Exact palettes per theme and mode (within the checks), outline technique,
swatch layout, preview size, file and component names.

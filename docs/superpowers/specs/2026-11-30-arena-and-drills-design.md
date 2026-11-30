# aimver — Project 1: arena and drills

Date: 2026-11-30
Status: draft, awaiting approval

## Intent

"Monkeytype for aim." A browser aim trainer and sens finder that is fast to
start, has few modes, and is honest about what it measures. Existing
trainers (Aim Labs in particular) bury the player under hundreds of
scenarios; this one offers a handful of drills, one guided practice mode, a
measured sens finder, profiles, leaderboards and 1v1 duels.

It is a real product for other players, not a personal tool.

This is a complete overhaul. The code and notes currently in this repo are
not a reference for the new version and must not shape it.

## The whole product, in build order

Each project is usable before the next starts. This document designs
project 1 only; the others get their own design when their turn comes.

1. **Arena and drills** (this document). Works with no account.
2. **Accounts and leaderboards.** Google login, profiles, saved history,
   leaderboards, the dashboard home in full.
3. **Sens finder.** Blind, adaptive test (Bayesian optimization over
   sensitivity, scored by Fitts's-law throughput) that reports a best range
   with error bars and tightens across sessions.
4. **Duels.** 1v1 on the same drills: both players get the identical target
   sequence and race on score. A dedicated match server is decided then.

The guided practice session (one button, about 10 minutes, difficulty
adapting to hold roughly 75–85% success) slots in after project 1 or 2.

## Approaches considered

- **A. One web stack (chosen).** TypeScript throughout: Next.js for the
  site, three.js for the arena, Supabase for login, database, leaderboards
  and real-time. Chosen by the owner because the hard parts (aim feel,
  latency, arena, sens math) all run in the browser and are identical in
  A and B, the server work in projects 1–3 is ordinary, and one language
  lets the server re-run the same scoring code the browser uses.
- **B. Same front end, custom Go or Rust server.** Better for
  cheat-resistant duels and for cost at large scale; noticeably slower to
  build. Deferred: a dedicated duel server can be added beside Supabase at
  project 4.
- **C. Game engine exported to the web (Godot or Unity).** Ruled out: slow
  page loads, awkward for a text-and-numbers site, less control over the
  mouse input path.

Browser-first was also chosen over a native app: zero install and
shareable links are what make the Monkeytype model work. A desktop shell
for lower latency is a possible later addition, not part of this plan.

## Goals for project 1

- A player opens the site, sets their game, sens and DPI once, and is
  playing a drill within seconds, with no account.
- Aiming transfers to their FPS: camera rotation, their game's sens and
  field of view.
- Input latency is as low as a browser allows, and is measured.
- Three drills with scores that mean something and are reproducible.

## Non-goals for project 1

Accounts, leaderboards, profiles, the sens finder, duels, the guided
practice session, a desktop app, touch or controller input, mobile layouts
for the arena itself.

## Anti-goals

Things that make this a failure even if it works:

- A verbose interface. Text only where needed: labels and numbers. No
  explanatory paragraphs, no vague or padded copy.
- Mode overload.
- PS1 rendering artifacts: vertex wobble, texture warping, low-resolution
  or pixelated output.
- A crosshair that changes on its own (colour, size) during play.
- Jolly, bright or high-pitched sounds.
- Sensitivity or field-of-view values that have not been verified.
- Anything that adds input latency without being measured and justified.

## Decided by the owner

**Look**
- 3D first-person arena. Crisp, full-resolution, anti-aliased rendering.
- Minimal, clean, sharp, geometric: flat-shaded low-poly environment with
  just enough detail that depth and distance read clearly (grid floor,
  gridded back wall, a few pillars and blocks).
- Targets are smooth, round spheres (not faceted). Size and colour as in
  the approved spike.
- One Dark Pro colour scheme for the whole app, for now.
- Home screen is a dashboard: Monkeytype-style navbar, mode cards,
  leaderboard panel, profile and login in the navbar.

**Sound**
- PS1-style: low, soft, muted. Not jolly, not high-pitched.
- Source from free itch.io packs with clear licences.

**Crosshair**
- Static by default. Valorant-style settings.

**Input and performance**
- Raw mouse input is required. Lowest achievable input latency; optimize
  as the build goes, not afterwards.

**Setup**
- Sens settings for all major games (Valorant, CS2, Siege, Overwatch,
  Marvel Rivals and others).
- Mouse and DPI are configurable; switching mice is expected.

**Method**
- Fitts's-law throughput as the measurement, Bayesian optimization as the
  sens search (project 3). Results are presented as a measured best range
  with error bars, never as "mathematically optimal".

## Visual references

Two throwaway mockups the owner reacted to are the reference for the
look. They are references for appearance only, not code to build on, and
they are the one exception to "nothing in the repo shapes the new version":

- Arena: `.superpowers/brainstorm/86572-1796070880/content/arena-spike-v3.html`
  (approved: crisp rendering, smooth sphere targets, target size and
  colour, amount of environment detail, static crosshair). Its sounds are
  placeholders and were not approved.
- Home: option A in
  `.superpowers/brainstorm/86572-1796070880/content/home-layout.html`.

That folder is git-ignored, so the builder copies both files into
`docs/superpowers/specs/reference/` as the first step.

## Design (my calls unless listed above)

### Structure

- Fresh start on a new branch. The old `apps/` and `packages/` are removed
  from the working tree; git history keeps them. Nothing is carried over.
- Next.js (App Router) + TypeScript + three.js. No backend in project 1;
  Supabase arrives in project 2.
- Three separated parts:
  - **Simulation**: plain TypeScript, no rendering or browser
    dependencies. Owns target sequences, hit tests, scoring. Fully
    unit-tested. This is the code a server re-runs later to check scores.
  - **Input**: pointer lock and raw mouse capture behind a small
    interface, so a desktop shell could swap in OS-level input later.
  - **Renderer**: three.js scene that draws simulation state.
- The game loop runs outside React. React renders the site and the HUD
  shell only; per-frame HUD numbers are written directly to the DOM.

### Drills

Three, each 15, 30 or 60 seconds (default 30):

- **Gridshot**: three live targets on a wall grid; click one and it
  respawns in a free cell. Score from hits and accuracy.
- **Flicks**: one target at a time at varying angular distance and size.
  Scored as Fitts's-law throughput (bits/s, using effective width from
  where shots actually land), plus accuracy.
- **Tracking**: one smoothly moving target; hold the crosshair on it.
  Scored as percentage of time on target.

Runs are exactly replayable. Target behaviour (including tracking motion)
is a pure function of the seed and elapsed time. Each run records the
seed, the settings, and every raw mouse sample and click with its
timestamp. Replaying that log through the simulation must reproduce the
score exactly, for all three drills. Duels and server-side score checks
depend on this later.

Run summaries (score, settings, mouse profile, date) and full logs are
kept separately in browser storage, so history stays small and logs can
be pruned.

Exact target sizes, distances, speeds and score formulas are left to the
builder, tuned by feel with the owner.

### Sens and field of view

- One data file lists each game: how its sens number converts to degrees
  per mouse count, its field-of-view convention (horizontal or vertical,
  fixed or adjustable, and the reference aspect ratio), and a source link
  for each value.
- Launch list: Valorant, CS2, Rainbow Six Siege, Overwatch 2, Marvel
  Rivals, Apex Legends, Fortnite, Call of Duty, The Finals, Deadlock.
  Adding a game is adding an entry.
- Every value is checked against a source before it ships and covered by
  a unit test with known conversions. Siege needs extra care (several
  multipliers). A game whose values cannot be verified is left out rather
  than guessed.
- The player enters game, in-game sens and DPI; the app shows cm/360.
  Entering cm/360 directly is also allowed.
- Hipfire only. Scoped and aim-down-sights multipliers are out of scope.
- Games with an adjustable field of view get a field-of-view input,
  pre-filled with the game's default. With no game selected, the default
  is 103 horizontal at 16:9, adjustable.
- The arena keeps the game's vertical field of view (derived from its
  reference aspect ratio) and lets the horizontal view widen or narrow
  with the window. Stretched resolutions are not supported in project 1.

### Mouse profiles

Named mouse profiles, each with a DPI. One is active at a time and is
shown in the navbar with the current sens. Every saved run records the
profile it was played on, so results can be compared per mouse.

cm/360 is the stored truth and is global, as is the selected game.
Switching to a mouse with a different DPI keeps cm/360 the same and shows
the in-game sens to set for that mouse.

### Crosshair

Static during play. Settings modelled on Valorant's: colour, outline
(on/off, opacity, thickness), centre dot (on/off, size, opacity), inner
lines (on/off, length, thickness, offset, opacity). Live preview. Importing
a Valorant crosshair code is left out for now.

### Input and latency

- Pointer Lock with unadjusted (raw) movement. This exists only in
  Chromium browsers; other browsers get a short warning and may still
  play, with runs marked as not raw.
- Mouse samples are consumed at the last moment before each frame is
  drawn, using the highest-rate events the browser offers.
- A click is judged against the aim at the click's own timestamp: all
  movement before the click is applied first, movement after it is not.
- Nothing is allocated per frame in the loop; scene geometry is static.
- A debug overlay (toggle key) shows frame time, frame rate and measured
  input rate, so regressions are visible during the build.
- Known limit, stated plainly in the product if asked: a browser adds
  roughly one frame of delay that a native app would not.
- Rendering is tied to the display's refresh rate (a browser cannot
  usefully render faster).
- Pass bar, checked on the owner's machine and on a high-refresh Windows
  PC if one is available: no dropped frames over a 60-second run of each
  drill at the display's refresh rate, frame work well inside the budget
  of a 240 Hz display (about 4 ms), mouse movement applied within one
  frame of arriving, and 1000 Hz mice captured at full rate. Higher
  polling rates must not cause dropped frames.

### Sound

- Interface SFX Pack 1 by ObsydianX (CC0) as the source: low, muted
  picks for hit, menu move, confirm and back. The owner approves the picks
  by ear. itch.io downloads need a manual click, so the owner may need to
  download the pack.
- Volume and mute settings. Sound playback must not delay hit feedback.

### Screens in project 1

- **Home**: the approved dashboard layout, showing only what works in
  project 1: drill cards with the player's local best, and the navbar with
  the active mouse and sens. Leaderboard, profile and login appear in
  project 2 rather than as dead placeholders.
- **Arena**: full window, optional fullscreen. HUD shows only the numbers
  for the current drill. Click to start, Esc to exit, one key to restart.
- **Result**: score, accuracy, personal best, restart. Numbers and labels
  only.
- **Settings**: game and sens, mouse profiles, crosshair, sound.

Settings and run history are stored in the browser for now, in a shape
that can be uploaded to an account in project 2.

### Testing

- Unit tests for the simulation, scoring and every sens conversion.
- A browser test that goes through lock, play and result with simulated
  input.
- Frame time and input rate checked by hand with the debug overlay on
  each drill before the project is called done.

## Left to the builder

- Drill tuning values and exact score formulas (with the owner, by feel).
- File and folder layout, state management, test tooling.
- Key bindings beyond Esc and restart.
- Visual details of the settings and result screens within One Dark Pro
  and the no-verbosity rule.

## Name

Decided by the owner: **aimver**, always lowercase, at `aimver.gg`. The "aim_" logo in the
mockups is a placeholder for it.

## Release

Decided by the owner: project 1 stays on a private test link. No public
launch, credits page or storage-compatibility commitment until project 2.

## Addendum 1 (2026-11-30): drill rework after the owner's first hands-on test

The owner played the first build and decided the drills must play like the
standard drills players know from other trainers (the genre's gridshot,
centre-and-back flicks, tiny-target precision and strafe tracking). This
replaces the "Drills" section above where they differ. Names are generic;
no other product's names, art or sounds are used.

Decided by the owner:

- Four drills: **gridshot**, **flicks**, **precision** (new), **tracking**.
- **Gridshot**: tighter grid so flicks are short and fast; points per hit
  with a miss penalty; a running score on screen; a visible pop and a
  clearer sound on every hit.
- **Flicks**: centre and back. A target at the centre, then one further
  out, back to the centre, and so on.
- **Precision**: six tiny targets live at once, clustered near the middle.
- **Tracking**: the target strafes left and right at steady speed with
  sudden, unpredictable direction changes.
- The player must always be able to leave a drill and get back home.
- Next piece after this rework: a **custom mode** (a player-built playlist
  of drills with order, size, speed and modifiers, saved as presets for
  solo play and later for duels and rooms). It gets its own design.

My calls:

- Every drill takes a parameter object (sizes, distances, speeds, counts)
  with defaults, carried in the run's config so runs stay exactly
  replayable. The custom mode will edit these same parameters.
- Gridshot and precision score `+100` per hit and `-50` per miss, never
  below 0.
- Flicks: a miss does not advance the sequence. Each hit ends a trial for
  Fitts's-law throughput; the score is throughput multiplied by accuracy,
  so clicking without hitting scores 0.
- Tracking is still scored as the share of time on target.
- Saved runs carry a rules version. Personal bests only compare runs
  played under the same rules, so bests from the first build do not
  carry over.
- All sizes and speeds remain first guesses for the owner to tune.

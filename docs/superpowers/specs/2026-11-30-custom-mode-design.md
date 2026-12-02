# aimver — Custom mode

Date: 2026-11-30
Status: draft, awaiting approval

## Intent

Players build their own training: a playlist of drills in the order they
choose, each with its own size, speed, distance, count, duration and
modifiers, saved as a named preset. Presets are played solo now. Later the
same presets start duels and rooms, so a preset must be a self-contained,
shareable description of a session that plays identically for everyone.

The owner asked for this after the first hands-on test, as the next piece
after the four-drill rework and before accounts and leaderboards. It is
also how the owner will tune the default drills by feel.

Builds on: `2026-11-30-arena-and-drills-design.md` (including Addendum 1).
Its global rules still apply: One Dark Pro, labels and numbers only, no
allocation per frame, exact replay, raw input, static crosshair.

## Approaches considered

- **A. Presets as data over the existing drills (chosen).** A preset is a
  list of steps; each step is one of the four drills plus parameter
  overrides and modifier settings. The simulation gains the modifiers; the
  app gains a preset editor and a playlist runner. Chosen because every
  drill is already parameterised and exactly replayable, so presets,
  duels and server-side score checks all reuse the same run config.
- **B. A scripting or node editor for custom scenarios** (as some trainers
  offer). Far more flexible, far more to build and to explain, and it
  works against "not overloaded". Ruled out.
- **C. Sliders on the built-in drills only, no playlists.** Much smaller,
  but it does not give ordered sessions or reusable presets for duels,
  which the owner asked for. Ruled out.

## Decided by the owner

- A custom mode where the player chooses which drills (gridshot, flicks,
  precision, tracking), their order, size, speed and modifiers.
- Presets work in singleplayer now and will be usable to start duels and
  rooms later.
- Modifiers: **target lifetime**, **shrinking targets**, **moving
  targets**, **miss ends the run**.
- Scoring: each step shows its own score, and the playlist also gets one
  combined total.
- Between steps: a 3-second countdown showing the next drill's name, then
  it starts on its own.
- Built right after the drill rework, before accounts.

## Goals

- Build, save, edit, duplicate, delete and play presets with no account.
- A preset plays the same way every time for every player (given a seed).
- The modifiers work in every drill where they make sense.
- A player can hand a preset to a friend.

## Non-goals

Duels, rooms, matchmaking, accounts or cloud sync of presets, a public
preset browser, community ratings, per-step sensitivity or crosshair
changes, scripting, new drill types.

## Anti-goals

- An editor that needs explaining. No help text: field labels, numbers and
  toggles only.
- Presets that can produce a broken or unfair drill: targets off screen,
  inside the floor, overlapping, or unreachable.
- Any setting that makes a run non-replayable.

## Design (my calls unless listed above)

### What a preset is

```
Preset   { id, name, steps[1..12], createdAt, updatedAt }
Step     { drill, durationMs, params, modifiers }
```

- `drill`: gridshot, flicks, precision or tracking.
- `durationMs`: 5 to 120 seconds per step. A preset totals at most 10
  minutes.
- `params`: overrides of that drill's existing parameters (size, distance,
  spacing, counts, speeds). Anything not set uses the drill's default.
- `modifiers`: see below. All off by default.
- `name`: 1 to 32 characters.

A preset has a content hash of everything that affects play (steps,
parameters, modifiers; not the name). Results are stored against that
hash, so editing a preset starts a fresh personal best while renaming it
does not.

### Modifiers

| Modifier | Setting | Applies to | Effect |
|---|---|---|---|
| Target lifetime | 300 to 5000 ms | gridshot, flicks, precision | A target not hit within its lifetime disappears, counts as a miss, and is replaced (flicks moves on to its next target). |
| Shrinking targets | on/off, end size 20 to 90% | gridshot, flicks, precision | A target shrinks steadily from full size to the end size over its lifetime. Needs a lifetime; turning it on sets one (1500 ms) if none is set. |
| Moving targets | speed 1 to 60 degrees per second | gridshot, flicks, precision | Each live target slides side to side around its spawn point, reversing at a fixed small range. |
| Miss ends the run | on/off | gridshot, flicks, precision | The step ends at the first miss (a missed click or an expired target). Its score is whatever was earned up to then. |

Tracking already moves and has no clicks, so none of these apply to it;
its own speed, range and direction-change settings are its parameters.

Modifiers are part of the run's config and are evaluated on the
simulation's fixed ticks, so a modified run replays exactly like any
other. A hit is judged against the target's size and position at the
click's tick.

### Keeping presets fair

The editor only offers values inside bounds, and the simulation enforces
the same bounds again when a run starts (a preset pasted from a friend
is not trusted). On top of the existing rules (targets clear of the floor
and in front of the wall, flick targets never under the crosshair), the
bounds are tightened so that with default field of view:

- no target spawns off screen (flick distance and precision spread are
  capped to what fits the view);
- grid targets never overlap (spacing is at least a little over twice the
  radius);
- moving targets stay on screen and do not overlap each other;
- a shrinking target never becomes smaller than the minimum target size.

A step whose settings conflict is repaired the same deterministic way for
everyone, never rejected, so a shared preset always plays.

### Playing a preset

- Start: one click locks the pointer for the whole playlist.
- Each step is one ordinary run with its own seed, derived from the
  playlist's seed and the step's position, so the whole session replays
  from one seed.
- Between steps: a 3-second countdown with the next drill's name. Mouse
  movement during the countdown does not carry into the next step; aim
  resets to centre.
- `Esc` leaves the playlist (same rule as a normal drill). An abandoned
  playlist is not saved.
- HUD: the current step's usual numbers, plus the step position
  (for example `2 / 5`).

### Scoring

- Every step keeps its own score in its own unit.
- Each step also gets a rating from 0 to 100, so different drills can be
  combined:
  - tracking: the on-target percentage as it is;
  - gridshot and precision: based on points per second, where 250 points
    per second rates 50 and the rating approaches 100 as the rate grows;
  - flicks: based on its score (bits/s multiplied by accuracy), where 4
    rates 50.
- The playlist total is the average of the step ratings, weighted by step
  duration, shown to one decimal.
- The total is for comparing runs of the same preset (your own bests now,
  duel opponents later). It is not a global skill rating and is not
  presented as one.

### Results and history

- The result view lists each step (drill, score, rating) and the total,
  with the personal best total for that exact preset.
- Each step is saved as a normal replayable run; the playlist result
  links them and stores the preset's content hash and a copy of the
  preset as played.
- Single-drill bests on the home page are unaffected: playlist steps do
  not count toward them.

### Screens

- **Navbar**: a `custom` link.
- **Custom list**: each preset with its name, number of steps, total
  duration and best total; `new`, `play`, `edit`, `duplicate`, `delete`
  (delete asks once). Empty state: just `new`.
- **Editor**: the name; the list of steps with add, remove, move up and
  move down; per step the drill, the duration, that drill's parameter
  fields and the modifier controls that apply to it. Fields show their
  default until changed and restore the last valid value on bad input.
  Changes save as they are made.
- **Share**: `copy code` on a preset produces a text code; `paste code`
  on the list imports one as a new preset. This is how a friend gets the
  same preset before duels exist.
- **Play**: the existing arena, started from the list.

Presets are stored in the browser (up to 50), in a shape that can move
to an account later.

### Starting presets

Three presets ship built in (read-only, can be duplicated and edited) so
the mode is not empty on first visit and so there is something to play
immediately:

- `warmup`: gridshot 30 s, flicks 30 s, tracking 30 s, all defaults.
- `precision`: precision 45 s, flicks 45 s with smaller targets.
- `reflex`: gridshot 30 s with a 900 ms target lifetime, flicks 30 s
  with shrinking targets.

### Testing

- Unit tests for every modifier in every drill it applies to, including
  exact replay with modifiers on.
- Tests that every value inside the bounds, and every repaired
  out-of-bounds preset, yields visible, reachable, non-overlapping
  targets.
- Unit tests for preset validation, hashing, the share code round trip
  (including damaged and oversized codes), ratings and totals.
- Browser tests (headless): build a preset, reorder steps, play it through
  to the result, edit it and see the best reset, share-code round trip,
  `Esc` during a countdown.

### Rules settled for the builder

- **Presets store resolved values.** A saved preset holds every parameter
  and modifier value fully resolved, not just the overrides, so it plays
  the same after the default drills are retuned. The editor shows each
  value with a `reset` control that sets it back to the current default.
  Built-in presets are defined in code as overrides and resolved when
  loaded, so they do follow the defaults.
- **Rules version.** The content hash and the share code include the
  simulation's rules version. A code from another rules version still
  imports (repaired to the current bounds) but its bests do not carry.
- **Unmodified runs do not change.** With every modifier off, a run draws
  exactly the random numbers it draws today and replays identically, so
  the rules version does not change for the plain drills. Modifier
  randomness comes from its own seeded stream.
- **Tightened bounds are global.** They live in the shared parameter
  bounds and repair rules. The default parameters already satisfy them,
  so the plain drills are unaffected.
- **"Fits the view" reference.** 103 degrees horizontal at 16:9 (about
  70.5 vertical), the app's default view. Target centres must stay within
  40 degrees left or right and 28 degrees up or down of centre, less the
  target's own angular radius. This is a reference: a player using a
  narrower in-game field of view may see far targets near the edge.
- **An expired target is a miss in every respect.** It adds a shot (so
  accuracy drops), costs 50 points in gridshot and precision (floored at
  0), and in flicks moves on to the next target without recording a
  Fitts trial.
- **A step that ends early** (miss ends the run) is rated and weighted on
  its full planned duration, so ending early never raises a rating. The
  result records both the planned duration and when the step ended.
  Flicks is rated on throughput, which does not depend on duration, so
  it has its own rule (rules version 4, 2026-12-02): a flicks run or step
  scores nothing until five trials are recorded. Throughput from two or
  three trials is mostly luck and could outscore any full run.
- **Moving targets in flicks.** Distance and error for the Fitts trial
  are measured against the target's position at the tick of the hit.
- **Staggered lifetimes.** The targets present at the start of a step
  begin with their lifetimes spread evenly across one lifetime, so they
  do not all expire at the same instant.
- **Ratings are computed, not stored.** Results store raw scores; ratings
  and totals are computed when shown, with a rating-curve version, so
  retuning the curve never leaves stored bests inconsistent.

### Requested, planned as a follow-up

- **Player movement modifier.** The owner wants a modifier that lets the
  player's own character move (strafe with the keyboard) while aiming,
  off by default. It is not in the first custom-mode build: it adds
  keyboard input to the recorded run, a moving viewpoint to the
  simulation and renderer, and collision with the arena, each of which
  needs its own design. The first build must not block it: run configs
  and logs are versioned so keyboard events can be added later.

## Left to the builder

- The exact rating curve shape beyond the two anchor points given.
- The moving-target range and the visual treatment of an expiring or
  shrinking target, within "minimal, clean, no distractions".
- The share code's encoding.
- Layout of the editor within One Dark Pro and labels-and-numbers.

## Open for the owner

- Tuning: the built-in presets' values and the rating anchors are first
  guesses.

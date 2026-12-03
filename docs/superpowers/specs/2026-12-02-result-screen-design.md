# aimver — Result screen

Date: 2026-12-02
Status: approved to build (owner handed over the design: "go through loop and use sub agents and get back to me when the results are almost perfect and playable")

## Intent

The owner's verdict on the current result screen: "it's just three numbers".
Monkeytype's result screen is the payoff of a test: a graph of the test, the
key numbers large, a row of secondary numbers, a clear personal-best moment.
aimver's result screen should be that payoff for a run, and tell the player
something about how they aimed, not only how much they scored.

## Goals

- A graph of the run over time, with misses marked, for every drill.
- A hit map for the clicking drills: where clicks landed relative to the
  target, so a bias (low, left, overshoot) is visible at a glance.
- Per-drill secondary numbers (hits, misses, kill speed, consistency, ...).
- Comparison to the personal best: the best, and this run's difference to it.
- A personal-best moment that feels like one.
- The same for each step of a playlist.

## Non-goals

History page, activity heatmap, themes, command palette, overlaying the best
run's graph, sharing results, changing scoring or anything in the simulation's
behaviour.

## Anti-goals

- Sentences, helper text, tooltips, legends written as prose. Labels and
  numbers only, lowercase labels, One Dark Pro tokens (`globals.css`).
- A busy screen. Monkeytype's result screen is calm: few colours, lots of
  space, the big number first.
- Any change to scores, ratings, rules version, stored data shape or replay.
- Anything that slows the run itself: all analysis happens after the run ends.

## Approaches

- **A. Analyse the replay log after the run (chosen).** Every finished run
  already has its full log (`SessionEnd.log`). A pure function replays it
  through `Run` event by event, sampling `liveHits / liveShots / liveScore`,
  `run.aim` and `run.targets()` around each event. No change to the
  simulation or the session; the analysis is testable in isolation, provably
  consistent with the stored result (same replay), and works later for stored
  runs (a history page) via `getLog`.
- B. Record extra events during the run in the session. Rejected: adds work
  and allocation to the hot loop, and duplicates what the log already holds.
- C. Add event hooks to the drills. Rejected: changes simulation code, the
  part most guarded by pinned fixtures and replay tests.

## Design

### Analysis (`src/stats/`)

`analyzeRun(log: RunLog): RunAnalysis` — pure, deterministic, no DOM.
It replays exactly as `replay()` does (same calls in the same order), so
`analysis.result` deep-equals `replay(log)`; a test asserts that.

Before each `down` event it reads the aim and the live targets; after it, it
knows hit or miss (`run.down` return value). For a click it records the
angular offset (yaw, pitch, degrees) from the target centre to the aim: for a
hit the target that was hit (the one whose angular radius contains the aim;
nearest centre if unsure), for a miss the nearest live target. It also stores
the target's angular radius so offsets can be normalised (1 = target edge).
Expired targets (lifetime modifier) count as misses in time but have no click
position.

`RunAnalysis` (names may be adjusted by the builder):
- `result`: the `RunResult`.
- `seconds`: per whole second of the run (last partial second included if
  it is at least 0.5 s, else merged): hits, misses (shots - hits deltas,
  expiries included), score delta, and for tracking the on-target percent of
  that second (from the cumulative `liveScore`, which is % of ticks elapsed).
- `kills`: time of each hit (ms) and the gap since the previous hit or the
  run start (the kill time).
- `clicks`: each click's time, hit flag, normalised offset (x right, y up),
  raw offset in degrees.
- Derived numbers: kills per second, mean kill time, consistency, mean
  absolute error of hits in degrees (flicks), longest on-target streak
  (tracking, seconds, from tick sampling between events), best second.
- Consistency: Monkeytype's formula on the coefficient of variation `cv`
  (stddev / mean): `100 * (1 - tanh(cv + cv^3/3 + cv^5/5))`, of kill times
  for clicking drills and of per-second on-target % for tracking.

Analysis must handle: no clicks at all, a run ended early (sudden death,
`endedAtMs < durationMs`), a 1-second test run, a run with only misses.

### Result view (single drill)

```
gridshot                                                    30 s
 score            ┌─────────────────────────────────────┐   ┌───────┐
 1520             │  per-second line, misses as red x    │   │ · ∙ · │  hit map
 acc              │                                      │   │  ◯·   │
 94.2%            └─────────────────────────────────────┘   └───────┘
 best 1480  +40
 hits 182   misses 11   kills/s 6.1   kill 164 ms   consistency 78%
                        restart     home
```

- Left: the big numbers (score, acc; tracking: on-target % only) and best
  with the signed difference (green when ahead, red when behind, nothing
  when there is no previous best).
- Middle: the graph (SVG, no library), Monkeytype's line scheme. x =
  seconds. The main line (`--blue`, light fill under it) is the running
  average so far, so it ends exactly on the run's own number; a thin, quiet
  `--dim` line under it shows the raw values. Both are smooth monotone
  curves; the axis label sits top left.
  - gridshot, precision (`kills/s`): hits so far / seconds so far, over each
    second's kills per second. Misses as small `--red` marks in a lane along
    the bottom, at the second they happened.
  - flicks (`flick ms`): at each flick, the mean flick time so far, over each
    flick's own time. A flick is timed from its target's appearance to the
    hit (an expired target's lifetime is not counted); the opening hit on
    the centre target the aim starts on is no flick and is left out (also of
    the flick time, error and consistency numbers). The axis is capped near
    the slowest typical flicks so one long idle gap does not flatten the
    graph; such a point is drawn at the top edge.
  - tracking (`on target %`): on-target % so far, over each second's %, y
    fixed 0-100.
  Long runs join seconds so the graph keeps at most 30 points. A run that
  ended at once shows the empty axes over its planned length. Few, small
  axis numbers in `--dim`; no gridline clutter. The line draws in left to
  right once (about 0.5 s).
- Right: hit map for gridshot, flicks, precision. A circle = target edge,
  hits as `--green` dots, misses as `--red` dots (clipped to the plot edge),
  a small cross at the mean offset of hits. Hidden for tracking.
- Below: the drill's secondary numbers, small, label over number like the
  existing `Stat`:
  - gridshot, precision: hits, misses, kills/s, kill (mean ms), consistency.
  - flicks: hits, misses, throughput (bits/s), flick (mean ms), error (deg),
    consistency.
  - tracking: best second (%), longest streak (s), consistency.
- Personal best: when the run is a new best, the score number counts up
  and settles in `--yellow`, the label reads `new best`. Score counts up
  briefly (about 0.4 s) on every result. `prefers-reduced-motion` turns all
  animation off.
- Keys stay as they are: R or Tab restarts, Esc home. The panel is opaque
  (`--bg2`) over the arena: clean, like Monkeytype (owner's decision; the
  earlier see-through panel was busy).
- Fits 1440x900 without scrolling; at 390 px wide it stacks (numbers, graph,
  hit map, secondary row) and may scroll.
- Existing test ids (`result`, `result-score`, `result-accuracy`,
  `result-best`) keep their meaning and formatting.

### Playlist result

The existing table (drill, score, rating per step; total; best) stays, and
each step row gains a small sparkline of that step's graph line. Clicking a
row, or the up and down arrow keys anywhere on the page (Tab restarts, so the
rows are not tabbed to), shows that step's single-drill view below the table:
its score, acc and rating, then graph, hit map and secondary numbers. The
first step is shown by default. The total is the big number, with `best` /
`new best` and the difference to the previous best as in the single view.

## Testing

- Unit: analysis equals `replay` on its result for many seeded synthetic
  logs over all drills and modifiers; per-second sums equal totals; offsets
  of a click aimed exactly at a centre are 0; edge cases above.
- Unit: graph and hit-map geometry helpers (scales, clipping).
- Browser (headless, fake input, 2 workers): each drill plays to a result
  showing the graph, the secondary numbers and (clicking drills) the hit map;
  the existing result assertions still hold; no sentences on the screen;
  playlist rows switch the detail view.
- Screenshots of every drill's result at 1440x900 and 390x844 for review.

## Left to the builder

Exact spacing, sizes, axis tick choice, smoothing window, dot sizes, file and
component names.

# aimver — History page

Date: 2026-12-03
Status: approved to build (owner: "ok work on the next one", after the proposal "a history page, kept on the device for now: a score-over-time graph per drill and length, your bests, and recent runs that open their own result screen")

## Intent

Monkeytype keeps people coming back because they can watch themselves improve.
aimver already saves every finished run (summary in IndexedDB `runs`, the input
log for the newest 50 in `logs`) and every playlist (`playlists`), but nothing
shows them. The history page is that view, on this device, before accounts. It
must later be able to read the same data from an account without changing shape.

## Goals

- Bests at a glance: per drill and length (15 / 30 / 60 s, and any other length
  played), current rules only.
- A progress graph for one drill and length: every run's score over time, a
  rolling average and the running best.
- Totals: runs played, time played (sum of each run's played time), and for the
  selected drill: runs, average of the last 10, best.
- Recent runs, newest first: open any one to see its result screen again
  (graph, hit map, secondary numbers) when its log is still kept; numbers only
  when it is not.
- Playlists: their totals over time per preset and each one's step table.

## Non-goals

Accounts, sync, sharing, deleting runs, exporting, filters beyond drill and
length, activity heatmap, overlaying runs. No change to how runs are saved,
scored or replayed; `RULES_VERSION` stays 5.

## Anti-goals

- Sentences, helper text, tooltips, `title=` attributes. Labels and numbers
  only, lowercase labels, One Dark Pro tokens.
- A busy page. Monkeytype's account page is calm: few colours, big numbers
  first, quiet tables.
- Slow loading with many runs: reading thousands of summaries must stay quick;
  logs are read only for the one run opened.

## Approaches

- **A. One client page reading the store, reusing the result components
  (chosen).** `listRuns` / `listPlaylists` give everything for the overview;
  `getLog` + `analyzeRun` rebuild a run's result view with the existing
  `RunDetail` / `ResultNumbers` / `PlaylistResult`. No store or sim change.
- B. Precompute statistics at save time. Rejected: changes the stored data and
  the save path for no need at this scale.
- C. Separate pages per drill. Rejected: more navigation than the content needs.

## Design

Route `/history`, a `history` link in the navbar between `custom` and `settings`.

```
history                                   runs 214   time 1:47:20
[gridshot] flicks  precision  tracking  playlists        [15] 30 60

 best          avg 10        runs
 4120          3880          63

 ┌ score ─────────────────────────────────────────────────┐
 │  · ·  ·· ·  ·  ··· ·  ·   ── running best (step line)    │
 │ ·   ·   ··  ·    ·  ··  ·  ── rolling average (10)      │
 └──────────────────────────────────────────────── run # ─┘

 bests        15      30      60
 gridshot     4120    7020    -
 flicks       4.31    4.48    -
 precision    2900    -       -
 tracking     71.2%   -       -

 recent
 12-03 14:02   gridshot   30 s   4120   94.1%   34.0 cm   ●
 12-03 13:58   flicks     30 s   4.18   88.0%   34.0 cm
 ...                                        more
```

- Drill tabs and length buttons select the graph and the three numbers. The
  length buttons list 15, 30, 60 plus any other length played for that drill.
  Default: the drill and length of the most recent single-drill run, else
  gridshot at the settings' length.
- Graph (SVG, no library, same scheme as the result graph: `--blue` main line,
  `--dim` quiet marks): x = run number in order played, y = score; each run a
  small dot (`--dim`), the rolling average of 10 as the main `--blue` line, the
  running best as a thin `--yellow` step line. Runs under older rules are left
  out of graph, bests and averages. With one run, a single dot; with none,
  empty axes. At most the last 200 runs drawn (thinning older ones is fine).
- Bests table: the current rules' best per drill (rows) and length (columns
  15/30/60, plus any other played length); `-` when none; each cell links to
  that drill and length's graph (click selects tab + length).
- Recent: newest 20 single-drill runs and playlists interleaved by time, a
  `more` button adds 20. A row shows date and time (local, compact), drill or
  playlist name, length, score (unit as on the result screen) or the playlist
  total, accuracy, cm/360, and a `--yellow` dot when that run set a best at
  the time it was played. Older-rules rows show dim.
- Opening a row expands the result view under it (or in a panel; builder's
  call): for a run, `RunDetail` with `ResultNumbers` (best = that drill and
  length's current best, previous = the best before that run, so the diff
  reads like it did) built from `analyzeRun(getLog(id))`; numbers only when
  the log is gone. For a playlist, `PlaylistResult` with each step's analysis
  where its log remains. One open at a time; Esc or clicking again closes.
- The `playlists` tab: preset selector (by name, presets that have results),
  the same graph of totals (0-100) over time, its best, avg 10, runs.
- Empty history: the page shows the tabs and `-` numbers; no prose.
- Loading: one `listRuns()` and one `listPlaylists()` on mount; a log only
  when a row opens. Analysis of an opened run happens once and is cached for
  the page's life.
- Fits 1440x900 for the top part (numbers, graph, bests); the recent list
  scrolls with the page. At 390 px wide everything stacks.

## Testing

- Unit: pure helpers (series building: rolling average, running best, best at
  time of play, length options, default selection, time played, row
  formatting).
- Browser (headless, 2 workers, port 3100): seed IndexedDB with runs (some with
  logs, some without, one older-rules run, a playlist) and check the numbers,
  bests table, tab and length switching, opening a run with a log shows the
  graph and hit map, without a log shows numbers only, opening a playlist shows
  its table, `more`, empty history, `noSentences`. Play one real run in e2e mode
  and see it appear at the top of history.
- Screenshots at 1440x900 and 390x844 for review (skipped unless SCREENS set).

## Left to the builder

Exact layout and sizes, axis ticks, date format, expand-in-place vs panel,
thinning, component and file names.

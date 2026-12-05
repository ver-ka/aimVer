# aimver — sens finder

Date: 2026-12-03
Status: approved to build. The owner chose the goal ("one sens to set in their game"), reviewed a critique of the first sketch, and said "ok take the good ideas and make it now". The calls marked *builder's call* are stated to the owner in the hand-off.

## Intent

aimver is "Monkeytype for aim" and a sens finder. The finder gives a player one cm/360 to set in their game. The result is measured, shown as a range with honest error bars and never called "mathematically optimal", and it tightens with more sessions. A first result takes about 5 minutes.

## Decisions taken in the discussion

- **One sens out.** There is no trade-off picture and no multi-objective optimisation.
- **The score is effective throughput.** It is Fitts's law with effective width (ISO 9241-9), as in `src/sim/fitts.ts` `throughputOf`. It already combines speed and accuracy, so there is no weighted z-score blend. Telemetry is kept as diagnostics and for flagging bad blocks; it never goes into the score.
- **Log spacing.** Test sens values are evenly spaced on a log scale around a centre. The fit is done in log(cm/360).
- **Blind.** The player never sees which sens a block uses.
- **Repeats against drift.** Each sens is tested twice, once early and once late, in a mirrored order. The first flicks of every block are unscored so the player can adapt.
- **Drift term.** The fit is a quadratic in log sens plus a linear term in block order, which absorbs warm-up and fatigue.
- **Bootstrap range.** Flicks are resampled within each block and the fit is redone, and the range is the percentiles. The confidence level is stated honestly at 80%. The interval is never silently shrunk or capped.
- **No clamping at the edge.** If the peak falls outside the tested range, the result says so and offers a shifted follow-up test.
- **Short first result.** About 5 minutes, with optional refinement sessions afterwards.

## Goals

### Route and flow

- **Route.** `/finder`, with a `finder` link in the navbar between `history` and `settings`.
- **Start screen.** Labels and numbers only:
  - the current cm/360 and game from settings;
  - the session count and the current estimate, if any;
  - `start`.
- **Session order:**
  1. Warm-up: 45 s of flicks at the player's current cm/360. Unscored.
  2. Ten blocks: 5 sens values × 2.
     - The order is a seeded random permutation of the 5 values, then the same permutation reversed.
     - Each block is 20 flicks, each followed by its return to the centre; the block ends on the return from the last flick. The first 4 flicks and their returns are unscored, leaving 16 scored flicks and 16 scored returns per block, 32 of each per sens value.
     - The block's counter (`7 / 20`) counts flicks done and returned from, so it reads `19 / 20` after the last flick and reaches `20 / 20` only on the click that ends the block. (Revised after review: counting flicks showed `20 / 20` with one return still to click, and a player who stopped there lost the block at its cap.)
  3. A 3 s countdown between blocks. It shows `block 3 / 10` and never the sens.
- **Pointer lock.** It is held for the whole session, using the existing lock, free aim and countdown machinery.
- **Esc.** Esc or losing the lock pauses the session. Resuming restarts the current block, and finished blocks are kept. A session left unfinished is not used for the estimate.

### Sens values

- **First session.** Centred on the current cm/360, with a geometric ratio of 1.35: 0.55×, 0.74×, 1×, 1.35×, 1.82×.
- **Later sessions.** Centred on the current estimate, with the same ratio of 1.35. (Revised after review: 1.12 spans only ±25% and carries little information on curvature, so a second session barely tightened the result. 1.24 was the ratio until 2026-12-05; sessions stored before then keep their own ratio and values.)
  - A session that ended at an edge is shifted towards that edge (*builder's call*): the new centre is the edge value.
- **Bounds.** All values are clamped to 10–120 cm/360.
- **No current sens.** A player with no cm/360 set uses 35 cm/360. Settings always holds a default.

### The flick task

- **Trial shape.** The flicks drill's centre-and-back shape, sized for sens finding.
  - Targets appear at seeded distances spread across short, medium and long, 3–35°, in random directions within the view. Micro flicks are included because they show high-sens control problems.
  - Target angular radius varies per trial over a small set of sizes, so the index of difficulty has spread.
- **What a trial is.** A trial runs from the target's appearance to the click. A miss counts as a trial with its endpoint error. Movement time and endpoint error are taken from the replayable log.
  - A click less than 130 ms after the target appears is ignored: it is no trial and the trial keeps running (a double click, a bounce or an anticipation). The block stays deterministic and replayable.
  - **The return is a trial too** (`FINDER_RULES` 2). It runs from the click that ended the flick, at that aim, to the next click, hit or miss on the centre target, with its own distance, movement time and endpoint error. A click less than 130 ms after the flick's click is ignored in the same way. So is a later click off the centre made before the hand has left: one with the aim still on the flick's target, where it was, or less than 0.5° from where the return started. That is a slow double click, on the target or off it after a miss, or a second try at a missed target, and it is not a return. The return starts again at such a click, at its time and its aim, so the wait or the correction is in neither the return's movement time nor its distance, and the 130 ms runs from it too. (Revised after review, twice: first such a click was scored as a return with a full-distance error and a very short time; then it was ignored but the return still ran from the flick's click, which put the wait into its movement time without limit, and an unmoved click after a missed flick was still scored.) A click that has moved 0.5° or more and is off both targets is a missed return, wherever it is. `FINDER_RULES` stays 2 (ruling at review: rules 2 was never deployed or pushed, so no stored rules-2 session predates the rule; a rules-2 log from a development browser before it replays to slightly different returns wherever the rule fires). On the simulated players the rule fires in about one block in 100 for the beginner and almost never for the rest, so their results say it does no harm, not that it helps: they do not model second tries. A centre hit shows the next target; after a missed return the player clicks the centre as before, and that click is no trial. The centre target is known ahead and has one size, so a return has no reaction time: it is a second class of trial, never pooled with the flicks.
  - Long-flick directions are drawn over the arc of directions that keeps the target in view and above the floor, not clamped.
- **Simulation.** Built on the existing simulation, so every block is a deterministic, replayable run at its own degPerCount. Each block's log is saved like a run's.
  - The finder has its own rules version, `FINDER_RULES`, on every block and session, and its own endpoint measure (yaw wrapped). Sessions pool only within one version.
  - These runs do not appear in drill history or bests.
  - There are no changes to the other drills, their fixtures, or RULES_VERSION 5.
- **Tracking.** Not in this version (*builder's call*).
  - Throughput does not apply to tracking, and blending in a tracking metric would bring back the weighting problem that the throughput-only decision avoids.
  - The start screen's `game` is still shown, and tracking-heavy games get the flick result.
  - A tracking block is a later addition.

### Per-block numbers

- **Throughput.** Effective throughput with endpoint errors winsorised at 3 scaled MADs before the SD is taken, so one stray click does not set the block. A finder-owned function; the drills' throughput is unchanged.
  - A block's score is the weighted mean of two such throughputs: one over its 16 scored flicks (weight 0.7), one over their 16 returns (weight 0.3). Each class has its own effective width and its own times, as ISO 9241-9 takes throughput per condition before any mean. The weights are on the two throughputs as they come, in bits/s, and a return's is the higher of the two, since its movement time has no reaction time in it: about 1.2 to 1.4 times the flicks' on the simulated players (1.23 for the pro, 1.43 for the beginner), and 2.5 times for the scripted test player. So the returns make up about 35 to 37% of a block's score on the simulated players, and half of it for the scripted one, not 30%. The 0.3 is measured, not derived, and anyone retuning it should read it as "about a third of the score". The per-sens `throughput` on the result screen is this blend, so it sits above a drill's flicks-only throughput and is not the same measure. (Accuracy pass: on simulated players this cuts the spread of the fitted curve's coefficients by about a quarter at the same session length; equal weights cut it no further and pulled results toward the sens the player already uses. See "Accuracy pass".)
  - Within a class the effective width is pooled over the block's distances. Per-distance-band widths, distance-normalised errors and a regression measure were tried and were noisier or no better at 16 flicks.
- **Diagnostics.** These are not used in the score:
  - corrective submovements per flick: speed minima after the primary movement, a simple velocity-profile rule;
  - overshoot share: the primary movement ends past the target along the flick direction;
  - aim speed at click, in deg/s, from the moves just before the click;
  - settle time, from the end of the primary movement to the click.
- **Bad block.** A block is flagged when its throughput is more than 3 MADs below its pair's sens fit, or when more than half its flicks are misses. A flagged block is kept, but its weight is halved in the fit (*builder's call*), and the result screen shows the flag as a small mark, taken from the pooled estimate's own flags for the latest session's blocks, so the marks match the weights the fit used.

### Fit and result

- **Fit.** `score = a·x² + b·x + c + d·blockIndex`, with x = ln(cm/360), fitted by least squares on the 10 blocks.
  - With more than one session, the blocks of the newest 5 completed sessions of the current `FINDER_RULES` are pooled, with a per-session offset term in place of a single c. (Revised after review: a player's best sens moves once they adopt a new one, so old sessions stop counting.)
  - Centre x before fitting, for numerical stability.
- **Estimate and range.** 1000 bootstrap refits. Each one resamples flicks within each block (a flick and its return together), recomputes that block's score (winsorising each resample), and refits. Every refit gives a position:
  - its vertex −b/(2a), when a < 0 and the vertex lies inside the tested range;
  - otherwise "past the slow edge" or "past the fast edge", whichever end that refit's curve is higher at within the range.
  - The 10th, 50th and 90th percentiles of the positions are taken over all refits, edge refits counting as beyond their end. They decide `edge`.
  - **Range.** The 80% range is a Fieller interval for the peak: every v with (b + 2av)² ≤ z²·Var(b + 2av), z = 1.2816, using the refits' covariance of a and b around the fit on the data as played. (Revised after review: percentiles of the vertex gave ranges that were too narrow and pulled towards the session centre on shallow curves.) An end outside the tested range, or a set with no bounds (a not clearly below 0), shows as the tested bound with an open mark.
- **Result states**, checked in this order:
  - **Edge.** The 50th percentile is past an edge and the opposite tail is not past the other edge (for `slower`, the 10th is not past the fast edge; the mirror for `faster`). Shows `edge` with `slower` or `faster`, plus a `continue` that runs the shifted follow-up (not offered when the edge is already at the 10 or 120 bound). A 50th past an edge with the other tail open is `flat`: the data point both ways.
  - **Found.** The fit peaks inside the tested range, its Fieller range is bounded, inside the tested range and within ±25% of the peak, and at least 95% of refits peak inside the tested range. `34.0 cm/360` big (the fitted peak), `31.5 – 37.0` and `80%` small, with the in-game value for the player's game and its range in the same style as the existing sens display.
  - **Flat.** Otherwise. Flat means sens values across the range perform about the same. (Revised by the owner after review: most first results are flat, so flat must still give the player one value to set.) Shows `flat` and the range (open ends marked, an open end reaching past its tested bound), and:
    - when the player's current cm/360 lies in the range: `keep` with the current value big (for example `keep 34.0`), its in-game value, and `use`, which sets that same value (a confirm, kept for consistency);
    - when it lies outside: `nearest` with the nearer end of the range big (to 0.1), its in-game value, and `use`, which sets it;
    - `continue` to refine.
    The estimate's own value (the fitted peak if the fit peaks in range, else the refits' 50th percentile, else the middle of the tested range) is where `continue` centres the next session; it is not shown.
- **Recovery bar (tested, pinned).** A known peak with noise and drift gives `found` with the truth inside the range in most seeds. A curve with no peak is `found` in under 5% of seeds ("never" is not reachable with honest noise). A peak beyond an end gives `edge` towards it in most seeds. The found and coverage rates for shallower curves are pinned in the tests, so the limits stay visible: on a shallow curve `found` is rare, and a found range covers the truth less than 80% of the time.
- **Diagnostics row.** Per tested sens value, in order of cm/360: throughput, corrections per flick, overshoot %, and click speed. Numbers only, each sens value with its own small mark, and the best highlighted.
- **Actions.**
  - `use`: on `found`, sets aimver's cm/360 to the estimate; on `flat`, to the kept or nearest value. Never on `edge`. It asks nothing and is reversible in settings.
  - `again`: a refinement session, on `found`, and on an edge already at the 10 or 120 bound (where `continue` is not offered).
  - `continue`: on `flat` (refine) and on an edge that can still move (the shifted follow-up).
  - `reset`: clears every finder session and log, after any save still running.

### Storage

- **Where.** Its own IndexedDB database, `aimver-finder`, with a `sessions` store and a `logs` store. The `aimver` database is unchanged at version 2, so a tab still running older code is never locked out. (Revised after review: a version bump of `aimver` would make stale tabs silently drop runs.) Each completed session records:
  - its `FINDER_RULES` version and whether raw input was on;
  - its centre, ratio and sens values;
  - its order;
  - its per-block flick and return data (enough to refit and bootstrap);
    - a record stored under `FINDER_RULES` 1 has no return data, so the stored type has it optional; such sessions are never pooled;
    - a block of the current rules without a return for every flick is left out of the fit, never scored on its flicks alone (that would be another scale in the same fit), and its session does not count as a pooled session: one rule (`usableBlock`) decides both; the app writes no such block;
  - its result.
- **Logs.** Block logs are kept like run logs: those of the newest 5 sessions, pruned whole sessions at a time when a session is saved, from keys only.
  - A log replays only under the `FINDER_RULES` it was played under: `blockTrials` throws for any other, since the current block would replay it to other trials (under rules 1 a block ended on its last flick and had no returns).
- **When.** Nothing is written during play. Once the last block is done the result is worked out, then the session record is written first and its logs after, so closing the tab during the log writes keeps the session. A session counts on the page only once its record is stored; a failed save still shows the result.
- **Clearing.** A finder session can be cleared from the finder page with `reset` (*builder's call*).

### Copy and look

- Labels and numbers only. Lowercase, with One Dark Pro tokens.
- Readable on every map theme. The finder uses the player's display settings.

## Non-goals

- Tracking blocks.
- Per-game recommendations beyond converting the one cm/360.
- Accounts or sync. Sessions stay on the device.
- Multi-objective output.
- Bayesian optimisation machinery.
- Mid-session adaptive placement of sens values.
- Showing a "true" or "optimal" claim.

## Anti-goals

- **No sentences.** No helper text or tooltips in the UI.
- **No false precision.** No range narrower than the evidence supports, and no hidden caps.
- **No harm to existing drills.** No change to their scoring or replays, and no per-frame allocation in the run loop.
- **Short enough to finish.** A first session over about 6 minutes of play is a failure.

## Approaches

- **A. A throughput-scored, blind, mirrored block test with a log-quadratic, drift-aware fit and a bootstrap range (chosen).** The reasons are in "Decisions taken in the discussion" above.
- **B. Kinematic telemetry fed into multi-objective Bayesian optimisation.** This was the owner's starting idea. Rejected:
  - the search is one-dimensional;
  - human performance is not stationary;
  - the output must be a single number;
  - the useful part of the idea, the telemetry, is kept as diagnostics.
- **C. A weighted z-score blend of throughput, settle time, corrections and error.** Rejected:
  - it double-counts what throughput already contains;
  - z-scoring amplifies metrics that are mostly noise;
  - the weights still encode a speed and accuracy choice.

## Testing

- **Unit:**
  - session planning: spacing, mirrored order, seeds, bounds, centring and shifting;
  - per-trial extraction from logs: movement time, error, misses;
  - throughput per block;
  - diagnostics on synthetic move profiles, with known overshoot and correction counts;
  - fit recovery on synthetic data: a known peak with noise and drift is recovered within its range in most seeds, and an edge or flat curve is reported as such;
  - bootstrap determinism by seed, and that a refit draws each flick with its own return (returns that copy their flicks give the flicks-only estimate exactly; returns that copy the next flick do not);
  - a simulated player (`src/finder/player.ts`, test support) drives the real block move by move at the mouse's report rate (1000 Hz, and a 125 Hz case) through whole sessions, the stored records and the estimate; a short run per profile pins the states, the coverage of the 80% range and the bias against each profile's true best, and `FINDER_LONG=1` runs the long version;
  - storage in its own database, leaving `aimver` and its stores untouched.
- **Browser (headless, 2 workers, port 3100):**
  - a scripted session in e2e mode, with a short override for block size and warm-up, through to a found result;
  - `use` sets cm/360;
  - Esc mid-block resumes that block;
  - an edge result offers `continue`;
  - `noSentences`.
- **Screenshots:** the start screen, a block in progress, the countdown and each result state, at 1440x900 and 390x844.

## Accuracy pass

The synthetic recovery tests draw their data from the estimator's own model (a parabola in log sens), so they cannot show how the finder does on a player whose curve is something else. The accuracy pass added a player model that is not that model, measured the finder against it, and changed what the measurements supported.

- **The player.** A hand on a pad, in cm: Fitts-like submovements whose endpoint spread grows with their length, a tremor floor fixed in cm, a reach limit with lifts, corrections, reaction time, adaptation to each new sens over the first flicks, and a small bonus near the sens the player uses. A fast sens turns the floor into a large angle; a slow one runs out of pad. The best sens is not set anywhere: it comes out of a long run at each of 30 values with adaptation complete and no bonus (`TRUTHS`). Seven profiles: arm, wrist, beginner, pro, large pad, small pad, and a 125 Hz office mouse; their best is slower than what they use in four, faster in two, and about the same in one.
- **What it showed.** The true curves are plateaus with one steep side, not parabolas: within 1% of the best over a range 1.3 to 1.8 wide. One session cannot place a peak on such a curve, so most first sessions are flat or an edge, and that is the honest answer. Pooled sessions move toward the best. A result is pulled toward the sens the player uses for as long as they are better at it.
- **Adopted (`FINDER_RULES` 2).** Returns are scored, at weight 0.3 (above).
- **Tried and not adopted,** each at the same session length:
  - returns at equal weight with the flicks: the same noise as 0.3, more pull toward the sens the player uses;
  - one target set shared by a session's blocks: no measurable change in the noise of the fit;
  - per-distance-band, distance-normalised and regression effective widths: noisier or equal;
  - 2, 3, 6 or 8 unscored flicks in place of 4: fewer score more flicks but lean the result toward the sens the player uses when adaptation is slow, more waste flicks;
  - a shorter warm-up spent on more flicks: no measurable change;
  - full weight for flagged blocks: no change.
- **2026-12-05 owner: ratio 1.35.** A wider step between values (1.35 in place of 1.24); outer values sit 1.82x from the centre, which the centre-fitting keeps within 10-120 cm/360. Sessions stored at 1.24 are pooled by each block's own cm/360.

## Setup check and days (2026-12-04)

Owner: "do 2 and 3", from the builder's proposals: a setup check (raw input mark and a turn check before the first session) and asking for sessions on 3 different days. The accuracy pass backs the second: a result is pulled toward the sens the player uses, and pooled sessions move toward the best.

### Raw input

- The start screen shows `raw on` or `raw off`, from the input's own raw-support check (the same one that makes play show its raw-missing mark), in the start screen's label style. `raw off` uses the warning token.
- A result whose pooled sessions include one played without raw input shows `raw off` beside its state, in the warning token. The stored `raw` flag on each session decides it.
- Raw-off sessions still pool. Nothing is blocked.

### Turn check

- Before a player's first finder session, and again whenever their DPI, cm/360 or game in settings differs from those of the last passed check, `start` opens a turn check in place of the warm-up.
- The check is the /check page's turn check inside the finder: the arena with the yaw-0 marker and no targets, pointer locked, turned by the player's counts at their sens (the existing `TurnCheck`). The HUD shows `turned` (degrees, unwrapped) and `360` as the goal. The player turns one full turn in aimver and compares it with one full turn in their game at the same mouse distance.
- Two actions: `match` and `no match`.
  - `match` stores the passed check (DPI, cm/360, game) and goes straight on to the warm-up, holding the lock.
  - `no match` releases the lock and shows `no match` with links `sens` and `mouse` to those settings tabs. Nothing is stored.
- `skip` is offered too (*builder's call*): it goes on without storing, so the check shows again next time.
- Where the passed check is stored is the builder's call (it is not a finder session; reset clears it too).
- e2e mode can pre-pass it, so existing finder e2e flows are unchanged.

### Days

- A finder estimate counts the distinct local calendar days of its pooled sessions (the newest 5 completed sessions of the current `FINDER_RULES`).
- Until there are 3 days, the start screen and the result show `days 1 / 3` or `days 2 / 3`, and the result shows `early` beside its state (found, flat or edge), in the dim token. From 3 days on, neither shows.
- Sessions on the same day still pool and still count as sessions; only a new day moves the day count.
- Nothing about the fit, states, range or actions changes. `use` stays available on an early result.

### As built (builder's calls)

- **Where the pass is kept.** localStorage, `aimver.finder.check.v1` (dpi, cm/360, game), beside the settings: it is not a session, and `aimver-finder` keeps its version 1. `reset` clears it with the sessions. The comparison is exact on all three.
- **Every session start.** `again` and `continue` check too, not only `start`: a `use` changes cm/360, so the next session opens on the check.
- **The check's controls.** The lock is held while turning, so the actions are keys, shown at the bottom centre: `enter` match, `N` no match, `S` skip; `R` or space puts the zero back as on /check. The HUD shows `turned` and `goal` `360`. Esc pauses the check: `check` with `click to resume` (a fresh zero), `match`, `no match`, `skip` and `quit`; `match` and `skip` from there take a new lock, and the same keys work there. Chords (ctrl, cmd, alt) are left to the browser. A pass storage refuses holds for the page. The loop is /check's own (`startCheck`, now in `src/app/check/turn.ts`).
- **No match.** `no match`, the links `sens` and `mouse` (`/settings?tab=sens`, `/settings?tab=mouse`; the settings page now opens the tab a link names), and `back` to the start screen.
- **Days.** Not shown before the first session (`days 0 / 3` is left out). The start screen shows it as a stat (`days` over `1 / 3`); the result as `days 1 / 3` beside `pooled`.
- **Raw.** Before a lock the browser can only be guessed at (Chromium on Linux has the feature but refuses raw input), so every pointer lock, on any page but /check (which stores nothing), keeps its real raw result in localStorage (`aimver.input.raw.v1`). The start screen shows that, no mark before any lock, and each lock updates it.
- **Test mode.** The check counts as passed in test mode unless `tc=1`.

## Left to the builder

- exact distances and sizes;
- the submovement rule details;
- page layout within the labels-only style;
- component, file and store names;
- the e2e overrides.

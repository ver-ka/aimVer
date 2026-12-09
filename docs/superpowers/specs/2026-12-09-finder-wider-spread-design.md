# Sens finder: wider spread and a value on every result

Date: 2026-12-09. Status: built at the owner's word ("build it and push it to main") after the experiments below; this is the written record.

## Why
The owner asked for a finder that is "more accurate" and gets a player to their best sens sooner. On the simulated players (`src/finder/player.ts`) today's finder leaves most players without a useful answer for two or three sessions: a first session rarely reaches the player's best, and an edge result (`your best is slower`) offers no value to set.

## What changed
1. **`RATIO` 1.35 -> 1.65** (`src/finder/plan.ts`). A session tests 0.37x, 0.61x, 1x, 1.65x and 2.72x its centre, 7.4x end to end, so the first session usually reaches the player's best. A set of five fits whole around a centre from 27.2 to 44.1 cm/360; outside that the set moves as before (`fitCentre`). Stored sessions keep their own ratio and values and pool by each block's cm/360, as when 1.24 became 1.35. `FINDER_RULES` stays 2: the trials, the score and the fit are unchanged.
2. **A value on every result** (`estimateValue` in `src/finder/view.ts`; the result, the dashboard and home's finder card):
   - found: the estimate (unchanged).
   - flat, current cm/360 inside the range: keep (unchanged).
   - flat, current cm/360 outside the range: the estimate when the range is closed on both sides (the fit peaks inside it, so the peak is bracketed); else the nearer end (as before, always).
   - edge: the tested end the best lies past, with `try` and `use this sens` (before: no value). A player already at or past that end keeps theirs.
   - edge at 10 or 120 cm/360: read like flat (keep inside the range, else its nearer end), never the bound: at the bound the fit is being bent by the far side of the curve.
   - With no valid current cm/360 an edge still shows its tested end after `slower than` / `faster than`, with no `use`.

The headline, reason and progress lines are as they were; the value word is `try` for every offered value that is not `keep`.

## Approaches
- **A (picked): the two changes above.** Found by measuring about 40 variants on the simulated players. Most of the gain is the wider set and the edge's value.
- **B: a different curve** (a flat top with two exponential sides, a cubic), **a habit term in the fit**, **a fit weighted toward the peak**, **dropping values that scored far below the best**. Each was no better or worse than the parabola at the same session length.
- **C: a different plan**: narrower later sessions (zooming), ratios 1.5 and 1.8, values squeezed toward a bound in place of the moved set, longer or shorter blocks, 6 or 8 unscored flicks, 8 pooled sessions. No better; 1.5 and 1.8 were both worse than 1.65 for the worst player type.

## Measured (simulated players)
100 players of each of the 7 profiles, seeds not used in the search, each taking the offered value before the next session. Score given up against the player's own best cm/360, from each profile's truth curve; mean (worst profile) [players more than 2% off]:

| after session | before | now |
|---|---|---|
| none | 6.9 (31.4) [71%] | the same |
| 1 | 6.5 (31.0) [65%] | 0.8 (1.3) [8%] |
| 2 | 4.8 (25.7) [34%] | 0.4 (0.7) [1%] |
| 3 | 1.2 (3.8) [12%] | 0.3 (0.6) [1%] |
| 5 | 0.5 (0.8) [2%] | 0.3 (0.7) [2%] |

About 0.3 is the noise of the truth curves. It holds for players who start at 0.6x and 1.6x their usual cm/360 and for players who never press `use` (what the screen offers, set once). A result called found is closer too: after one session 67% of found values lie within 1% of the best (28% before), 94% after five (85%).

## Limits, stated
- Simulated players only. A simulated player who takes a new cm/360 is used to it at once; a real one needs days. Real sessions are the next evidence.
- An edge can offer a value up to 2.72x from the player's own.
- The outer blocks are far from what the player is used to, and a session is about 20 s longer.
- The likely range is narrower than before and holds the exact true best less often than its 80% says, and less often than before in later sessions (after five: the wrist profile 7% against 49%, the arm 35% against 42%, the others 60 to 77% against 78 to 89%). The estimate itself sits where it did (wrist: median 37.6 against 37.4, true best 44.8): the curves are plateaus, not parabolas, and the fit's peak sits toward the side of the plateau the player is used to. What the range does hold: it overlaps the values within 1% of the best 94 to 100% of the time, and the worst value inside it gives up a median 0.3 to 0.8% of the score (0.3 to 3.6% before), except the beginner profile's, whose range runs past the plateau on the slow side (4.3%, 3.2% before).
- The estimator's recovery tests (`estimate.test.ts`) keep their parabolas at a 1.35 step (`SYNTHETIC_RATIO`): at 1.65 a parabola in log sens reaches zero at the outer values, which no hand does. The finder at its own ratio is pinned on the simulated players (`playerSim.test.ts`).

## Non-goals
Tracking blocks, a trial mode over days, any change to the trials, the score, the fit or the stored data.

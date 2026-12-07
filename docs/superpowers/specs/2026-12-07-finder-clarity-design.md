# Sens finder clarity: design

Date: 2026-12-07. Branch: `overhaul`.

## Intent

The owner, 2026-12-07: "can you make sure the sens finder works and if it does work can you make it easier to understand because right now i dont understand what … flat sens means and the it changes the number to match what ever sens im currently using i dont know if im doing it wrong or the code is broken". Testers said the same on 2026-12-06: "what's the point of the 360 at the start, and of 'no match' and 'skip'? Get rid of them: either you have to do it, or it's gone."

**It works.** Its 226 unit tests pass, and a simulation of the seven player profiles (16 players each, five sessions in a row, 2026-12-07) behaves as designed:

- A first session ends `flat` for 70 to 90% of players, including players whose sens is far from their best, and about half of those say `keep` with the player's own number.
- By the fourth and fifth session it names a best sens for 70 to 85% of players who have one; where it does, the value is inside the as-good-as-best band for most.
- For a player already near their best, or whose aim barely depends on sens (the `pro` and `largePad` profiles), `flat` with `keep` stays the answer, and it is the true one.

So the owner's result was the normal first result. The screen says `flat`, `keep 34.0`, `80%` and `pooled 1`, which reads as "the tool copied my setting". The fault is the words.

## Goals

- A player who has never read about the finder understands, from the result screen alone: what it concluded, what to do with it, and how much more playing would sharpen it.
- A first-session `flat` reads as "not enough data yet", not as a verdict and not as a bug.
- The turn check says what to do and why, and has no `skip`.

## Non-goals

- Any change to the measurement, the fit, the states, the pooling or `FINDER_RULES`. The numbers shown are the same numbers.
- Paragraphs, tooltips or a help page. The rule stays "short labels", relaxed here to short plain phrases with no ending punctuation, which the enforced copy checks (`noSentences`, `labelCaseOk`) already allow.
- Changes to `/check` (the standalone turn check page).

## Anti-goals

- Promising what the finder cannot deliver ("your perfect sens"). The wording keeps the range and says "about".
- A phrase that claims a cause the finder did not measure.
- Any stored finder data changing shape.

## Approach

Three ways were considered. **A (picked):** replace each state word with a plain headline, a value line that says what to do, one reason phrase and a progress line, all derived from the same result the screen already has. B: keep the words and add a `?` that opens explanations; the confusing words stay the first thing read. C: a guided walkthrough before the first session; it explains before the confusion happens but not at the moment the player is looking at `flat`. A small part of B is kept for the table of scores only.

## Design

One constant: `ENOUGH_SESSIONS = 4` (`src/finder/view.ts`), the number of pooled sessions after which a `flat` result is read as "no real difference" and before which as "not enough yet". It comes from the simulation above.

Below, `n` is the number of sessions pooled into the result, and values are examples.

### The result screen (`FinderResult`)

| result | headline (`h1`) | value line | reason phrase | progress line |
|---|---|---|---|---|
| found | `best sens found` | `41.2` `cm/360`, then the in-game value | `scored best across n sessions` (`scored best in 1 session` for one) | none |
| flat, keep, n < 4 | `no clear best yet` | `keep 34.0` | `the sens values tested scored about the same so far` | `session n of about 4` |
| flat, nearest, n < 4 | `no clear best yet` | `try 38.5` | `your sens is outside the range that scored best so far` | `session n of about 4` |
| flat, keep, n ≥ 4 | `no clear difference` | `keep 34.0` | `any sens in this range scores about the same for you` | none |
| flat, nearest, n ≥ 4 | `no clear difference` | `try 38.5` | `your sens is just outside the range that scores best for you` | none |
| edge, slower | `your best is slower` | `slower than 52.0` | `the slowest sens tested scored best` | `the next session tests slower sens` |
| edge, faster | `your best is faster` | `faster than 22.0` | `the fastest sens tested scored best` | `the next session tests faster sens` |

- The word before the value changes from `nearest` to `try`; `keep` stays. The edge value drops the `>`/`<` signs for the words.
- The range's `80%` becomes the label `likely range` before the two numbers (the in-game range gets the same label once, not twice).
- A range that reaches past the tested values is worded, not signed (amended 2026-12-07 after the first build: `<18.7 – >62.0` read as a contradiction). Open at the low number only: `up to 45.9`. Open at the high number only: `25.2 and up`. Open at both: `18.7 – 62.0 and beyond`. A closed range stays `30.1 – 33.5`. The same rule for the in-game range. With no range to print, the `likely range` label is not printed either.
- `pooled n` becomes `n sessions` (`1 session`).
- With no game set, where the in-game value would be: a link `set your game for in-game sens` to the sens settings tab.
- Buttons: `use` becomes `use this sens`; `in use` stays; `new session` becomes `next session`; `back` and `reset` stay.
- The score table gets a caption `scores by sens`, the column with the highest throughput gets the words `top score` above its mark (amended 2026-12-07: the first build said `best`, which contradicted a `no clear best yet` headline on the same screen; the mark is only the highest raw score), and a button `what these mean` shows or hides four lines: `throughput` `speed and accuracy together · higher is better`; `corrections` `extra adjustments before the click · lower is better`; `overshoot` `flicks that went past the target · lower is better`; `click` `crosshair speed at the click · lower is steadier`.

### The dashboard (`FinderDashboard`)

- The `estimate` label and the state chip are replaced by the same headline as the result screen (as the label above the big number), and under the number the same progress line where there is one. The big number carries the same word (`keep`, `try`, `slower than`, `faster than`) or none (found).
- `80%` becomes `likely range`, `pooled` becomes `sessions`, `use` becomes `use this sens`, `new session` becomes `start session` when there are no sessions and `next session` otherwise.
- With no sessions yet, in place of the empty estimate: three numbered lines. `1` `a 5 minute test at 5 hidden sens values`; `2` `the sens changes between rounds on purpose`; `3` `about 4 sessions to find your best sens`.
- The history table's `result` column: `best found`, `no clear best`, `slower`, `faster`.
- With sessions in history but none that pools at the current setup, there is no result: a dash with no headline above it and no progress line (amended 2026-12-07).
- The public profile's finder row has only the state and the value: found `34.0 best found`, flat `34.0 no clear best`, edge `best beyond 51.3` (amended 2026-12-07).

### The turn check

It stays, because a wrong dpi or cm/360 in settings makes every in-game number the finder gives wrong, and it becomes required: `skip` is removed (the `S` key, the paused screen's button, the flow's skip path and its stored outcome if nothing else reads it).

- Above the `turned` and `goal` readout, one instruction line: `move the mouse 34.0 cm · you should turn once`, with the player's cm/360.
- Keys: `enter` `it matches`; `N` `it does not`.
- Paused screen: heading `turn check`; buttons `it matches`, `it does not`, `quit`.
- After "it does not": heading `fix your setup`, one line `the turn did not match so your dpi or cm/360 is off`, links `sens settings` and `mouse settings`, `back`.

### Where the words live

`src/finder/view.ts` is the text model the screens and tests share; the headline, value word, reason and progress line are produced there from the result and the session count, with unit tests for every row of the table above. The components print what the model gives.

### Amendments after the final review (2026-12-07)

These override the text above where they differ.

1. **Found, the reason phrase:** `your scores peak here across n sessions` (`your scores peak here in 1 session` for one). The value is the fitted peak, often between two tested values, so "scored best" contradicted the table's `top score` mark.
2. **A number only where one was found.** The history table shows a cm/360 for `best found` rows and a dash for the others (the stored number for a flat or edge session is only where the next session centres). The public profile's finder row reads `34.0 best found`, `no clear best`, or `best outside the tested range`, the last two with no number.
3. **A range open at both ends** reads `wider than 18.7 – 62.0` (was `18.7 – 62.0 and beyond`, which read as open only at the top).
4. **The footer is hidden while the finder's arena shows** (the check, its pause, the countdown, the blocks, the pause): its palette button was drawn over the arena and could be clicked on the paused check. It shows again on the dashboard, the result and the fix screen.
5. **The turn check says why.** Under the instruction line, a second small line: `this checks your dpi setting`.
6. **The fix screen names what the check can catch.** The player moves the distance their cm/360 says, so cm/360 cancels out and only a wrong dpi (or mouse acceleration, without raw input) can fail it. Heading `fix your setup`; line `the turn did not match so your dpi setting is off`; when raw input was not available for that check, a second line `raw input is off here so mouse acceleration can also change the turn`; one link, `mouse settings` (the tab that holds dpi); `back`. The `sens settings` link goes.
7. **Nothing pooled at this setup:** beside the dash, the line `no sessions with this setup yet`.
8. **An edge that cannot be extended** (the tested end is already at the slowest or fastest sens the finder allows) has no progress line, because the next session would not test slower or faster values.
9. `likely range` does not wrap onto two lines at 390 wide.

## Calls made (the controller's; the owner can change any)

1. Short plain phrases, lowercase, no ending punctuation, are allowed on the finder. Everywhere else the labels-only rule is unchanged.
2. "About 4" sessions as the point where `flat` stops meaning "not enough yet".
3. The turn check stays and is required; `skip` goes.
4. The exact wording in the tables above.

## How success is judged

- Unit tests for the text model; the finder's three browser specs updated and passing; type check, lint, vitest, build.
- Screenshots of the dashboard (empty, and with a first-session `flat`), each result state, and the turn check, sent to the owner.

## As built

Both tasks are built on `overhaul` (Task 1 d8ef97a, fixed in 59b6d04; Task 2 the turn check), and the final review's amendments (above, numbered 1 to 9) are built in one pass after them. Where this section and the tables above differ, this section is what the code does.

**Result screen, dashboard and the text model.** Every phrase is in `src/finder/view.ts` (`resultWords`, `rangeText`, `sessionsLabel`, `historyWord`, `HOW_IT_WORKS`, `SCORE_HELP`, `NO_POOLED_SESSIONS`), with a unit test per row and the copy rule applied to each; the components print what the model gives. A found result's reason is `your scores peak here in 1 session` or `your scores peak here across n sessions`. `resultWords` takes a fifth argument, `canExtend` (the estimate's `canContinue`, read from the stored result; an older result without it counts as extendable): an edge that cannot be extended has no progress line. A range open at both ends reads `wider than 18.7 – 62.0`; `likely range` no longer wraps at 390 wide (the label is `nowrap` and the pair may wrap as a whole).

**A number only where one was found.** The dashboard history's value column shows a cm/360 for `best found` rows and a dash for the rest (`rowValue`). The public profile's finder row reads `34.0 best found`, `no clear best` or `best outside the tested range`. `historyWord`'s `best out of range` fallback is kept: the dashboard's history still passes a possibly-null edge side by type, and the fallback is unreachable because an edge result always has a side.

**Nothing pooled at this setup.** With sessions in the history but none pooled at the settings' setup, the dashboard shows the dash and, beside it, `no sessions with this setup yet`. Pooling keys on the active mouse's dpi and the game (`poolKeyOf` and `samePool` in `src/finder/setup.ts`), plus the current `FINDER_RULES` and a complete session (`pooledSessions` in `src/finder/flow.ts`), so "setup" is the history's own word for `game · dpi`. A session at the same setup that was never completed would also leave the dash and read this line.

**The turn check.** `TurnHud` prints `move the mouse 34.0 cm · you should turn once`, and under it `this checks your dpi setting` (`TURN_WHY`, smaller, the same `--hud-*` ink), above the `turned` and `goal` readout; the keys line is `enter it matches` and `N it does not`. The paused screen's heading is `turn check` with `it matches`, `it does not`, `quit`. `skip` is gone end to end, as built in Task 2; a pass is saved on every way into the warm-up. No skip outcome was ever stored, so the stored check record is unchanged. `/check` and `CHECK_HUD` are unchanged.

**The fix screen.** Heading `fix your setup`; line `the turn did not match so your dpi setting is off`; when the check that was just answered ran without raw input (the `raw` flag the check's lock reported), a second line `raw input is off here so mouse acceleration can also change the turn`; one link, `mouse settings`, focused on arrival; `back`. The `sens settings` link is gone. Reason: the player moves their own cm/360, so the cm/360 cancels out of the turn and only a wrong dpi, or mouse acceleration when there is no raw input, can make it miss.

**The footer.** The site footer still shows on `/finder` by route (`footerShown`, unchanged). While the finder's arena shows (the check, its pause, the countdown, the blocks, the pause), an effect in `FinderClient` sets `data-finder-arena` on the document root and removes it on cleanup, and one rule in `ui.css` hides `footer.foot` under it. The stage's z-index is unchanged. The footer shows again on the dashboard, the result and the fix screen.

**Tests.** Unit: every phrase of the text model, the history values, the profile row, `canExtend` in `resultWords`, the result view and the dashboard, the turn check phrases, the copy rule on each. Browser: `e2e/finder.spec.ts` (found reason, the open range's words, the footer hidden during a block and back after quitting, `likely range` on one line at 390), `e2e/finder-setup.spec.ts` (the why line in the check's ink and under the instruction, the footer hidden in the check and the paused check, the fix screen with one focused link, the raw-off line run with `raw=0`, `no sessions with this setup yet` and the dash in the history). Screenshots for the owner are in `.superpowers/look/finder-clarity/` (git-ignored), made by `e2e/finder-screens.spec.ts`.

**Decision.** A player without raw input and with mouse acceleration on is told, on the fix screen, that acceleration can change the turn, and is sent to the mouse settings. There is no bypass: the check stays required and `skip` does not come back.

**Known gaps.** (1) The no-game link `set your game for in-game sens` also shows when a game is set but the dpi is invalid. (2) Browser tests cover a first-session flat result, found and the slower edge only; the faster edge, the edge that cannot be extended, `try` and later-session flat wording are covered by unit tests alone. (3) The session count restarts after a dpi or game change (it counts pooled sessions at the current setup) while the history's numbers keep counting, and no reason is shown for the restart beyond `no sessions with this setup yet` when none pool. (4) `what these mean` does not explain the bar heights or the yellow flag dots in the score table. (5) The profile's `best outside the tested range` does not say on which side.

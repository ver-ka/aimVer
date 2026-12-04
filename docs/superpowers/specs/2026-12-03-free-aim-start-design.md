# aimver — free aim before the run starts

Date: 2026-12-03
Status: owner: "make it so like the game starts when you click or gives it a countdown but you can move freely instead of click and you inta start". Calls below are the builder's, stated to the owner ("first shot" default, countdown option, every drill and playlist step).

## Intent

Today the click on the start overlay locks the mouse and starts the clock at once, so a run begins with the aim wherever it was and the first part of the run is spent finding the targets. Players want to look around first and start on their own terms, as aim trainers usually allow (start on first shot, or a countdown).

## Goals

- New setting `start`: `first shot` (default) | `countdown`. Stored in settings with repair like the others (missing or invalid → `first shot`). Shown as a row in settings (builder picks the tab; the mouse tab fits since it is about input), labels only.
- After the overlay click locks the mouse, the drill's targets are shown and the player aims freely (mouse moves turn the view at the player's sens) while the run clock does not run.
  - `first shot`: the first left click starts the clock at run time 0 and is itself a shot (so a player can open by hitting a target). For tracking (no clicking score), the first click only starts it.
  - `countdown`: a 3, 2, 1 shown large in the centre (One Dark tokens, readable on every map theme), about 1 s each; the clock starts when it reaches 0. Clicks during the countdown do nothing.
- Every drill and every step of a playlist starts this way. R / Tab restart returns to the free-aim state (the mouse stays locked); Esc and losing the lock behave as they do today for a run that has not started (back to the overlay, nothing saved).
- While waiting: the HUD shows its starting values; a small centred label `shoot` (first shot) or the countdown number marks the state. No sentences.
- Replay and analysis stay exact: free-aim moves are applied and logged at run time 0 (time is frozen until the start), so `replay(log)` and `analyzeRun(log)` reproduce the run with its starting aim. No change to the log format, scoring or rules of any drill; `RULES_VERSION` stays 5. Existing stored logs replay unchanged.
- Kill-time statistics (mean kill time, consistency) leave out the first kill's gap when that kill happened at run time 0 (an opening shot, a 0 ms gap); scores and replay are unchanged.
- Input latency and the render loop stay as they are: drawing continues while waiting; no per-frame allocation.

## Non-goals

Configurable countdown length, a start-on-first-hit mode (a miss starts it too), changes to how a run ends.

## Approaches

- **A. A waiting phase in the session with time frozen at 0 (chosen).** The session feeds moves to the run at t = 0 until the start event; the log naturally records them at 0. Smallest change; replay needs nothing new.
- B. Record a starting aim in the log/config. Rejected: changes the stored log format for the same result.
- C. A separate warm-up scene before the run. Rejected: the player would see different targets than the run's.

## Left to the builder

Where the setting row goes, the countdown's look and exact timing, the waiting label's look, test names.

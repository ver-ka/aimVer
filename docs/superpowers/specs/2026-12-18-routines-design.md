# Routines

Status: design, not yet approved. Research behind it: `~/Desktop/aimVer/research/routines/` (start with `00-synthesis.md`).

## Why

Testers said the built-in playlists (warm-up, precision, reflex) aren't really "custom", because they can't be edited or deleted. They asked for routines in their own category on home, marked as ours, and built on established training ideas.

The owner asked for research into the best routine for improving aim. Then the owner picked option C: fixed routines, levels, and a suggested routine of the day.

What the research settled (graded in the synthesis):

- **Shape:** short daily practice of 5–10 min.
- **Warm-up:** start with an unscored warm-up.
- **Skills:** train tracking, clicking and switching as separate skills, smooth before fast.
- **Order and length:** two short rounds instead of one long block, with steps of about 45 s.
- **Difficulty:** train at about 80–85% accuracy and raise difficulty in small steps.
- **Feedback:** each step against last time, with speed and accuracy apart.
- **Claims:** modest. No study shows aim-trainer practice improves in-game results.

## Goals

1. **Home section.** Home gets a **routines** section with five routines made by us, each labelled `aimVer`.
2. **Levels.** Each routine except `pre-game` comes in **3 levels**. The player picks the level. The app *suggests* moving up or down and never changes it on its own.
3. **Suggestion.** One routine on home is marked **suggested**, with a short reason.
4. **Comparison.** Every step of a routine shows **its score and accuracy against the last run of the same routine and level**: on the between-step pause and on the result screen.
5. **Warm-up.** A routine can open with a **warm-up step** that plays normally but counts toward nothing.
6. **Pause.** **Losing pointer lock pauses the routine instead of throwing it away.** Completed steps are kept, and clicking resumes by replaying the interrupted step. This applies to custom playlists too, since they share the runner.

## Non-goals

- Editing routines. They can be **copied** into custom and edited there.
- Routine leaderboards and ranked routines, since playlists stay unranked.
- Streaks, rest-day nudges, notifications and per-step coaching cues.
- New drill types (reaction-time, vertically moving click targets) and `sizeMul`/`mirror` inside steps.
- Saving a routine that was quit midway. Quitting still discards it, as today.
- A server or database change. Routines are built-in presets, and their results sync as playlists already do.

## Anti-goals

- **Silent difficulty changes.** Difficulty never changes behind the player's back, because scores must stay comparable within a level.
- **No rank promises.** No copy claims routines raise your rank or in-game aim.
- **Nothing existing breaks.** Existing custom presets, share codes, playlist history and bests keep working and keep their names.
- **No pressure.** No streak pressure or guilt copy.

## The routines

Names are ours, in lowercase. `daily` is already the daily challenge, so the everyday all-skills routine is called **core**.

| id | name | steps (level 2 shown; levels scale it) | ~length |
|---|---|---|---|
| `core` | core | warm-up gridshot (large, slow) 60 s · tracking 45 · flicks 45 · switchtrack 45 · tracking (smaller, faster) 45 · precision 45 · switchflick 45 | ~6½ min |
| `tracking` | tracking | warm-up tracking (large, slow) 45 · tracking slow/large 45 · switchtrack 45 · tracking medium 45 · switchtrack (more targets) 45 · tracking fast/small 45 | ~5 min |
| `clicking` | clicking | warm-up gridshot (large) 45 · gridshot 45 · flicks 45 · precision 45 · flicks (small) 45 · precision (moving) 45 | ~5 min |
| `switching` | switching | warm-up switchflick (slow) 45 · switchflick 45 · switchtrack 45 · switchflick (faster) 45 · switchtrack (more targets) 45 | ~4 min |
| `pre-game` | pre-game | gridshot (large) 30 · tracking 30 · flicks 30 · switchflick 30 | 2 min, one level, no warm-up |

**Structure rules** the exact numbers must keep:

- Smooth before fast inside each round.
- The second round varies size and speed from the first.
- Every step is 30–60 s and every total is ≤ 10 min (`PRESET_MAX_MS`).
- All params lie within `PARAM_BOUNDS`/`MODIFIER_BOUNDS` and survive `repairStep` unchanged.
- No step uses clusters, because its 120 s cap eats the budget.

**Levels:**

- Level 1 is easier than the drill defaults, level 2 is about the defaults, and level 3 is harder.
- Each level up shrinks target radii by about 15–20% and raises target speeds by about 15–20%. Level 3 also gives switchtrack a higher `killMs` (about +20%).
- Every number is within bounds. A test pins that radii never grow and speeds never fall from level to level.
- **Builder's call:** the exact params, within these rules.

## How it works

### Data

- **Steps** carry an optional `warmup: true` flag.
  - `repairStep` keeps it, and share codes and `presetHash` include it.
  - The custom editor shows no control for it in v1. A copied routine keeps its warm-up flag.
  - **Builder's call:** whether sharing a code with the flag to an older client matters; most likely the older client drops the flag.
- **Each routine level is one built-in `Preset`**, with id `routine-<id>-<level>` (`routine-core-1` … `routine-pre-game`). The playlist runner, saving, sync, history and bests therefore work per level with no new storage.
- **A `ROUTINES` table** describes each routine: id, name, skill (`all`/`tracking`/`clicking`/`switching`), and its level presets. It lives beside the built-ins in `src/preset/`.
- **Retired built-ins.** The three old built-ins (`builtin-warmup`, `builtin-precision`, `builtin-reflex`) leave every list. Their definitions stay resolvable so past results keep their names in history.

### The warm-up step

- It plays like any step. The HUD and the between-step pause call it `warm-up`.
- It is saved with the playlist result as a step marked warm-up. That lets the result screen show it and keeps step indexes aligned with the preset.
- It is excluded from:
  - the routine total (`playlistTotal`);
  - the best total;
  - "vs last time";
  - level and suggestion maths;
  - the "skill played this week" count.

### The current level

- The level a routine opens at is the level of its **most recent saved run**, or level 1 if it has never been played. It needs no new storage and follows the player across devices through playlist sync.
- The card shows the levels as a 3-way switch (`1 2 3`). Picking one sets the level for the next run on this device (local memory), until a newer run exists.
- **Builder's call:** the exact precedence between the local pick and the latest run. The rule a player sees: "it opens where I left it".

### Level suggestion
The drills measure accuracy on different scales (hits/shots for clicking is often 90%+, tracking's on-target % averages ~50%, switchtrack's held-on accuracy is a third scale), so each drill has its own pair of thresholds, as named constants (my call, starting values to tune after real runs):

| measure | drills | up at ≥ | down below |
|---|---|---|---|
| hits/shots | gridshot, flicks, precision, switchflick | 85% | 70% |
| on-target % | tracking | 65% | 40% |
| held-on accuracy | switchtrack | 80% | 60% |

A saved run is **strong** when every scored (non-warm-up) step meets its drill's up threshold, and **weak** when half or more of its scored steps are below their down threshold. The **last 3 saved runs at the current level** all strong → suggest `level N+1`; all weak → suggest `level N-1` (only when that level exists). The suggestion shows on the routine's card and its result screen as one line with a button that switches level (`ready for level 3`, `try level 1`); nothing changes until the player presses it.

### Suggested routine

There is one per home view, using the same day boundary the daily challenge uses (Eastern).

1. If `core` has no saved run today, suggest `core`, with the reason `not done today`.
2. Otherwise, take the focus routine (`tracking`, `clicking` or `switching`) whose skill has the **least played time this week**: the Eastern calendar week starting Monday, as `home/week.ts` and the week strip already define it. That time counts every saved run of that skill's drills (plain runs, playlist steps, dailies, rooms), excluding warm-ups.
   - If several are tied at zero, use the order tracking, clicking, switching.
   - The reason is `least played this week`.
3. If that focus routine also has a run today, show no suggestion. Every routine played today gets a quiet `done today` mark.

**Why "least played" and not "lowest rated".** Ratings are not comparable across skills yet: the switching constants are untuned. Least-played balances the three skills, which is what the research supports. Swap in a rating-based rule once ratings are tuned.

Drill-to-skill mapping:

- **clicking:** gridshot, flicks, precision, clusters.
- **tracking:** tracking.
- **switching:** switchtrack, switchflick.

### Home

A **routines** section sits above the skill groups, after the daily challenge. It has one card per routine, in this order: core, tracking, clicking, switching, pre-game.

Each card shows:
- the name and an `aimVer` label;
- the minutes;
- the level switch;
- the last total and how long ago, for example `72 · 2 days ago`;
- a `suggested` mark with its reason, or `done today`;
- the level suggestion line, when there is one.

Pressing the card starts that routine at that level.

**Builder's call:** whether the card stays compact by showing the step list only on hover or focus.

### /history
History gets a **routines** tab beside the existing tabs (my call, since routines under `custom` is the tester complaint). It groups results per routine and level, labelled `core · level 2`. The `custom` tab keeps only the player's own presets and the retired built-ins. History totals (`Recent.tsx`, `totalOf`) exclude warm-up steps, like the result screen.

### /custom

- `/custom` lists only the player's own presets.
- The old built-ins are gone from it.
- A routine can be **copied to custom** from its card menu or its result screen. Copying makes a normal editable preset named `<routine> <level>`, which counts toward the 50-preset cap.
- The home `custom` card counts only the player's presets.

### Runner: pause instead of abort
- **Losing pointer lock mid-step** (Esc, alt-tab, blur) discards *that step's* partial run and shows a paused overlay: `paused · step 4 of 7 · click to resume`, with `quit`.
- **Settings are frozen while paused** (my call): the paused overlay has no settings panel, so sensitivity, mouse, FOV and start mode cannot change mid-routine. The step configs computed at start are reused, and the saved record keeps its one cm360, dpi, mouse and start mode. Settings open again once the routine ends or is quit.
- **Esc on the paused overlay** quits; quitting discards the whole run, as today.
- **Raw input on re-lock** (my call): the record's `raw` is true only if every step ran with raw input. Re-locking may return a different value, and the stricter value is the honest one.
- **Resuming** replays the interrupted step from its start, with the same step seed. Completed steps keep their results.
- **R/Tab** still restarts the whole playlist.
- This applies to every playlist, routines and custom alike.

### Between steps and result

- **The between-step pause** (3 s, or the step's countdown) shows the finished step's score and accuracy beside last time's, plus `next <drill>`. Example: `flicks 4.21 · 91% · last 3.98 · 88%`. When there is no last time, it shows the result alone.
- **The result screen**:
  - The step table gains a `last` column. It shows, per step, the previous run of the same preset's score and accuracy, with the change coloured up or down. Warm-up rows are dimmed and marked `warm-up`, with no rating and no change.
  - The total excludes warm-ups.
  - It shows the level suggestion line and a `copy to custom` action.

## Copy

- Labels and numbers only, all lowercase, brand `aimVer`.
- New strings: `routines`, `aimVer`, `level`, `suggested`, `not done today`, `least played this week`, `done today`, `ready for level N`, `try level N`, `warm-up`, `last`, `paused`, `click to resume`, `copy to custom`.
- Routine names: `core`, `tracking`, `clicking`, `switching`, `pre-game`.

## Testing

**Unit tests:**
- routine definitions (bounds, totals, monotonic levels, warm-up placement, `repairStep` is identity on them);
- the current-level rule;
- the level-suggestion rule;
- the suggested-routine rule, including the Eastern day boundary and ties;
- warm-up exclusion from the total, from best and from "vs last time";
- warm-up flag round-trips through code and hash;
- runner pause and resume (step discarded, earlier steps kept, same seed).

**End-to-end:**
- home routines section;
- level switch;
- a full routine run with a warm-up;
- lock loss mid-routine, then resume;
- result `last` column on a second run;
- copy to custom;
- `/custom` no longer lists the retired built-ins;
- 390 px and 1440 px layouts.

## Left to the builder

- Exact level params, within the rules above.
- Card layout details.
- The precedence between a local level pick and the latest run.
- Where `ROUTINES` lives.
- Whether the play URL stays `/play/custom/<preset id>` or gets an alias.

# aimVer — switching (switch tracking and switch flicking)

Date: 2026-12-17
Status: draft for the owner's approval. The owner asked for "a new skill switch tracking and like switch flicking", "like kovaak and voltaic", then: "it should be multiple targets on screen going in straight lines left and right make them hold like in kovaaks". Everything not quoted here is the builder's call, marked as such.

## Intent

Aim trainers in the Kovaak's / Voltaic tradition sort aim into three skills: clicking, tracking and switching. aimVer has clicking (gridshot, flicks, precision, clusters) and tracking (tracking), but nothing that trains switching: moving between several live targets and killing each in turn. This adds switching as a third skill with two drills:

- **switch tracking** (`switchtrack`): several targets strafe left and right; you hold the mouse button on one until its health runs out, then move to the next. This is Kovaak's target switching (owner: "make them hold like in kovaaks").
- **switch flicking** (`switchflick`): the same strafing targets, one click kills each; the work is the flick from one moving target to the next.

aimVer keeps its own names and look; no scenario names, art or branding from Kovaak's or Voltaic.

## Goals

### Shared target motion (both drills)

- `count` targets live at once (default 3). Owner: "multiple targets on screen".
- Each target moves in a straight horizontal line at a constant angular speed, left and right (owner: "going in straight lines left and right"): along yaw, reversing at the edges of its range. No spontaneous direction changes, no vertical motion.
- Each target's speed is drawn per spawn, seeded, in `[minSpeedDegPerSec, maxSpeedDegPerSec]`, so live targets move at different speeds (builder's call: default 10..26 deg/s). Its starting direction is seeded.
- All targets are at one height, eye level (pitch 0), on the same line and at the same distance (owner: "no up or down just left or right"). The aim never has to move up or down.
- Targets never overlap: when two meet on the line they bounce off each other at the moment their edges touch: they exchange velocities (an equal-mass bounce), so two meeting head-on both reverse, like at the range's edges, and a faster one catching a slower one passes it its speed instead of driving it backwards. So the aim is never on two targets at once.
- Range: yaw within `+-rangeYawDeg` (default 22). Every target stays wholly inside the reference view.
- When a target dies a new one spawns at once, at a seeded yaw on the line, clear of the live ones (not touching any), at least `minSpawnDeg` (default 10, builder's call) from the aim at that moment, so each kill is followed by a real move. Placement takes a bounded number of seeded attempts and then a deterministic fallback; never an unbounded loop.
- Deterministic by seed: the same config and input log give the same run, as every drill does today. No allocation per tick or per frame after setup.

### switch tracking

- Damage uses tracking's hit test (the aim ray hits the target's sphere). Targets never overlap; if two were ever hit at once, only the first in list order takes damage.
- Each target has health equal to `killMs` of damage (default 500 ms, builder's call). A target takes `TICK_MS` of damage on every tick where the mouse button is held **and** the aim is on it. Nothing else damages it; health does not come back.
- No penalty for holding off target beyond the accuracy figure below.
- Score: kills (whole number), higher is better. Result and HUD also show accuracy: ticks held on a target ÷ ticks held (0 when never held), and the HUD shows kills and accuracy live.
- Tracking ticks (the existing sound) play while damaging a target, as tracking's do while on target; a kill plays the hit sound.
- `liveOnTarget` is true while a target is taking damage; it drives the tracking-tick sound. No hit map and no miss marks (as tracking).
- Each target shows its remaining health visibly on itself, with no text (builder's call how: for example the target's fill drains, consistent with the active theme).

### switch flicking

- One click on a target kills it. A click that hits nothing is a miss.
- Score: gridshot's rules exactly: +100 a hit, -50 a miss, floored at 0. Result shows hits, misses, accuracy, like gridshot.
- Hit map and miss marks work as they do for the other clicking drills.

### Holding (input)

- The recorded input log gains a button-release event, `EV_UP` (kind 5). The game logs a release when the button comes up, and also when holding can no longer be observed: pointer lock lost, the window blurs, the run pauses. A run never stays "held" because a release was missed.
- The `Run` replays releases (`up(t)`), and the drill sees the held state on each tick. Only `switchtrack` uses it; every other drill ignores releases.
- Wire format (builder's call): AVL2 is tied to an arcade cfg in `src/account/wire.ts` and refuses kinds above 4, so `switchtrack` logs get a third format, `AVL3`: AVL2's layout (3-bit kind), no arcade cfg, kinds 0, 1 and 5 only. Only `switchtrack` writes it, and it is refused for any other drill. Plain logs of every other drill stay AVL1, byte for byte. The verifier (`src/account/verify.ts`, run by the app's server, this repo) accepts and replays `AVL3`.
- Held state is sampled on each tick from the replayed events (`TICK_MS` = 2 ms). A press and release inside one tick does no damage; that is accepted.
- `DrillLogic` gains an optional `onUp(t)`; `switchtrack` sets held in `onDown` (which returns false and counts no shot) and clears it in `onUp`. Every other drill has no `onUp`, and `Run.up` is a no-op for them.
- The session logs a release at the moment of a pause, window blur, hidden tab or pointer-lock loss while held. A run that ends while held needs no release (nothing is damaged after the end).
- `switchflick` logs no releases; neither does any other drill.

### Around the app

- `DRILL_IDS` grows to seven (builder's call); a frozen `CLASSIC_DRILLS` of the original five serves the daily, arcade and rooms (Non-goals). Tests that enumerate `DRILL_IDS` are updated to the seven.
- Both drills everywhere the current drills appear: home, play, results, history, profile bests and graph, custom drills, playlists, and funbox.
- Home groups the drill cards under three lowercase labels: `clicking` (gridshot, flicks, precision, clusters), `tracking` (tracking), `switching` (switch tracking, switch flicking). Each new card has a still and a hover clip like the others, made with the existing dev tools (`src/app/dev/still`, `src/app/dev/clip`); producing them is in scope.
- Names in the interface: `switch tracking`, `switch flicking`. Labels and numbers only, lowercase.
- Lengths: 15, 30 and 60 s like the other timed drills, with leaderboards for all six (boards 14..19, after clusters).
- Playlists: each new drill rates a step on the 0..100 scale the others use (builder's call: a reference score for 100, set from playtesting so a strong run is in the 80s, as the other drills' ratings were set).
- Custom drills can change `count` (1..6), radius, distance, the speed range, `rangeYawDeg` and, for switch tracking, `killMs`, bounded like the other drills (builder's call on the bounds; every allowed combination must still fit `count` targets on the line with room for each to move and for a spawn clear of the others).
- Variants (tiny, mirrored) apply as they do to tracking. Modifiers (lifetime, shrink, move, sudden death) do not apply to either drill; funbox offers the drills with the twists tracking takes.

### Database (one live update)

- A migration after 000026 lets `runs.drill` accept `switchtrack` and `switchflick`, and adds the six boards to `public.boards()` in the order of `BOARDS` in `src/account/boards.ts`. Every other SQL list of drills is checked and either extended or deliberately left (badges below).
- Plausibility bounds (`src/account/plausibility.ts`) for the new drills derive from the run's params (builder's call): switch tracking kills at most `floor(durationMs / killMs)`; switch flicking hits bounded as gridshot's are.
- Applied live the same way as 000026: migration first, then the push; the owner says go first.

## Non-goals

- The daily: it stays on the original five drills. `src/daily/def.ts` shuffles `DRILL_IDS` in 5-day blocks, so it gets its own frozen list of the five; a test proves dailies from #1 to well past today are unchanged.
- Rooms and arcade: neither new drill appears in rooms (plain or arcade) in this version. `ARCADE_DRILLS.score` and the room settings picker read `DRILL_IDS` today; they get `CLASSIC_DRILLS`.
- New badges (`first-<drill>` exists for the five); a "skill" score or Voltaic-style rank; sounds or visuals beyond the health display; hold-to-fire on any existing drill.

## Anti-goals

- Any change to the five existing drills, their scoring, logs, replays or pinned fixtures. `RULES_VERSION` stays 5 (new drills have no older runs).
- Any change to past or future dailies.
- A run whose held state can stick on after the button is up.
- Per-frame allocation in the run loop.
- Sentences or helper text in the interface.

## Approaches

- **A. Two new drills in the simulation (chosen, owner said yes).** Each is a `DrillLogic` registered in `src/sim/run.ts` like clusters was; replay, verification, results, history, boards and playlists work with additions. Cost: about as wide as clusters (around 60 files) plus the release event and one migration.
- B. Variants of tracking and gridshot. Rejected: their scores would share boards and bests with the originals.
- C. New drills without the database update. Rejected: runs could not be saved to accounts or boards.

## Left to the builder

Exact defaults where marked as the builder's call, the spawn-placement algorithm within the rules above, the health display, HUD layout, editor bounds, the rating reference scores, test names, and whether the drill ids are `switchtrack` / `switchflick` exactly (they must be lowercase, stable, and match in TypeScript and SQL).

## Review focus

- A release that never arrives (blur, pointer-lock loss, pause, tab hidden, the run ending while held): the run must not keep damaging.
- Two targets overlapping after a respawn or a bounce (several meeting at once, a spawn next to a moving target), or a target leaving the view, at the bounds of the custom editor.
- The daily, arcade and rooms not picking up the new drills through `DRILL_IDS`.
- The other drills' logs staying AVL1 and byte-identical; old logs still verifying.
- The migration's drill and board lists matching TypeScript exactly, and applied before the push.

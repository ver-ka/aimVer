# aimVer — switching rework (lanes for switch tracking, flick-and-hold for switch flicking)

Date: 2026-12-19
Status: draft for the owner's approval. This reworks the two switching drills that went live on 2026-12-18 (spec `2026-12-17-switching-design.md`, main 03fd8bf). Quotes are the owner's words. Everything not quoted is the builder's call and is marked as such.

## Intent

The owner played the switching drills and wants two changes:

- **Switch tracking needs some vertical work.** Owner: "there's no like verticality. Like I like the side to side movement, but I also want verticality. So like stagnate the like circles." All three targets slide on one line at eye level, so the aim never moves up or down. The fix is to stagger them: each target gets its own height lane and still slides only side to side. The owner picked this ("go with a") over targets that also bob up and down.
- **Switch flicking should be spread out and flick-and-hold.** Owner: "it should be spread out like grid shot, or like spread out more, but instead of flicking and then shooting, you should be flick and hold."
  - The owner chose still targets spread wide ("still targets spread wide") over drifting ones.
  - The owner chose holding the mouse button for the whole drill, like switch tracking, so a target dies once the crosshair has rested on it long enough ("b"). They did not choose a press per target.
  - The skill this trains is snapping onto a target and stopping dead on it.

The aim is practice closer to real fights, where enemies are at different heights and you must snap up or down as well as across (builder's reading; the owner didn't contradict it).

The owner chose to change the two drills **in place** over adding new drills or making these options. The names, menu spots, routines and boards stay the same; only the rules change.

## Goals

### Switch tracking: lanes

- **Lanes.** Each target is in one of `lanes` height lanes (default 3). The lanes are evenly spaced around eye level, `laneGapDeg` apart in pitch (default 6, builder's call, tuned by playing). With 3 lanes they sit at -6°, 0° and +6°.
- **Motion.** A target moves only along yaw within its lane, at a constant seeded speed, reversing at the range edges, exactly as today. There is no vertical motion.
- **Bounces.** Only targets in the same lane bounce off each other. Targets in different lanes pass freely, because they can never touch: the gap must be at least one target diameter plus a margin, which the editor bounds enforce.
- **Respawns.** A replacement spawns in a seeded lane **other than** the lane of the target it replaces. That way every switch after a kill needs a vertical move. With 1 lane it uses that lane (builder's call). It keeps today's other spawn rules:
  - It does not touch any live target in its lane.
  - It is at least `minSpawnDeg` from the aim. Measure this as an angle in 2D now (builder's call).
  - It uses a bounded number of seeded tries, then a deterministic fallback.
  - It is not affected by the lanes of the other live targets. Two targets may share a lane, and then they bounce.
- **Start.** The starting targets go into distinct lanes while there are enough lanes (builder's call), then fill seeded.
- **Unchanged:** hold to damage, `killMs` 500, kills as the score, accuracy as ticks held on a target ÷ ticks held, the health drain on the target, the sounds and AVL3 logs.
- Every target stays wholly inside the reference view at every allowed setting.

### Switch flicking: still targets, flick and hold

- **Targets.** `count` targets are up at once (default 3). They are **still**, placed at seeded points in an area `spreadYawDeg` wide by `spreadPitchDeg` tall, centred on eye level; the area is where target centres may go, and every target stays wholly in view. Defaults are about 40° × 15° (builder's call, tuned by playing; wider than gridshot's ~12° grid as the owner asked).
- **Input.** The button is held for the drill, as in switch tracking: `onDown` holds, `onUp` releases, and holding is no shot.
- **Kill.** A target dies after `holdMs` of continuous held time with the aim on it (default 200 ms, builder's call). Its fill shows the progress the same way switch tracking shows health.
  - Leaving the target, or releasing the button, resets that target's progress to zero. This differs from switch tracking, where damage stays (builder's call, proposed to the owner and not objected to).
  - A press and release inside one tick does nothing, as in switch tracking.
- **Respawns.** On a kill a new target appears at once at a seeded point in the area. It is clear of the live targets by at least a spawn gap, and at least `minSpawnDeg` from the aim (2D). It uses bounded tries, then a deterministic fallback.
- **Score:** kills. Result and HUD show kills and accuracy, where accuracy is held ticks with the aim on a target ÷ held ticks (0 when never held). This is the same shape as switch tracking.
- **Logs.** Switch flicking logs releases, so its logs become AVL3, which today is accepted only for switch tracking. AVL3 is extended to both switching drills; every other drill's logs stay byte-identical.
- **Feedback.**
  - No hit map and no miss marks, as switch tracking, since there are no shots.
  - Tracking ticks play while a target fills, and the hit sound plays on a kill, as switch tracking.
  - `liveOnTarget` is true while a target fills.

### Old switching runs ("change in place")

- Runs and bests of either switching drill played under the old rules count as **older rules**:
  - They stay in history, shown dim like other older-rules runs.
  - They are never a best.
  - They never compare with new runs.
  - They are not ranked on the boards.
- This must not touch any other drill. `RULES_VERSION` stays 5, so other drills' history, bests, preset hashes, custom playlists, room codes and dailies are unchanged.
  - The mechanism is the builder's call. A suggestion: a per-drill rules number for the switching drills, carried in the run summary and the preset hash only when a switching drill is involved, so hashes of presets without switching stay identical.
  - Hard requirement: a test proves that a preset with no switching step hashes the same before and after.
- **Server.** The verifier (`src/account/verify.ts`) accepts only new-rules switching runs. A client still on the old bundle gets its old-rules switching run refused cleanly, the same way an outdated `rules` is refused today: the verifier checks the switching rule number before it replays (builder's call).
- **Boards: one live database update.** Old switching runs must leave the six switching boards (14..19), because old switch flicking scores are points in the thousands and new ones are kills in the dozens. Hide rather than delete (builder's call, reversible): for example, the board query ignores switching runs whose summary lacks the new rule number, or a migration marks them. This is applied live only after the owner says go, migration first and then the push, as before.
- **Plausibility.** Switch flicking kills are at most `floor(durationMs / holdMs)`, with no other kill bound; switch flicking now has no click-timing bounds. Switch tracking is unchanged.

### Around the app

- **Rating** (`src/preset/rating.ts`): switch flicking rates by kills a second, like switch tracking, with a new half rate set from playtesting so a strong run lands in the 80s. Switch tracking's half rate is re-checked after lanes and kept or retuned. Bump `RATING_VERSION` only if the rating code requires it for a changed scale (builder's call).
- **Routines.** The switching routine keeps its steps and lengths. Its level thresholds are expressed as ratings, so they hold if the ratings are retuned well. Check that playing the switching routine at a good level still reaches the next level.
  - History naming: routine results from before the rework will have a different preset hash. The routines-page history suffix (` · <n> s`) must not mislabel them with the same length as today. Show them as older rules instead (builder's call, with a test).
- **Custom drills editor.**
  - Switch tracking gains `lanes` (1..4) and `laneGapDeg`. Bounds keep every lane wholly in view and the lanes from touching (builder's call).
  - Switch flicking loses the speed range and `rangeYawDeg`, and gains `spreadYawDeg`, `spreadPitchDeg` and `holdMs` (100..1000 ms, builder's call). Every allowed combination must fit `count` targets with spawn room clear of the others.
  - Saved custom presets with old switching params are repaired to the new ones on load, as `src/preset/repair.ts` does today for stale params. They count as older rules for results.
- **Funbox:** the twists switching takes today stay (variant-only: tiny and mirrored).
- **Daily, rooms and arcade:** no change. They still use the classic five drills.
- **Home stills and hover clips** for both cards are remade with the existing dev tools (`src/app/dev/still`, `src/app/dev/clip`), because the old ones show a flat line.
- **Copy:** no new strings beyond labels and numbers. Keep the names `switch tracking` and `switch flicking`, lowercase.

## Non-goals

- Targets that move vertically, drifting flick targets, or a press per flick target. The owner chose otherwise.
- New drills, or keeping the old flat versions playable.
- Any change to the classic five drills, `RULES_VERSION`, the daily, rooms or arcade.
- New sounds, badges, or a "skill" score.

## Anti-goals

- Old switching scores ranked against new ones, on a board or in a player's bests.
- Any other drill's history, bests, preset hashes or logs changing.
- A hold that sticks after the button is up. The existing release-on-blur, pause and pointer-lock-loss handling must cover switch flicking too.
- Targets overlapping, or a target leaving the view, at any editor setting.
- Per-frame allocation in the run loop.

## Approaches

- **A. Change the two drills in place (chosen by the owner).** Same ids (`switchtrack`, `switchflick`), names, menu spots, routines and boards. The new rules are versioned for the switching drills only, and old runs become older rules. Cost: the sim for both drills, the wire format, the verifier, plausibility, rating, the editor, stills and clips, and one live database update to take old runs off the boards.
- B. Two new drills alongside the old. Rejected by the owner: four switching drills in every menu, board list and routine, to keep two the owner wants changed.
- C. Lanes and hold as options inside the drills. Rejected: more to build and test, and settings nobody asked for in front of players.

## Left to the builder

- Exact defaults where marked (lane gap, spread area, hold time, spawn gap), tuned by playing.
- The per-drill rules mechanism, within the requirements above.
- How the boards ignore old switching runs (hide, not delete).
- Spawn placement algorithms within the rules, editor bounds, rating half rates, and test names.

## Review focus

- **Old switching data:** old runs dim and never best. Boards rank only new runs. Every non-switching preset hash is unchanged. Old custom switching presets repair cleanly. Old switching routine results are not mislabelled in history.
- **A hold that never releases** (blur, pause, hidden tab, pointer-lock loss) in switch flicking: no target may fill, and no progress may survive the release.
- **Lane edge cases:** a respawn when every other lane is crowded; 1 lane (which behaves as today's line); 4 lanes at the largest radius and gap, still inside the view.
- **Flick spawn edge cases:** the largest count and radius in the smallest spread. The fallback must place a target without overlap and without an unbounded loop.
- **Server:** a client on the old bundle submitting an old-rules switching run is refused cleanly, not crashed. AVL3 is now accepted for switch flicking, and still refused for every other drill.

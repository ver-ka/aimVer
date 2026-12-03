# aimver — clusters (challenge drill)

Date: 2026-12-03
Status: owner asked to add the challenge in their clip ("can you add this for like a challege") and then said "just dive in"; the calls below are the builder's, stated to the owner.

## Intent

The owner's clip is the community aim-training scenario "Mass Click" by Yuki Aim (owner: "the cluster is supposted to be based off of yuki aim mass click"). Its published rules (Steam Workshop listing, item 2556192019): destroy 150 targets as fast as possible while staying accurate; +10 points a hit, -5 a miss, and points drain 10 per second; the run ends when all 150 are down. Version 1 has 3 waves (v2 has 4: medium, large, extra large, small). The clip agrees: 3 waves of 50 (21/150 shows about 29 left, 63/150 about 37, 102/150 about 48), wave 1 medium targets, wave 2 larger (about 1.5x), wave 3 tiny (about 0.3x), each wave scattered over most of the wall with some targets touching, and the clip's final 1152 is exactly 150 hits, 1 miss, 34.3 s under those rules. aimver's `clusters` drill plays by these rules. It keeps its own name and look (no names, art or branding from the scenario).

Revised 2026-12-03 after the owner's correction; it replaces the first version (6 shrinking waves of 25 in tight groups, kills-per-minute score), which was only on the local branch and the test site for under an hour.

## Goals

- New drill `clusters` everywhere the four drills appear: home, play, results, history, custom drills, playlists.
- Waves: `total` targets (default 150) in 3 waves of `total / 3` (50). A whole wave appears at once; the next wave appears the moment the last target of the current wave is hit. Wave sizes in order: medium, large, small; default radii 0.30, 0.45, 0.09 at distance 14. The proportions (1 : 1.5 : 0.3) follow the clip; its absolute sizes cannot be read from it (a cropped, scaled phone video).
- Placement: each target seeded uniformly at random over the spread (default yaw +-22 deg, pitch from the wall's bottom edge (as seen, less the target's size) up to +13 deg, at distance 14), so a wave covers most of the wall with natural clumps and gaps. Every target appears wholly over the back wall as seen from the eye, on all four edges (the wall's size is one simulation constant the arena also draws from). Targets never overlap (centres keep at least the sum of their angular radii; touching is fine), stay inside the reference view and above the floor clearance, deterministic by seed, a bounded number of attempts, no allocation after setup.
- Score, exactly the scenario's: +10 a hit, -5 a miss, -10 per second elapsed (continuous, so the HUD number falls between hits), final `round(10 * hits - 5 * misses - 10 * elapsedSeconds)`, floored at 0. Higher is better, so bests, history and playlists work unchanged. In a playlist a clusters step is rated as a share of the most it can score, 100 x score / (10 x total), on the 0..100 scale of the other drills' ratings. The HUD shows the live points (falling), kills `47 / 150`, and accuracy.
- The run ends when `total` kills are reached or at a 120 s cap. The run's length setting does not apply (fixed challenge); its stored durationMs is the cap.
- Result screen: big number score; secondary: time (s, two decimals, to clear or the cap), hits, misses, kill (mean ms), consistency. Graph: score over time (the scenario's own end screen shows this). Hit map like the other clicking drills.
- Custom drills can change total (a multiple of 3), the three wave radii, distance and spread, bounded like the other drills. No modifiers.
- The first version's pinned clusters fixture is replaced by one captured from these rules (it guarded a layout that no longer exists).

## Non-goals

Online leaderboards, a separate challenge page, sounds or visuals specific to the drill, changing any existing drill.

## Anti-goals

- Any change to the four existing drills, their scoring, replays or pinned fixtures. `RULES_VERSION` stays 5 (a new drill has no older runs to compare with).
- Per-frame allocation in the run loop.
- Sentences or helper text in the UI; labels and numbers only, lowercase.

## Approaches

- **A. A fifth drill in the existing simulation (chosen).** Uses the `DrillLogic` contract (`over()` already lets a drill end itself early, `endedAtMs` records when), so replay, analysis, results and history work with small additions.
- B. A separate challenge page and run loop. Rejected: duplicates the run, replay and result machinery.
- C. A preset of precision with modifiers. Rejected: precision respawns targets one at a time; waves, a kill-count end and a time-drained score are new rules.

## Left to the builder

Exact placement algorithm (within the rules above), HUD layout, the custom editor's bounds, test names.

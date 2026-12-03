# aimver — clusters (challenge drill)

Date: 2026-12-03
Status: owner asked to add the challenge in their clip ("can you add this for like a challege") and then said "just dive in"; the calls below are the builder's, stated to the owner.

## Intent

The owner's clip: a big wall fills with a cluster of 20-30 small targets; you clear the whole cluster, the next cluster appears elsewhere, each cluster's targets are smaller, and the run ends at 150 kills. The end screen shows score, kills / shots, average kill time and a score-over-time graph. aimver gets this as a fifth drill, `clusters`: a race to 150 kills that rewards fast, clean clearing of dense groups and ends on tiny targets.

## Goals

- New drill `clusters` everywhere the four drills appear: home, play, results, history, custom drills, playlists, settings length where relevant.
- Waves: `perWave` targets (default 25) appear at once in a cluster (default angular radius 12 deg) centred at a seeded point within the spread (default yaw +-16 deg, pitch +-9 deg, floor clearance as other drills). The next wave appears the moment the last target of the current wave is hit, at a new centre at least one cluster diameter away from the previous centre when possible.
- Shrinking: wave k's radius goes geometrically from `startRadius` (default 0.22) to `endRadius` (default 0.08) over the waves; targets in one wave are one size. Distance default 14.
- Targets in a wave never overlap: centres keep at least their angular diameter plus a small gap; placement is seeded and deterministic, allocation-free after setup, with a bounded number of attempts. A wave fills about half of the lattice sites its cluster has room for, so a group is loose, with clumps and gaps, rather than a packed honeycomb.
- Defaults retuned after review (2026-12-03) to look like the clip: cluster 12 deg (was 7), start radius 0.22 (was 0.32), spread yaw 16 deg (was 24); per wave 25, end radius 0.08, total 150, distance 14 and spread pitch 9 kept.
- The run ends when `total` kills are reached (default 150) or at a time cap of 120 s, whichever is first. The run's length setting does not apply to clusters (it is a fixed challenge); its stored durationMs is the cap.
- Score (higher is better, so bests, history and playlists work unchanged): `round(hits * accuracy * 60000 / elapsedMs)` where elapsedMs is when the run ended (kill 150 or cap); 0 with no hits. The HUD during a run shows kills as `47 / 150` in place of the countdown, elapsed time, and accuracy.
- Result screen: big number score; secondary: time (s, to clear, or the cap), hits, misses, kill (mean ms), consistency. Graph: kills/s like gridshot. Hit map like the other clicking drills.
- Custom drills can change total, perWave, startRadius, endRadius, clusterDeg, distance, spread (bounded like the other drills). No modifiers for clusters (like tracking).

## Non-goals

Online leaderboards, a separate challenge page, sounds or visuals specific to the drill, changing any existing drill.

## Anti-goals

- Any change to the four existing drills, their scoring, replays or pinned fixtures. `RULES_VERSION` stays 5 (a new drill has no older runs to compare with).
- Per-frame allocation in the run loop.
- Sentences or helper text in the UI; labels and numbers only, lowercase.

## Approaches

- **A. A fifth drill in the existing simulation (chosen).** Uses the `DrillLogic` contract (`over()` already lets a drill end itself early, `endedAtMs` records when), so replay, analysis, results and history work with small additions.
- B. A separate challenge page and run loop. Rejected: duplicates the run, replay and result machinery.
- C. A preset of precision with modifiers. Rejected: precision respawns targets one at a time; waves and a kill-count end are new rules.

## Left to the builder

Exact cluster placement algorithm (within the rules above), where the length label reads for clusters (e.g. `150` in place of seconds), HUD layout of `47 / 150`, how the home card describes it (labels only), test names.

# Routines page and shorter routines — short design

**Date:** 2026-12-19 · **Builds on:** 2026-12-18-routines-design.md (routines, live at 5aeb4a7)

## Intent
The owner finds routines "too long" in two ways. First, the five tall routine cards on home push the drills a whole screen down. Second, a routine takes too long to play: core is about 5½ min. The owner wants the site to feel quicker and more stimulating, so home should get to the drills fast and a routine should be a short session.

## Approaches (owner picked B + C)
- **A. A slim row at the bottom of home.** One line of routine names that start play. Rejected because it hides the level switch, the last total and copy to custom.
- **B. Routines get their own page in the top menu (picked).** It keeps everything routines can do in one place, and home stays clean apart from a one-line nudge.
- **C. Shorter steps (picked, alongside B).** Steps drop from 45 s to 30 s.

## What changes
1. **New page `/routines`.**
   - Heading `routines`, then the same five cards as now (RoutinesSection, unchanged in behaviour): level switch, last total, suggested mark, play, copy to custom.
   - Same widths as home: one row of five at desktop, stacked on a phone.
2. **Top menu.** Add `routines` between `history` and `leaderboard` (chrome.ts nav). It is highlighted on `/routines`.
3. **Home.**
   - The routines section is removed.
   - In its place, under the daily, is one line: `suggested · core · level 2` with a `▷ play` link to that level.
   - When nothing is suggested (core and the focus routine are both done today), the line reads `routines · done today` and links to `/routines`.
   - The line always links its first word to `/routines`. It appears only once runs and playlists have loaded, as the section does now.
4. **Shorter routines.**
   - Every scored step in core, tracking, clicking and switching goes from 45 s to 30 s.
   - Every warm-up becomes 30 s, including core's gridshot warm-up, which is 60 s now.
   - Pre-game is unchanged: 30 s steps, 2 min.
   - New lengths: core 3.5 min, tracking 3, clicking 3, switching 2.5, pre-game 2.
5. **Results saved at the old lengths.**
   - Changing step length changes each level's presetHash. Old results stay, and they still count for the level, done today and the card's last-played time (these read routine results by preset id).
   - The per-step `last` comparison and bests use the same presetHash only. The first run after the change therefore shows no `last` column, and it starts a new best.
   - In history's routines tab, a level's results at the old length stay in their own group, labelled with the step length: `core · level 1 · 45 s`. The current one keeps the plain name `core · level 1`. This also settles the deferred minor about two tabs with the same name after a retune: a group of routine results whose hash isn't the current level's gets the ` · <n> s` suffix, using its most common scored-step length.

## Non-goals
- No change to levels, thresholds, the suggestion rules or the drills inside each routine.
- No server or database change.
- The open question about Esc on the pause screen is separate and isn't part of this.

## Constraints
- All copy is labels and numbers only, lowercase.
- The brand is written aimVer.
- No claims of improvement.

## Left to the builder
- Exact markup and CSS of the home line, reusing existing styles and no new colours.
- How the page's empty or loading state looks (match history's).
- e2e updates: routines.spec and home.spec now find the cards on `/routines`, and the minute figures change.

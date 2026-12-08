# dpi beside sens: design

Date: 2026-12-09. Status: approved by the owner in chat ("ok do that then").

## Why
A player set his Valorant sens on the sens tab while the mouse tab still said 800 dpi, then changed dpi to 1600; aimVer keeps cm/360 on a dpi change (setDpi, src/app/settings/logic.ts:124-127), so his effective sens halved ("1600 felt like 800"). Audit: .superpowers/backlog/2026-12-09-sens-audit.md. KovaaK's and Aim Lab treat the typed in-game sens as the truth; dpi only changes the cm/360 shown.

## Goals
1. **dpi on the sens tab**, beside game and in-game sens (one row/group: game · sens · dpi, then the cm/360 readout). Lowercase copy, a short hint like the other settings.
2. **Typed sens is the truth when a game is set:** changing dpi keeps the in-game sens and recomputes cm/360. With no game set (the player gave cm/360 directly), changing dpi keeps cm/360 as today (that number is a physical distance).
3. **The mouse tab goes away.** The settings tabs become general · sens · crosshair · display · sound. Any link or route to the mouse tab lands on sens.
4. **Navbar chip** drops the mouse name: e.g. `800 dpi · 34.0 cm/360` (or with the game sens if set, e.g. `Valorant 0.40 · 1600 dpi`; builder's call, keep it short and lowercase except the game name).
5. **Stored and synced settings shape unchanged:** `mice` and `activeMouseId` stay in the data; the UI edits the active mouse's dpi. Players with several saved mice keep their data; the UI simply uses the active one.
6. Fix the dpi-change tests that pinned the old rule (`src/app/settings/logic.test.ts:106`, `:140`), add tests for both cases (game set / no game), and an e2e: set Valorant 0.4 at 800, change dpi to 1600, sens still reads 0.4 and cm/360 halves to about 20.4.

## Non-goals
Nothing under src/render or src/sim (turn maths is already 1:1). No new multi-mouse UI. The finder's pooling by dpi stays as is.

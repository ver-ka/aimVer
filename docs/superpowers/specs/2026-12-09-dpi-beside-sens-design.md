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

## As built
Branch `dpi-beside-sens`, 2026-12-09.

- **Sens tab** rows, in order: game · in-game sens · dpi · cm/360 · field of view (field of view only when the game's is adjustable), then `check your sens`. The dpi row is a plain settings row (`data-setting="dpi"`, testid `dpi`), hint `the dpi your mouse is set to`.
- **`setDpi(s, dpi)`** (src/app/settings/logic.ts) now takes no mouse id: it edits the active mouse (`activeMouse(s).id`) and leaves every other saved mouse alone. With a game set and a valid in-game sens it keeps that sens and recomputes cm/360 at the new dpi; a dpi whose kept sens would put cm/360 outside 0.5 to 500 is not saved (the field restores on blur). With no game it keeps cm/360. The field commits as it is typed, so the intermediate values ("160" on the way to "1600") are saved too; each keeps the sens, so typing ends on the typed sens.
- **Mouse tab removed:** `SETTINGS_TABS` is general · sens · crosshair · display · sound. `settingsTab('mouse')` returns `sens`, so `/settings?tab=mouse` lands on sens. Deleted: sections/Mouse.tsx, `switchMouse`, `addMouse`, `removeMouse`, `renameMouse`, `radioStep`, the `mice` and `newMouse` hints, the `mouse` tab label, and the mouse card / add row / `.opt-radio` / `.field.wide` CSS. `mouseLabel` stays (the profile's setup card uses it).
- **Finder fix screen:** its one link is now `dpi settings` → `/settings?tab=sens` (testid `finder-nomatch-dpi`; `FIX_SETUP.dpi`).
- **Navbar chip:** `800 dpi · 34.0 cm/360` (no mouse name; no game sens, to keep it short). On a phone it keeps the cm/360 alone, as before.
- **Settings shape unchanged:** `mice` and `activeMouseId` are stored and synced as before.
- **/check and the finder** read `activeMouse(settings).dpi`, the same mouse `setDpi` edits, so they need no change. A dpi edit with a game set now moves cm/360, which makes the finder's turn check due again (as any dpi or cm/360 change did).
- **Tests:** unit tests for both setDpi cases, the multi-mouse case, the out-of-range rejection and digit-at-a-time typing; e2e for the row order and hint, Valorant 0.4 at 800 → 1600 (sens 0.4, cm/360 20.4, survives a reload), no game (cm/360 kept), and the old mouse link. The mouse tab's tests and clarity screens are gone; the clarity tooltip check now hovers the custom list's delete button; screens.spec's `settings-mouse-start` shot is renamed `settings-start`.

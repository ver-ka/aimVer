# Sens and FOV sources

yaw = degrees turned per mouse count at in-game sens 1.0. Pages were read on 2026-11-30. Quotes come from the fetched page text; where the fetch tool paraphrased instead of copying, no quote marks are used.

Independence note: no game developer publishes a yaw in degrees except through the engine (Source `m_yaw`). Every other yaw comes from community converter sites, which may copy each other. For those, the two sources below are different sites, and a cross-check (ratio of two games' yaws against a third-party conversion factor) is recorded where one exists.

## Shipped

### Valorant: yaw 0.07, FOV 103 horizontal at 16:9, fixed
- Yaw 1: https://csdb.gg/sensitivity-converter/valorant-to-cs2/ "Valorant's yaw is `0.07`; CS2's is `0.022`." Table: Valorant 0.35 -> CS2 1.11.
- Yaw 2: https://calcbee.pages.dev/calculators/gaming/fps/sensitivity-converter "Valorant (0.07)". Also https://www.miniwebtool.com/game-sensitivity-converter/ "Valorant": "0.07" and https://frameratetest.com/sensitivity-converter/ "Valorant: yaw 0.07".
- Cross-check: https://zap-hosting.com/en/tools/gaming-tools/sensitivity-converter "CS2 x 0.3143 = Valorant" (0.022 / 0.07 = 0.3143).
- FOV 1: https://www.switchbladegaming.com/game-settings/best-fov-settings-explained/ Valorant: "Fixed, no slider", horizontal, "103°" (about 70.5 vertical), 16:9.
- FOV 2: https://www.positioniseverything.net/best-fov-for-1920x1080/ "uses a fixed FOV of about 103 horizontal on 16:9". Also https://steamcommunity.com/app/1421020/discussions/0/3133919455870334349 (an aim-trainer developer): "Valorant uses a horizontal FOV calculation at 103".
- Disagreement: fovcalculator.netlify.app (search snippet only, page not fetchable) claims vertical 103. Outvoted by the three sources above, and it is the only source for it.

### Counter-Strike 2: yaw 0.022, FOV 90 horizontal at 4:3, fixed
- Yaw 1: https://totalcsgo.com/commands/myaw "The default value for this command is 0.022." (`m_yaw 0.022`)
- Yaw 2: https://csdb.gg/sensitivity-converter/valorant-to-cs2/ "CS2's is `0.022`." Also calcbee, miniwebtool, frameratetest (all 0.022).
- FOV 1: https://csdb.gg/de/resolution-calculator/ "CS2s vertikales Basis-Sichtfeld beträgt 73,74°." Horizontal by aspect: 16:9 106.26, 4:3 90.00 (90 horizontal at 4:3 is 73.74 vertical).
- FOV 2: https://www.switchbladegaming.com/game-settings/best-fov-settings-explained/ CS2: horizontal, "About 106°", equal to 90° at 4:3. Also https://steamcommunity.com/app/730/discussions/0/4031349576207736760 "106 degrees horizontal" default, "referencing a 4:3 aspect ratio".
- Not adjustable in play (switchbladegaming: locked in matchmaking).

### Rainbow Six Siege: yaw 0.00572957795 per slider unit, FOV vertical 60 to 90, default 60
- Yaw 1: https://csdb.gg/sensitivity-converter/siege-to-cs2/ "Rainbow Six Siege's yaw is `0.00572957795`; CS2's is `0.022`." Table: Siege 10 -> CS2 2.60.
- Yaw 2: https://www.miniwebtool.com/game-sensitivity-converter/ "Rainbow Six Siege": "0.00572958". Also recharge.com "default yaw of 0.00573" (https://www.recharge.com/blog/en-gb/mouse-sensitivity-converter-calculator-for-23-fps-games).
- Official formula: https://www.ubisoft.com/en-us/game/rainbow-six/siege/news-updates/6kY6b5JByBY3P6vQWWinla/fov-and-input-sensitivity "Hipfire Input Yaw = Input Yaw x (MouseSensitivityMultiplierUnit x Mouse Sensitivity Horizontal)"; MouseSensitivityMultiplierUnit default 0.02 in GameSettings.ini; horizontal slider default 50, range 1-100. Ubisoft does not publish the base input yaw, so the degrees figure rests on the converter sites. Assumption: the player leaves MouseSensitivityMultiplierUnit at 0.02, and the horizontal slider value is the sens entered.
- FOV 1: same Ubisoft page, "It should be a value between 60 and 90." And https://www.ubisoft.com/en-us/game/rainbow-six/siege/news-updates/3IMlDGlaRFgdvQNq3BOSFv "VerticalFOV: The FOV value in the display options for PC".
- FOV 2: https://www.esportstales.com/rainbow-six-siege/the-best-fov-field-of-view "Rainbow Six Siege uses a vertical Field of View"; default 60 ("Only 4 players are utilizing the default 60 FoV").
- Range and default: https://siege.gg/news/how-to-change-fov-in-rainbow-six-siege "You will be able to choose a number from 60 to 90" and "60 FOV is the default option in the game."

### Overwatch 2: yaw 0.0066, FOV 80 to 103 horizontal at 16:9
- Yaw 1: https://csdb.gg/sensitivity-converter/overwatch-2-to-cs2/ "Overwatch 2's yaw is 0.0066; CS2's is 0.022." Table: OW2 10 -> CS2 3.00.
- Yaw 2: https://calcbee.pages.dev/calculators/gaming/fps/sensitivity-converter "Overwatch 2 (0.0066)". Also miniwebtool, frameratetest, recharge (all 0.0066).
- Cross-check: https://zap-hosting.com/en/tools/gaming-tools/sensitivity-converter "CS2 x 3.333 = Overwatch 2".
- FOV 1: https://www.esportstales.com/overwatch/the-best-fov-field-of-view range 80 to 103; "a horizontal field of view based on the 16:9 aspect ratio"; 103 horizontal is about 71 vertical.
- FOV 2: https://www.switchbladegaming.com/game-settings/best-fov-settings-explained/ "Slider 80-103", horizontal, 16:9. Also https://itechhacks.com/change-field-of-view-fov-in-overwatch-2/ "You can set FOV between 80 to 103." and https://us.forums.blizzard.com/en/overwatch/t/increase-maximum-allowed-fov/756468 (a player, not Blizzard staff) "Overwatch uses 16:9 horizontal FOV with a max of 103."
- Default NOT verified: search results say 103 (PCGamingWiki, ExitLag forum; not fetchable) or 90 (fovcalculatorpro.com). The table uses 103, the slider maximum, as the app's starting value. It is a starting value for an adjustable control, not a claim about the game's own default.

## Provisional values awaiting verification

These are flagged `provisional` in `src/sens/games.ts`. They are accepted for the private test link only. Each is settled by an in-game 360-degree turn measurement at a known DPI and sens, a developer statement, or a non-converter measurement table.

- Valorant yaw 0.07: evidence is community converter sites only (csdb.gg, calcbee, miniwebtool, frameratetest) plus a third-party ratio (zap-hosting). They may copy one another. No Riot statement was found.
- Rainbow Six Siege yaw 0.00572957795: evidence is csdb.gg and miniwebtool (converters), plus Ubisoft's formula and 0.02 default multiplier. Ubisoft does not publish the base input yaw.
- Rainbow Six Siege multiplier assumption: the value holds only while MouseSensitivityMultiplierUnit in GameSettings.ini stays at its 0.02 default. The slider value is used as the sens.
- Overwatch 2 yaw 0.0066: evidence is converter sites only (csdb.gg, calcbee, miniwebtool, frameratetest, recharge) plus a third-party ratio (zap-hosting). No Blizzard statement was found.
- Overwatch 2 default FOV 103: not verified. Search results say 103 (PCGamingWiki, ExitLag forum; neither could be fetched) or 90 (fovcalculatorpro.com). 103 is the slider maximum and only pre-fills an adjustable field. The 80 to 103 range and 16:9 horizontal axis are not provisional.

## Not shipped

- Apex Legends: yaw 0.022 is agreed (csdb, calcbee, recharge, zap-hosting), but the FOV slider is not the rendered angle. Forum posts say the true 4:3 horizontal FOV is 70 x cl_fovscale and that the slider value "is nonsense", with no formula establishing the rendered angle. It cannot be pinned with two sources, so it is left out.
- Fortnite: yaw 0.005555 applies to a percent slider (csdb, recharge), but miniwebtool lists 0.5555, and sources conflict on whether a FOV slider exists, its range (80-120 vs 80-100) and its axis. Left out.
- Call of Duty (MW/Warzone/BO6): yaw 0.0066 agreed, but the FOV axis (horizontal, 16:9) comes only from one publisher (esportstales, for two different titles), a BO6 calculator disagrees on defaults (103 vs 80), and no second independent source was reachable. Left out.
- Marvel Rivals: yaw sources disagree (csdb 0.0219999, recharge 0.0066, a GitHub tool 0.0175). Left out.
- Deadlock: yaw sources disagree (csdb 0.022, recharge 0.044). Left out.
- The Finals: csdb has no value; recharge says 0.0066 with no second source. Left out.

Sites that refused automated fetching (403 or bot wall) and so were not used: mouse-sensitivity.com, developer.valvesoftware.com, pcgamingwiki.com, primagames.com, dotesports.com.

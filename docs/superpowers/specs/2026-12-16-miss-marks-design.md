# Miss marks — design (short)

Owner's ask (2026-12-14): an in-game indicator for missed shots that shows where the shot went: "like a mark on the wall". The owner picked the recommended approach and asked for a setting to turn it off.

## Intent

Today a miss shows nothing during a run. The only feedback is the miss sound, which is off by default, and the hit map after the run. A mark where the shot landed tells the player which way they missed (over-flick, under-flick, high, low) while they are still playing.

## Approaches considered

1. **Marks on the back wall and floor (picked).** Cast the shot's ray and put a mark where it meets the back wall (z = WALL.z) or the floor (y = 0). A shot into the sky gets a mark in the same direction, facing the eye, at the back wall's distance. It's cheap, and it uses the same pooled setup as the hit ring.
2. True bullet holes on every surface, pillars included. This is more work for a rare case, since targets almost never sit in front of a pillar.
3. A floating dot beside the missed target. This isn't "a mark on the wall".

The camera only rotates and never moves, so a mark anywhere along the ray always sits exactly where the crosshair was at the click. Marks never drift as the player turns.

## Design

- **What counts as a miss:** exactly what fires the miss sound today. That's a click that adds a shot without a hit (`session.ts`, the `liveShots() > shotsBefore` branch).
- **Where it applies:** every place that runs a session (drills, custom, daily, rooms including arcade, the finder). It works the way the hit ring does. Tracking has no clicks, so it shows nothing there.
- **The mark:** a small, flat **×** lying on the surface: on the wall it faces forward, on the floor it lies flat. It's lifted just off the surface so it doesn't flicker, and the wall grid and frame stay beneath it. Its size grows with distance, so it reads as the same size on screen (about 8 px across at 1080p). Surfaces in front of it, like pillars and targets, still hide it.
  - *My call (please check):* earlier I said "a small dot". The default target colour is the same red as the miss colour (#e06c75), so a red dot on the wall could read as a tiny target in precision. An × can't be mistaken for a target.
- **Colour:** the miss colour the hit map already uses, which follows the colourblind mode (`MODE_MARKS[mode].miss`: red, or orange for protan/deutan).
- **Timing:** full strength for 400 ms, then a linear fade to nothing by 1000 ms. There's a pool of 8 marks, and the oldest is reused first.
- **Fog:** marks respect fog like everything else, so funbox fog and the flashlight still hide them.
- **Setting:** Settings → display → target, under "hit effect": **miss marks** on/off, **on by default**. Hint text: "a missed shot leaves a mark where it landed". It's stored as `display.target.missMarks`. Saved settings without the key read as on.
- **Performance:** no allocation per click. The mark material is warmed up before the run with the hit ring, so the first miss doesn't stall a frame.

## Non-goals

- No miss counter in the HUD.
- No marks for targets that expire unclicked. Only actual shots get marks.
- No change to scoring, logs or replays.

## Left to the builder

The exact × geometry (two crossed thin quads in one geometry), the surface lift values and the tests.

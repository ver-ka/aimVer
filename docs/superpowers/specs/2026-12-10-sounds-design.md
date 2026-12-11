# Sounds: hit, kill, miss and tracking

Status: design, approved in conversation 2026-12-10 (owner: "yes thats good build it and add what ever you think will be good").

## Why

The owner trains with KovaaK's community sound packs and wants aimVer to feel the same: a crisp hit,
a kill confirmation, and sound while tracking. Today a run plays one sound, on a click that hits; a
miss is silent and tracking is silent the whole run. The owner wants it "professional and perfect".

## Goals

- Four sound moments, each with its own choice: **hit**, **kill**, **miss**, **tracking**.
- A small, picked library, not a whole pack: the owner asked for "the most satisfying and popular
  ones", not 300 files.
- The owner's KovaaK's favourites (from tmack's sound pack) sound exactly like they do in KovaaK's,
  on the owner's own machine, for testing.
- osu!'s official sounds for everyone, with credit.
- Every sound starts the instant the event happens (no silent lead-in), and every sound sits at a
  matched loudness, so switching sounds never jumps the volume.

## Non-goals

- Loading your own sound files (a later feature, not built here).
- Spawn sounds, per-drill sound presets, pitch variation, sounds for other players in rooms.
- Any change for a player who never opens settings: the defaults stay as today (thock on hit,
  nothing else).

## Anti-goals

- **No tmack file reaches GitHub or the live site.** The repo and aimver.vercel.app are public, and
  tmack's pack is mostly sounds from other games (KovaaK's own, Overwatch, Quake 3, CS, Minecraft,
  Rust, Unreal Tournament), with no licence. A tmack file committed even once is in the public
  history for good.
- No added delay between a click and its sound.
- Nothing that makes fast clicking smear into noise (long tails stacking up).

## Constraints

- UI copy lowercase; desktop only (1440 wide); no mobile work.
- osu! sounds: ppy/osu-resources, licence CC BY-NC 4.0. Allowed with credit and a note of changes;
  **aimVer must stay non-commercial while they ship** (no ads, no paid tier). If that ever changes,
  the osu! sounds come out first.
- Settings are a synced document for signed-in players (DocKind 'settings'), so a value saved on the
  owner's machine can reach the live site through the account.
- The engine is shared by play, rooms, the finder and the check page (`sessionDeps`); all of them
  get the new sounds through `deps.sfx`.
- Sim results must not change: drills are deterministic and runs are verified. Anything added to a
  drill for sound is read-only.

## Approaches considered

1. **Ship tmack's sounds for everyone.** Rejected: other games' sounds on a public site and repo.
2. **"Use your own sound folder" in settings** (files stay in the browser). Good later; the owner
   does not want the whole pack in the game now, only a few picks.
3. **Chosen: a picked library.** osu!'s official sounds are committed with credit; the owner's tmack
   picks live in a git-ignored folder and only show when the game runs locally in development.
   Every slot picks from the same library (as in KovaaK's, any sound can go in any slot).

## The library

All files are processed the same way (below) and are short. Labels are what the settings show.

| id | label | source | public? |
|---|---|---|---|
| `thock` | thock | synthesized (existing) | yes |
| `tone` | tone | `public/sfx/hit.ogg`, CC0 (existing) | yes |
| `click` | click | synthesized (existing) | yes |
| `osu-hit` | osu hit | osu-resources `normal-hitnormal.wav` | yes |
| `osu-clap` | osu clap | osu-resources `normal-hitclap.wav` | yes |
| `osu-tick` | osu tick | osu-resources `drum-slidertick.wav` | yes |
| `osu-break` | osu break | osu-resources `combobreak.mp3` | yes |

osu! files come from github.com/ppy/osu-resources, branch master, folder
`osu.Game.Resources/Samples/Gameplay/` (all four are there). The tmack files are named exactly as in
the pack's `sounds/` folder; the pack itself is on the owner's machine and is handed to the
processing script by path, never copied into the repo.
| `vice` | vice | tmack `Vice Hit 6.ogg` | local |
| `body` | body | tmack `bodyShot03.ogg` | local |
| `pop` | pop | tmack `zeeqpop1.ogg` | local |
| `bell` | bell | tmack `Bell1.ogg` | local |
| `tok` | tok | tmack `Tok6.ogg` | local |
| `perc` | perc | tmack `SPOILER_perc-808.ogg` | local |
| `confirmed` | confirmed | tmack `killConfirmed03.ogg` | local |
| `kick` | kick | tmack `kick-808.ogg`, cut to 200 ms | local |
| `ricochet` | ricochet | tmack `missRicochet_A.ogg` | local |

Why these (measured on the originals: audible length, lead-in, attack, brightness): each starts
within 1 ms of its file start once trimmed, has a fast attack, and is short enough not to pile up at
five clicks a second. Vice Hit 6, bodyShot03, kill confirmed, 808 perc, bell and blop/pop were named by
the owner; CritOW (631 ms, 130 ms attack) and the long kill sounds were left out for length.

Each slot can also be `off`.

## The four moments

- **hit**: a click that hits. Default `thock` (as today).
- **kill**: every aimVer target dies in one hit, so a kill is every hit; the kill sound plays
  together with the hit sound, started at the same instant, as in one-shot KovaaK's scenarios such
  as 1w4ts. Default `off`.
- **miss**: a click that counts as a shot and misses: `run.down(t)` answered false **and** the
  run's `liveShots()` went up across that call. (`run.advance(t)` runs first, so a target expiring
  at t is already counted and does not look like the click's shot.) This holds for the finder's
  block too, whose `down` also answers false for clicks it ignores (its anticipation guard). Clicks
  that are not shots (the countdown, the double-click guard, after time is up) make no sound, and a
  target that expires with no click makes none. Default `off`.
- **tracking**: in the tracking drill, a tick while the aim is on the target: one at once when the
  aim lands on it, then one every 100 ms while it stays on; none while off. A re-entry plays at once
  only if at least 50 ms have passed since the last tick, so wobbling on the edge cannot machine-gun.
  Default `off`. The click drills never play it; the tracking drill has no clicks, so hit, kill and
  miss never play there.
  - Clock: run time (the sim clock), checked once per animation frame after the run is brought up
    to the frame's time. While on target, the next tick is due 100 ms after the previous *due* time
    (not after the frame that played it), so the rate does not drift at 60 Hz; a frame that finds
    a tick due plays one, never several.
  - Only while the run's clock runs: nothing while waiting for the first shot or during the
    countdown, nothing after the run is finished. On target when the clock starts: a tick at once.
  - The drill says whether the aim was on the target at its latest tick through a read-only,
    allocation-free accessor on the drill logic (optional, so the other drills and the finder's
    block need nothing); results are unchanged.

## Levels and voices

- The existing master volume and mute stay. Each slot gets its own level, 0 to 100 percent in
  steps of 1 (default 100), multiplied with the master volume. A level of 0 is silent but keeps the
  choice; `off` is the choice.
- At most 4 sounds of one slot play at once; a fifth fades the oldest of that slot out over 5 ms
  and stops it (an abrupt stop would click).
- If hit and kill are the same sound, a hit plays it once, at the higher of the two levels, not
  twice on top of itself.

## Processing (done once, by a committed script)

- Leading silence removed (the sound starts at the first sample above -50 dBFS), tail cut where it
  stays below -50 dBFS, then a 5 ms fade out; `kick` is cut at 200 ms with a 40 ms fade.
- Each file is processed in mono (sound effects sit in the middle), normalized to a -1 dBFS peak,
  and written at 48 kHz as Ogg Vorbis with both channels the same: ffmpeg's built-in Vorbis encoder
  writes stereo only, which is also why the existing files are stereo.
- Loudness is matched at play time, not in the file: the script measures each sound's loudest 10 ms
  (RMS, mono) and writes a gain for it, so that loudness equals `thock`'s. The `thock` reference is
  `renderThock` from src/audio/synth.ts rendered at 48 kHz (the module is pure for this reason);
  `click` is measured the same way. Gains are at most 1: a sound that cannot reach `thock` at a
  -1 dBFS peak plays at its full level and the script prints how far short it is. `thock` itself
  keeps gain 1, so the default sound is exactly as loud as today.
- Public files go to `public/sfx/` with their gains in a committed table in the code; local files
  go to `public/sfx/local/` (git-ignored) with a `manifest.json` there listing each local id, its
  file and its gain. The script takes the source folders as arguments, so it names no path on the
  owner's machine; it is committed, its tmack outputs are not.

## Local-only sounds

- In a development build only (`process.env.NODE_ENV === 'development'`, i.e. `next dev`), the app
  fetches `/sfx/local/manifest.json` once; each sound it lists whose file loads shows in the
  dropdowns, in a group of its own marked local. On another checkout (a collaborator's) there is no
  manifest: one 404 in development, and nothing local shows.
- A production build never fetches the manifest and never lists a local sound.
- A stored local choice (it can arrive through account sync) is kept as it is, but where its file
  is not loaded it plays the slot's default instead (hit: thock; kill, miss, tracking: nothing),
  and the settings show it as unavailable rather than silently rewriting it.

## Settings

- The sound panel: volume, mute, then four rows (hit sound, kill sound, miss sound, tracking sound),
  each a dropdown, a play button and a level slider. Choosing a sound plays it once. The existing UI
  preview row (move, confirm, back) stays.
- A credit line under the rows: osu! sounds by ppy, CC BY-NC 4.0, linked to the licence.
- Stored as `sound: { volume, muted, hit, kill, miss, track, levels: { hit, kill, miss, track } }`;
  older settings parse with the new fields at their defaults, and every old `hit` value (`thock`,
  `tone`, `click`, `off`) stays valid. The parser accepts any id in the full static library, local
  ones included, in every build (so a synced local choice survives a visit to the live site); an
  unknown id falls back to the slot's default. Only the client parses settings: the server stores
  the synced document without checking its shape.

## Credits

`public/sfx/README.md` lists every public file with its source, licence and the processing done.
Local files are listed by id only, with the note that they are never committed.

## Left to the builder

- The exact layout of a sound row, within the existing settings styles.
- How a drill exposes "on target at the latest tick" (a read-only accessor on the tracking logic).
- Test layout, and the e2e updates for the old segmented hit-sound buttons. The e2e suite runs on
  `next dev` and must not depend on local files existing (a collaborator's machine has none): the
  local group is covered by unit tests with a stub manifest.

# sfx

Source: "Interface SFX Pack 1" by ObsydianX, https://obsydianx.itch.io/interface-sfx-pack-1
Licence: CC0 (stated on the itch.io page title and in the pack's own README.txt).

The app loads `hit.ogg`, `move.ogg`, `confirm.ogg`, `back.ogg` from this folder. A missing file falls back to a synthesized low thud.

`hit.ogg` is the `tone` hit sound in settings. The default hit sound, `thock`, and `click`, `snap`, `blop`, `punch`, `chime`, `boom` and `zip` are synthesized in code (src/audio/synth.ts): original, no source files, and none here. So are the supporter sounds `glass`, `arcade` and `soft` (src/audio/synths.ts, `SUPPORTER_SYNTHS`).

## Installed

| file | original file in the OGG pack | notes |
|---|---|---|
| `hit.ogg` | `Ogg/Cursor_tones/cursor_style_2.ogg` | single low tone, fast attack, no pitch rise |
| `move.ogg` | `Ogg/Cursor_tones/cursor_style_5.ogg` | quietest and lowest of the pack |
| `confirm.ogg` | `Ogg/Confirm_tones/style5/confirm_style_5_002.ogg` | style 5 (darkest family) |
| `back.ogg` | `Ogg/Back_tones/style5/back_style_5_001.ogg` | style 5, falling pair |

Processing: leading silence removed, tail trimmed to the sound plus a 120 ms fade-out, gain set so peaks are hit -3.0, confirm -4.5, back -4.5, move -6.0 dBFS, re-encoded as Vorbis (ffmpeg native encoder, 112 kb/s, stereo). Each file is under 13 KB.

## osu! sounds

`osu-hit.ogg`, `osu-clap.ogg`, `osu-tick.ogg`, `osu-break.ogg` are from osu! by ppy Pty Ltd, repository https://github.com/ppy/osu-resources, under `osu.Game.Resources/Samples/`: `normal-hitnormal.wav`, `normal-hitclap.wav` and `drum-slidertick.wav` (Gameplay folders of the default skin) and `Gameplay/combobreak.mp3`.
Licence: CC BY-NC 4.0, https://creativecommons.org/licenses/by-nc/4.0/. Copyright ppy Pty Ltd.
Changes: trimmed (leading silence and the tail under -50 dBFS removed, 5 ms fade-out), peak-normalized to -1 dBFS, mixed to mono then re-encoded as Vorbis (112 kb/s, two identical channels).
These files are non-commercial only: aimVer must stay non-commercial while they ship, or they must be removed.

## Local sounds

The ids `vice`, `body`, `pop`, `bell`, `tok`, `perc`, `confirmed`, `kick` and `ricochet` are other games' sounds. `scripts/sfx.mts --tmack <dir>` makes them on the owner's machine into `public/sfx/local/` (with a `manifest.json`). That folder is git-ignored and is never committed.

## Gains

`scripts/sfx.mts` writes `src/audio/gains.ts`. Each sound's gain is the loudest 10 ms RMS of thock divided by that of the sound as written (the synthesized sounds, public and supporter, from their renders, `tone` from `hit.ogg`, an osu! sound from its committed file unless `--osu` rebuilds it), capped at 1; the script prints how many dB a capped sound stays short.

## Shortlist (swap candidates)

Measurements are on the original files: duration of the audible part (above 3 percent of peak), true peak of the original (ffmpeg volumedetect), RMS and spectral centroid of the mono downmix, share of energy above 2 kHz, attack (10 to 90 percent of the smoothed envelope), and the dominant frequency in the first and last third. Path prefixes are omitted; filenames are unique per pack folder (Cursor_tones, Confirm_tones/styleN, Back_tones/styleN).

### hit

| rank | original file | dur ms | peak dBFS | RMS dB | centroid Hz | >2 kHz % | attack ms | pitch first to last third Hz |
|---|---|---|---|---|---|---|---|---|
| 1 | `cursor_style_2.ogg` | 98 | -10.1 | -19.8 | 706 | 2.5 | 2.0 | 517 to 517 |
| 2 | `back_style_2_001.ogg` | 114 | -2.3 | -8.6 | 951 | 0.9 | 1.0 | 1055 to 775 |
| 3 | `back_style_4_001.ogg` | 99 | -3.9 | -11.0 | 1118 | 8.8 | 12.0 | 1034 to 797 |
| 4 | `back_style_2_003.ogg` | 106 | -1.6 | -6.8 | 1213 | 1.5 | 3.0 | 1249 to 1034 |
| 5 | `cursor_style_4.ogg` | 107 | -13.6 | -24.1 | 1081 | 2.9 | 19.8 | 1034 to 1034 |

### move

| rank | original file | dur ms | peak dBFS | RMS dB | centroid Hz | >2 kHz % | attack ms | pitch first to last third Hz |
|---|---|---|---|---|---|---|---|---|
| 1 | `cursor_style_5.ogg` | 173 | -19.3 | -29.8 | 573 | 0.5 | 51.0 | 1637 to 528 |
| 2 | `cursor_style_4.ogg` | 107 | -13.6 | -24.1 | 1081 | 2.9 | 19.8 | 1034 to 1034 |
| 3 | `cursor_style_2.ogg` | 98 | -10.1 | -19.8 | 706 | 2.5 | 2.0 | 517 to 517 |
| 4 | `cursor_style_3.ogg` | 358 | -10.7 | -23.7 | 893 | 3.8 | 7.2 | 522 to 522 |
| 5 | `back_style_4_001.ogg` | 99 | -3.9 | -11.0 | 1118 | 8.8 | 12.0 | 1034 to 797 |

### confirm

| rank | original file | dur ms | peak dBFS | RMS dB | centroid Hz | >2 kHz % | attack ms | pitch first to last third Hz |
|---|---|---|---|---|---|---|---|---|
| 1 | `confirm_style_5_002.ogg` | 215 | -2.1 | -9.6 | 1128 | 0.4 | 18.8 | 1561 to 1260 |
| 2 | `confirm_style_5_004.ogg` | 307 | -1.6 | -8.6 | 993 | 0.7 | 89.8 | 1055 to 888 |
| 3 | `confirm_style_4_001.ogg` | 279 | -2.4 | -11.4 | 1095 | 6.2 | 12.5 | 1034 to 1034 |
| 4 | `confirm_style_5_001.ogg` | 218 | -3.3 | -12.4 | 911 | 0.8 | 120.1 | 538 to 1055 |
| 5 | `confirm_style_2_002.ogg` | 203 | -1.1 | -8.6 | 1266 | 2.7 | 33.0 | 528 to 1238 |

### back

| rank | original file | dur ms | peak dBFS | RMS dB | centroid Hz | >2 kHz % | attack ms | pitch first to last third Hz |
|---|---|---|---|---|---|---|---|---|
| 1 | `back_style_5_001.ogg` | 147 | -4.5 | -11.8 | 989 | 0.3 | 26.1 | 1044 to 786 |
| 2 | `back_style_5_003.ogg` | 187 | -3.7 | -10.7 | 1096 | 0.3 | 22.8 | 1249 to 1055 |
| 3 | `back_style_4_001.ogg` | 99 | -3.9 | -11.0 | 1118 | 8.8 | 12.0 | 1034 to 797 |
| 4 | `back_style_5_004.ogg` | 190 | -2.9 | -10.3 | 1113 | 0.2 | 18.8 | 1658 to 1055 |
| 5 | `back_style_2_001.ogg` | 114 | -2.3 | -8.6 | 951 | 0.9 | 1.0 | 1055 to 775 |


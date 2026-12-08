# Back to lowercase: design

Date: 2026-12-09. Status: approved by the owner ("go back to lowercase"; chose "only the casing").

## Why
The owner tried the sentence-case clarity pass (2026-12-08) and wants aimVer's all-lowercase look back. Everything else the clarity pass added stays.

## Goals
- All interface copy is lowercase again, as before the clarity pass: labels, headings, buttons, tabs, hints, legends, settings names and options, the start overlay (`click a circle to start`), keys line (`r restart`), result screen, share message, profile/run share cards, finder, account, errors, page titles.
- Capitals only for proper nouns, as the pre-pass rule had: `aimVer` (capital V), Discord, Google, X, Twitch, YouTube, TikTok, KovaaK's, Steam, game names (e.g. Counter-Strike 2, Valorant). Units stay as written (ms, cm/360, dpi, hz).
- Drill names lowercase (`gridshot`, `clusters`), theme names lowercase except the brand (`aimVer dark`, `aimVer light`, `dusk`, `ember` …), built-in presets lowercase (`warm-up`, `precision`, `reflex`), defaults `mouse` / `preset` (drop the display mapping to `Mouse` / `Preset`, or map to lowercase).
- The export file name keeps `aimVer-<handle>-<date>.json` (brand).

## Keep (do not undo)
Shared Button/IconButton components and their looks, icons, tooltips, legends, setting hints (lowercase now), Start method options (`shoot to start`, `3, 2, 1`), the length row's removal, the `custom` tab label, delete-account `delete forever` and its guard, the Firefox raw-input fallback, built-in names mapped by id in history, aria-describedby links, contrast fixes, and every test that is not about casing.

## Guards
`labelCaseOk` returns to a lowercase rule: no capital letters except whole-word proper nouns (PROPER_NOUNS + any extra) — the inverse of the sentence-case check; `noSentences` strict mode keeps its other checks (no sentences, hints only where allowed, player text via data-player exempt). Every screen in the browser tests stays under the guard.

## Non-goals
No visual or layout change beyond what casing causes (re-check that buttons/legends/tabs that were sized for capitals still look aligned). Nothing under src/render or src/sim; arena pixels identical.

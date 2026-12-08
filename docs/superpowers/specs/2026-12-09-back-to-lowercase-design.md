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

## As built (2026-12-09)

Branch `lowercase`, from `main` 2702051 plus the design commit 33a017d. Two commits: `233d65b` (guard) and `7ca1b4c` (copy). Not pushed.

- **Guard.** `labelCaseOk` (`src/app/copy.ts`) is the lowercase rule again: no capital left once `PROPER_NOUNS` (providers, socials, Steam, the games, `aimVer`) and any `extra` are removed as whole words. `CAPITALISED`, `FIXED_WORDS`, `UNIT_WORDS` and `startsCapital` are gone (`Firefox` appears in no UI copy; the Display tab says `fps counter`). `noSentences` (`e2e/helpers.ts`) keeps its walk, punctuation, `[title]`, aria-label/placeholder and hint checks, now also running hints through `labelCaseOk`; the own-text capital-start check is dropped. The navbar wordmark (`aim<V>er`, three text nodes) is read whole through `.logo-word`. `e2e/copy-guard.spec.ts` now fails on capitals.
- **Copy.** Every string the clarity pass recased is lowercase, new strings included (hints, legends, `start method`, `shoot to start`, `delete forever`, `click a circle to start`, `copy Discord`). `DRILL_NAME` maps to lowercase names; `themeLabel` returns the id (`aimVer dark` / `aimVer light` for ice and frost); `MODE_LABEL` is `system` / `light` / `dark`; `gameLabel(null)` is `no game`; `PLATFORM_LABEL.website` is `website`; months `jan`…`dec`; banner names are their ids; the run card's `top 3%` is no longer capitalised (`og.ts` back to its pre-pass form) and the run card says `accuracy`. Share message: `i got 1234 in gridshot 30 s on aimVer`. Keys line: `r restart  f fullscreen  esc home`; the turn check: `enter it matches`, `n it does not`. The privacy page's body sentences stay sentence case (as before the clarity pass); its headings are lowercase.
- **Stored names.** Built-ins are `warm-up`, `precision`, `reflex` (history still maps by id). New mice and presets default to `mouse` / `preset`; `mouseLabel` / `presetLabel` now show a stored name of exactly `Mouse` / `Preset` (seeded during the sentence-case build) as `mouse` / `preset`, never rewriting the stored value.
- **Kept.** Buttons, icons, tooltips, legends, hints, start method, `custom` tab, delete-forever guard, raw-input fallback, aria-describedby, contrast fixes: unchanged apart from case. No file under `src/render` or `src/sim` changed.
- **Checks.** `tsc`, lint, vitest (3197 passed, 30 skipped), build: clean. Full Playwright suite (`--workers=2`): 689 passed, 15 failed, 188 skipped on the first run; 11 were test strings the rewrite missed (concatenated `FailedRetry` / `OfflineRetry` / `BestsUnranked` / `MouseLogitech…`, the wordmark `V`, a banner pill locator now ambiguous with its sr-only twin, a fixture label) and were fixed; 4 were 5 s first-load timeouts (`check.spec:39`, `clarity.spec:213`, `play.spec:209`, `play.spec:262`). The rerun of all 15 plus the guard spec and the stored-mouse test passed (308 passed). Look check `cp-before` vs `lc-after`: 0 changed pixels on all 56 stills. Owner sheet: `.superpowers/look/lc-sheet/{ice,frost}/` (35 screens each).

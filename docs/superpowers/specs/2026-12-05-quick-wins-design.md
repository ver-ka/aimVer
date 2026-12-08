# Quick wins: sens converter, percentiles, personal-best share, seasons, themes

Status: approved by the owner on 2026-12-05 ("yes it looks good"). This is the first of three projects; the order was agreed in conversation.
1. **Quick wins** (this document).
2. **Daily seed and odd modifiers:** a daily board, plus mirror, flashlight, memory, gravity and tiny in custom mode.
3. **Duels and ratings.** Players are rated on duel results.

## Intent

aimVer is "Monkeytype for aim", meant as a real product for other players and simpler than Aim Labs. The owner picked these ideas from a list of inspiration to make it stickier and easier to find:
- **The converter** brings in search traffic: people look up "valorant to cs2 sens" constantly, and the page leads into the finder.
- **Percentiles and the personal-best share button** give players something to show off and a reason to share.
- **Seasons** give a monthly reason to come back.
- **Themes** add the personal taste that is part of Monkeytype's charm.

Owner's words: "do all of it except for the coaching from our own data right now and leave out ghost too and heat maps … do everything else".

## Goals

1. **A public `/convert` page.** Enter a game, an in-game sens and a dpi. The page shows the cm/360 and the matching sens in every other game, using the verified values in `src/sens/games.ts`.
2. **Percentiles.** A verified ranked run shows `top N%` beside its rank: on the result screen, on the player's own leaderboard row, and wherever a profile shows a rank.
3. **A personal-best share button.** When a signed-in player sets a new personal best on a board and the run is verified, the result screen shows `share`. Run pages get a share image, so the link previews well in Discord and on X.
4. **Monthly seasons.**
   - A season is a UTC calendar month.
   - The leaderboards gain a `this month` period beside `today`, `this week` and `all time`.
   - Each finished month's top 3 of every board is kept as a podium. It shows on the leaderboards (`past seasons`) and on each podium player's profile.
5. **Themes.** Six more colour themes join ice and frost: four dark and two light. Every one meets the contrast rule. The `mode` setting and the navbar's sun/moon toggle stay; the player picks which dark theme and which light theme the mode shows.

## Non-goals (for this project)

- **Length modes.** They already exist: every timed drill has 15, 30 and 60 second boards (`src/account/boards.ts`). A target-count mode is dropped.
- Covered by later projects: the daily seed, the odd modifiers, duels and ratings.
- Dropped by the owner: coaching from the player's own data, a ghost of the best run, activity heatmaps.
- **Per-pair converter pages** for search engines (`/convert/valorant-to-cs2`). They are a possible follow-up, not this project.
- **Weekly or daily percentiles.** Only all-time ranks carry a percentile.
- **Themed play stages.** The play stage stays on the ice palette in every theme, as it does today. (Replaced: see 2026-12-07-share-theme-map-design.md.)

## Anti-goals (a failure even if it works)

- **Sentences, helper text or tooltips in the UI.** Copy stays labels and numbers only, lowercase except proper nouns (`src/app/copy.ts`).
- **A converter that presents an unverified value as fact.** A game's provisional fields show a `provisional` label.
- **A theme that fails contrast**: text below 4.5:1 or a control edge below 3:1 on `--bg`, `--bg2` or `--bg3`.
- **A season podium that disagrees with moderation.** A banned or hidden player, or a held or unverified run, never appears on one, even after the fact.
- **A share link or share image that exposes anything a signed-out visitor could not already see** on that run's public page.

## Constraints

These are the standing project rules (see the UI pass spec and the repo's history):
- **Colours** come only from the palette variables in `src/app/globals.css`. Every page works in every theme, dark or light.
- **Frozen versions.** `RULES_VERSION` stays 5 and `FINDER_RULES` stays 2. The `aimver` IndexedDB stays at version 2 and `aimver-finder` at version 1. Synced settings stay in `aimver.settings.v1`. The theme picks are this browser's taste and must be known before the first paint, so they live in their own localStorage keys beside `aimver.mode`, not in the synced settings.
- **The Supabase secret key** lives only in `src/server/**` and the owner's `scripts/*.mts`.
- **Migrations.**
  - 000001–000013 are not edited, and any new migration has PGlite tests.
  - The live `db push` happens after review, as before: audit the live policies, push, run the live checks, then deploy.
  - Deploys go to the Netlify test site from a clean scratch copy with `deploy --build`, then a `/_next/static` asset is checked.
- **Browser tests** run headless, with at most 2 workers, on port 3100, never port 3000.
- **Next.js 16:** `params` is a Promise in pages, a client page using `useSearchParams` sits in `<Suspense>`, and route handlers run on Node.

## Approaches considered

### Seasons
- **Picked: computed on read.** One database function returns a finished month's top 3 per board. It counts the way the boards do (verified, not hidden, not held, player not banned), over runs inside the month. Run rows are kept forever (only log files and old submissions are cleaned), so past months stay computable. Moderation applied later is honoured automatically. Nothing needs to run at month end.
- **Rejected: an archive table** filled by the daily scheduled function after each month ends. It would be stable and cheap to read, but a podium archived before a ban would keep the cheater unless the archive were re-filtered, and it adds a job that can fail silently.

### Themes
- **Picked: a dark pick and a light pick under the existing mode.** It keeps the sun/moon toggle (an earlier owner ask) and system-follow, and adds choice the way Monkeytype's "auto switch theme" does.
- **Rejected: one flat theme list replacing the mode.** It is simpler, but it breaks the toggle and following the system.

### Converter
- **Picked: a server-rendered page whose inputs live in the query string** (`/convert?game=valorant&sens=0.4&dpi=800`). It is shareable, indexable and prefilled from the link.
- **Rejected: a client-only tool.** It is invisible to search engines, which defeats its main purpose.

### Share
- **Picked: share the run page's link, with a new share image** for run pages. Discord and X show the card from the link, and there is no file handling.
- **Rejected: download a generated image.** It is extra UI, the image goes stale, and it doesn't preview as a link.

### Percentile
- **Picked: all-time only.** The server already returns `rank` and `total` for a verified run (`src/server/runs.ts`, `src/sync/send.ts`), so it is nearly free.
- **Rejected: per period.** It needs new rank queries for little gain.

## The design

### 1. Converter (`/convert`)

**What the player sees.** Inputs:
- `game`: a select over `GAMES`;
- `sens`;
- `dpi`.

Outputs:
- `cm/360` and `in/360`;
- a table with one row per game, holding the game's name and its sens at the same dpi (`sensFromCm360`, shown with `formatSens`). The source game's row is marked.

**Provisional and source labels.**
- A game whose yaw is provisional (`provisional` in `GameDef`) shows a quiet `provisional` label on its row.
- Each row has a small `source` link to the game's `source` URL, opening in a new tab with `rel="noopener noreferrer"`.

**The query string.**
- The inputs live in the query string. The page replaces the URL as the player types (no history spam).
- The server reads the parameters for the first paint, the page's metadata and its share image.
- With no parameters, it prefills from the player's settings (game, and dpi from the active mouse) when there are any, else Valorant, 0.4 and 800.
- Bad or missing values show `-` in the outputs. Never NaN.

**Matching.** By 360° distance only (`cm360FromSens` and `sensFromCm360`), the same as the finder. FOV matching is out of scope.

**Links in.**
- A `convert` card in the home `tools` section, beside the finder and custom cards. It shows the player's current cm/360 and in-game sens; whether it has a still is the builder's call.
- A `convert` link in the site footer.
- A `convert` link on the finder dashboard next to the in-game value.

**Metadata.**
- Title: `sens converter · aimVer`.
- The meta description is a short phrase naming the games, for example "mouse sensitivity converter: Valorant, CS2, Apex Legends, … by cm/360". The meta description is not on-screen copy, but keep it terse.
- A share image shows the conversion when the link carries parameters.

### 2. Percentiles

**The value.** `top N%`, where N = max(1, ceil(rank / total × 100)). It shows only when total ≥ 20, because a small board makes percentiles noise. This uses the all-time board's rank and total.

**Where it shows.**
- On the result screen's board line for a verified ranked run, after the rank: `#12 · top 4%`. Keep the line's current shape and add the percentile.
- On the player's own pinned or highlighted leaderboard row.
- On profile best cells that already show a rank.

**Implementation.** A pure helper (`percentileOf(rank, total)`) in one place, unit-tested at the bounds: rank 1, rank = total, total 19 and total 20.

### 3. Personal-best share

**When.** On the result screen, when the run is verified and is the player's new all-time best on its board.

**Detecting a new best (my call).**
- The submit result gains `newBest: boolean`.
- The server computes it in `src/server/runs.ts`: the run is verified, counted (not held), and its score beats the player's previous counted all-time best on that board, read with `bestOf` before the run is stored.
- An equal score is not a new best. A player's first counted run on a board is a new best.
- The client passes the flag through with the board status (`src/sync/send.ts`).

**The button.** `share`.
- Where `navigator.share` exists, it shares the run page's URL.
- Otherwise it copies the URL to the clipboard, and the label reads `copied` for 2 s.
- Signed-out or unverified runs show no button.

**The share image.** Run pages get one: `opengraph-image.tsx` plus `twitter-image.tsx`, as `/u/[handle]` has.
- Content: the drill, the length, the score, the accuracy, the player's handle and avatar, the rank and percentile when known, and the aimVer wordmark.
- Style: the ice palette, matching the profile share image's look (`src/app/u/og.ts` patterns).
- **Rank on the image (my call).** The rank and percentile appear only when this run is the player's current all-time best on its board, which is exactly the case the share button covers. For any other run the image shows no rank. The run page itself does the same: it never shows the best run's rank against a different run.
- **Missing, hidden, held or banned runs (my call).** These get the generic aimVer wordmark card, answering 200, as the profile share image already does for unknown or banned handles. No run data appears. The run page is client-rendered and always answers 200, so the image route follows the profile precedent rather than a status the page doesn't have.

### 4. Seasons

**The period.** Add `month` to the periods (`src/account/periods.ts`), labelled `this month`, starting at 00:00 UTC on the 1st. The board reads already take `p_since`, so the month period needs no new query.

**The podium function.** A new migration (000014) adds `season_podiums()`.
- **Every finished month in one call (my call).** It returns rows of month, board, rank (1–3), player id, handle, avatar URL and score, for every finished month from December 2026 on. The data is small (months × 13 boards × 3). `past seasons` uses all of it, and a profile filters it to one player. One function and one cached read cover both, instead of one call per month.
- **The counting rule is defined once (my call).** Today `board_ranked` has only a lower time bound (`p_since`), and the boards' rule must not fork. So the migration:
  - moves the rule (verified, not hidden, not held, player not banned, the player's best counted run, the boards' tie order) into one private helper that takes a time window (`p_since`, `p_until`);
  - re-creates `board_ranked` over that helper with `p_until` null;
  - builds `season_podiums` on the same helper.
  PGlite tests prove that `board_ranked`'s answers are unchanged across the existing fixtures. The helper is not callable by clients.
- Each player counts by their best counted run inside the month, with ties broken as the boards break them.
- It is callable by anon and authenticated, follows the existing board function's security pattern, and has PGlite tests:
  - counting rules;
  - month bounds at the edges;
  - ties;
  - a banned player removed after the month;
  - the current month absent.

**Leaderboards.**
- The period tabs gain `this month`.
- A `past seasons` view lists each finished month, newest first, with every board's top 3: the month (`nov 2026`), the board and the three names.
- The first season is December 2026. Until January there are no past seasons, so the view shows the `.state-empty` label `no seasons`.

**Profiles.** A `seasons` section lists the player's podium finishes, newest first: `dec 2026 · gridshot 60 · #1`, coloured with the podium colours. It is absent when the player has none.

**Caching.** Finished months only change through moderation, so cache them at the CDN for up to an hour, as the existing public reads do.

### 5. Themes

**Settings → display.** Keep `mode` (system, dark, light) and add two pickers:
- `dark theme`: ice (default), ember, moss, dusk, graphite;
- `light theme`: frost (default), paper, mint.

Each option shows its name and a swatch strip: `--bg`, `--fg`, `--blue`, `--red`, `--green`, `--yellow`. The picker uses the one selected-state vocabulary.

**Storage and first paint.**
- The picks live in localStorage (`aimver.theme.dark` and `aimver.theme.light`).
- The layout's inline pre-paint script (`MODE_SCRIPT` in `src/app/mode.ts`) is extended. It still sets `data-mode="light"` for light, and also sets `data-theme="<name>"` on `<html>` when the shown theme is not the default.
- A light page never flashes dark, and a themed page never flashes ice.
- Picks follow live changes across tabs the way the mode does.

**Palettes.**
- Each theme defines the same 17 variables as ice and frost, in `globals.css` blocks keyed by `[data-theme='…']`, which hold the light themes' values too.
- The play stage keeps ice: the `[data-sky]` block stays as it is. (Replaced: see 2026-12-07-share-theme-map-design.md.)
- The names are original and describe the colour:
  - ember: warm brown with orange accents;
  - moss: deep green;
  - dusk: violet;
  - graphite: neutral grey;
  - paper: warm off-white;
  - mint: cool green-white.
- Exact values are the builder's, under the contrast rule.

**Owner amendment (2026-12-06): a palette button in the footer.** The owner asked for this from tester feedback: "color palette bottom left that shows palette icon then theme name, and when you click it you can change stuff".
- **The button.** At the bottom left of the site footer, wherever the footer shows. It holds a palette icon and the name of the theme on screen.
- **The panel.** A press opens a small panel listing the dark themes, then the light ones. Each has its swatch strip and name, and a check marks the theme on screen.
  - Choosing one switches the page at once and keeps the panel open, so the player can try another.
  - Escape, a press outside, or a second press on the button closes it.
- **Mode.** A choice from the button also sets the mode to that theme's side, so a press always shows the theme pressed. *My call:* the settings pickers keep their plan behaviour and change only that side's pick, because the `mode` field sits right above them.
- **Names.** The two defaults read "aimVer dark" (ice) and "aimVer light" (frost), in the button and in the settings pickers. Stored values and `data-theme` keep the plain names. *My call*, from the feedback's names for them.
- The podium's gold, silver and bronze must stay distinct from one another in every theme.

**Tests.** The existing every-text-token contrast test (`e2e/nav.spec.ts`) runs over every theme. It checks text at 4.5:1 on `--bg`, `--bg2` and `--bg3`, and `--edge` at 3:1.

**Light-theme stills.** The home stills' light inversion keys on `data-mode="light"`, so it covers every light theme. Check paper and mint visually.

## Left to the builder (calls marked as mine)

- **Palette values for the six themes**, within the contrast rule. *My call:* the theme names and the four dark / two light split.
- **The convert card's layout**, and whether it has a still.
- **The percentile threshold** (20) and the rounding. *My call:* both as written.
- **The share image's exact layout.**
- **Whether `past seasons` is a period tab or a link on the leaderboards page.** *My call:* a link beside the period tabs.
- **File layout,** following existing patterns.
- **Decided after the builder check** (my calls, written into the sections above):
  - the submit result's `newBest` flag, where an equal score is not a new best;
  - the run share image shows rank only for the player's current best;
  - missing, hidden, held or banned runs get the generic wordmark card, as profiles do;
  - one `season_podiums()` covering every finished month;
  - the boards' counting rule moved into one shared helper.

## Verification

- Unit tests:
  - the percentile helper;
  - the conversion table built from `GAMES`;
  - query-string parsing;
  - the month period start;
  - theme parsing and the pre-paint script's output.
- PGlite tests for `season_podium`.
- e2e:
  - `/convert` round-trips its query string;
  - prefilling from settings;
  - `share` appears only on a verified new best, and copies the link;
  - `top N%` shows on a verified rank with total ≥ 20 and not below;
  - the `this month` tab;
  - `past seasons` empty;
  - a profile podium (with seeded data);
  - every theme renders home, settings, leaderboards and the finder with no contrast failure;
  - the pre-paint theme does not flash.
- The full suite, the build, the `.next/static` greps (no secret key) and the production 404s, as before.

## As built

What shipped where it differs from or adds to the sections above. Decision numbers are the plan's.

### Deviations and additions

- **Decision 1, percentiles.** `topPercent` is replaced by `percentileOf(rank, total)` = `max(1, ceil(100 × rank / total))`, integer first, null under 20 players. `percentileOf(1, 20)` is 5, with no rank-1 special case.
- **The 50% cap stays.** `topLabel` still shows nothing past 50%: rank 15 of 20 shows `#15` only. The spec does not revoke the old cap.
- **Decision 2, all-time only.** The pinned row shows a percentile for the `all` period only. Before, it showed the open period's.
- **Decision 5, seasons read.** `GET /api/seasons` proxies `season_podiums()` with the publishable key. Cache: `public, max-age=0, s-maxage=3600`, no stale-while-revalidate, so a ban clears within the hour. It is the one public read the CDN caches.
- **Decision 9, season lines.** A profile line reads `dec 2026 · gridshot 60 s · #1`, using the app's board label.
- **Decision 10, converter prefill.**
  - An unknown or missing `game` reads Valorant.
  - With stored settings and no parameters, the page also fills the in-game sens from the player's cm/360, not game and dpi alone.
  - The URL stays `/convert` until the player types.
- **Decision 11, converter image.** It is a route handler, `/convert/image`, because an `opengraph-image` file gets no search params. The canonical URL is `/convert`.
- **Decision 12, share cards.** The run and converter cards draw from `ICE`, a TS constant a unit test holds equal to the ice block. The profile card keeps its One Dark look.
- **Decision 13, avatar on the run card.**
  - It is fetched and inlined by the server: https or the fake's `data:`, PNG, JPEG or WebP. Only a fetched (https) avatar is byte-capped, at 256 KiB, within 2 s. `data:` avatars come from the fake backend only and have no byte cap.
  - A pixel limit was added: over 1024 px a side is refused and the initial is shown. Only PNG, JPEG (SOF0 and SOF2) and WebP headers are read.
  - The pixel bound applies to both fetched and `data:` avatars. Bytes and time alone do not bound decode cost.
- **Decision 14, theme pickers.** `.opt` radio cards, test ids `display-dark-theme-*` and `display-light-theme-*`. Swatch strips carry `data-theme`.
- **Decision 15, podium colours.** "Distinct" means a CIE76 ΔE of at least 15 for each pair of `--yellow`, `--silver` and `--orange`. Closest pairs: ice 16.1, frost 18.0.
- **Decision 16, convert card.** No still. Colour `var(--cyan)`. The tools grid is three columns.
- **Decision 19, profile percentile.** The header placement and each best cell show `top n%` beside `#rank` (`.pf-pct`). Cells without one keep even row heights: 80 px at 1440, 71 px at 390.
- **Decision 20, month replays.** A `this month` row whose run is neither an all-time nor a this-week best has no log, so no replay. The daily cleanup is not widened.
- **16 tokens, not 17.** The palette has 16 colour tokens plus `color-scheme`. The spec's "17 variables" counted the scheme.
- **P11, share frame.** `src/app/og/frame.tsx`, `ice.tsx` and `parts.ts` hold the palette-parameterised frame, wordmark, drill-colour and podium maps. The profile card's look is unchanged. A third drill-colour copy remains in `src/app/u/parts/Banner.tsx`.

### Palette values

| theme | side | `--bg` | `--bg2` | `--bg3` | `--fg` | `--blue` | `--yellow` | `--edge` |
|---|---|---|---|---|---|---|---|---|
| ice (aimVer dark) | dark | #1b2230 | #151b27 | #222b3b | #a9bad0 | #5cc2ff | #e5c07b | #647797 |
| ember | dark | #251e1a | #1e1815 | #2e2621 | #d2c0ad | #7fb8e6 | #f0c36b | #8a7462 |
| moss | dark | #18231e | #121c17 | #1f2c26 | #b5cabc | #6cc0ea | #e6c879 | #688a78 |
| dusk | dark | #201b2e | #1a1626 | #29233a | #c6bce0 | #82b6ff | #ecc77f | #7e72a3 |
| graphite | dark | #1f2022 | #18191b | #28292c | #c1c3c7 | #6db6f2 | #e4c47f | #76797e |
| frost (aimVer light) | light | #eef3f8 | #e3eaf2 | #f7fafd | #3b4b63 | #1a6ab2 | #846212 | #73869b |
| paper | light | #f5f0e7 | #ebe4d7 | #fbf8f2 | #4c4438 | #295f9c | #7f600e | #8c7f6b |
| mint | light | #edf6f2 | #e0eee7 | #f7fcfa | #35514a | #1b67a6 | #7f6316 | #6d8b7f |

Each holds text at 4.5:1 and `--edge` at 3:1 on `--bg`, `--bg2` and `--bg3`. The other tokens are in `src/app/globals.css`.

### The owner's palette button

- **Footer button.** A palette icon and the theme's name, at the footer's left. Its panel lists the dark themes, then the light.
- **Mode.** A pick from the button sets the theme and that side's mode, so a press always shows the theme pressed. The settings pickers change only their side's pick.
- **Names.** Ice reads "aimVer dark" and frost "aimVer light" in the button and the settings pickers. Keys, storage and `data-theme` keep the plain names.
- **Outside press.** It closes the panel and does not move focus. Escape alone returns focus to the button.
- **Hydration.** `.theme-ph` and the button are both 14 px high, so the footer does not grow when the button hydrates.

### Task 10, performance (owner: "optimize ... both")

Local, `next start`, three runs each, no backend. Baseline `1ffd7cd`, after `af38ae0`.

| fix | measure | before | after |
|---|---|---|---|
| A1 play start screen | FCP, no throttle, cold | 332 ms | 128 ms |
| A1 | Suspense client-render boundaries in the HTML | 1 | 0 |
| A2 three.js on the display tab only | settings first-load JS, brotli | 319,506 B | 209,414 B |
| A2 | `/privacy` cold wire | 407.3 KB | 267.7 KB |
| A3 profile reads | all data in, median, 150 ms per read | 1061 ms | 416 ms (741 ms if the last board differs) |
| A3 | read waves | 3 | 1 (2) |
| A4 static play and leaderboards | `/` and `/leaderboards` RSC prefetches hitting functions | 11 and 9 | 0 and 0 |
| A4 | `/play/nope` | 200 | 404 |
| A8 cache | `/sfx`, `/flags`, icons | `max-age=0` | `max-age=604800, stale-while-revalidate=86400` |
| A9 wordmark font | wire | 14.5 KB | 1.5 KB |
| B1 sound at idle | first start's click task | 130 to 195 ms | under 7 ms |
| B4 analysis after paint | tasks over 8 ms near the end | 23.6 to 41.8 ms | 19.4 to 21.0 ms |

- **Play first-load JS rose,** 204,271 to 328,490 B brotli, by design: three.js is listed with the page, not fetched after it.
- **Avatars and flags** are sized and lazy. The Discord size is 64 for the board's 20 px.
- **Deferred:** A3 part 3 (replace supabase-js public reads, about 70 KB JS and CDN-cached reads), A5, A6, B2 (InstancedMesh), B3 (render-scale setting), A10.

### Task 11, ranking fixes (owner's bug report, 2026-12-06)

- **Hold rule.** A run far over the top is held only on a board of 20 or more counted players (`holdsOverTop`, `PERCENTILE_MIN_TOTAL`). Inhuman checks are unchanged. `boardTop` replaces `topScore` in the store. The accounts spec's "Plausibility hold" line carries the owner's amendment.
- **Ticket wait.** A ranked start waits up to 2 s (`TICKET_WAIT_MS`) for its board's ticket, and on a cold load for the account in the same 2 s. The stage shows the cue `ranking…`. A ticket in the pool starts at once.
- **`unranked`.** Every unverified run reads `unranked` on the result's board line, where it read `-`. An unverified run is on no board, and `-` read as missing data.
- **Seasons labels.** `.ss-board` labels keep to their column at every width, by a subgrid.
- **Live data fix, 2026-12-06.** The owner's 4 held gridshot-15 runs were cleared by hand, with the owner's go.

### Seasons

- **Controls row.** Two flex rows. At 820 px and below `past seasons` sits beside the length switch.
- **Cost.** `season_podiums()` costs 13 board reads more per finished month. Anon can call it directly, past the 1 h CDN cache. Revisit when `season_podiums_at` passes 500 ms on the live project, or after 24 finished months.
- **A finished month can still change** for up to 2 h after it ends, within the ticket window.

### Final screens pass

- Shot at 1440 and 390 in ice and frost: `/convert` linked and bad, past seasons empty and filled, a profile with seasons, the result with `share`, settings display with the pickers, home. Also home at 1024, home and past seasons in ember and paper with the palette closed and open, the `ranking…` cue and an `unranked` result.
- **One fix:** the start cue overlapped the HUD's time at 390. Under 520 px it drops 44 px, clear of the numbers (`.start-cue-box`; e2e "the start cue clears the HUD").
- **Checked, no change:** `.tools` at 821 to 1101 px (no overflow, cards even), profile best rows (even), `.theme-ph` against the button (14 px both).
- **Left as is:** at 390 a season board's places wrap by what fits, two on a line for some boards and one for others. Nothing clips. Stacking them is a design call.

### Final checks (2026-12-06)

- **Suite.** vitest 2838 passed. Playwright, headless, 2 workers: 328 passed, 118 skipped, 2 failed. Both failures passed twice on their own: `profile.spec` "a malformed handle..." and `settings.spec` "at 1440 every settings tab...". Both were test-side races, fixed: the first used `window.__aimverFake` right after a `goto` that waits only for the server-rendered heading, and the second read a panel's box right after the tab switch re-mounted it. Each test now waits for the condition it needs.
- **Build.** Succeeds. `grep -rl SUPABASE_SECRET_KEY .next/static` prints nothing. `grep -rl sb_secret_` prints one chunk: supabase-js's own prefix check (`startsWith("sb_secret_")`), not a key. No `sb_secret_` followed by key characters appears. The build gate is the key-shaped grep: `grep -rlE 'sb_secret_[A-Za-z0-9_-]{20,}' .next/static` prints nothing. The bare `sb_secret_` prefix also matches supabase-js's own guard string, so it is not the gate.
- **Production, `next start -p 3100`.** `/dev/still/gridshot` and `/dev/replay` 404. `/convert?game=cs2&sens=1.2&dpi=400` 200 with `86.6`. `/leaderboards/seasons` 200, titled `past seasons · aimVer`. `/leaderboards/gridshot/15` 200, titled `leaderboard · aimVer`. All 19 board paths 200. `/play/nope` 404.
- **Unknown leaderboard paths 404 (final fix wave).** `src/app/leaderboards/[[...board]]/page.tsx` sets `dynamicParams = false`, so a path outside the 19 prerendered boards and `/leaderboards/seasons` is Next's 404, never rendered or cached. This closes Task 10's concern that unknown paths get one cache entry each, so no deploy gate is needed for it.

### Deploy gates, in order

1. **Audit the live policies,** as before: `storage.objects` scoped per bucket, and the public functions' grants match 000002 to 000013. Also read the live `board_ranked` (`pg_get_functiondef`) and its grants. It must equal the repo's definition before 000014, with no execute for anon or authenticated, because 000014 uses `create or replace`.
2. **Push `20261204000014_seasons.sql`** (the controller, after review). The migration goes first: the new app's `/api/seasons` calls `season_podiums`, and the old app runs unchanged on the new database because `board_ranked` keeps its signature and answers.
3. **Run the live checks** with `npm run live` (owner-authorised): the contract's seasons case through `/api/seasons`. Also `select * from season_podiums()` as anon.
4. **Deploy** to the Netlify test site from a clean scratch copy with `deploy --build`, then fetch a `/_next/static` asset.
5. **Post-deploy checks:**
   - `curl -I /api/seasons` twice: `s-maxage=3600` is honoured and the second answer comes from the cache.
   - The `/public` files return the week-long cache headers.
   - The run share card is served for a real run, once with a real provider avatar and once with a storage avatar.
   - Home page LCP is rechecked over HTTP/2. Locally, under throttling, it measured 252 to 292 ms.
   - A ranked start on a drill not played this session waits, then ranks.

These gates are recorded here, not run.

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
- **Themed play stages.** The play stage stays on the ice palette in every theme, as it does today.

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
- The play stage keeps ice: the `[data-sky]` block stays as it is.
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

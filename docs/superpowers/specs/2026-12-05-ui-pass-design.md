# aimver — UI pass: copy, navigation, home, general settings, profile pictures, rolling sens finder

Date: 2026-12-05
Status: approved by the **owner** (design below, 2026-12-05), who added: "go — if you feel like there is improvement you can do then do it". Everything marked **builder addition** is the builder's own, added under that licence; everything marked *builder's call* fills a gap the owner left. The rest is the owner's.

## Intent

aimver works, but it reads like a prototype in places: every word is lowercase even where a name wants a capital (`discord`, `valorant`, `kovaaks`), words stand in for icons (`home`, `sign out`), selected and unselected rows look alike (the mouse picker worst of all), the navbar carries links that belong on the home page, home is a row of five plain cards, the profile picture can only come from the sign-in provider, and the sens finder makes players come back on three different days before its result stops being "early". This pass makes the site feel finished and makes the finder something a player can use whenever they like: one session gives a final result, and every later session refines a rolling estimate that trusts recent play more. *(as built: newest-5 equal weights (`POOLED_SESSIONS` 5, `SESSION_DECAY` 1), see As built.)*

## Goals

### Look and wording (owner)

- **Proper nouns capitalized.** Discord, Google, X, Twitch, YouTube, TikTok, Steam, KovaaK's, game names (Valorant, Counter-Strike 2, Rainbow Six Siege, Overwatch 2, Apex Legends, Fortnite), country names, and brand names aimver itself writes. Everything else stays lowercase; `aimver` is always lowercase *(as built: the brand is `aimVer`, a proper noun in `src/app/copy.ts`; see As built, Owner changes)*. This **relaxes** the earlier "labels only, all lowercase" rule: the UI is still labels and numbers only (no sentences, helper text, tooltips, `title=`), but proper nouns take their capitals. The whole UI is swept.
  - *Builder's call:* aimver's own names stay lowercase: drill names (`gridshot`, `flicks`, `precision`, `tracking`, `clusters`), map themes (`white room`), banner names, `finder`, `custom`. They are aimver's labels, not names of outside things.
  - *Builder's call:* units and abbreviations stay as they are today (`dpi`, `cm/360`, `fov`, `bits/s`, `°/s`). Dates are numeric already (`12-03 14:02`), so no month names arise.
  - Player content (handles, bios, mouse names) is the player's own text and exempt, as before.
- **Icons where a word stands in for one,** drawn in code (inline SVG, `currentColor`, One Dark Pro tokens), each with an accessible name:
  - the aimver mark (the reticle of `src/app/icon.svg`) with the `aimver` wordmark is the home button; the `home` nav word goes *(as built: the aimVer cat mark and the Lexend Deca `aimVer` wordmark; see As built, Owner changes)*;
  - `sign out` gets an exit icon (icon and word in the account menu and on the account page: *builder's call*, since an icon alone in a two-row text menu reads as decoration; the word is its accessible name);
  - *builder addition:* the leaderboard pager's `prev` / `next` become chevrons, the mouse list's `remove` a cross, the profile's Discord `copy` a copy glyph; each keeps its word as its accessible name (`aria-label`), so tests that find them by name are unchanged.
- **"boards" becomes "leaderboard"** in every label, heading, link and page title (`leaderboard · aimver`, *as built `leaderboard · aimVer`*); the URL `/leaderboards` stays.
  - *Builder's call:* lowercase `leaderboard`, not `Leaderboard`: it is not a proper noun, and the owner's own page title is lowercase.
- **Privacy leaves the navbar** for a quiet footer on regular content pages. Not on the play pages, the turn check page, or the dev pages (the finder's arena is a fixed full-viewport stage and covers the footer during a session). The footer is in the server HTML of the home page (Google checks it). The privacy links in the sign-in card and the account menu go: the footer is on `/account` and on every page the menu opens from, so it covers both.
- **Clear affordance and hierarchy.** Every picker, list and toggle shows what can be clicked and what is selected:
  - selected rows and cards: filled card (`--bg3`), 1 px `--blue` outline, and a check mark;
  - segmented toggles (button groups of short options): filled and outlined, no check (a check in a 3-letter button is noise) — *builder's call*;
  - clickable cards and rows have a hover state and a pointer cursor; plain stat cards have neither;
  - the mouse picker: each mouse is one card; clicking anywhere on the card that is not a field or a button selects that mouse, and the selected card is filled, outlined and checked, so selecting a mouse plainly selects the whole mouse (name, dpi and all).
  - The audit covers: settings (game, mouse, start, length, crosshair toggles, display swatches and themes, hit sound), home's length bar, leaderboard filters (drill, length, period), history filters, custom presets and playlists, the account editor (country, banner, socials, show toggles), finder actions.

### Navigation and home (owner)

- **Navbar:** mark + `aimver` (home) · `history` · `leaderboard` · `settings` · account end (`sign in`, or avatar + handle with its menu). `finder` and `custom` leave the navbar. The setup chip (mouse, dpi, cm/360) stays.
  - *Builder addition:* at 390 px the navbar takes at most two lines (today it takes three); one is the aim, decided in the critique task.
- **Home is more comprehensive:**
  - the drill cards as today (best, rank, `start`), each with a low-opacity background still of that drill rendered in aimver's own arena;
  - a **finder card**: the current estimate (value and state, or `-`), the in-game value for the player's game, sessions played, and `open` to `/finder`;
  - a **custom card**: presets and playlists counted, and `open` to `/custom`;
  - both with their own stills (*builder addition*: the owner asked for stills on drill cards; the two new cards get them too, so the page reads as one set);
  - small section labels `drills` and `tools` (*builder's call*).
  - The stills never slow first paint (see Decisions).

### Settings (owner)

- A new **`general`** tab for gameplay behaviour: `start` (`first shot` / `countdown`) moves there from the mouse tab.
  - *Builder addition:* `length` (15 / 30 / 60, the same `durationMs` home's bar sets) joins it: it is behaviour, not display or sens. Nothing else in settings is behaviour (sound, display, crosshair, sens and mouse all have their tabs).
  - *Builder's call:* `general` is the first tab and the default (`/settings` opens it). Links that need another tab already name it (`?tab=sens`, `?tab=mouse`).
  - No new settings field: `start` and `durationMs` exist. Settings live in localStorage (`aimver.settings.v1`, repaired on load) and sync as one document, so nothing touches IndexedDB.

### Profile picture (owner)

- A player can upload their own avatar through the custom banner's pipeline: the client crops to a square and re-encodes (WebP, JPEG where the browser cannot write WebP), the server checks magic bytes and header-parsed dimensions, writes with the service role, rate-limits, stores at a path holding only the user id, and the URL carries `?v=<upload ms>` so the CDN copy is busted on change.
- `use Discord picture` (or Google, X: the provider the player signed in with) puts the provider's picture back and deletes the uploaded file.
- Moderation as banners: `npm run avatar:hide -- <handle>` (and `avatar:unhide`) — the owner's flag, the picture gone at once, no new upload while hidden; the player sees `hidden` on the account page.
- A new migration (`20261204000013_avatars.sql`, the next free number) adds the bucket, the claim function and columns, and widens the avatar check; PGlite tests in `supabase/tests`. The controller pushes it to the live database after review.

### Sens finder (owner)

- **No more days or early.** `DAYS_GOAL`, `daysText`, the `early` mark and `days n / 3` go everywhere (start screen, result, view models, tests). A result is final right after any session.
- **Optional sessions whenever.** Each new session updates a **rolling estimate** in which recent sessions weigh more (Decisions: rolling weights) *(as built: newest-5 equal weights (`POOLED_SESSIONS` 5, `SESSION_DECAY` 1), see As built.)* Accuracy on the simulated players is at least today's.
- **Different setups do not pool.** Sessions played at a different dpi or game pool apart.
  - *Builder finding:* the owner's design says this is existing logic; it is not. Today `pooledSessions` pools the newest five sessions of the current rules whatever their setup; the setup key only decides when a turn check is due. This pass adds it (Decisions: pool key).
- **The finder page** (left to the builder by the owner): the current estimate and its range up top, a small graph of the estimate over sessions, the session history list, and a big `new session` button. The raw input mark and the turn check stay as they are.
- `FINDER_RULES` stays 2 (block replay does not change). The `aimver-finder` database stays at version 1.

## Non-goals

- New drills, scoring changes, `RULES_VERSION` (stays 5), `FINDER_RULES` (stays 2), any change to replay or logs.
- A manual crop (drag or zoom) for avatars; animated avatars; avatars in the OG image.
- Deleting a single finder session (sync tombstones for one session are a separate change).
- Tracking blocks in the finder; per-game advice beyond converting the one cm/360.
- A light UI theme; changing the One Dark Pro tokens. *(As built: overridden by the owner's ice and frost palettes and light mode; see As built, Owner changes.)*
- Touching the privacy page's prose (it is the one page of sentences; its date and wording stay). *(As built: the uploaded avatar's facts are corrected; see As built, Final review fix wave.)*

## Anti-goals

- **A slower home.** The stills must not delay first paint or add WebGL to home.
- **A forged or foreign avatar.** No client may point its avatar at a file the server did not write, at another player's file, or at any other Supabase project's storage.
- **A worse finder.** The rolling estimate must not be less accurate, less honest in its range, or more often wrong in its state than today's pooled estimate on the simulated players.
- **Sentences sneaking back.** Capital letters are allowed for names; helper text, tooltips and `title=` still are not.
- **Losing stored sessions.** Old finder records (no weights, ratio 1.24, any setup) still load, show and pool by their own fields.
- **A busier navbar or louder pages.** Fewer words, same calm.

## Constraints

- Next.js 16, React 19, TypeScript, three.js, Supabase. Read `node_modules/next/dist/docs/` before Next code (static image imports: `01-app/01-getting-started/12-images.md`; `public` is served `max-age=0`: `03-api-reference/03-file-conventions/public-folder.md`; route handlers: `01-getting-started/15-route-handlers.md`).
- Never push to GitHub; commit locally on `overhaul`; no Co-Authored-By or "Generated with" lines; `AGENTS.md` is never committed.
- `RULES_VERSION` 5, `FINDER_RULES` 2, `aimver` IndexedDB v2 and `aimver-finder` v1 unchanged.
- One Dark Pro tokens (`src/app/globals.css`) *(as built: the ice and frost palettes; see As built, Owner changes)*; UI copy labels and numbers only, lowercase except proper nouns.
- Browser tests headless, at most 2 workers, port 3100, never port 3000, one Playwright run at a time (the stills script uses port 3100 too, never at the same time as the suite).
- The Supabase secret key only in `src/server/**` (and the owner's `scripts/*.mts`, which read `.env.local` on the owner's machine).
- Per-game sens values keep their verified sources (`src/sens/games.ts`); this pass changes how game names are shown, not their numbers.
- Migrations 000001–000012 are not edited; the new one has PGlite tests; the live push is the controller's after review.

## Approaches considered

### Proper-noun capitalization

- **A. One source of names (`src/app/copy.ts`) plus a test helper that enforces the rule (chosen).** Provider and platform labels, the proper-noun list, and `labelCaseOk(text)` (every capital belongs to a known name) live in one module; `noSentences` in the e2e helpers runs `labelCaseOk` on the view's text and labels. The sweep is enforced, not just done once.
- B. Sweep by hand and relax the e2e regex to allow capitals. Rejected: the next change can capitalize anything and nothing notices.
- C. CSS `text-transform: capitalize` on name spans. Rejected: `KovaaK's`, `YouTube`, `TikTok` and `X` are not title case; and the DOM text (screen readers, tests) would differ from what is shown.

### Footer placement

- **A. A `Footer` client component in the root layout, hidden by path (chosen).** `footerShown(path)` (pure, unit-tested) hides it on `/play*`, `/check*`, `/dev*`. Client components render on the server too, so the link is in the home page's HTML, as the navbar's link is today (the existing privacy test checks exactly this).
- B. A route group `(content)` with its own layout holding the footer. Rejected: moves most route folders, conflicts with every other task of this pass, and changes nothing a user sees.
- C. A footer added to each page. Rejected: easy to forget on a new page.

### Drill stills on the home cards

- **A. Rendered by a script through the real arena in headless Chromium, committed as small WebP files, imported statically (chosen).** A dev-only page (`/dev/still/<name>`, not found in production like `/dev/replay`) draws one scene with `createArena` and the default display, and hands back `canvas.toDataURL('image/webp')`; `scripts/stills.mts` drives it with Playwright and writes `src/app/home/stills/<name>.webp` (640 × 360, at most 24 KiB each). Home imports them statically, so Next serves them from `/_next/static/media/` with hashed names and immutable caching (files in `public/` are served `max-age=0`). They are CSS backgrounds behind the cards' text: they do not block first paint and need no WebGL on home. Regenerated by hand when the arena's look changes (`npm run stills`).
- B. Render at build time in Node with three.js. Rejected: needs a native headless-GL dependency on Netlify's builders.
- C. Render live on home with WebGL. Rejected: seven contexts or one shared canvas on the landing page; slower first paint and GPU cost for decoration.
- D. Hand-drawn SVG approximations. Rejected: the owner asked for stills from aimver's own arena.

### Avatar storage and the avatar_url check

- **A. The server writes a storage URL into `profiles.avatar_url`; a check ties its path to the row's own id and a trigger lets only the service role set such a URL (chosen).** Every public read (profile page, boards, runs, navbar) already returns `avatar_url`, so no read function changes. The check allows `https://<20 lowercase alphanumerics>.supabase.co/storage/v1/object/public/avatars/<this row's id>/avatar.(webp|jpg)?v=<digits>`; the trigger refuses any insert or update that sets a storage-shaped URL unless the role is `service_role` or `postgres` (*as built: or `supabase_admin`, a third maintenance role; migration 000013*), so a client cannot point its avatar at a file the server did not write, at another player's file, or at another project (the server builds the URL from its own `NEXT_PUBLIC_SUPABASE_URL`). A client may still set a provider URL or none, as today.
- B. A server stamp (`avatar_ext`, `avatar_at`) as banners have, resolved in every read. Rejected: `profile_page`, the board functions and `public_run` would all be recreated to compute the avatar; a large SQL change for the same result.
- C. Widen the check to any Supabase storage URL with the client's update grant left as is. Rejected: a client could point its avatar at an image on any Supabase project (no magic-byte check, no moderation).
- D. Revoke the client's update of `avatar_url`. Rejected: nothing would then let a client keep its provider picture current or clear it, and the check still could not pin the host.

### Square crop

- **A. A centre square crop, then scaled to 256 × 256 (chosen).** Upload happens at once, as banners do; the result shows at once and a new upload replaces it.
- B. A drag-and-zoom crop dialog. Rejected for this pass: a modal with handles and no words to explain it, for a 22 to 64 px picture.
- C. No crop (letterbox). Rejected: avatars are discs; bars would show.

### Rolling weights

- **A. Exponential decay by session index inside the weighted fit (chosen).** The pool is the newest `POOLED_SESSIONS` = 8 sessions of the current rules and setup; session k places from the newest (0 = newest) weighs `SESSION_DECAY^k` with `SESSION_DECAY` = 0.8 (half-weight after about 3.1 sessions). A block's weight in the fit is its session's weight times its flag weight (0.5 when flagged). The fit already is weighted least squares with an offset per session (`Fitter` takes per-block weights), so the offsets still absorb each session's level and the weights act only on the shared curve and drift; the bootstrap refits with the same weights, so the 80% range widens honestly when old sessions count for less. Weights 0.8^0..0.8^7 have an effective sample size (Σw)²/Σw² of about 6.4 sessions against today's 5 equal ones, so on a player whose best does not move, the estimate should be no noisier, while a player whose best moves (they adopt a new sens; the model's "bonus near the sens they use" follows it) is tracked sooner. The weights are deterministic, so every test stays seeded.
- B. Decay by age in days (half-life of, say, 30 days). Rejected for now: the simulated players have no clock, so it cannot be measured; it makes the estimate change while nobody plays; and it makes tests depend on the clock. A combined index and age weight is a later option.
- C. Keep equal weights over a sliding window (today's 5). Rejected: does not do what the owner asked ("recent sessions weigh more"). *(as built: newest-5 equal weights (`POOLED_SESSIONS` 5, `SESSION_DECAY` 1), see As built.)* No weighting passed the pre-registered bars, and the controller ruled to keep this window.
- D. A Kalman-style filter on the peak. Rejected: needs a model of how fast a best moves that nothing measures, and loses the per-block bootstrap the range relies on.

The values are checked on the simulator before they are kept (Decisions: rolling weights, acceptance).

### Finder page shape

- **A. One dashboard page with the result as a step after a session (chosen).** `/finder` opens on the dashboard (estimate, graph, history, `new session`); a finished session shows its result view (its own five values' diagnostics, `use`, `new session`, `back`) and `back` returns to the dashboard.
- B. Dashboard only, with the last session's diagnostics folded into it. Rejected: the diagnostics row belongs to one session and crowds the page.
- C. Today's start screen with a graph added. Rejected: the owner asked for the session history and a graph; the start screen has no room for either.

## Decisions

### Copy

- `src/app/copy.ts` holds: `PROVIDER_LABEL` (`Discord`, `Google`, `X`), `PLATFORM_LABEL` (`X`, `Twitch`, `YouTube`, `Discord`, `TikTok`, `KovaaK's`, `website`), `PROPER_NOUNS` (the two label sets' names, `Steam`, and every `GAMES` name from `src/sens/games.ts`), and `labelCaseOk(text, extra = [])`: removes each known name (and each of `extra`, e.g. country names) from the text, then the text must hold no `A-Z`.
- Game names show as `GameDef.name` (no `.toLowerCase()`): finder, profile setup card, settings, home finder card.
- `countryName(code)` returns the English name with its capitals and without full stops (`St Lucia`, `US Virgin Islands`); the flag's `alt` follows.
- `noSentences` (e2e) accepts capitals and the apostrophe in labels (`/^((?:[A-Za-z0-9 %'-]|(?<=\d)\.(?=\d)){1,32}|#[0-9a-f]{6})$/`) and asserts `labelCaseOk` on the view's text and labels.

### Navbar, icons and footer

- `src/app/components/icons.tsx`: `MarkIcon`, `SignOutIcon`, `CheckIcon`, `ChevronIcon` (`left` | `right` | `down`), `CrossIcon`, `CopyIcon`; 16 px default, `aria-hidden`, `focusable="false"`, stroke `currentColor` (the mark's dot `--yellow`, as in `icon.svg`).
- `src/app/components/chrome.ts` (pure): `NAV_LINKS` (history, leaderboard, settings), `navActive(path, href)`, `navShown(path)` (false on `/play*`), `footerShown(path)` (false on `/play*`, `/check*`, `/dev*`).
- The logo link is the mark plus `aimver`, `aria-current="page"` on `/`. Its accessible name is `aimver` *(as built: `aimVer`, the wordmark's text)*.
- The account menu holds `account` and `sign out` (with `SignOutIcon`); `privacy` leaves it. The account page's own sign out shows the icon too.
- `Footer` (`src/app/components/Footer.tsx`): one quiet line, `privacy` in `--dim`, brightening on hover and focus; `aria-current` on `/privacy`. Rendered in the root layout after `{children}`.

### Affordance vocabulary (CSS, `src/app/ui.css`)

- `.opt` — a selectable row or card: `--bg2`, 1 px `--line` border, pointer, hover border `--dim`; selected (`.on`, `[aria-checked='true']` or `[aria-pressed='true']`): `--bg3`, border `--blue`, and a `CheckIcon` (`.opt-check`, `--blue`) at its start.
- `.seg` — a segmented group (replaces the look of `.bar` and `.btns` toggles): selected is `--bg3` with a 1 px inset `--blue` ring and `--hi` text.
- `.btn` stays the action button; disabled actions keep `opacity: 0.5` and `cursor: default`.
- One focus ring everywhere: `:focus-visible { outline: 1px solid var(--blue); outline-offset: 2px }` for every interactive element in `.page`, `.nav` and `.foot` (*builder addition*; today a few controls miss the offset).
- The mouse picker: `role="radiogroup"` `aria-label="mouse"`; each card `.opt` holds a `role="radio"` button (`data-testid="select-<id>"`, `aria-checked`, visually the check), the name field, the dpi field and a `CrossIcon` remove button (`aria-label="remove"`); a click on the card outside its fields and buttons selects it.

### Settings

- `SETTINGS_TABS` = `general`, `sens`, `mouse`, `crosshair`, `display`, `sound`; `settingsTab(null)` is `general`; the Suspense fallback shows `general`.
- `GeneralSection` (`src/app/settings/sections/General.tsx`, `data-testid="general-panel"`): `start` (testids `start-first-shot`, `start-countdown`, as today) and `length` (testids `length-15000`, `length-30000`, `length-60000`), both `.seg` groups with `aria-pressed`.

### Avatars

- Files and limits (`src/account/avatarUpload.ts`): stored at `<user id>/avatar.<webp|jpg>` in a public bucket `avatars`; exactly 256 × 256 px; at most 64 KiB (65 536 bytes); WebP or JPEG by magic bytes; never animated. The player's file before re-encoding: PNG, JPEG or WebP, at most 8 MiB and 6000 px on a side (a phone photo fits). Re-encoding draws the centre square of the decoded first frame at 256 × 256, WebP at quality 0.85, JPEG where the browser cannot write WebP (Safari); nothing but pixels survives (no EXIF or GPS).
- Server (`src/server/avatar.ts`, `POST` / `DELETE /api/avatar`): the bearer checked before the body; the body read only up to 64 KiB; refused for no handle, banned, or hidden (403); one upload or removal every 30 s and 20 uploads a UTC day (`avatar_claim`, as `banner_claim`); stored under the sniffed type with `cacheControl` 300; the other extension removed; then `avatar_url` set to the bucket's public URL `?v=<ms>` *(as built: `avatar_url` is set first, then the other extension removed; see As built, Final review fix wave)*. `DELETE` holds the same slot, removes both files, and sets `avatar_url` to the provider's picture read from the auth user's metadata with the service role (normalised as the client does today: X's `_normal` upgraded to `_400x400`), or null when there is none; it answers the URL now shown *(as built: for a player with no profile it answers null at once, with no slot, read or write)*.
- The migration also adds `profiles.avatar_hidden` (the owner's flag, no client grant), and a check that a hidden profile holds no storage-shaped URL. The daily cleanup removes the files of hidden and banned players' avatars and files no profile's `avatar_url` names (one shard a day, as banners). Deleting an account deletes its avatar files.
- The client: `SessionUser.provider` (`discord` | `google` | `x` | null, from `app_metadata.provider`; `twitter` reads as `x`); `OwnProfile.avatarCustom` (the avatar is our storage URL) and `OwnProfile.avatarHidden`; `Backend.uploadAvatar(file)` and `Backend.removeAvatar()`; `avatarOk(url, storageOrigin)` accepts a storage avatar URL on the configured project's origin as well as the three provider hosts. The fake backend keeps uploaded bytes in its state and answers a `data:` URL, as its banners do.
- The account editor gains an `avatar` fieldset beside `banner`: the picture (64 px), `upload` (a file input's label), `use Discord picture` (shown while the avatar is custom), and one error label (`invalid`, `too large`, `too fast`, `hidden`, `failed`).

### Finder: pool key

- `PoolKey` = `{ dpi, gameId }` (`src/finder/setup.ts`); cm/360 is not part of it (the finder itself changes cm/360 through `use`). A session's key is its stored `dpi` and `gameId`.
- The pool for a new result is the newest `POOLED_SESSIONS` complete sessions of the current rules **with the new session's key**. The dashboard's current estimate, graph and next plan use the key of the current settings (active mouse's dpi, game). Sessions of other keys are listed in the history, dimmed, with their setup shown, and are not plotted.

### Finder: rolling weights

- As designed `SESSION_DECAY` = 0.8 and `POOLED_SESSIONS` = 8 (was 5); as built 1 and 5, see "As built", in `src/finder/estimate.ts` and `src/finder/flow.ts`. `sessionWeights(n, decay)` gives oldest-first weights, the newest 1. `estimate(sessions, { seed, refits, decay })` multiplies each block's flag weight by its session's weight, in the main fit and in every refit. `FinderEstimate.sessionWeights` records them (optional when read: older stored results lack it). `decay` = 1 with a pool of 5 reproduces today's estimate exactly (a test pins this).
- Server copies keep the newest 10 finder sessions (the existing prune), above the pool (5 as built); block logs stay pruned to the newest 5 sessions (`MAX_FINDER_LOG_SESSIONS`): the fit reads the stored block records, never the logs.
- **Acceptance (pre-registered).** A long simulation (`FINDER_LONG=1`) plays chains of 6 sessions, 40 seeds, all seven profiles, in two scenarios: *stationary* (the player keeps their own cm/360, as `simulate` does today) and *adopt* (after each session the player takes the result's `use` value as their own cm/360 when there is one, so the model's bonus near the used sens moves). Variants: today (decay 1, pool 5) and decay 0.7, 0.8, 0.9 with pool 8, and 0.8 with pool 6. Measured per session index: rms of ln(estimate / true best), share of found and flat ranges covering the truth, share reaching within 1% of the best, share of edges pointing the right way, found rate on a first session. The kept variant must, pooled over profiles, (a) in *stationary*, have rms no more than 0.005 above today's at every session index and coverage and near-best shares no more than 0.02 below; (b) in *adopt*, have rms at or below today's at sessions 4–6. Among variants passing both, the lowest *adopt* rms at session 6 is kept; 0.8 / 8 is the default if it passes. If none passes, the builder keeps decay 1 with pool 8 and reports. The numbers go into this spec's "As built" section. The short (two-session) pins are re-pinned with `PRINT_PINS=1`; the "overall" and "second session moves toward the best" tests keep their thresholds unchanged.

### Finder: page

- **Dashboard** (`data-testid="finder-start"`, kept so existing flows find it):
  - hero: `estimate` with the value big (`34.0` `cm/360`), its state beside it (`found`, `flat`, `edge slower` / `edge faster`), the 80% range small (`31.5 – 37.0` `80%`, open ends marked), the in-game value for the player's game (`Valorant 0.312`), `raw off` in the warning token when a pooled session lacked raw input, and `use` (sets cm/360 to the result's `use` value; reads `in use` and is disabled when settings already hold it; absent for an edge). Beside it, `your sens`: the settings' cm/360 and in-game value, and the `raw on` / `raw off` mark from the last lock.
  - graph (`data-testid="finder-graph"`): one point per pooled-key session in play order (x: session number), y on a log cm/360 scale; the range as a band, found results as filled dots, flat as hollow, edge as a chevron at the tested end pointing past it; a dashed line at the settings cm/360. Inline SVG, the history graph's tokens. Hidden below 2 sessions (a single dot says nothing the hero does not).
  - `new session` (`data-testid="finder-go"`): the big primary button; it runs the turn check when one is due, then the session, as `start` does today.
  - history (`data-testid="finder-history"`, rows `finder-session`): newest first: number, date (`dateLabel`), setup (`Valorant · 800 dpi`, `none` without a game), state and value, `raw off` when so; rows of other keys dimmed; the newest pooled session's weight is 1 and older rows show nothing about weights (labels only; the graph and the pool say enough).
  - empty state (no sessions): the hero shows `-` and the graph and history are absent; `new session` stands alone.
  - `reset` at the foot, with its `yes` / `no`, as today.
- **Result** (after a session): as today without `days` and `early`; actions `use`, `new session` (`data-testid="finder-next"`: replaces `again` and `continue`; the plan it starts is `nextPlan` of this result, which already centres on the estimate or shifts at an edge) and `back` (`data-testid="finder-back"`) to the dashboard.

### Home

- Card stills: `src/app/home/stills/<name>.webp` for the five drills, `finder` and `custom`, imported statically in `src/app/home/stills.ts`; each card sets `--still: url(...)` and draws it on a `::before` layer at about 0.16 opacity under a `--bg2` gradient, so text contrast holds (checked in the critique task: at least 4.5:1 for the score and labels).
- Scenes (`src/app/dev/still/scene.ts`, pure): each drill's targets from its own factory with a fixed seed at run time 0 (tracking: 1.2 s in, mid-path); `finder` the centre target and one flick target; `custom` a non-default gridshot preset (5 targets, radius 0.35). Default display settings (theme `aimver`), aim a few degrees off centre for composition; no crosshair.
- Finder card: `finderCardView(sessions, settings)` (pure, `src/app/home/finder.ts`) from the stored sessions of the current key (the newest's stored result), no estimate recomputed on home. *(As built: through `currentEstimate`, shared with the dashboard and the profile's card; see As built, Final review fix wave.)*
- Custom card: counts from `usePresets()` and the playlists store.

## Builder additions (each marked where it appears above)

1. `src/app/copy.ts` and `labelCaseOk` in `noSentences`: the capitalization rule is enforced by the suite.
2. Icons for the pager, the mouse list's remove and the Discord copy, each keeping its word as its accessible name.
3. Stills for the finder and custom cards too; section labels on home.
4. `length` in the `general` tab.
5. The pool key is implemented (it did not exist).
6. Pool of 8 with decay, chosen by a pre-registered simulation with an *adopt* scenario that today's tests lack. *(as built: newest-5 equal weights (`POOLED_SESSIONS` 5, `SESSION_DECAY` 1), see As built.)*
7. `use` and the settings line on the finder dashboard; one `new session` action replacing `again` / `continue`.
8. One focus ring and one empty-state style everywhere: lists with nothing in them show a single `.state`-style label (`no runs`, `no sessions`, `no presets`, `no scores`) instead of a blank or a lone dash.
9. A navbar of at most two lines at 390 px.
10. Avatars: the provider picture is restored by the server from the auth metadata (no client trust), the daily cleanup and account deletion cover avatar files, and an `avatar:hide` script mirrors `banner:hide`.
11. A final design critique with screenshots at 1440 and 390 of every page, fixed before the pass closes.

## Testing

- **Unit (vitest):** `labelCaseOk` and the label maps; `countryName` capitals; `navActive` / `navShown` / `footerShown`; `settingsTab` default; avatar rules (magic bytes, exact 256 × 256, 64 KiB, animation, PNG refused for storage, originals' limits, centre-crop maths); server avatar cores against the fake store (auth before body, limits, hidden, banned, no handle, DELETE restores the provider picture and removes files, rate limits); cleanup of avatars; the supabase store's avatar methods; map's `avatarOf` with the storage origin; finder `sessionWeights`, weighted estimate (decay 1 and pool 5 equals today bit for bit; a newer session pulls the peak towards its own; weights in every refit), pool key filtering, view models without days, dashboard view, estimate points, session rows; stills files (exist, RIFF/WEBP magic, 640 × 360, ≤ 24 KiB) and scenes; home finder card view.
- **Database (PGlite):** the avatars bucket row (public, 65 536, WebP and JPEG); no client policy on its objects; a client can set a provider URL or null but not a storage URL (own id or another's); the service role can set its own-id storage URL and not another id's or another host shape; a hidden profile refuses a storage URL; `avatar_claim` gap, day count and `no_profile`; grants (no client update of `avatar_hidden` or the claim columns; execute of `avatar_claim` for `service_role` only).
- **e2e (Playwright, headless, port 3100):** navbar links and order, the mark as home, no privacy in the nav, the footer link in the home page's server HTML and absent on play pages; leaderboard labels and title; capitals on game, provider and social labels; the mouse card selection (click on the card body selects; selected card checked); the general tab; avatar upload, too large, `use Discord picture`, hidden; the finder dashboard (empty, after one session, after three with the graph, a session of another dpi dimmed and not pooled), result actions, no days or early anywhere; home's finder and custom cards and stills present.
- **Screenshots and critique:** every page at 1440 × 900 and 390 × 844 (a new `e2e/ui-screens.spec.ts`, skipped unless `SCREENS` names a directory), reviewed against the quality bar (Monkeytype, KovaaK's), fixed, and re-shot.

## Left to the implementer

- Exact pixel sizes, spacing and the icons' paths within the tokens and the vocabulary above.
- Scene composition of each still (which targets in frame, aim offset), within "aimver's own arena, default look".
- The graph's tick choice and the band's opacity.
- Error copy within the label list given.
- File splits inside the named modules, test names beyond those the plan names.

## As built

### Deploy (gates on the live deploy, not on this branch's merge)

In this order:

1. **Audit the live `storage.objects` policies** and confirm each is scoped to one bucket. The avatars bucket's safety rests on no live policy being bucket-agnostic: an unscoped insert or update policy would let a client overwrite the very file whose URL the server approved, with bytes nobody checked.
2. **Push migration 000013** (`20261204000013_avatars.sql`).
3. **Run the live avatar cases:** an upload, a reset (`use <Provider> picture`), and the refusal of storage-shaped metadata (a storage URL in the auth user's metadata is never restored). They do not exist yet in `src/server/live.test.ts`: they are a gate to write and then run against the live project before the deploy.
4. **Deploy the app.** The order matters: from 306b8f3 on, the client (`PROFILE_COLUMNS`, `src/account/supabase/backend.ts`) and the server (`profileOf`) select `avatar_hidden`, so the app deployed before the migration fails every own-profile read, ticket and run submission with an unknown column. Migration first is safe: the old app keeps working on the new database.

And one more gate: the owner reviews the privacy page's wording (Final review fix wave, privacy) before the avatar feature goes live.

### Owner changes (f611aec, 2026-12-05)

The owner's own commit, after this spec was approved. It overrides the lines it names.

- **The brand is `aimVer`**, with a capital V. It is a proper noun in `src/app/copy.ts` (`PROPER_NOUNS`), so `labelCaseOk` allows it. The navbar wordmark, the tab titles and the profile's share card write it so. This overrides line 14 ("`aimver` is always lowercase") and the plan's lowercase brand. Names in code stay lowercase (`aimver.settings.v1`, the `aimver` IndexedDB, `aimver.mode`, the `__aimver*` probes).
- **A light mode, with the ice and frost palettes.** `src/app/globals.css` holds two palettes under the same token names: ice (dark, the default) and frost (light). The mode is picked under settings, display, `mode` (system, dark, light), kept per browser in localStorage `aimver.mode` (not a settings field), and applied before the first paint by the layout's inline script (`src/app/mode.ts`). Task 8b added the navbar's sun and moon toggle. The play stage keeps ice in either mode. This overrides Non-goals line 73 and the One Dark Pro tokens of Constraints line 90.
- **The cat mark replaces the reticle:** a winking cat with a crosshair eye, as the navbar mark (`MarkIcon`), the favicon (`src/app/icon.svg`) and the app icon (`src/app/apple-icon.png`). This overrides line 19.
- **The wordmark is Lexend Deca:** `aimVer` beside the mark, its V in blue, through `next/font` (fetched at build time, self-hosted at run time).

### Carried items (Task 13a, 2026-12-05)

- **Palette.** `--dim` is #8394ad (ice, was #7587a3) and #5a697f (frost, was #64748d), so information in it clears 4.5:1 on `--bg`, `--bg2` and `--bg3` in both palettes (ice 5.16 / 5.59 / 4.61, frost 5.00 / 4.60 / 5.33). `--line` is unchanged. It draws decorative rules and the outlines of text buttons, which WCAG 1.4.11 exempts. The HUD over a light sky also uses ice `--line` as label ink, so raising it would hurt those labels. A new token, `--edge` (ice #647797, frost #73869b), is at least 3:1 on all three backgrounds. It borders the controls whose edge is the affordance: text inputs, selects, colour wells and option cards.
- **Layout.** body is a flex column at least the viewport tall, and a regular page's `main` grows to fill it. The grid mains (`.lb`, `.pf`, `.ac`) stack their rows from the top (`align-content: start`); only the centred states (not found, gone, lost, sign in) centre. On a short page the footer sits at the bottom of the screen, which replaces the per-page `min-height: calc(100vh - 160px)` guesses. Settings is one centred 764 px column: the tabs and every panel share its edges, and fields keep their 360 px.
- **Controls.** A pressed `theme` toggle uses the one selected look: filled `--bg3`, a `--blue` border and `--hi` ink. The mouse radiogroup moves with the arrow keys (roving tabindex, wrapping). At 600 px and below, a mouse card gives the name the card's width and puts dpi and remove under it. The name field wraps instead of clipping: a one-row textarea sized to its lines, where Enter adds no line. A 33-character name shows whole at 390 on two lines; there is no length cap, and a longer name takes more lines.
- **Finder.**
  - A history row shows the session's own stored cm/360, flat results included, so a `use` changes no row.
  - The dashboard's `in use` comes from the settings alone and reads in `--dim`, so `new session` is the page's only blue action.
  - The x axis stays the session number, so another setup's session keeps its gap. The axis numbers only the sessions that have a point, at least 24 px apart, and always marks the newest.
  - A lone point draws its range as a 14 px bar; its dot is 9 px.
- **Empty states (line 221).** One empty-state style, `.state-empty`, at two weights. In a list's place (history's `no runs` and `no presets`) it is the quiet 14 px `--dim` row, at a row's size. The leaderboard's empty board is the page's whole answer, so its `no scores` takes `--fg` at the section labels' 16 px in the 72 px panel; the small dim label read as a glitch there. The 28 px `.state` heading stays for a page's own state (not found, offline).
- **No list shows `no sessions`.** The finder dashboard follows line 201: empty means the hero shows `-`, with no graph and no history, and `new session` stands alone.
- **Home.** The custom card counts the presets /custom lists, built-ins included. The week strip's placements and new bests take the cards' deepened frost gold and bronze.
- **Stills.**
  - flicks, precision, finder, tracking and custom were recomposed and drawn again. Their targets keep to the middle and the right of a card, clear of its title, figures, units, rank and start link at 1440 and 390; e2e/home.spec.ts reads the files under the real card text.
  - custom's back-wall outline is now out of frame on both sides.
  - ~~gridshot is unchanged. At 390 its lower left target sits behind `points` and `start`. No framing of its L (fov 18 to 26) clears the text there without the wall's edge running down the card's side.~~ Superseded: 13b recomposed gridshot (Design critique, Stills, below).

### Design critique (Task 13b, 2026-12-05)

There were three rounds of critique, shot from committed heads at 1440 and 390 in both modes. Round 1 found 5 major and 6 minor. Round 2 found 1 major and 2 minor. Round 3 found 1 minor. These are the changes from the design as written; the minors left, with reasons, are in the task's report.

- **Palette (frost accents, ice red).** Each frost accent is deepened towards `--hi` within its own hue, by the least amount that clears 4.6:1 on `--bg2`, the darkest light ground. That gives about 5.0 on `--bg` and 5.35 on `--bg3`.
  - red #b93a48 (was #cc3d4a)
  - green #34752d (#3d8a2c)
  - yellow #846212 (#a87708)
  - blue #1a6ab2 (#1f84dc)
  - purple #8f45b8 (#9447be)
  - cyan #167282 (#18808f)
  - orange #9a561f (#b9631a)

  Before, frost blue was 3.21 on `--bg2`, orange 3.56, yellow 3.26, green 3.56 and red 4.00. Those colours carry information: cm/360 and the in-game sens, ranks, the selected tab, `check`, errors and `delete`. Ice red moves from #e06c75 to #e0717a (4.45 to 4.61 on `--bg3`). `src/theme.ts` (the arena's target colour) keeps #e06c75. 13a's deepening for the home rank tag, the week strip and the profile placement stays. An e2e test (nav.spec) checks every text token against all three backgrounds in both modes. Placeholders, the only label on `paste code`, `name` and `dpi`, read in `--dim` at full opacity.
- **One primary action per page.** A page's primary takes the dashboard's blue ink and blue edge:
  - a finder result: `use` while it would change the settings, then `new session` once it is used, or on an edge, which has no `use`. A used result's `in use` is quiet, as on the dashboard.
  - custom's `new` (`.btn.primary`)
  - the account editor's `save` or `retry`, while there are changes

  Home stays without one: it launches sibling drills.
- **Crosshair settings.** Each part (inner, dot, outline) is a group, in the manner of the display tab: its toggle is a head over a rule, and its fields are indented 16 px under it, with short (96 px) number fields in the toggle's column. At 820 px and below a checkbox, sound's `mute` included, and the crosshair's colour well sit on their label's line.
- **Edges.**
  - The finder dashboard's history rows bleed 12 px at desktop widths, so their text keeps the column's edge. `reset`'s word sits on the edge.
  - History's recent list bleeds by its rows' padding plus their 2 px marker (14 px, 10 px at 820 and below), and the empty row and the phone's `recent` label match it.
  - The account editor's legends lose a legend's default 2 px inline padding.
- **Leaderboard.** The pinned own row's cells take the own row's opaque tint, so rows no longer show through it while it is pinned.
- **Copy.** Custom's delete asks with `delete` in red, then `yes` and `no`. It was `delete?`, which broke the labels-only rule.
- **Stills.** gridshot is recomposed, and this replaces 13a's note above. It is now 54 hits in, with the three targets standing in the grid's right column (fov 20, aim yaw -2.1, pitch 0.5), clear of the text and the rank at 1440 and 390. e2e/home.spec.ts now checks gridshot at 390 too. flicks keeps fov 22: under it, the back wall's left edge runs down the card's left side at 390 (fov 17–21 were searched).
- **Unit-test timing (not a spec change; recorded for the next builder).**
  - The diagnosis was CPU oversubscription. vitest's default of 7 workers on the M1's 4 performance and 4 efficiency cores, with other load, drove the load average to 28–47, and the heavy files ran at 5 to 8 times their time alone.
  - `vitest.config.mts` now runs 4 workers.
  - Three performance guards measure this thread's CPU time, the work, instead of the wall clock: the finder bootstrap (200 ms), the maximal clusters verify (1 s) and the busy-run analysis (500 ms).
  - The bulk tests in the sync engine, the clusters wave test and the schema's PGlite boot carry explicit limits, as their files' other bulk tests do.
  - Never run the unit suite beside a Playwright run, a build or the stills script.
- **Screens spec.** e2e/ui-screens.spec.ts settles each shot on `document.fonts.ready`, decoded images and CSS backgrounds, and two animation frames, plus the profile's own content for the profile shots. No fixed sleeps remain.

### Rolling weights (Task 9, 2026-12-05)

**Kept: `SESSION_DECAY` = 1, `POOLED_SESSIONS` = 5, today's rolling window: the newest 5 sessions of the same key, weighted equally.** No decay passed both bars, and neither did the larger pool. The pre-registered fallback, decay 1 over 8, fails stationary covered at session 6: 0.696 against today's 0.753, with a slack of 0.02. Adopt covered at session 6 is lower too, 0.662 against 0.704. Its point estimate gains a little (rms 0.160 against 0.178), but a range that covers the truth less often is the worse trade for players. The controller ruled on 2026-12-05 to keep newest-5 equal weights, which passes every bar by construction. This departs from Decision A (0.8, pool 8) and from the fallback the spec names. The code for rolling weights stays in place (`sessionWeights`, `estimate(..., { decay })`, `FinderEstimate.sessionWeights`, `SimOptions.decay` / `pooled` / `adopt`), so a later decay or pool is one constant plus a new pre-registered run. `src/finder/rolling.long.test.ts` asserts that every decay and the 1/8 pool fail a bar, and that the exported constants are the rule's pick.

Run: `FINDER_LONG=1 npx vitest run src/finder/rolling.long.test.ts`, 40 seeds × 7 profiles × 6 sessions, pooled over profiles (280 results per cell). Per pre-registration (preflight P19) the candidates were 0.7/8, 0.8/8, 0.9/8 and 0.8/6, and today is 1/5. 1/8 (the fallback) was played as well. Each cell gives rms of ln(estimate / true best), covered / ranged, near-best / ranged, and the share of peak throughput lost at the estimate and at the value `use` sets (keeping one's own sens on an edge). The two loss columns are a scratch measurement against smoothed truth curves (`truthCurve`, 30 000 flicks a grid value). They were not a bar. Edges pointed the right way in 0.974 of first sessions and in 1.000 of every later one, in every variant. The found share at session 1 is 0.061 in every variant: session 1 does not depend on the weights.

*stationary* (rms · covered · near-best · loss at estimate · loss at use)

| session | today 1/5 | 0.7/8 | 0.8/8 | 0.9/8 | 0.8/6 | 1/8 |
|---|---|---|---|---|---|---|
| 1 | 0.340 · 0.861 · 0.970 · 2.14% · 6.47% | 0.340 · 0.861 · 0.970 · 2.14% · 6.47% | 0.340 · 0.861 · 0.970 · 2.14% · 6.47% | 0.340 · 0.861 · 0.970 · 2.14% · 6.47% | 0.340 · 0.861 · 0.970 · 2.14% · 6.47% | 0.340 · 0.861 · 0.970 · 2.14% · 6.47% |
| 2 | 0.213 · 0.803 · 0.970 · 0.57% · 4.72% | 0.208 · 0.831 · 0.979 · 0.56% · 4.47% | 0.207 · 0.823 · 0.979 · 0.57% · 4.45% | 0.211 · 0.809 · 0.979 · 0.57% · 4.53% | 0.207 · 0.823 · 0.979 · 0.57% · 4.45% | 0.213 · 0.803 · 0.970 · 0.57% · 4.72% |
| 3 | 0.206 · 0.772 · 0.985 · 0.64% · 1.37% | 0.192 · 0.802 · 0.985 · 0.54% · 1.45% | 0.196 · 0.784 · 0.985 · 0.58% · 1.40% | 0.202 · 0.792 · 0.981 · 0.60% · 1.43% | 0.196 · 0.784 · 0.985 · 0.58% · 1.40% | 0.206 · 0.772 · 0.985 · 0.64% · 1.37% |
| 4 | 0.182 · 0.737 · 0.989 · 0.48% · 0.79% | 0.182 · 0.789 · 0.989 · 0.47% · 0.89% | 0.183 · 0.762 · 0.978 · 0.48% · 0.90% | 0.184 · 0.749 · 0.989 · 0.49% · 0.88% | 0.183 · 0.762 · 0.978 · 0.48% · 0.90% | 0.182 · 0.737 · 0.989 · 0.48% · 0.79% |
| 5 | 0.175 · 0.699 · 0.996 · 0.43% · 0.63% | 0.186 · 0.764 · 0.996 · 0.47% · 0.87% | 0.176 · 0.744 · 0.985 · 0.41% · 0.62% | 0.183 · 0.679 · 0.989 · 0.45% · 0.66% | 0.176 · 0.744 · 0.985 · 0.41% · 0.62% | 0.175 · 0.699 · 0.996 · 0.43% · 0.63% |
| 6 | 0.178 · 0.753 · 1.000 · 0.42% · 1.00% | 0.186 · 0.770 · 0.996 · 0.43% · 0.83% | 0.169 · 0.713 · 0.985 · 0.39% · 0.62% | 0.165 · 0.673 · 0.996 · 0.37% · 0.65% | 0.169 · 0.713 · 0.985 · 0.39% · 0.62% | 0.160 · 0.696 · 0.996 · 0.35% · 0.56% |

*adopt* (rms · covered · near-best · loss at estimate · loss at use)

| session | today 1/5 | 0.7/8 | 0.8/8 | 0.9/8 | 0.8/6 | 1/8 |
|---|---|---|---|---|---|---|
| 1 | 0.340 · 0.861 · 0.970 · 2.14% · 6.47% | 0.340 · 0.861 · 0.970 · 2.14% · 6.47% | 0.340 · 0.861 · 0.970 · 2.14% · 6.47% | 0.340 · 0.861 · 0.970 · 2.14% · 6.47% | 0.340 · 0.861 · 0.970 · 2.14% · 6.47% | 0.340 · 0.861 · 0.970 · 2.14% · 6.47% |
| 2 | 0.212 · 0.807 · 0.975 · 0.56% · 4.63% | 0.206 · 0.826 · 0.975 · 0.55% · 4.36% | 0.206 · 0.826 · 0.975 · 0.55% · 4.35% | 0.210 · 0.817 · 0.975 · 0.56% · 4.43% | 0.206 · 0.826 · 0.975 · 0.55% · 4.35% | 0.212 · 0.807 · 0.975 · 0.56% · 4.63% |
| 3 | 0.202 · 0.756 · 0.978 · 0.61% · 1.16% | 0.189 · 0.796 · 0.993 · 0.52% · 1.04% | 0.193 · 0.793 · 0.981 · 0.54% · 1.07% | 0.199 · 0.757 · 0.978 · 0.56% · 1.17% | 0.193 · 0.793 · 0.981 · 0.54% · 1.07% | 0.202 · 0.756 · 0.978 · 0.61% · 1.16% |
| 4 | 0.178 · 0.724 · 0.989 · 0.44% · 0.63% | 0.181 · 0.750 · 1.000 · 0.45% · 0.54% | 0.176 · 0.745 · 0.989 · 0.45% · 0.65% | 0.176 · 0.739 · 0.989 · 0.44% · 0.70% | 0.176 · 0.745 · 0.989 · 0.45% · 0.65% | 0.178 · 0.724 · 0.989 · 0.44% · 0.63% |
| 5 | 0.169 · 0.711 · 0.989 · 0.37% · 0.52% | 0.173 · 0.729 · 0.996 · 0.36% · 0.41% | 0.172 · 0.733 · 0.985 · 0.37% · 0.41% | 0.178 · 0.736 · 0.985 · 0.40% · 0.43% | 0.172 · 0.733 · 0.985 · 0.37% · 0.41% | 0.169 · 0.711 · 0.989 · 0.37% · 0.52% |
| 6 | 0.157 · 0.704 · 0.996 · 0.33% · 0.35% | 0.167 · 0.725 · 0.989 · 0.37% · 0.35% | 0.164 · 0.676 · 0.989 · 0.35% · 0.35% | 0.159 · 0.684 · 0.996 · 0.35% · 0.36% | 0.164 · 0.676 · 0.989 · 0.35% · 0.35% | 0.156 · 0.662 · 0.993 · 0.33% · 0.35% |

Bars (against today): (a) stationary: rms ≤ today + 0.005 and covered / near-best ≥ today − 0.02 at every session; (b) adopt: rms ≤ today at sessions 4–6.

| variant | result | adopt rms, session 6 |
|---|---|---|
| 0.7/8 | fails: stationary rms at 5 and 6; adopt rms at 4, 5 and 6 | 0.167 |
| 0.8/8 | fails: stationary covered at 6 (0.713 vs 0.753); adopt rms at 5 (0.172 vs 0.169) and 6 (0.164 vs 0.157) | 0.164 |
| 0.9/8 | fails: stationary rms at 5, covered at 6; adopt rms at 5 and 6 | 0.159 |
| 0.8/6 | the same as 0.8/8: a chain of 6 sessions never pools more than 6 | 0.164 |
| 1/8 (the larger pool, equal weights) | fails: stationary covered at 6 (0.696 vs 0.753) | 0.156 |

Notes for the next ruling:
- On throughput the decays did no harm. Mean loss at the value `use` sets over sessions 2–6: stationary today 1.70%, 0.8/8 1.60%, 1/8 1.61%; adopt today 1.46%, 0.8/8 1.36%, 1/8 1.46%. Loss at the estimate: 0.51% / 0.48% / 0.49% and 0.46% / 0.45% / 0.46%. The kept 1/5 is today's estimate, unchanged.
- The failing margins are within seed noise at 280 results per cell: the standard error of a share near 0.72 is about 0.03, and of rms about 0.01. Coverage at session 6 falls as more sessions pool (found results get narrower), so any pool over 5 fails the covered bar there, 1/8 included.
- 0.8/6 cannot differ from 0.8/8 over 6 sessions. A pool-size comparison needs longer chains.

### Final review fix wave (2026-12-05)

The fixes from the final whole-branch review, with the controller's rulings.

- **One current estimate.** `currentEstimate(sessions, settings)` in `src/finder/view.ts` gives the newest pooled session's stored result at the settings' key (`poolKeyOf({ dpi: activeMouse(s).dpi, gameId: s.gameId })`), and the pool behind it. The finder dashboard (`dashboardView` now takes the settings), home's finder card and the public profile's finder card (`finderCardOf(sessions, settings)`) all call it. Before, the profile card took the newest current-rules session at any dpi and game, so a player back at 800 dpi after one 1600 dpi edge showed the edge under an 800 dpi setup card. The card job reads the settings, and a local settings change already queues it again (`src/sync/engine.ts`). Settings taken from the account do not queue it, as before (preflight S10).
- **Avatar route.** An upload writes the file, sets `avatar_url`, and only then removes the other extension. A removal that fails still answers 200, and the daily cleanup removes the leftover that no `avatar_url` names. `DELETE` for a player with no profile answers `{ url: null }` at once: no auth read, no storage call, no write, and no slot.
- **Privacy page.** Factual corrections only, so line 74 no longer holds for these facts. An uploaded avatar is kept in aimver's own storage at Supabase and served from there. A provider's picture is still a link only. Deleting the account removes the uploaded avatar: `deleteUser` removes both files before the login goes, and stops if one is not removed. A cached copy may be served for up to 5 minutes (`cacheControl` 300), and a file still uploading as the account goes is an orphan for the daily sweep: one shard of 16 a day, once an hour old, so within 17 days. The page's date stays 2026-12-05, which is today's date. The owner reviews the wording before the avatar feature goes live (Deploy).
- **Leaderboard own row.** In frost, the own row's and the pinned row's tint is 8% of the drill's colour (ice keeps 12%). Every text in the row then clears 4.5:1 in every drill's colour: frost at least 4.51, ice at least 4.54. Before, frost was 4.27 to 4.33. e2e/boards.spec.ts reads every text in the row against its cell's fill, in both modes.
- **Primaries.** `.btn.primary:enabled:hover` (and the finder's `.fd-primary`), so a disabled primary keeps `.btn:disabled`'s look under the pointer, as custom's `new` does at the preset cap.
- **Mode toggle.** Its accessible name is always `light mode`, with `aria-pressed` true while the page is light. Before, light mode read "dark mode, pressed". The sun and moon are unchanged.
- **Palette.** The play stage's ice palette is declared once (`:root, [data-sky]`). The `[data-mode='light'] [data-sky]` copy had no effect, because frost matches only `<html>`.
- **Titles.** The tab titles and the profile's Open Graph text write `aimVer`: `aimVer`, `leaderboard · aimVer`, `privacy · aimVer`, `run · aimVer`, `<handle> · aimVer`, `not found · aimVer`, and the share card's `alt` and wordmark.
- **Avatar `hidden`.** The loaded `hidden` state shows without `role="alert"`, so it is not announced on every load of the account page. An action's error is still announced.
- **Left for after merge:** tests for the graph helpers and for the cross-tab mode path, and the wordmark hidden up to 820 px rather than only on phones.

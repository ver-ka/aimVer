# aimver — accounts, profiles and leaderboards

Date: 2026-12-04
Status: owner: "lets build the accounts/leader board i want to use [Supabase]" and "juts dive in with your own pick ... loop until you come up with something unique and critque youslef until it looks like something professional you can take example from like monkey type kovaaks i want it so you can show off profile and you can link your titter and stuff that dhould be like bare minium everything else is up to you". So every call below is the builder's unless marked **owner**. Project 2 of the build order (arena and drills, accounts and leaderboards, sens finder, duels).

## Intent

aimver is "Monkeytype for aim": a browser aim trainer and sens finder for other players, simpler than Aim Labs. Today everything lives in one browser. Players cannot carry their history to another PC, compare themselves with anyone, or show their scores off. This project gives them an account, a public profile they want to share, and leaderboards they can trust.

What makes it aimver's and not a copy:
- **Every board score is verified and inspectable.** The server replays the run's input log with the same deterministic simulation the game uses and recomputes the score. Clicking any score on a board opens that run's full result view (graph, hit map, stats), as the owner's own runs open today.
- **Sens is part of the identity.** Boards show each player's cm/360; profiles show a setup card (mouse, dpi, cm/360, game sens) and the player's sens finder result. Aim players compare sens constantly; KovaaK's shows it, Monkeytype has no equivalent.
- **Calm, Monkeytype-like pages.** Big numbers first, few colours, quiet tables, One Dark Pro tokens, labels and numbers only.

## Goals

### Accounts
- **Sign in is optional.** Every drill, custom mode, history, the finder and settings work signed out exactly as today, and stay local-first when signed in: the game never waits on the network.
- **Providers:** Discord, Google and X through Supabase Auth (OAuth). Discord first in the list (the audience lives there). Email sign-in is not offered (Supabase's built-in mailer is limited and needs SMTP setup).
- **Handle.** Chosen on first sign-in, before anything else syncs: 3–16 characters, `a-z 0-9 _`, unique case-insensitively, not on a reserved list (routes, `admin`, `aimver`, `support`, `null`, and similar). Changeable from the account page at most once every 30 days. The handle is the public name; there is no separate display name.
- **Profile URL:** `/u/<handle>`.
- **Sign out, delete account** (deletes the profile, runs, logs, settings, finder sessions and presets on the server; local data stays in the browser), **export** (a JSON download of everything the server holds for the player).
- The navbar shows `sign in` at its right end when signed out; signed in, the avatar and handle, linking to the player's profile, with `account` and `sign out` in a small menu.

### Sync
- **What syncs:** settings, run summaries, finder sessions, custom presets and playlists. Run logs upload only for runs submitted to boards (below), not for every run.
- **Local first.** A run is saved locally exactly as today, then queued for upload; the queue retries with backoff, survives reloads (stored in IndexedDB), and never blocks play or the result screen.
- **First sign-in on a device with local data:** local runs, finder sessions, presets and playlists upload and merge with the account by id (no duplicates). Settings: if the account has none, the device's settings upload; if it has some, the account's settings win and the device takes them (the player chose them before, on another PC). No prompt (labels-only UI; the rule is predictable).
- **Later sign-ins on another device** pull the account's data into the local stores, so history, bests and the finder work offline from then on.
- **Conflicts:** runs, finder sessions, presets and playlists are immutable or keyed by id with `updated_at`; newest `updated_at` wins. Settings are one document per account; newest wins.
- **History page** reads the same local stores as today, so it shows the account's history after a pull with no change in shape (the history spec asked for exactly this).

### Profiles
- **Public by default.** Anyone can open `/u/<handle>` signed out. A player can hide the setup card and the finder result; scores and boards are always public for a player with an account (a board needs names).
- **Header:** avatar (from the OAuth provider, or a generated initial on a tinted disc), handle, country flag (optional, ISO 3166 alpha-2, chosen by the player), joined date, and three numbers: runs, time played, and drills played.
- **Socials (owner: "link your twitter ... bare minimum"):** x/twitter, twitch, youtube, discord, tiktok, kovaaks (steam profile for KovaaK's), and one custom website. Each is entered as a handle or URL and stored as the platform's handle; the profile builds the link itself from a fixed URL pattern per platform, so no profile can carry an arbitrary link except the one website (shown with its domain, `rel="nofollow ugc noopener"`). Discord is a username, shown as text with a copy action, not a link. Icons: simple monochrome glyphs in the dim token, brightening on hover.
- **Bio:** up to 80 characters of the player's own text. (The labels-only rule binds aimver's own copy; a player's bio is theirs.) Plain text, no links.
- **Setup card:** mouse name, dpi, cm/360, game and in-game sens (from settings, converted as the settings page does), and the latest finder result (state and value, e.g. `finder 34.0 found`), each hideable.
- **Bests:** a grid of drill × length (15/30/60, clusters its own single board) with the best verified score, its all-time rank and top-percentile (`#12`, `top 3%`), and the date. Unverified bests (signed-out era, no log) show dim with no rank.
- **Activity:** a heatmap of runs per day for the last 52 weeks (Monkeytype-style), and a progress graph per drill (reusing the history page's graph).
- **Recent runs:** the newest 10, each opening its result view when its log is on the server.
- **Share:** `copy link` on one's own profile. The page has Open Graph and X card metadata with a generated image (Next.js `opengraph-image`) showing the handle, flag, best scores with ranks, and cm/360, in aimver's style, so a pasted link shows the player off.

### Leaderboards
- **Route:** `/leaderboards`, linked in the navbar between `finder` and `settings` as `boards` (*builder's call on the label*). Deep links: `/leaderboards/<drill>/<length>?period=`.
- **Boards:** one per default drill × length (gridshot, flicks, precision, tracking at 15/30/60 s; clusters one board at its own length). Only unmodified default drills at the current `RULES_VERSION`; custom presets and playlist steps never count.
- **Periods:** all time, this week (from Monday 00:00 UTC), today (from 00:00 UTC). One row per player per board and period: their best verified score in it.
- **Table:** rank, player (avatar, flag, handle linking to the profile), score, accuracy, cm/360, date. Top 100 per page with paging. The signed-in player's own row is pinned under the table when it is not on the page, with rank and `top n%`. Clicking a score opens that run's result view, read-only, from the stored log.
- **A board is a fixed width, quiet table** like Monkeytype's leaderboard, ranks 1–3 marked with a token colour, not medals.
- **Home:** each drill card shows the player's rank on its board for the chosen length, when signed in and ranked. (The "dashboard home in full" from the arena spec, kept small.)

### Verification (anti-cheat)
- **Board scores are written only by the server.** A finished, eligible run is submitted to `POST /api/runs` (a Next.js route handler on Netlify, Node runtime) with its summary and its log. The handler:
  1. checks the session (Supabase JWT) and that the player has a handle;
  2. checks eligibility: default drill and length, default params, no modifiers, current `RULES_VERSION`, not a playlist step, the run finished normally;
  3. checks the log's shape: sizes and caps (at most 2 MB, at most the length's event budget), times non-decreasing and inside the run, input event rate within a mouse's limits (at most 8000 events per second averaged over any second);
  4. replays the log with the game's own `replay()` and recomputes score, hits, shots and accuracy; the submitted numbers must match exactly;
  5. writes the run as verified with the recomputed numbers and stores the log (gzip) in Supabase Storage; then the boards read it.
- **Rate limit:** one submission per player per 2 seconds, and a daily cap (1000), enforced in the database.
- **Honest limits.** Replay verification stops forged and edited scores, not a bot that plays through the real input path. No claim of "cheat-proof" anywhere. The owner can hide a run or ban a player from boards with a flag in the database (Supabase dashboard); there is no admin UI in this project.
- **Older local runs** with logs (the newest 50 per device) go through the same endpoint on first sign-in, so a player's existing bests can rank if they verify. Runs without logs sync to history as unverified.

### Copy and look
- Labels and numbers only, lowercase, One Dark Pro tokens, `aimver` lowercase. No sentences, helper text, tooltips or `title=` in aimver's own UI. Error states are a label (`offline`, `taken`, `invalid`, `failed`) plus a retry where it makes sense.
- Reference quality bar: Monkeytype's profile and leaderboard pages (calm, typographic, big numbers), KovaaK's leaderboards (sens alongside scores). Not a copy of either's layout or branding.
- Works at 1440x900 and 390x844, on every map theme the display settings offer (pages use the UI theme, not the arena's).

## Non-goals
- Duels, friends, following, comments, chat, clans.
- Custom preset boards, a public preset browser.
- An admin UI, reports, automated cheat detection beyond replay and shape checks.
- Email or password sign-in.
- Push notifications, emails.
- Changing scoring, drills, `RULES_VERSION` 5 or the finder's rules.

## Anti-goals
- **The game waits on the network.** Any added latency in the run loop, or a result screen that waits on an upload, is a failure.
- **A forged score on a board.** A score the server did not recompute must never rank.
- **Leaking private data.** The email or provider id never appears on any page or API response; the secret key never reaches the browser.
- **Arbitrary links on profiles** (phishing): only per-platform handles plus one shown-domain website.
- **A busy page.** Profiles and boards stay calm, readable and fast.
- **Losing local data.** Signing in, out, or deleting an account never deletes the browser's own runs.

## Constraints
- Supabase (**owner**): Auth, Postgres with row-level security, Storage. Free tier. The project is created by the owner; keys live in `.env.local` (git-ignored) and Netlify environment variables. The secret key is used only in server code.
- Hosting stays Netlify (the approved test site). Route handlers run in Netlify's Node functions.
- Next.js 16 (read `node_modules/next/dist/docs/` before writing Next code), React 19, TypeScript, existing stores in IndexedDB (`aimver` stays at version 2; new local stores go in a new database or localStorage, never a version bump of `aimver`).
- No Docker on the build machine: no local Supabase stack.
- Browser tests headless, one Playwright run at a time, 2 workers, port 3100; port 3000 is the owner's preview.
- Never push to GitHub; commit locally on `overhaul`.

## Approaches
- **A. Supabase Auth + Postgres + Storage; verified writes through a Next.js route handler on Netlify (chosen).** The verifier imports the game's own simulation directly (same TypeScript, Node runtime), is unit-testable with no network, and keeps one runtime. Reads (boards, profiles) go straight from the browser to Supabase under row-level security; client-owned data (settings, finder sessions, presets, playlists, unverified run summaries) is written by the client under RLS; verified runs only by the server with the secret key.
- B. Supabase Edge Functions (Deno) as the verifier. Rejected: a second runtime and bundling step for the simulation, and no way to run it locally without Docker or Deno.
- C. The browser writes scores directly under RLS. Rejected: anyone could post any score.

## Data model (builder refines)
- `profiles` (id = auth user id, handle citext unique, avatar_url, bio, country, socials jsonb, show_setup, show_finder, handle_changed_at, banned, created_at). Public read of public columns through a view; owner-only update of their own row; handle rules in a check constraint plus the reserved list.
- `runs` (id = the client's run id, user_id, the summary fields, verified, hidden, log_path, created_at). Public read of verified, non-hidden runs of non-banned players; the client may insert/update only its own unverified rows (`verified = false` enforced by policy); only the server writes `verified = true`.
- `board_entries` or a view/materialised view over `runs`: best verified run per (player, drill, length, period). Builder picks the shape that keeps a top-100 read and a rank lookup fast (an index on (drill, length, score desc) and a `rank()` window, or a maintained table updated by the verifier).
- `settings`, `finder_sessions`, `presets`, `playlists`: owner-only rows keyed by (user_id, id) with `updated_at`.
- Storage bucket `logs`: public read for logs of verified runs (so anyone can open a board run's result view), written by the server only.
- `submissions` rate-limit bookkeeping.
- Migrations as SQL files under `supabase/migrations/`, applied with the Supabase CLI (`npx supabase db push`) using the database password.

## Testing
- **Unit (vitest):** handle and socials validation and link building; eligibility, log shape checks and replay verification (forged score, edited log, modified params, wrong rules, oversize, too-fast input, playlist step, clusters); sync queue (retry, backoff, ordering, survives reload); merge rules on first sign-in; period boundaries (UTC Monday, midnight); rank and percentile maths.
- **Database:** migrations and RLS policies tested against a real Postgres where possible without Docker (PGlite with a stub `auth` schema is the builder's first choice); policies must be shown to deny: inserting `verified = true` from a client, reading another player's settings, editing another's profile, reading hidden runs.
- **e2e (Playwright):** against a fake backend (an in-process stand-in behind the same client interface, selected in e2e mode) for sign-in, handle claim, profile edit, profile view signed out, boards, own-row pinning, opening a board run's result view, offline queueing, sign out. A small live smoke test against the real project runs only when keys are present and is never part of the default suite.
- **Screenshots:** profile (own, other, empty, with every social), account page, handle claim, boards (each period, pinned own row, empty), the OG image, at 1440x900 and 390x844.
- **Design critique loop (owner: "critique yourself until it looks professional"):** after the pages work, at least two rounds of screenshot review against the quality bar (Monkeytype, KovaaK's) with fixes, recorded in the ledger.

## Rulings after the builder check (builder's calls; they override anything above)

1. **Server-issued seeds for ranked runs.** The simulation ships in the bundle, so a script could build a perfect, replay-valid log offline. A ranked run therefore needs a single-use **ticket** from the server: `POST /api/tickets` returns a signed ticket holding a seed, the drill and length, the player and its issue time. The client keeps a small pool (3 per drill and length the player is on, refilled in the background when the page loads and after each use), so starting a run never waits on the network. A run started without a ticket (offline, signed out, pool empty) plays exactly as today with a local seed and is history-only. On submission the server checks the ticket's signature, that it is unused, that it matches the run's seed, drill and length, and that real time has passed: submission ≥ issue time + run length − 2 s and ≤ issue time + 2 h.
   - **Plausibility hold.** A verified run is written `held` instead of public when it beats the current all-time #1 on its board by more than 10%, or when its log looks inhuman by fixed checks the builder pins in tests (at least: the median time from a target's appearance to the first input after it under 80 ms over 10 or more targets; no input at all between kills on 5 or more consecutive kills; a run with zero sub-count jitter, i.e. every move event identical in size). A held run counts for nothing until the owner clears the flag in the Supabase dashboard. The player sees their own held run as `held`.
     - *Owner amendment, 2026-12-06:* the more-than-10%-over-#1 rule applies only on a board with at least 20 counted players, the same threshold as percentiles. On a board with only a few players, #1 says nothing about what is plausible: the owner's honest gridshot 15 runs were held behind a friend's 2750. The inhuman-log checks apply on every board. The same day, a ranked start may wait up to 2 s for its board's ticket instead of playing unranked without a word, and an unranked result says so.
   - *As built:* the reaction check is the median kill time (time between kills); for flicks it is a target's appearance to the first click after it, hit or miss, ignoring a click under 50 ms after the previous hit (a double tap or switch chatter). On a 1000 Hz mouse the first *move* after an appearance is about 1 ms away, so a move-based reading would hold every human.
   - *As built:* the shape checks also cap clicks (at most 20 per second over the run and 30 in any second), so one submission cannot cost seconds of server CPU, and refuse unknown cfg keys and events after a run's replayed end.
   - **Backfill:** older local runs (client seeds) sync to history as unverified and never rank.
   - Honest limit stays: a bot that plays through the real input path in real time can pass. No claim of cheat-proof.
2. **Logs on the server.** Every eligible run with a ticket is submitted and verified (cheap; its summary is kept). Its log is **stored only when the run is the player's best for its board in the all-time or weekly period** at write time; a scheduled cleanup (a Netlify scheduled function, daily) deletes stored logs that are no longer such a best. Daily-board bests and recent runs open their result view only when their log is still stored.
   - **Wire format:** a compact encoding (times as delta microseconds and move counts as zig-zag varints, kinds packed), gzipped; the server decodes it to the existing `RunLog`. The cap is 4 MB encoded and compressed per submission (under Netlify's 6 MB function body limit), which fits an 8 kHz mouse at 60 s. Raw-event budget: at most 8000 events per second averaged over the run and 16000 within any single second.
   - Free-tier budget: about 150 KB per 60 s run at 1000 Hz; the builder reports the measured size.
3. **What is public.** Public: verified, non-hidden, non-held runs in full; and for every synced run of a player only (date, drill, length) for the heatmap and the counts (runs, time played, drills played). Unverified scores are private to their owner. The profile's bests grid, recent runs and progress graph use verified runs only; the dim "unverified best" cells are dropped.
4. **Cross-engine replay.** A submitted run whose replay does not match exactly is not ranked (kept as an unverified summary), with the mismatch recorded server-side for the owner. A determinism test replays fixture logs in Playwright WebKit and Firefox and compares every result with Node's; if any engine differs, the builder reports it and that engine's runs simply do not rank — the simulation is not changed in this project.
5. **Supabase project and OAuth.** The owner is creating the project and putting keys in `.env.local`. The build runs against the fake backend first; live steps (migrations, the smoke test, OAuth on the test site) run once the keys exist. Redirect allow-list: the Netlify test site, `http://localhost:3000`, `http://localhost:3100`, and later `https://aimver.gg`. The build ends with a written, step-by-step setup checklist for the owner covering the Discord, Google and X OAuth apps, Netlify environment variables, and the scheduled cleanup.

- 2026-12-05 owner: sign-in providers are Discord, Google, X (GitHub dropped). The avatar host list swaps `avatars.githubusercontent.com` for `pbs.twimg.com` (migration 12); X's `_normal` picture is upgraded to `_400x400`.

## Additions (2026-12-04, owner: "add the your week strip too", "make sure you can add banners", banners: "Both")

### Your week (home)
- Signed in only; signed-out home is unchanged. A compact strip above the drill cards: runs this week, time played this week, drills played this week, days active this week (UTC week from Monday, as the boards), and the player's best placements (e.g. `#3 gridshot 30 s`), plus `new best` count this week when there is one.
- Built from local history (the IndexedDB runs, which the account pull fills) and the ranks the home cards already read. Home never waits on the network; the strip renders local numbers at once and ranks fill in.
- Labels and numbers only.

### Profile banners
- A wide banner across the top of `/u/<handle>` (behind or above the header card), chosen on the account page.
- **Built-in banners:** a set of aimver-made banners drawn in code (SVG or CSS: patterns, gradients, drill-themed motifs in One Dark tokens). No image files from third parties. Default: none (the plain card).
- **Unlockable banners:** earned by placement, e.g. `podium` (holds a top-3 all-time rank on any board), `top 10`, and one per drill for a #1. A player may select one only while they qualify; the profile read enforces it at display time (a banner whose condition no longer holds shows as the default), so the selection cannot be forged.
- **Custom upload:** PNG, JPEG or WebP only (no SVG, no GIF), at most 1 MB and at most 3000×1000 px, stored in a public Supabase Storage bucket `banners` at `<uid>/banner.<ext>` (one per player, replaced on upload), written only by the owner under a storage policy, bucket `allowed_mime_types` and `file_size_limit` enforced. Shown with `object-fit: cover`, decorative (`alt=""`).
- **Moderation:** `profiles.banner_hidden` (owner-only flag in the dashboard, like `banned`) hides a custom banner everywhere; the player sees their banner as `hidden`. The owner checklist documents it.
- The share card (OG image) uses built-in and unlocked banners; custom uploads are not drawn into the OG image (no third-party image decoding on the server).

## Left to the builder
- Exact table, view, index and policy shapes; whether boards are views or a maintained table.
- The fake backend's shape and the client interface it shares with Supabase.
- Page layouts within the labels-only style; icon drawing; the OG image layout.
- Reserved handle list contents; backoff timings.
- How the account page is reached (a settings tab `account` or its own route).

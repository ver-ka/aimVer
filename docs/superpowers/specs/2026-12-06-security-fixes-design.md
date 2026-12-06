# Security fixes: design

Date: 2026-12-06. Branch `overhaul` at `7dde7bc`.

Input: the security report of 2026-12-06 (`CLAUDE-SECURITY-RESULTS.md`, findings F1 to F8, F10 and F17), each claim checked against the code. The owner's decisions bind. Where a decision needed the nearest workable design instead, "Calls made" says so.

## Intent

Close the report's findings without losing anyone's data:

- No provider id on any public page or API answer.
- The server does no work on a file a player chose from outside aimVer's storage.
- A banned player's avatar does not survive in storage.
- A few new accounts cannot fill the database.
- A closed day, week or season stays closed.
- A ban survives account deletion.
- A removed player's share card is gone within ten minutes.
- The privacy page says what is public.
- No other site can frame aimVer.

## Goals

1. `profiles.avatar_url` holds only a URL in aimVer's own `avatars` bucket, or null. No public read returns anything else.
2. The share-card server fetches only aimVer's own storage avatars, and refuses a JPEG with more than 32 scans.
3. The avatar cleanup removes a banned or hidden player's files on the flag alone. It takes a storage path only from an exact raw-string match.
4. A new account starts with a small allowance for client-written runs and docs. The allowance grows each day up to today's caps.
5. A verified run's `at` is never earlier than its ticket's issue time plus the replayed run length. It is never earlier than the start of the UTC day on which it was submitted.
6. Deleting a banned account keeps a hash of each of its sign-in identities. A new profile with one of them starts banned.
7. A share card is kept ten minutes at the CDN and is never served stale.
8. The privacy page does not promise that dpi is hidden.
9. Every page and route answers with `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'` and `Referrer-Policy: strict-origin-when-cross-origin`.

## Non-goals

- A full Content-Security-Policy.
- Taking degPerCount out of replays, or closing the logs of hidden setups. F6 and F17 change wording only, and the public replay stays.
- A per-user write rate limit or capacity alerts. F2 gets an allowance and an owner script.
- A button to bring the provider picture back after a removal. The player uploads it instead.
- CDN purges on ban, stored season podiums, or drawing the card under a time budget.
- Re-encoding uploads on the server. The upload rule is unchanged.

## Anti-goals (a failure even if it works)

- An existing player loses a picture because a fetch was blocked or the network was down. Only a picture that is gone or unusable is cleared.
- A first sign-in drops local runs.
- An account deletion is refused.
- A migration breaks the running `7dde7bc` app.
- The server fetches a URL a player chose.

## Where the report is wrong

- **F5, "a second way in".**
  - The claim: DELETE `/api/avatar` stores the normalised href of a crafted `user_metadata.avatar_url`, and this keeps a banned player's files.
  - It does not. The normalised href of `https://cdn.discordapp.com/storage/v1/object/public/x/../avatars/<id>/avatar.webp` is `https://cdn.discordapp.com/storage/v1/object/public/avatars/<id>/avatar.webp`. That href contains the literal `/storage/v1/object/public/avatars/`, so `hiddenAvatars`' LIKE filter matches it, and stage 1 removes the files and clears the URL.
  - Only the raw PATCH works, because it skips normalisation (WHATWG parsing, checked with Node: `..`, `%2e%2e`, `\` and a tab all resolve to the bucket path).
- **F3, where the host limit sits.**
  - The report says the card fetches from the three provider hosts. In fact `avatarSrc` in `src/server/og.ts` fetches any https URL.
  - The three-host limit comes only from the database check (000012 and 000013). The card's own code trusted the reads entirely.
- **F2, why verified writes are exempt.**
  - Verified writes run inside security-definer functions, so `current_user` is `postgres` and the quota triggers' `current_user = 'authenticated'` condition is false.
  - The outcome the report gives is right; the reason is this one, not a separate role path.
- **Context, not an error.**
  - **F8, "no netlify.toml":** this holds for the repository only. The deploy copy has one, outside the repo.
  - **The stale comment in `src/account/fake/limits.ts`:** it says a `quota` answer "is not retried". The sync engine in fact holds that kind for a day and tries again (`src/sync/send.ts`, `fullUntil`).

## The fixes

### F1 and F10: avatars are copies in aimVer's storage

**What changes**

- **At handle claim:**
  - The claim insert no longer carries `avatar_url`.
  - After a successful claim, the browser downloads the session's provider picture: `fetch` with `mode: 'cors'`, `credentials: 'omit'` and `referrerPolicy: 'no-referrer'`, within 5 s.
  - It sends the picture through the existing upload: `Backend.uploadAvatar`, then `checkAvatar`, which re-encodes it to a 256 px JPEG of at most 64 KiB (a WebP as first designed; see "As built"), then POST `/api/avatar`.
  - On any failure the player has no picture.
  - The request asks for the picture's 256 px size where the host offers one: Discord `?size=256`, Google `=s256-c`, X `_400x400`.
- **Removal:** DELETE `/api/avatar` sets `avatar_url` to null and answers `{ url: null }`. `ServerStore.providerAvatar` goes. The picker's reset button reads `remove`.
- **Public reads:**
  - `profile_page`, `board_window` and `public_run` return `public.avatar_shown(id, avatar_url)`: the URL when it is that player's storage avatar, otherwise null. `board_window` feeds `board_ranked`, `board_page`, `board_rank` and `season_podiums`.
  - The client maps public rows with `publicAvatarOf`, which keeps only an exact match of the project's own origin. The player's own row keeps `avatarOf`.
- **Provider CORS** (checked with curl on 2026-12-06):

  | host | `access-control-allow-origin` | also sends |
  |---|---|---|
  | `cdn.discordapp.com` | `*` | |
  | `lh3.googleusercontent.com` | `*` | `cross-origin-resource-policy: cross-origin` |
  | `pbs.twimg.com` | echoes the Origin | `cross-origin-resource-policy: cross-origin` |

  The browser route works for all three hosts, so no server fetch route is built.

**Data and migration:** `20261204000015_avatars_own.sql`

- `private.avatar_guard` is replaced:
  - A provider-host URL written by any role is stored as null, without an error.
  - A storage-shaped URL is still refused from any role but the server's (42501 `avatar_url`).
  - An update that keeps the URL passes, as before.
- `revoke update (avatar_url) on public.profiles from authenticated`.
- `public.avatar_shown(p_user uuid, p_url text) returns text`:
  - It returns `p_url` when it matches `'^https://[a-z0-9]{20}\.supabase\.co/storage/v1/object/public/avatars/' || p_user || '/avatar\.(webp|jpg)\?v=[0-9]{1,15}$'`, and null otherwise.
  - It follows the pattern of `banner_shown`.
- The three reads are re-created with `create or replace` from their latest bodies (000008, 000014 and 000010). The only change in each is `avatar_url`. Signatures and grants stay.

**What the database accepts**

| | after 000015 (the conversion window) | after the final step |
|---|---|---|
| check `profiles_avatar_url_check` | null, a provider-host URL, or the own-bucket shape (as now) | null or the own-bucket shape |
| client insert | `avatar_url` allowed. A provider URL is stored as null; the storage shape is refused | no `avatar_url` column (insert grant revoked) |
| client update | none | none |
| server (service role) | the own-bucket URL or null. A provider URL is stored as null | the same |
| public reads | an own-bucket URL or null | the same |
| the player's own row | may still hold a provider URL from before | never holds one |

**Transition for existing rows**

- **On each page load:**
  - When the signed-in player's own row holds a provider URL (not custom, not hidden), the browser copies it: from the stored URL first, then from the session's picture.
  - **Copied:** the account refreshes.
  - **Picture gone or unusable:** the URL is cleared to null through DELETE `/api/avatar`. Gone means every source answered HTTP 4xx; unusable means the upload refused it as `invalid` or `too_large`.
  - **Anything else:** the URL stays for the next load. Anything else means blocked by CORS, offline, timed out, too fast, or a server error.
- **The final step:**
  - It lives in `supabase/pending/avatars_final.sql`. It is not in `migrations/`, so a `db push` cannot apply it early.
  - It sets every remaining non-own avatar to null, tightens the check to the own-bucket shape, and revokes `insert (avatar_url)`.
  - The controller moves it into `migrations/` under the next free number at least 14 days after the deploy.

**The old app meanwhile**

- Its claim stores no picture: the trigger nulls the URL and the insert succeeds.
- Its DELETE writes the provider URL, which is stored as null.
- It never updates `avatar_url` from the client, so the revoke breaks nothing.
- Its reads now get own-bucket URLs or null, both of which its mapping accepts.
- After the final step, an old tab open since before the deploy fails one claim, then works after a reload.

### F3: the share card draws only aimVer's storage

**What changes**

- `avatarSrc(url, storageOrigin)` fetches a URL only when `isStorageAvatar(url, storageOrigin)` matches its raw string. The fake's `data:` URL passes as before.
- The caps follow the upload rule: 256 px a side (`AVATAR_SIDE`) and 64 KiB (`AVATAR_BYTES_MAX`), down from 1024 px and 256 KiB.
- **`jpegSize`:**
  - It walks past the frame header to EOI and counts SOS markers.
  - It skips entropy-coded data: `FF 00` stuffing, RST0 to RST7, and fill bytes.
  - It returns null over `JPEG_SCANS_MAX = 32`, or when there is no EOI.
- **Why 32:**
  - libjpeg's default progressive scripts use 10 scans for colour and 6 for grey, and 32 leaves room for tuned encoders.
  - The report's file (about 20,000 scans) fails. So does the own-bucket version of the attack, about 5,000 scans in 64 KiB.

**Data and migration:** none. **The old app:** unaffected, since this is server code only.

### F5: cleanup by flag, storage paths by exact match

**What changes**

- `storageAvatarPath(url, origin)` returns the bucket path only when `isStorageAvatar` matches the raw string. The URL is never parsed.
- **Stage 1:**
  - `public.hidden_avatar_owners(p_limit)` lists the players who are banned or hidden and have a file in the `avatars` bucket. It reads `storage.objects` by the two fixed names, whatever `avatar_url` holds.
  - Both files are removed, and `clearAvatarUrls` sets `avatar_url` to null, with no LIKE filter.
- **Stage 2:**
  - `avatarPathsOf` gives a path only for a shown player whose `avatar_url` is their own storage URL.
  - Every other avatar file becomes an orphan once it is an hour old.
- Since 000015 no client can write `avatar_url`, so the crafted PATCH is also closed at its source.

**Data and migration:** `20261204000016_avatar_cleanup.sql` adds that one function, for the service role only. **The old app:** unaffected.

### F2: an allowance that grows with account age

**Numbers** (whole days since `quota_from`; each value is `min(cap, start + per day × days)`):

| | day 0 | per day | today's cap, reached on |
|---|---|---|---|
| runs | 5,000 | +1,000 | 20,000, day 15 |
| run bytes | 3 MiB | +1 MiB | 16 MiB, day 13 |
| docs | 250 | +50 | 1,000, day 15 |
| doc bytes | 2 MiB | +256 KiB | 4 MiB, day 8 |

**Reasons**

- **Runs:**
  - A run summary is about 412 bytes as jsonb text, and at most about 700 (`mouseName` and `playlistId` cap at 64 characters).
  - 5,000 typical runs take 1.96 MiB, so the count binds first on day 0, with room for heavier summaries. At about 700 bytes, the 3 MiB binds at about 4,490 runs.
- **A first sign-in with thousands of local runs:**
  - It lands on day 0, 500 runs a batch.
  - The batch that crosses the allowance lands nothing. The client then holds runs for a day and keeps every job.
  - A larger history lands at 1,000 runs a day. Nothing is dropped.
- **Docs:** a first sign-in sends one settings doc, the presets, up to 10 finder sessions (`FINDER_KEEP`) and up to 100 playlist plays (`PLAYLIST_KEEP`). A finder session holds every block's flick arrays, so 2 MiB leaves room for ten of them.
- **Filling the database:**
  - A day-0 account holds at most 5 MiB of client data, down from 20 MiB.
  - Filling the 400 MiB guard at once now takes about 80 new accounts instead of about 20.
  - Accounts aged for two weeks reach the full caps. The allowance slows a sudden flood; it does not stop a planned one.

**Data and migration:** `20261204000017_allowance.sql`

- `profiles.quota_from timestamptz not null`:
  - Existing rows get `'2026-01-01'` (grandfathered at the full caps). New rows get `now()`.
  - No client can write it. It is the owner's lever: set it back to grant the full caps, or forward to shrink them.
- `public.client_allowance(p_from, p_now)` holds the table above. Internal.
- `runs_quota` and `docs_quota` are re-created with `create or replace` and compare against the allowance. The triggers, the capacity guard and the per-user advisory locks stay.
- `public.client_footprints(p_limit)` lists the largest client footprints, for the service role:
  - user id, handle, created at, `quota_from`, banned;
  - runs, unverified runs and run bytes;
  - docs and doc bytes.
- `npm run footprints [-- <n>]` (`scripts/footprints.mts`) prints the top `n` (default 20) for the owner.

**The fake** mirrors the allowance (`clientAllowance(ageMs)` in `src/account/fake/limits.ts`, with `quotaFrom` on a stored profile, defaulting to its `createdAt`).

**The old app meanwhile**

- It already handles `quota`.
- New accounts made in the window get the allowance, and existing ones see no change.
- The column is added with a constant default (no table rewrite), then the default is switched to `now()`.

### F4: a verified run's time stays in its period

**What changes**

- `runAt(claimedAt, iat, playedMs, now)` returns `max(lo, min(claimed, now))`, where `lo = max(iat + playedMs, start of now's UTC day)` and `playedMs` is the replayed `endedAtMs`. A claim that does not parse counts as `now`.
- **Offline runs:**
  - A run sent later, inside its ticket's 2 hours and on the same UTC day, keeps its own time.
  - Across midnight it is dated 00:00:00.000 of the new day.
  - Past the ticket's 2 hours it goes the unverified way, as today.
- The unverified path is unchanged.

**Data and migration:** none. **The old app:** not affected (server code).

### F7: a ban survives deletion

**Data and migration:** `20261204000018_ban_identities.sql`

- **`public.banned_identities`:**
  - Columns: `hash bytea primary key`, `at timestamptz default now()`.
  - Row-level security is on, and all access is revoked from anon and authenticated.
- **`public.keep_ban(p_user uuid) returns integer`** (service role only):
  - When the player's profile is banned, it inserts `sha256(convert_to(provider || ':' || provider_id, 'UTF8'))` for each of their `auth.identities` rows, skipping hashes already kept.
  - It returns how many it added.
- **Trigger `profiles_ban_returning`:**
  - It runs before insert on `public.profiles`, with definer rights.
  - It sets `banned` when any identity hash of `new.id` is listed.

**What changes on the server:** `handleDelete` calls `store.keepBan(user)`, then `store.deleteUser(user)`. When `keepBan` throws, the answer is 500 and nothing is deleted; the player can try again. Deletion is never refused.

**Lifting a ban for good** (owner SQL): set `banned = false`, then delete that player's hashes:

```sql
delete from public.banned_identities
where hash in (
  select sha256(convert_to(provider || ':' || provider_id, 'UTF8'))
  from auth.identities
  where user_id = '<id>'
);
```

**Privacy:** the page says a ban keeps this hash.

**The old app meanwhile:** deletions keep no hash, as today, and claims pass the trigger.

**Precondition:** `postgres` can read `auth.identities` on the live project (deploy gate 1).

### F8: the share-card cache

- `CARD_CACHE` becomes `public, max-age=0, s-maxage=600`.
- The comment says the true thing: the CDN never serves a stale card, so a rename, best, ban, hold, hide or deletion reaches a fresh fetch within ten minutes. Unfurlers still keep their own copies.
- `WORDMARK_CACHE` keeps stale-while-revalidate, because it holds nothing of a player.

### F6 and F17: privacy wording only

- **The "what is public" item:** it no longer promises that dpi is hidden. It says that the replay of a ranked run is public and carries its sensitivity (cm/360 and degrees per count), from which dpi can be worked out.
- **The setting's label:** the editor's `setup` toggle does not mention dpi, so it stays.

### Frame and referrer headers

- `next.config.mjs` `headers()` gains `{ source: '/:path*' }` with the three headers. The cache rules for `/sfx`, `/flags` and the icons stay.
- Locally, `next dev` applies these headers to `public/` files too, so a local test cannot show the Netlify gap.
- On Netlify, next.config headers do not reach `public/` files (known: `/flags/*` answers `cache-control: public,max-age=0,must-revalidate`). Whether they reach prerendered pages there is checked after deploy (gate 5).
- **Fallback, edited by the controller in the deploy copy's `netlify.toml`** (outside the repo):

  ```toml
  [[headers]]
    for = "/*"
    [headers.values]
      X-Frame-Options = "DENY"
      Content-Security-Policy = "frame-ancestors 'none'"
      Referrer-Policy = "strict-origin-when-cross-origin"
  ```

  A response that gets the same header from both places is harmless:
  - Browsers read `DENY, DENY` as `DENY`.
  - Two identical CSPs enforce the same rule.
  - A repeated Referrer-Policy token resolves to that token.

## Calls made

1. **Provider pictures are copied in the browser, with no server route.** All three hosts send CORS headers, so the server never fetches a URL a player chose.
2. **During the window, provider URLs become null on write and are masked on read.** Existing rows stay readable by their owner alone, so the browser can convert them.
3. **The conversion window is 14 days before the final step.** That is long enough for weekly players to come back. The owner may change it.
4. **Only a gone (4xx) or unusable picture clears a legacy URL.** A blocked fetch, an offline browser or a rate limit never deletes a picture.
5. **No "use provider picture" button.** Removal clears to null, as decided. Re-adding the picture means uploading it.
6. **One helper, `avatar_shown`, masks avatars in all three reads.** The rule lives in one place, as `banner_shown` does for banners.
7. **The database's own-bucket regex accepts any 20-character Supabase project ref, as 000013's check does.** The database does not know its own ref, and only the server writes storage URLs. The clients check the exact origin.
8. **`update (avatar_url)` is revoked now; `insert (avatar_url)` only at the final step.** The old app's claim still inserts the column, and the trigger makes that harmless.
9. **The card's caps are 256 px and 64 KiB.** Own-bucket files are written under exactly that rule.
10. **`JPEG_SCANS_MAX` is 32, and a JPEG with no EOI is refused.** libjpeg's defaults use 10 or 6 scans. A truncated file is not worth decoding.
11. **The upload rule is unchanged.** The card is the only decoder on the server. A many-scan 256 px file costs a viewer's browser little.
12. **Cleanup stage 1 reads `storage.objects`.** "Removed by the banned flag alone" needs the files' existence, not `avatar_url`, and the query ends once the files are gone.
13. **Four migrations, one per task.** Each can be reviewed and rejected on its own.
14. **The allowance numbers above.** For the reasons given in F2.
15. **Existing profiles are grandfathered at the full caps** (`quota_from = '2026-01-01'`). No current player is cut.
16. **The allowance counts all of a player's runs, verified ones included,** as today's caps do. A day-0 player cannot play 5,000 verified runs.
17. **The contract's quota case tests the day-0 allowance.** It holds on the fake and on live. Growth is tested on the fake and in PGlite only.
18. **A run may be dated up to 2 s after `now`.** This happens when `iat + played` is ahead of the server clock within `TICKET_EARLY_MS`. Dating it there meets the owner's bound; refusing it would refuse runs that ticket timing accepts.
19. **A run submitted after midnight from a ticket issued before is dated 00:00:00.000 of the new day.** That is the owner's bound.
20. **The identity hash is unkeyed SHA-256 of `provider:provider_id`.** The table is server-only, and a pepper would need a secret in the database. The owner may add one.
21. **`keepBan` keeps hashes for banned players only, at deletion, and its failure answers 500.** Deletion is never refused, only retried.
22. **The fake keeps the identity key unhashed.** Its job is the rule (a match starts banned). The hash is the database's job and is tested in PGlite.
23. **`WORDMARK_CACHE` keeps stale-while-revalidate.** It holds no player data.
24. **The editor's `setup` label stays.** It makes no dpi promise.
25. **The privacy page writes the brand aimVer throughout** (it wrote `aimver`). The new sentences must follow the rule, and a page mixing both spellings is worse.
26. **The security headers go in next.config, and the toml fallback depends on the post-deploy check.** next.config covers what the Next server answers; the toml covers what the CDN serves from files.

## Deploy gates, in order

These are recorded here, not run. The controller runs them, with the owner's go for anything live.

1. **Read-only audits** on the live project:
   - `select has_table_privilege('postgres', 'auth.identities', 'select'), has_table_privilege('postgres', 'storage.objects', 'select')` returns two trues. 000016 and 000018 need them; if either is false, stop and redesign that part.
   - `pg_get_functiondef` of `profile_page`, `board_window`, `public_run`, `runs_quota`, `docs_quota` and `private.avatar_guard` equals the repo's latest bodies (000008, 000014, 000010, 000011, 000011, 000013), because the new migrations replace them.
   - Column grants on `public.profiles` for authenticated match 000001 and 000007, and the execute grants on public functions match 000001 to 000014.
   - Record the database size and, as a baseline, the 20 largest footprints: run `client_footprints`' select inline, since the function does not exist yet.
   - Record how many rows hold a provider-host `avatar_url`: the number to convert.
2. **Migration pushes:** `20261204000015` to `20261204000018`, in one `supabase db push` (the controller, after review, with the owner's go). The migrations go first: each is safe under `7dde7bc`, as each fix's "old app meanwhile" says, and the new server calls `keep_ban` and `hidden_avatar_owners`.
3. **One-off live data step:** none at this deploy. The final avatar step is gate 6.
4. **Deploy:**
   - Deploy from a clean scratch copy to the Netlify test site with `deploy --build`, then fetch a `/_next/static` asset.
   - Apply the `netlify.toml` fallback only if gate 5's header check fails.
5. **Post-deploy checks:**
   - **Headers:** run `curl -sI` on:
     - a static page (`/privacy`);
     - a dynamic page (`/convert?game=cs2&sens=1.2&dpi=400`, and `/u/<a real handle>`);
     - an API route (`/api/seasons`, and a POST to `/api/account/delete` with no token, which answers 401);
     - a run share card;
     - a public file (`/flags/us.svg`).

     Each must show the three headers. If any page, route or image lacks them, add the toml fallback, redeploy and check again. Record the public file's result.
   - **No provider URL in public answers:**
     - `curl -s /api/seasons | grep -cE 'cdn\.discordapp|googleusercontent|twimg'` prints 0.
     - `profile_page` as anon for a known Discord player returns `avatar_url` null or a storage URL.
   - **Conversion with real providers:** the owner signs in with a Discord account (and Google or X if possible) whose row holds a provider URL. After the load, their row holds a storage URL. This also proves CORS on the hosts' real avatar paths.
   - **Share card:**
     - A run card for a player with a storage avatar draws the avatar.
     - `curl -sI` on the card shows `cache-control: public, max-age=0, s-maxage=600`.
6. **At least 14 days later:**
   - Record again how many rows hold a provider-host `avatar_url`.
   - Move `supabase/pending/avatars_final.sql` to `supabase/migrations/` under the next free number and push it (owner's go).

## Left to the builder

- Private helper names and internal shapes not named in the plan's Interfaces blocks.
- The synthetic JPEG builder used by the scan-count tests.
- How `useAccount` remembers that it already tried a conversion on this load (for example, a module flag keyed by user id).
- Code comments, as long as they are true.

## As built

Four migrations (000015 to 000018) and one pending file (`avatars_final.sql`), one commit per task, 0877152 to 669e221, plus fix commits 2a1dfe5, 5167843 and 2d5fd2b. Where the build differs from the design above:

- **The share card rebuilds a JPEG.**
  - The design was a scan cap in the header reader. A cap alone can be bypassed where the reader and a decoder disagree: `FF 00 <len>` on resvg, and an APP0 of length 6 on sharp's zune-jpeg.
  - The strict walk now returns the byte ranges it understood, and the renderer receives a JPEG rebuilt from only those: SOI, the tables, DRI, the one frame header, at most 32 scans, EOI. Every APPn and COM segment is dropped.
  - A frame header that would come first after SOI moves after the tables, because satori's size probe needs that for Safari-written files.
  - A second frame header refuses the file.
  - Known cost: rare JPEGs that need APP14 (Adobe-RGB with unusual component ids, YCCK) draw with wrong colours, on share cards only.
- **Avatars are encoded as JPEG, and a stored WebP draws the initial on cards.** The card cannot draw a WebP on either render path of next/og (sharp's librsvg and the bundled resvg-wasm 2.4.1 each drew 0 pixels of a 256 px WebP, and the same picture as a JPEG or a PNG in full). The browser now always encodes an avatar as JPEG, on a `#1b2230` fill, and `src/server/og.ts` treats a WebP avatar as not drawable. An existing WebP avatar shows its picture on cards again once the player uploads again; the server still accepts a stored WebP, and nothing was migrated.
- **Animated Discord pictures are copied through their still `.png`.** A `.gif` fetched as a GIF was refused as invalid, and the profile's picture was cleared.
- **`hiddenAvatars` throws** on an answer element that is not a string. A wrong answer shape would otherwise make the banned-file removal do nothing without a sound.
- **Task 3 additions:**
  - `client_footprints` is `security definer`, service role only.
  - `client_allowance` is revoked from `service_role` too, since the server never calls it.
  - `npm run footprints` prints a footprint's age from `created_at`, not `quota_from`.
- **The ban is checked at profile claim only.** A banned identity linked afterwards is not caught. The app has no anonymous sign-in or identity linking, and both are off by default in Supabase. Gate 1 asks the owner to confirm. A trigger on `auth.identities` would close the gap.
- **Known and accepted:**
  - The owner's own dashboard deletions keep no ban hash. Ban through the script.
  - A ban set while that player's deletion is in flight can be lost.
  - A banned player's provider URL with no file stays until the final step. Public reads mask it.
  - An old-format Google picture URL (`.../s96-c/photo.jpg`) gets `=s256-c` appended, which probably answers 404. It then counts as gone and the profile's picture is cleared (`src/account/adoptAvatar.ts:40-44`). Gate 5 checks a real Google sign-in.
  - `avatarPathsOf` keeps any matching path, not only one under the row's own id (`src/server/supabase.ts`, `src/account/fake/server.ts`). Live's check constraint prevents a foreign path.
  - The fake's `publicAvatarShown` does not tie the URL to the row's id, as `avatar_shown` does (`src/account/fake/backend.ts`).
  - `client_footprints(p_limit)` accepts null and negative numbers. It is an owner tool.
- **Test fact:** in Playwright, `route.fulfill` echoes the request's Origin, so a blocked cross-origin route must send a foreign `access-control-allow-origin`.
- **The report's claims found wrong** are in "Where the report is wrong" and the Calls. They stand.

**Run-summary size behind the allowance.** Measured in PGlite on 2026-12-06 as `octet_length(summary::jsonb::text)`, the expression the quota trigger sums (`data_bytes`). The summary came from `summaryFor` of a replayed run (`src/account/testing.ts`):

| run | typical | `mouseName` and `playlistId` at 64 characters |
|---|---|---|
| gridshot, 15 s | 315 bytes | 456 bytes |
| clusters, 60 s | 350 bytes | 491 bytes |

- On day 0 the 5,000-run count binds first for all four: 3 MiB holds about 8,990 runs of 350 bytes and about 6,400 of 491 bytes.
- The design's figures (412 typical, about 700 at the name caps) are higher than this fixture gives, and were not reproduced here. At about 700 bytes the 3 MiB binds first, at about 4,490 runs, so a player with heavy summaries lands fewer than 5,000 on day 0 and the rest wait for the allowance to grow.

**Checks (2026-12-06).**
- `tsc` and lint clean. vitest 2902 passed, 30 skipped.
- Playwright, headless, 2 workers, port 3100: 337 passed, 118 skipped, 0 failed, 8.6 min.
- `npm run build` succeeds. `grep -rlE 'sb_secret_[A-Za-z0-9_-]{20,}' .next/static` and `grep -rl SUPABASE_SECRET_KEY .next/static` print nothing.
- `next start -p 3100`: `/privacy`, `/convert?game=cs2&sens=1.2&dpi=400`, `/api/seasons`, `/flags/us.svg`, `/u/nobody/opengraph-image` (the wordmark answer, no data configured) and a 404 (`/nope`, status 404) each answer with `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'` and `Referrer-Policy: strict-origin-when-cross-origin`. Locally `/flags/us.svg` carries the week-long cache. That does not hold on Netlify (gate 4).

**Deploy gates, in order.** Recorded here, not run.

1. **Read-only audit before any push.**
   - Done by the controller on 2026-12-06: `postgres` can select `auth.identities` and `storage.objects` and has `rolbypassrls = true`; 0 anonymous users; at most 1 identity per user.
   - For the owner: confirm in the Supabase dashboard that anonymous sign-ins and manual identity linking are off.
   - Still to do, as the design says: `pg_get_functiondef` of `profile_page`, `board_window`, `public_run`, `runs_quota`, `docs_quota` and `private.avatar_guard` equals the repo's latest bodies; column grants on `public.profiles` and execute grants on public functions match 000001 to 000014; record the database size, the 20 largest footprints (the select inline) and how many rows hold a provider-host `avatar_url`.
2. **Push 000015 to 000018 in one `supabase db push`, before the app deploys** (the controller, with the owner's go). The new app's account deletion answers 500 until `keep_ban` exists.
3. **Run the live suite** (`npm run live`, owner-authorised) after the push. It must cover:
   - the new cleanup case (PostgREST's answer shape for `setof uuid`);
   - `keep_ban` and the ban trigger under the live owner;
   - a bytea sent as `\x<hex>`;
   - the auth admin identity `id` being `provider_id`;
   - the quota case.
4. **Deploy** (the owner's go; the owner sends the deploy command) from a clean scratch copy to the Netlify test site with `deploy --build`, then fetch a `/_next/static` asset.
   - The copy's `netlify.toml` gains the `[[headers]]` fallback (as in "Frame and referrer headers") if gate 5 shows a page without the three headers.
   - Separately, it gains the week-long cache for `/flags/*`, `/sfx/*`, `/icon.svg` and `/apple-icon.png`: `next.config.mjs` headers do not reach `public/` files on Netlify (seen on the 7dde7bc deploy).
5. **Post-deploy checks** (read-only, run by the controller; the sign-ins by the owner).
   - **Headers.** `curl -sI` on each shows `X-Frame-Options`, `Content-Security-Policy` and `Referrer-Policy`:
     - a static page: `/privacy`;
     - a dynamic page: `/convert?game=cs2&sens=1.2&dpi=400`, and `/u/<a real handle>`;
     - an API route: `/api/seasons`, and a POST to `/api/account/delete` with no token, which answers 401;
     - a run share card;
     - a public file: `/flags/us.svg`.
     If any page, route or image lacks them, add the toml fallback, redeploy and check again. Record the public file's result.
   - **No provider URL in public answers.**
     - `curl -s /api/seasons | grep -cE 'cdn\.discordapp|googleusercontent|twimg'` prints 0.
     - `profile_page` as anon for a known Discord player returns `avatar_url` null or a storage URL.
     - A legacy `/u/<handle>` page and a run card served after 000015 carry no provider URL, CDN-cached copies included.
   - **Conversion with real providers.**
     - The owner signs in on each provider: Discord, Google (also checks the old-format Google URL case) and X if possible, with a row that holds a provider URL.
     - After the load the row holds a storage URL. The CDNs' answer to a `cors` fetch with no credentials and no referrer is unverified until then.
   - **Share card.**
     - A run card for a player with a storage avatar draws the avatar.
     - `curl -sI` on the card shows `cache-control: public, max-age=0, s-maxage=600`.
6. **The final avatar step:** at least 14 days after the deploy, record the provider-URL count again, then move `supabase/pending/avatars_final.sql` into `supabase/migrations/` under the next free number and push it (the controller, with the owner's go). Then `avatars.test.ts` is repointed, as the pending file's header says.

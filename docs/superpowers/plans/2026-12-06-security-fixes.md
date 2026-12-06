# Security Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the security report's F1 to F8, F10 and F17 as the owner decided:
- own-bucket avatars only;
- a share card that draws only aimVer's storage;
- cleanup by flag;
- a growing allowance for new accounts;
- verified run times bounded to their period;
- bans that outlive deletion;
- no stale share cards;
- true privacy wording;
- frame and referrer headers on every response.

**Architecture:**
- **Migrations:** four, one per task (`20261204000015` to `20261204000018`), each safe under the running `7dde7bc` app. A pending final avatar step waits in `supabase/pending/`.
- **Browser:** it copies the provider picture through the existing upload path.
- **Server:**
  - Server code checks own-bucket URLs by exact raw-string match (`isStorageAvatar`), never by parsing.
  - The share card's JPEG reader counts scans.
  - Account deletion keeps a hash of a banned player's identities first.
  - `runAt` bounds a verified run's time.
- **Fake:** it mirrors every new database rule, so the contract suite holds both.

**Tech Stack:** Next.js 16 (read `node_modules/next/dist/docs/` before Next code), React 19, TypeScript, Supabase (Postgres, PostgREST, Auth, Storage), PGlite, `next/og`, vitest, Playwright.

**Spec:** docs/superpowers/specs/2026-12-06-security-fixes-design.md

## Global Constraints

**Git**
- Never push to GitHub. Commit locally on `overhaul`.
- Stage by path, never `git add -A`.
- No Co-Authored-By or Generated-with lines.
- Never commit `AGENTS.md`.

**Secrets and the live project**
- Never read `.env.local`.
- The Supabase secret key appears only in `src/server/**` and `scripts/*.mts`, and `src/server/secret.test.ts` stays green.
- Never run `npm run live`. `src/server/live.test.ts` is updated so it compiles and matches the new rules, but no task runs it.
- Never apply a migration to the live project. The controller does that after review, with the owner's go.
- Never run `npm run footprints`: it reads `.env.local`.

**Migrations**
- A new migration is a new file, `supabase/migrations/20261204000015_*.sql` onward.
- Never edit an applied migration (000001 to 000014 are live).
- Each migration must be safe to apply while the deployed app (commit `7dde7bc`) is still running. The spec's "old app meanwhile" for each fix says why. Keep that true.
- `supabase/pending/avatars_final.sql` is not a migration until the controller moves it.
- **Every new function:**
  - has `set search_path = ''`;
  - revokes execute from `public, anon, authenticated` by name;
  - grants execute to `service_role` only when the server calls it;
  - is added to the allow-lists in `supabase/tests/schema.test.ts` and `supabase/tests/functions.test.ts`.

**Test runs**
- Browser tests run headless, at most 2 workers, on port 3100, one Playwright run at a time.
- Never run vitest, a build or `npm run stills` at the same time as Playwright.
- Never touch port 3000.
- Before each commit, all clean: `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, and the task's Playwright specs.

**Copy**
- Interface copy is labels and numbers only, never verbose. Lowercase except proper nouns.
- The brand is written aimVer.
- `noSentences` and `labelCaseOk` enforce this in e2e. The privacy page is prose, but it writes aimVer too.

**Code and conventions**
- Do not read or use the code on `main`.
- No synchronous `setState` inside an effect (the `react-hooks` rules).
- The fake (`src/account/fake`) mirrors each database rule this plan adds. A rule without its fake twin breaks the contract suite.

## Review Focus

1. **A first sign-in with more local runs than the day-0 allowance.**
   - Expected: 5,000 land on day 0, the rest wait a day with nothing dropped, and they land as the allowance grows.
   - Test: Task 3, `engine.test.ts` "a first sign-in past the day-0 allowance lands 5000, holds the rest a day, then sends them".
2. **A legacy provider URL that is gone (the player changed their Discord picture), while the session holds the new one.**
   - Expected: the session's picture is copied, and the profile is not cleared.
   - Test: Task 1, `adoptAvatar.test.ts` "a gone first source falls through to the next".
3. **A provider fetch that is blocked or never answers** (no CORS header, offline, hung).
   - Expected: the picture is kept for a later load, nothing is cleared, and nothing throws.
   - Test: Task 1, `adoptAvatar.test.ts` "a blocked or hung fetch is later, never none".
4. **Two tabs converting the same profile at once.**
   - Expected: one stored picture. The other tab gets `too_fast`, waits for the next load, and clears nothing.
   - Test: Task 1, `adoptAvatar.test.ts` "too fast or failed uploads are later, and convertLegacyAvatar removes nothing then".
5. **A real encoder's JPEG with restart markers and byte stuffing.**
   - Expected: it is drawn, and its RST and `FF 00` bytes are not counted as scans.
   - Test: Task 2, `og.test.ts` "jpegSize skips stuffing and restart markers".

## File structure

| task | creates | modifies (main) |
|---|---|---|
| 1 | `supabase/migrations/20261204000015_avatars_own.sql`, `supabase/pending/avatars_final.sql`, `src/account/adoptAvatar.ts` (+ test) | `supabase/tests/avatars.test.ts`, `src/account/backend.ts`, `src/account/supabase/{backend,map}.ts`, `src/account/fake/{backend,server}.ts`, `src/server/{store,supabase,avatar}.ts`, `src/account/contract.ts`, `src/app/account/{ClaimHandle,AvatarPicker,Editor}.tsx`, `src/app/components/useAccount.ts`, `src/app/privacy/page.tsx`, `e2e/avatar.spec.ts`, `e2e/privacy.spec.ts` |
| 2 | `supabase/migrations/20261204000016_avatar_cleanup.sql` | `src/account/avatarUpload.ts`, `src/server/{store,supabase,cleanup,og}.ts`, `src/account/fake/server.ts`, `src/app/run/[user]/[id]/opengraph-image.tsx` |
| 3 | `supabase/migrations/20261204000017_allowance.sql`, `supabase/tests/allowance.test.ts`, `scripts/footprints.mts` | `src/account/fake/{limits,state,backend}.ts`, `src/account/contract.ts`, `supabase/tests/schema.test.ts`, `src/server/moderation.test.ts`, `src/sync/engine.test.ts`, `package.json` |
| 4 | `supabase/migrations/20261204000018_ban_identities.sql`, `supabase/tests/bans.test.ts` | `supabase/tests/stub.sql`, `src/server/{store,supabase,account,runs}.ts`, `src/account/fake/{state,server,backend}.ts`, `src/app/privacy/page.tsx` |
| 5 | `e2e/headers.spec.ts` | `src/app/og/ice.tsx`, `next.config.mjs`, `src/app/privacy/page.tsx`, `e2e/{privacy,profile,boards}.spec.ts` |
| 6 | | the spec's "As built" |

Every task also updates `src/server/live.test.ts` where its rule changes, and does not run it.

---

### Task 1: Avatars hold only own-bucket pictures (F1, F10)

**Files:**
- Create:
  - `supabase/migrations/20261204000015_avatars_own.sql`;
  - `supabase/pending/avatars_final.sql`;
  - `src/account/adoptAvatar.ts` and `src/account/adoptAvatar.test.ts`.
- Modify, database tests:
  - `supabase/tests/avatars.test.ts`;
  - `supabase/tests/schema.test.ts` and `supabase/tests/functions.test.ts` (allow-lists).
- Modify, the backend interface and its two implementations:
  - `src/account/backend.ts` (`removeAvatar`'s type and doc);
  - `src/account/supabase/backend.ts` (`claimHandle`'s row, `removeAvatar`);
  - `src/account/supabase/map.ts` (+ `map.test.ts`);
  - `src/account/fake/backend.ts` (+ `backend.test.ts`);
  - `src/account/fake/server.ts`.
- Modify, the server:
  - `src/server/store.ts` and `src/server/supabase.ts` (+ `supabase.test.ts`);
  - `src/server/avatar.ts` (+ `avatar.test.ts`);
  - `src/app/api/avatar/route.test.ts`;
  - `src/account/contract.ts` (the avatar case).
- Modify, the app:
  - `src/app/account/ClaimHandle.tsx`, `src/app/account/AvatarPicker.tsx`, `src/app/account/Editor.tsx`;
  - `src/app/components/useAccount.ts`;
  - `src/app/privacy/page.tsx`.
- Modify, e2e: `e2e/avatar.spec.ts`, `e2e/privacy.spec.ts`, `e2e/ui-screens.spec.ts` (its provider route), `src/server/live.test.ts`.

**Interfaces:**
- Consumes: `isStorageAvatar(url, origin)`, `checkAvatar`, `AVATAR_ORIGINAL_BYTES_MAX` (`src/account/avatarUpload.ts`); `Backend.uploadAvatar(file: Blob)`; `Backend.session()`.
- Produces:
  ```ts
  // src/account/supabase/map.ts
  export function publicAvatarOf(v: unknown, storageOrigin: string | null): string | null; // v when isStorageAvatar(v, storageOrigin), else null
  // src/account/adoptAvatar.ts
  export type Adopted = 'adopted' | 'none' | 'later';
  export const ADOPT_TIMEOUT_MS = 5000;
  export function providerPictureUrl(url: string): string | null; // the 256 px picture on one of AVATAR_HOSTS; null off them
  export async function adoptAvatar(b: Pick<Backend, 'uploadAvatar'>, sources: readonly (string | null)[], fetchImpl?: typeof fetch): Promise<Adopted>;
  export function needsAdoption(p: OwnProfile): boolean; // avatarUrl !== null && !avatarCustom && !avatarHidden
  export async function convertLegacyAvatar(b: Pick<Backend, 'uploadAvatar' | 'removeAvatar' | 'session'>, p: OwnProfile, fetchImpl?: typeof fetch): Promise<Adopted>;
  // src/account/backend.ts
  removeAvatar(): Promise<Res<null, 'too_fast'>>;
  // src/server/store.ts: providerAvatar(userId) is removed
  ```
  ```sql
  public.avatar_shown(p_user uuid, p_url text) returns text  -- immutable; revoked from public, anon, authenticated
  ```

- [ ] **Step 1: Failing PGlite tests** in `supabase/tests/avatars.test.ts`. Let `DISCORD = 'https://cdn.discordapp.com/avatars/412345678901234567/ab12.png'`, and let `OWN(id)` be `https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/avatars/${id}/avatar.webp?v=1`.
  - `a provider URL written by anyone is stored as null`:
    - authenticated inserts its profile with `avatar_url = DISCORD`, and the row reads `avatar_url` null;
    - the service role updates it to `'https://lh3.googleusercontent.com/a/x=s96-c'`, and it reads null;
    - the service role sets `OWN(id)`, and it is kept.
  - `clients cannot update avatar_url`: authenticated `update public.profiles set avatar_url = null where id = <me>` throws code `42501`.
  - `public reads show only the player's own storage avatar`:
    - open through 000014, store a legacy row with `DISCORD`, then exec 000015;
    - each of these gives `avatar_url` null: `profile_page(h)->'profile'->>'avatar_url'`, the player's `board_page` row, `public_run(...)`, `season_podiums_at(...)`;
    - a row holding `OWN(id)` gives `OWN(id)` in all four;
    - the player's own select still returns `DISCORD`.
  - `the final step leaves no provider URL and no client write`, after exec of `supabase/pending/avatars_final.sql`:
    - the legacy row reads null and the `OWN(id)` row is kept;
    - authenticated `insert ... (id, handle, avatar_url)` throws `42501`;
    - `pg_get_constraintdef` of `profiles_avatar_url_check` does not contain `discordapp`.
  - Allow-lists: `avatar_shown` is in them, with no execute for anon or authenticated.
  - `schema.test.ts`'s check of the profiles column grants: authenticated no longer has `update (avatar_url)`.
- [ ] **Step 2:** `npx vitest run supabase/tests` → FAIL (no 000015, no pending file).
- [ ] **Step 3: Write `20261204000015_avatars_own.sql`** as the spec's F1 section says.
  - `private.avatar_guard`, `create or replace`, staying `security invoker`:
    1. keep the unchanged-update early return;
    2. a value matching `'^https://(cdn\.discordapp\.com|lh3\.googleusercontent\.com|pbs\.twimg\.com)/'` becomes null for every role;
    3. then the storage-shaped refusal, as before.
  - `revoke update (avatar_url) on public.profiles from authenticated`.
  - `public.avatar_shown`.
  - `profile_page`, `board_window` and `public_run` re-created with `create or replace` from 000008, 000014 and 000010, with `p.avatar_url` replaced by `public.avatar_shown(p.id, p.avatar_url)` and nothing else changed.
  - A header comment that says why the running app keeps working (the spec's "old app meanwhile").
- [ ] **Step 4: Write `supabase/pending/avatars_final.sql`.**
  1. `update public.profiles set avatar_url = null where avatar_url is not null and public.avatar_shown(id, avatar_url) is null`;
  2. drop and re-add `profiles_avatar_url_check` as `avatar_url is null or avatar_url ~ (<the own-bucket regex with id>)`;
  3. `revoke insert (avatar_url) on public.profiles from authenticated`.

  Its header says that it becomes the next free migration at least 14 days after the deploy, and that only the controller moves it.
- [ ] **Step 5:** `npx vitest run supabase/tests` → PASS.
- [ ] **Step 6: Failing unit tests.**
  - `map.test.ts` `public reads show only this project's storage avatars`:
    - `publicOf`, `boardRowOf`, `seasonRowOf` and `publicRunOf` give `avatarUrl` null for `DISCORD`;
    - the same four give null for `https://cdn.discordapp.com/storage/v1/object/public/x/../avatars/${ID}/avatar.webp`;
    - they give the URL unchanged for `${ORIGIN}/storage/v1/object/public/avatars/${ID}/avatar.webp?v=1`;
    - `profileOfRow` (own) keeps `DISCORD` with `avatarCustom: false`.
  - `adoptAvatar.test.ts`, with a stub fetch and a stub backend:
    - `providerPictureUrl sizes each host's picture for 256 px`:

      | input | output |
      |---|---|
      | `https://cdn.discordapp.com/avatars/1/a.png` | `…/a.png?size=256` |
      | `https://lh3.googleusercontent.com/a/x=s96-c` | `…/a/x=s256-c` |
      | `https://pbs.twimg.com/profile_images/1/a_normal.jpg` | `…/a_400x400.jpg` |
      | `https://example.com/a.png` | null |

    - `a picture that loads is uploaded and adopted`:
      - fetch answers the PNG fixture with 200;
      - `uploadAvatar` is called once, with a Blob of exactly those bytes;
      - the result is `'adopted'`;
      - fetch was called with `{ mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' }` and a signal.
    - `a gone first source falls through to the next`: the first source answers 404 and the second answers 200, so the result is `'adopted'` from the second URL.
    - `gone or unusable is none`:
      - every source answers 404, so `'none'`;
      - a 200 `text/html` body (`uploadAvatar` answers `invalid`) gives `'none'`;
      - `too_large` gives `'none'`;
      - `[null]` gives `'none'` with no fetch.
    - `a blocked or hung fetch is later, never none`:
      - fetch rejects with `TypeError('Failed to fetch')`, so `'later'`;
      - fetch never settles, so `'later'` at `ADOPT_TIMEOUT_MS` (fake timers);
      - a 500 answer gives `'later'`.
    - `too fast or failed uploads are later, and convertLegacyAvatar removes nothing then`:
      - `uploadAvatar` answering `too_fast` or `failed` gives `'later'`;
      - `convertLegacyAvatar` then makes no `removeAvatar` call.
    - `convertLegacyAvatar copies from the stored URL, then the session's, and clears only on none`:
      - the sources passed are `[p.avatarUrl, session.avatarUrl]`;
      - `'none'` makes one `removeAvatar` call;
      - `'adopted'` makes none.
    - `needsAdoption`: a provider URL with `avatarCustom: false` is true; a custom avatar, null, or hidden is false.
  - `src/server/avatar.test.ts` `removal clears avatar_url to null and answers url null`: with a provider picture in the auth user's metadata, the answer is `{ url: null }`, the profile's `avatarUrl` is null, and both files are gone.
  - `fake/backend.test.ts`:
    - `a claim stores no avatar`: the session holds `DISCORD`, and after `claimHandle` the own profile's `avatarUrl` is null;
    - `public reads hide a provider URL a legacy profile holds`.
  - `fake/backend.test.ts` `the fake's server store nulls a provider URL as the trigger does`: `FakeServerStore.setAvatarUrl(id, DISCORD)` stores null.
  - The contract's avatar case (`contract.ts` ~250), renamed `… removal clears it`:
    - after the claim, `ownProfile` matches `{ avatarUrl: null, avatarCustom: false, avatarHidden: false }`, and `session()` still holds the provider URL;
    - `data(await b.removeAvatar())` is `null`, then `ownProfile().avatarUrl` and `profile(h).profile.avatarUrl` are null;
    - a second removal is `null`.
- [ ] **Step 7:** `npx vitest run src/account src/server src/app/api` → FAIL.
- [ ] **Step 8: Implement.**
  - `publicAvatarOf` in `publicOf`, `boardRowOf`, `seasonRowOf` and `publicRunOf`.
  - `claimHandle` inserts `{ id, handle }`.
  - Both backends' `removeAvatar` answer `ok(null)`.
  - **Fake:**
    - the claim stores null;
    - public reads use a storage-only variant of `avatarShown`;
    - `FakeServerStore.setAvatarUrl` nulls a provider-host URL;
    - `providerAvatar` is removed.
  - `handleAvatarDelete` writes `setAvatarUrl(user, null)` and answers `{ url: null }`.
  - `providerAvatar` is removed from `ServerStore` and `SupabaseServerStore`.
  - **`adoptAvatar`:**
    - for each non-null source, `providerPictureUrl`, then a fetch under an `AbortController` and `ADOPT_TIMEOUT_MS`;
    - an answer over `AVATAR_ORIGINAL_BYTES_MAX` counts as unusable;
    - a 4xx moves on to the next source; anything not ok and not 4xx is later.
- [ ] **Step 9:** `npx vitest run` → PASS.
- [ ] **Step 10: Wire the app.**
  - **`ClaimHandle`**, after `res.ok`:
    1. `await refreshAccount()`;
    2. read `b.session()`;
    3. `void adoptAvatar(b, [session?.avatarUrl ?? null]).then((r) => r === 'adopted' && refreshAccount())`.
  - **`useAccount`:**
    - once per page load per user id, when the read state is `in` and `needsAdoption(profile)`, run `convertLegacyAvatar(b, profile)`;
    - then `refreshAccount()` unless the result is `'later'`.
  - **`AvatarPicker`:** drop the `provider` prop; the reset button reads `remove`. `Editor` stops passing the prop.
- [ ] **Step 11: Privacy copy (exact).**
  - **The signed-in avatar item:** `your handle, and your avatar: a copy of your sign-in provider's picture, which your browser makes when you claim your handle, or a picture you upload. aimVer keeps either in its own file storage at Supabase, not a link to your provider;`
  - **The hosting sentence:** `When a profile shows an avatar, your browser loads it from aimVer's storage at Supabase. To make the copy, your browser downloads your provider's picture once from your provider's image host.`
  - **The deletion list:** `banner and uploaded avatar` becomes `banner and avatar`.
- [ ] **Step 12: Failing e2e.**
  - In `e2e/avatar.spec.ts`, the provider route answers the PNG fixture with `access-control-allow-origin: *`. Test ids stay `avatar-picker`, `avatar-reset`, `avatar-file`.
  - `claiming a handle copies the provider picture into storage`: signed in with no profile, the session picture is `PROVIDER`; claim, then the fake profile's `avatarUrl` starts with `FAKE_STORAGE_ORIGIN` and the nav `img.av` src matches `/^data:image\//`.
  - `a claim whose provider picture will not load has no picture`: `route.abort()`; after the claim, the profile's `avatarUrl` is null.
  - `a profile still holding a provider URL is copied on load`: the seeded profile holds `PROVIDER`; after `goto('/account')`, its `avatarUrl` starts with `FAKE_STORAGE_ORIGIN`.
  - `a provider picture that is gone is cleared on load`: the route answers 404; the profile's `avatarUrl` becomes null.
  - `a blocked provider picture is kept for a later load`: the route answers 200 with no ACAO; the profile's `avatarUrl` is still `PROVIDER`.
  - `remove clears the picture` replaces `use Discord picture puts the provider's back`: after `advance(31_000)` and a press on `avatar-reset` (text `remove`), the profile's `avatarUrl` is null and `avatar-reset` is gone.
  - In the upload test, `avatar-reset` has text `remove`.
  - `noSentences(page, 'avatar-picker')`.
  - `e2e/privacy.spec.ts` asserts the new strings from Step 11.
- [ ] **Step 13:** `npx playwright test e2e/avatar.spec.ts e2e/privacy.spec.ts e2e/account.spec.ts e2e/account-screens.spec.ts` → PASS. Then `npx tsc --noEmit`, `npm run lint`, `npx vitest run` → clean.
- [ ] **Step 14:** Commit `fix(avatars): only own-bucket pictures are stored or shown; the browser copies the provider's`.

### Task 2: The share card and the avatar cleanup trust only own-bucket URLs (F3, F5)

**Files:**
- Create: `supabase/migrations/20261204000016_avatar_cleanup.sql`.
- Modify:
  - `src/account/avatarUpload.ts` (+ test);
  - `src/server/store.ts`, `src/server/supabase.ts` (+ test), `src/account/fake/server.ts`;
  - `src/server/cleanup.ts` (+ test), `src/server/og.ts` (+ `og.test.ts`);
  - `src/app/run/[user]/[id]/opengraph-image.tsx`;
  - `supabase/tests/avatars.test.ts`, the allow-lists, `src/server/live.test.ts`.

**Interfaces:**
- Consumes: `isStorageAvatar`, `AVATAR_SIDE`, `AVATAR_BYTES_MAX`, `avatarPaths(userId)` (`src/account/avatarUpload.ts`); Task 1's own-bucket-only `avatar_url`.
- Produces:
  ```ts
  // src/account/avatarUpload.ts
  export function storageAvatarPath(url: string | null, origin: string | null): string | null; // '<uuid>/avatar.<ext>' only when isStorageAvatar(url, origin)
  // src/server/store.ts (avatarUrlsOf is removed)
  avatarPathsOf(userIds: readonly string[]): Promise<{ userId: string; path: string | null }[]>; // path only for a player neither banned nor hidden whose avatar_url is this project's storage avatar
  hiddenAvatars(limit: number): Promise<string[]>; // banned or hidden players with a file in the avatars bucket, whatever avatar_url holds
  clearAvatarUrls(userIds: readonly string[]): Promise<void>; // avatar_url null, whatever it holds
  // src/server/og.ts
  export const JPEG_SCANS_MAX = 32;
  export function jpegSize(b: Uint8Array): { width: number; height: number } | null;
  export function ogStorageOrigin(): string | null; // new URL(NEXT_PUBLIC_SUPABASE_URL).origin when the public reads are live, else null (the fake)
  export async function avatarSrc(url: string | null, storageOrigin: string | null): Promise<string | null>;
  ```
  ```sql
  public.hidden_avatar_owners(p_limit integer) returns setof uuid  -- service_role only
  ```

- [ ] **Step 1: Failing tests.**
  - `avatarUpload.test.ts` `storageAvatarPath takes only the exact raw URL`:
    - `${ORIGIN}/storage/v1/object/public/avatars/${ID}/avatar.webp?v=1` gives `${ID}/avatar.webp`.
    - Each of these gives null (the report's inputs first):
      - `https://cdn.discordapp.com/storage/v1/object/public/x/../avatars/${ID}/avatar.webp`;
      - `https://cdn.discordapp.com/storage/v1/object/public/x/%2e%2e/avatars/${ID}/avatar.webp`;
      - `https://cdn.discordapp.com/storage/v1/object/public/x\\..\\avatars/${ID}/avatar.webp`;
      - `https://cdn.discordapp.com/storage/v1/object/public/x/.\t./avatars/${ID}/avatar.webp`;
      - `${ORIGIN}/storage/v1/object/public/x/../avatars/${ID}/avatar.webp?v=1`;
      - another project, `https://tsrqponmlkjihgfedcba.supabase.co/storage/v1/object/public/avatars/${ID}/avatar.webp?v=1`;
      - no `?v=`;
      - `?v=1&x=2`;
      - an upper-case UUID;
      - `null`.
  - `cleanup.test.ts`, with `FakeServerStore` and fake bucket files:
    - `removes the files and clears avatar_url of every banned or hidden player, whatever avatar_url holds`:
      - four banned players whose `avatarUrl` is, in turn, their own storage URL, the crafted dot-segment Discord URL, `DISCORD`, and null, each with `${id}/avatar.webp` in the bucket, plus one hidden player;
      - after `cleanupAvatars`, every one of their files is gone and every `avatarUrl` is null;
      - a shown player's file and URL stay.
    - `the sweep keeps a file only for its shown player's own storage URL`:
      - on the shard's day, past `ORPHAN_AGE_MS`: a shown player whose `avatarUrl` is the crafted dot-segment URL loses `${id}/avatar.webp`;
      - a shown player with their own storage URL keeps theirs.
    - The existing avatar cleanup tests are adapted to the new `hiddenAvatars` and `avatarPathsOf`.
  - `supabase.test.ts`:
    - `hiddenAvatars` calls `rpc('hidden_avatar_owners', { p_limit })`;
    - `clearAvatarUrls` sends no `avatar_url` filter;
    - `avatarPathsOf` selects `id, avatar_url, banned, avatar_hidden` and maps through `storageAvatarPath` with the store's origin.
  - `avatars.test.ts` (PGlite) `hidden_avatar_owners lists banned or hidden players with a file, whatever avatar_url holds`:
    - `storage.objects` rows in bucket `avatars`: `${banned}/avatar.webp` (`avatar_url` null), `${hidden}/avatar.jpg`, `${shown}/avatar.webp`, and `junk/avatar.webp`;
    - the result is `[banned, hidden]` sorted;
    - `p_limit` 1 gives one;
    - anon and authenticated get `42501`.
  - `og.test.ts`:
    - `avatarSrc fetches only this project's storage avatars`:
      - with origin `ORIGIN`, each of these gives null and the stub fetch is never called: `https://cdn.discordapp.com/avatars/412345678901234567/ab12.png`, the crafted dot-segment URL, another project's URL;
      - `${ORIGIN}/storage/v1/object/public/avatars/${ID}/avatar.webp?v=1` is fetched;
      - with origin null, only the fake's `data:` URL passes.
    - The pixel table moves from 1024 to 256: 256 × 256 PNG, JPEG and WebP draw; 257 × 256 gives null.
    - A fetched answer of 65,537 bytes gives null.
    - `jpegSize counts the scans`, with synthetic files (SOI, SOF2 256 × 256, n × (SOS + entropy bytes), EOI):

      | file | result |
      |---|---|
      | 10 scans | `{ width: 256, height: 256 }` |
      | 32 scans | the size |
      | 33 scans | null |
      | baseline SOF0 with 1 scan | the size |
      | 5,000 one-AC scans in under 64 KiB (the own-bucket version of the report's attack) | null |
      | no EOI after the last scan | null |

    - `jpegSize skips stuffing and restart markers` (Review Focus 5): 10 scans whose entropy bytes hold `FF 00` and `FF D0` to `FF D7` give the size.
- [ ] **Step 2:** `npx vitest run src/account/avatarUpload.test.ts src/server supabase/tests/avatars.test.ts` → FAIL.
- [ ] **Step 3: Write `20261204000016_avatar_cleanup.sql`.**
  - `hidden_avatar_owners` selects `p.id from public.profiles p where (p.banned or p.avatar_hidden) and exists (select 1 from storage.objects o where o.bucket_id = 'avatars' and o.name in (p.id || '/avatar.webp', p.id || '/avatar.jpg')) order by p.id limit p_limit`.
  - It is `language sql stable security definer`.
  - Its header says the running app never calls it.
- [ ] **Step 4: Implement.**
  - `storageAvatarPath`.
  - The store changes in `SupabaseServerStore` and `FakeServerStore`.
  - `cleanupAvatars` uses `avatarPathsOf`, and `avatarPathOfUrl` goes.
  - **`jpegSize`:**
    1. after SOF0 or SOF2, walk the segments;
    2. on SOS, count it and skip its header;
    3. then skip entropy-coded data until a marker that is not `FF 00`, not RST0 to RST7, and not `FF` fill;
    4. stop at EOI;
    5. return null past `JPEG_SCANS_MAX` or at the end of the bytes.
  - **`avatarSrc`:** https only when `isStorageAvatar(url, storageOrigin)`. `AVATAR_MAX_PX = AVATAR_SIDE` and `AVATAR_MAX_BYTES = AVATAR_BYTES_MAX`, imported. The opengraph image passes `ogStorageOrigin()`.
- [ ] **Step 5:** `npx vitest run` → PASS. `npx playwright test e2e/boards.spec.ts e2e/profile.spec.ts` → PASS (run cards with the fake's `data:` avatars still draw).
- [ ] **Step 6:** Commit `fix(avatars): the share card draws only own storage and counts JPEG scans; cleanup removes by flag and matches paths exactly`.

### Task 3: New accounts start with a growing allowance (F2)

**Files:**
- Create:
  - `supabase/migrations/20261204000017_allowance.sql`;
  - `supabase/tests/allowance.test.ts`;
  - `scripts/footprints.mts`.
- Modify:
  - `src/account/fake/limits.ts` (+ `limits.test.ts`, created if absent), `src/account/fake/state.ts`, `src/account/fake/backend.ts` (+ test);
  - `src/account/contract.ts` (the quota case);
  - `supabase/tests/schema.test.ts` (existing quota tests age `quota_from`; allow-lists) and `supabase/tests/functions.test.ts`;
  - `src/server/moderation.test.ts`, `src/sync/engine.test.ts`;
  - `package.json` (`"footprints": "node scripts/footprints.mts"`);
  - `src/server/live.test.ts` (its docs-quota case uses the day-0 allowance).

**Interfaces:**
- Consumes: `jsonbBytes`, `RUNS_MAX`, `RUNS_BYTES_MAX`, `DOCS_MAX`, `DOCS_BYTES_MAX` (`src/account/fake/limits.ts`); `serviceClient` (`src/server/supabase.ts`, tests only).
- Produces:
  ```ts
  // src/account/fake/limits.ts
  export interface ClientAllowance { runs: number; runBytes: number; docs: number; docBytes: number }
  export function clientAllowance(ageMs: number): ClientAllowance;
  // d = max(0, floor(ageMs / 86_400_000)):
  //   runs     min(RUNS_MAX,       5000 + 1000 × d)
  //   runBytes min(RUNS_BYTES_MAX, 3_145_728 + 1_048_576 × d)
  //   docs     min(DOCS_MAX,       250 + 50 × d)
  //   docBytes min(DOCS_BYTES_MAX, 2_097_152 + 262_144 × d)
  // src/account/fake/state.ts: StoredProfile gains quotaFrom?: string (ISO; absent reads as createdAt)
  // scripts/footprints.mts
  export interface Footprint { userId: string; handle: string; createdAt: string; quotaFrom: string; banned: boolean; runs: number; unverified: number; runBytes: number; docs: number; docBytes: number }
  export async function footprints(db: SupabaseClient, limit: number): Promise<Footprint[]>;
  export function footprintTable(rows: readonly Footprint[]): string; // one line a player: handle, age in days, runs (unverified), run MiB to 1 decimal, docs, doc MiB, banned
  ```
  ```sql
  profiles.quota_from timestamptz not null  -- existing rows '2026-01-01', new rows now(); no client grant
  public.client_allowance(p_from timestamptz, p_now timestamptz)
    returns table (runs integer, run_bytes bigint, docs integer, doc_bytes bigint)  -- immutable; internal
  public.client_footprints(p_limit integer)
    returns table (user_id uuid, handle text, created_at timestamptz, quota_from timestamptz, banned boolean,
                   runs bigint, unverified bigint, run_bytes bigint, docs bigint, doc_bytes bigint)  -- service_role only
  ```

- [ ] **Step 1: Failing unit tests.**
  - `limits.test.ts` `clientAllowance grows a day at a time to today's caps`:

    | age | runs | runBytes | docs | docBytes |
    |---|---|---|---|---|
    | 0 | 5000 | 3_145_728 | 250 | 2_097_152 |
    | `86_399_999` | the same | | | |
    | 1 day | 6000 | 4_194_304 | 300 | 2_359_296 |
    | 8 days | 13000 | 11_534_336 | 650 | 4_194_304 |
    | 13 days | 18000 | 16_777_216 | 900 | 4_194_304 |
    | 15 days and 400 days | 20000 | 16_777_216 | 1000 | 4_194_304 |
    | −5000 | the day-0 values | | | |

  - `fake/backend.test.ts` `a day-0 account stops at its allowance and takes more a day later`:
    - push 5,000 runs, then 1 more, which answers `{ ok: false, error: 'quota' }`;
    - `control.advance(86_400_000)`, then 1,000 more land and the next answers `quota`.
  - The contract's quota case:
    - **docs:** push `clientAllowance(0).docBytes / DOC_BYTES_MAX` (8) full docs, then `one_more` answers `quota`;
    - **runs:** first assert `clientAllowance(0).runs * jsonbBytes(runOf(0))` ≤ `clientAllowance(0).runBytes`, so the count binds first. Then push `clientAllowance(0).runs` (5,000) in batches of 1,000, and one more answers `quota`.
  - `engine.test.ts` `a first sign-in past the day-0 allowance lands 5000, holds the rest a day, then sends them` (Review Focus 1):
    - a fresh account with 6,000 local runs;
    - after sync, the fake holds 5,000 and `quota-run:<uid>` is set;
    - advance the clock past `QUOTA_DOC_MS`, sync, and the fake holds 6,000;
    - no local run is lost.
  - `moderation.test.ts` `footprints asks client_footprints and footprintTable prints one line a player`:
    - with the stubbed fetch, `footprints(db, 20)` POSTs `/rest/v1/rpc/client_footprints` with body `{"p_limit":20}`;
    - it maps a snake_case row to `Footprint`;
    - `footprintTable` of two rows has two lines, the first containing the handle and `16.0` for `run_bytes = 16_777_216`.
- [ ] **Step 2:** `npx vitest run src/account src/sync src/server/moderation.test.ts` → FAIL.
- [ ] **Step 3: Failing PGlite tests** in `supabase/tests/allowance.test.ts`:
  - `client_allowance equals clientAllowance for days 0 to 16`: for each `d`, compare `client_allowance('2026-01-01', '2026-01-01'::timestamptz + make_interval(days => d, hours => 1))` with `clientAllowance(d * 86_400_000 + 3_600_000)`.
  - `a day-0 account takes 5000 runs, refuses the 5001st, and a crossing batch lands nothing`: as authenticated; the row count stays 5000 after a 2-row batch fails with `quota`.
  - `run bytes bind at 3 MiB on day 0`: runs with about 4,000-byte `data`, up to 3 MiB, then the next gives `quota`.
  - `docs bind at 250 and at 2 MiB on day 0`.
  - `a day later 1000 more runs land`: `update public.profiles set quota_from = now() - interval '1 day'`.
  - `existing profiles are grandfathered`: a profile made through 000016, then 000017 applied, reads `quota_from = '2026-01-01'` and takes 6,000 runs.
  - `quota_from is not the client's`: authenticated update of `quota_from` throws `42501`; an insert naming it throws `42501`.
  - `the server's verified write is not held to the allowance`: `server_write_run` on a day-0 account at its limit succeeds.
  - `client_footprints lists the largest first and is the service role's alone`.
  - In `schema.test.ts`, the existing quota tests set `quota_from = now() - interval '30 days'` first, so they still test the full caps.
- [ ] **Step 4:** `npx vitest run supabase/tests` → FAIL.
- [ ] **Step 5: Write `20261204000017_allowance.sql`.**
  1. `add column quota_from timestamptz not null default '2026-01-01T00:00:00Z'`, then `alter column quota_from set default now()`;
  2. `client_allowance`;
  3. `runs_quota` and `docs_quota` re-created with `create or replace` from 000011's bodies. The only change: the fixed numbers become the player's `client_allowance(p.quota_from, now())`, read from their profile, or the day-0 values without one. The capacity check and the advisory lock stay;
  4. `client_footprints` (`unverified` is `count(*) filter (where not r.verified)`, ordered by `run_bytes + doc_bytes` descending).

  The header says why the running app keeps working.
- [ ] **Step 6: Implement.**
  - `clientAllowance`. The header comment of `limits.ts` says `quota` holds that kind a day and is then sent again (its "not retried" is wrong).
  - The fake's `pushRuns` and `pushDocs` check `clientAllowance(now − Date.parse(quotaFrom ?? createdAt))`.
  - **`scripts/footprints.mts`:**
    - it follows `scripts/avatar.mts`: `process.loadEnvFile('.env.local')` only when run as the main module, and the secret key's client;
    - its argument `n` defaults to 20;
    - it prints `footprintTable`.
  - The npm script.
- [ ] **Step 7:** `npx vitest run` → PASS. `npx playwright test e2e/sync.spec.ts e2e/account.spec.ts` → PASS.
- [ ] **Step 8:** Commit `fix(quota): new accounts start with a small allowance that grows to the caps; an owner script lists the largest footprints`.

### Task 4: Bans outlive deletion, and a verified run's time stays in its period (F7, F4)

**Files:**
- Create: `supabase/migrations/20261204000018_ban_identities.sql`, `supabase/tests/bans.test.ts`.
- Modify:
  - `supabase/tests/stub.sql` (`auth.identities`), the allow-lists;
  - `src/server/store.ts`, `src/server/supabase.ts` (+ test), `src/server/account.ts` (+ `account.test.ts`);
  - `src/account/fake/state.ts`, `src/account/fake/server.ts`, `src/account/fake/backend.ts` (+ test);
  - `src/server/runs.ts` (+ `runs.test.ts`);
  - `src/app/privacy/page.tsx`, `e2e/privacy.spec.ts`, `src/server/live.test.ts`.

**Interfaces:**
- Consumes: `periodStart('today', now)` (`src/account/periods.ts`); `ticketTiming` and `v.result.endedAtMs` in `judge` (`src/server/runs.ts`).
- Produces:
  ```ts
  // src/server/store.ts
  keepBan(userId: string): Promise<void>; // keeps the identity hashes of a banned player; throws when it cannot
  // src/server/runs.ts
  export function runAt(claimedAt: string, iat: number, playedMs: number, now: number): string;
  // max(lo, min(claimed, now)), lo = max(iat + playedMs, Date.parse(periodStart('today', new Date(now))!)); a claim that does not parse reads as now
  // src/account/fake/state.ts
  // users[] gain identity?: string (provider:providerId; absent reads as `${provider}:${id}`)
  // FakeState gains bannedIdentities?: string[] (the keys, unhashed)
  ```
  ```sql
  public.banned_identities (hash bytea primary key, at timestamptz not null default now())  -- RLS on; nothing granted to anon or authenticated
  public.keep_ban(p_user uuid) returns integer  -- service_role only; sha256(convert_to(provider || ':' || provider_id, 'UTF8')) per identity, on conflict do nothing; 0 when not banned
  private.ban_returning() returns trigger      -- security definer; profiles_ban_returning before insert on public.profiles sets new.banned
  ```

- [ ] **Step 1: Stub.** `supabase/tests/stub.sql` gains `auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade, provider text not null, provider_id text not null, unique (provider_id, provider))` and grants as `auth.users` has them.
- [ ] **Step 2: Failing PGlite tests** in `supabase/tests/bans.test.ts`:
  - `keep_ban keeps sha256 of provider:provider_id for each identity of a banned player`:
    - user A has `('discord', '412345678901234567')` and `('google', '109876543210987654321')` and is banned;
    - as service_role, `keep_ban(A)` returns 2;
    - the table holds `sha256('discord:412345678901234567'::bytea)` and the Google one;
    - a second call returns 0.
  - `keep_ban keeps nothing for a player not banned`: 0, and the table stays empty.
  - `a re-signup with a banned identity starts banned` (the report's attack):
    - `keep_ban(A)`, then `delete from auth.users where id = A`;
    - a new user B with identity `('discord', '412345678901234567')` inserts, as authenticated, a profile with A's old handle;
    - B's row has `banned = true`, and anon `profile_page(<handle>)` is null.
  - `a new player with another identity starts unbanned`.
  - `banned_identities and keep_ban are closed to clients`:
    - anon and authenticated `select` on the table throw `42501`;
    - authenticated `select public.keep_ban(...)` throws `42501`.
- [ ] **Step 3:** `npx vitest run supabase/tests` → FAIL.
- [ ] **Step 4: Write `20261204000018_ban_identities.sql`** as specified. Its header says the running app's claims pass the trigger, and its deletions keep no hash, as today.
- [ ] **Step 5: Failing unit tests.**
  - `account.test.ts`:
    - `deleting a banned player keeps their identity, and a new account with it starts banned`:
      - with `FakeServerStore`, a banned player with identity `discord:412345678901234567` deletes;
      - `state.bannedIdentities` holds the key;
      - a new user with that identity claims, and their profile is banned.
    - `a keepBan that throws answers 500 and deletes nothing`: `deleteUser` is not called and the user still exists.
    - `deleting a player not banned keeps nothing`.
  - `supabase.test.ts`: `keepBan` calls `rpc('keep_ban', { p_user })` and throws on an error.
  - `fake/backend.test.ts` `a claim with a kept identity starts banned`: the claimed profile is banned, `profile(h)` is null, and a ticket request answers as for a banned player.
  - `runs.test.ts` `runAt dates a run within its ticket, its play and today`, with `I = Date.parse('2027-01-10T12:00:00.000Z')`:

    | claimedAt | iat | playedMs | now | result |
    |---|---|---|---|---|
    | `iso(I)` (the report's backdate) | `I` | 60_000 | `I + 600_000` | `iso(I + 60_000)` |
    | `iso(I − 86_400_000)` | `I` | 60_000 | `I + 600_000` | `iso(I + 60_000)` |
    | `iso(I + 86_400_000)` | `I` | 60_000 | `I + 600_000` | `iso(I + 600_000)` |
    | `iso(I + 300_000)` | `I` | 60_000 | `I + 600_000` | `iso(I + 300_000)` |
    | `'2027-01-31T23:59:30.000Z'` (a closed season) | `Date.parse('2027-01-31T23:58:00.000Z')` | 60_000 | `Date.parse('2027-02-01T00:10:00.000Z')` | `'2027-02-01T00:00:00.000Z'` |
    | `iso(I)` | `I` | 61_500 | `I + 60_000` (iat + played is 1.5 s ahead of now) | `iso(I + 61_500)` |
    | `'not a time'` | `I` | 60_000 | `I + 600_000` | `iso(I + 600_000)` |

  - `runs.test.ts`: `a verified run's time is never before its ticket plus its replayed length, nor before today` replaces `a run's time is clamped to the ticket's issue and now`:
    - submit with `at = new Date(ticket.iat).toISOString()`;
    - the stored `at` is `new Date(ticket.iat + <the replayed endedAtMs>).toISOString()`.
  - `runs.test.ts`: `an offline run sent later inside its ticket's 2 hours keeps its own time`:
    - a ticket, then 90 minutes elapsed on the same UTC day;
    - claimed `at` = iat + played + 1000;
    - the stored `at` equals the claim.
- [ ] **Step 6:** `npx vitest run src/server src/account` → FAIL.
- [ ] **Step 7: Implement.**
  - `keepBan` in both stores.
  - `handleDelete` order: `userOf`, then `keepBan`, then `deleteUser`. A `keepBan` throw becomes a 500.
  - **Fake:**
    - `deleteUser` of a banned player records its identity;
    - the claim sets `banned` when the session user's identity is listed.
  - `judge` uses `runAt(summary.at, ticket.iat, v.result.endedAtMs, now)`.
- [ ] **Step 8: Privacy copy (exact).** Add to "your controls", after the deletion list: `If a banned account is deleted, aimVer keeps a one-way hash of its sign-in identity (the provider and your account id there), so that a new account with the same sign-in starts banned.` `e2e/privacy.spec.ts` asserts it.
- [ ] **Step 9:** `npx vitest run` → PASS. `npx playwright test e2e/privacy.spec.ts e2e/account-api.spec.ts e2e/play.spec.ts` → PASS.
- [ ] **Step 10:** Commit `fix(moderation): a ban outlives account deletion; a verified run is dated within its ticket, its play and today`.

### Task 5: Card cache, frame and referrer headers, privacy wording (F8, headers, F6, F17)

**Files:**
- Create: `e2e/headers.spec.ts`.
- Modify:
  - `src/app/og/ice.tsx`, `src/app/og/ice.test.ts`;
  - `next.config.mjs`;
  - `src/app/privacy/page.tsx`;
  - `e2e/privacy.spec.ts`, `e2e/profile.spec.ts:491`, `e2e/boards.spec.ts:781`.

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces:
  ```js
  // next.config.mjs
  const SECURITY = [
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  ];
  // headers(): { source: '/:path*', headers: SECURITY } first, then the existing KEPT_A_WEEK entries
  ```
  ```ts
  // src/app/og/ice.tsx
  export const CARD_CACHE = 'public, max-age=0, s-maxage=600';
  ```

- [ ] **Step 1: Failing tests.**
  - `ice.test.ts` `a card is kept ten minutes at the CDN and never served stale`: `CARD_CACHE` is `'public, max-age=0, s-maxage=600'`, and `WORDMARK_CACHE` is unchanged.
  - `e2e/headers.spec.ts` `every page, route, image and file answers with the frame and referrer headers`:
    - paths: `/`, `/privacy`, `/convert?game=cs2&sens=1.2&dpi=400`, `/leaderboards`, `/api/seasons`, `/flags/us.svg`, `/no-such-page` (404), and a run card `/run/<user>/<id>/opengraph-image` (a counted run from `fixtureState`);
    - a POST to `/api/account/delete` with no token (401);
    - each answer's headers equal exactly `deny` (case-insensitive), `frame-ancestors 'none'` and `strict-origin-when-cross-origin`.
  - `e2e/profile.spec.ts:491` and `e2e/boards.spec.ts:781` expect `'public, max-age=0, s-maxage=600'`.
  - `e2e/privacy.spec.ts`:
    - the page contains this item's text (Step 3);
    - it does not contain `mouse, dpi and game show only`;
    - it contains `last updated 2026-12-06`;
    - it contains no `aimver` in lower case.
- [ ] **Step 2:** `npx vitest run src/app/og` → FAIL. Then `npx playwright test e2e/headers.spec.ts e2e/privacy.spec.ts` → FAIL.
- [ ] **Step 3: Implement.**
  - `CARD_CACHE`, with the comment made true: a card is kept ten minutes and never served stale, so a rename, best, ban, hold, hide or deletion reaches a fresh fetch within ten minutes. Unfurlers keep their own copies. The wordmark holds nothing of a player and keeps its stale day.
  - The `SECURITY` headers.
  - **Privacy copy (exact):**
    - the "what is public" runs item: `your ranked runs that count, with their scores, and the input logs of those that are stored, which anyone can replay. A run's mouse and game show only while your setup card is shown. The replay of a ranked run is public and carries its sensitivity (cm/360 and degrees per count), from which your dpi can be worked out;`
    - the date becomes `last updated 2026-12-06`;
    - every remaining `aimver` in the page's prose becomes `aimVer`.
  - The editor's `setup` label stays.
- [ ] **Step 4:** `npx vitest run` → PASS. Then `npx playwright test e2e/headers.spec.ts e2e/cache.spec.ts e2e/privacy.spec.ts e2e/profile.spec.ts e2e/boards.spec.ts` → PASS.
- [ ] **Step 5:** Commit `fix(site): share cards are never served stale; frame and referrer headers on every response; the privacy page says replays carry sensitivity`.

### Task 6: Full check and As built

**Files:**
- Modify: `docs/superpowers/specs/2026-12-06-security-fixes-design.md` (a new "As built" section), and whatever the checks find.

**Interfaces:**
- Consumes: everything above.
- Produces: the spec's As built.

- [ ] **Step 1: Unit and database suite.** `npx tsc --noEmit`, `npm run lint`, `npx vitest run` → all green.
- [ ] **Step 2: Browser suite.** `npx playwright test` (full, headless, 2 workers, port 3100, with nothing else running) → all green.
- [ ] **Step 3: Build and grep.**
  - `npm run build` succeeds.
  - `grep -rlE 'sb_secret_[A-Za-z0-9_-]{20,}' .next/static` prints nothing.
  - `grep -rl SUPABASE_SECRET_KEY .next/static` prints nothing.
- [ ] **Step 4: Production headers.**
  - Run `npx next start -p 3100` (no Playwright running).
  - Run `curl -sI` on `localhost:3100/privacy`, `/convert?game=cs2&sens=1.2&dpi=400` and `/api/seasons`. Each shows the three headers.
  - Stop the server.
- [ ] **Step 5: As built.** Add an "As built" section to the spec with:
  - what shipped where it differs from the spec, each item with its reason;
  - the measured run-summary size behind the allowance;
  - the deploy gates restated, unchanged unless the build changed one.
- [ ] **Step 6:** Commit `docs(spec): security fixes as built` (plus any fix commits from Steps 1 to 4).

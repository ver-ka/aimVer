# Moving the site from Netlify to Vercel: design

Date: 2026-12-07. Branch: `overhaul`.

## Intent

The owner, 2026-12-07: "can we move the site off netlify and to vercel". The site is the test site today (`https://aimver-test-pd99wr.netlify.app`), deployed by hand from the owner's Mac. The move has a code part (this document) and an account part only the owner can do (a Vercel account, its environment variables, Supabase's redirect list, the deploy itself).

## Goals

- The same commit runs correctly on Netlify and on Vercel, so the Netlify test site stays a working fallback until the owner has checked the Vercel one.
- Everything Netlify did for the site is done on Vercel: the build, the route handlers, the share images, the response headers, and the daily cleanup.
- The owner has a step-by-step guide for the account part, in the style of `docs/accounts-setup.md`.

## Non-goals

- Deploying. A deploy is public and needs the owner's exact command.
- Turning the Netlify site off, or removing Netlify's code. That is a later, separate step ("Cutover" below), after the owner confirms the Vercel site.
- A custom domain, analytics, or any Vercel product beyond hosting and one cron job.
- Automatic deploys from GitHub. Backups are pushed to `overhaul` often, and each would publish.

## Anti-goals

- The cleanup job reachable by anyone who knows its address.
- A secret in the repository, in a `NEXT_PUBLIC_` variable, or printed by a script.
- A privacy page that names the wrong host for the site serving it.

## What is true today

Four things are tied to Netlify (searched 2026-12-07):

1. **The daily cleanup** is a Netlify scheduled function, `netlify/functions/cleanup-logs.mts` (`config.schedule: '@daily'`, 00:00 UTC, 30 s limit, no URL). It builds the server's dependencies (`serverDeps()`), runs four stages from `src/server/cleanup.ts` (logs, banners, avatars, submissions), each on its own so one that throws is reported as `error` and the next still runs, logs one line `cleanup-logs {…counts}`, and answers the counts. `src/server/cleanup.test.ts` imports the function file to test that wrapper.
2. **The site's own address** (`siteUrl()` in `src/server/site.ts`): `NEXT_PUBLIC_SITE_URL`, else `URL` (Netlify sets it), else localhost with one production warning.
3. **The privacy page** (`src/app/privacy/page.tsx`, section "hosting"): "aimVer runs on Netlify (the site) and Supabase …".
4. **The owner's guide** (`docs/accounts-setup.md`): the test site's address, section 4 "Netlify environment variables", section 5 "The daily cleanup".

`package.json` already has `"engines": { "node": "24.x" }`, which Vercel reads. `next.config.mjs` sets headers through Next's own `headers()`, which is host-neutral. No code reads a host-specific request header.

Facts from Vercel's documentation, read 2026-12-07 (pages under vercel.com/docs: cron-jobs, cron-jobs/manage-cron-jobs, cron-jobs/usage-and-pricing, functions/runtimes/node-js/node-js-versions, functions/configuring-functions/duration, environment-variables/system-environment-variables, deployment-protection, plans/hobby, cli/deploy, cli/env):

- A cron job is declared in `vercel.json` as `"crons": [{ "path": "…", "schedule": "…" }]`. Vercel calls the path with an HTTP GET on the production deployment only; the schedule is in UTC. On the Hobby plan a job may run once a day at most, at any point within its hour.
- To secure it, set the `CRON_SECRET` environment variable (at least 16 characters); Vercel then sends `Authorization: Bearer <CRON_SECRET>`, and the route compares it and answers 401 otherwise.
- Node 24.x is available and is selected by `engines.node`.
- A function may run 300 s on Hobby; a route sets its own limit with `export const maxDuration`.
- System variables (when "expose System Environment Variables" is on): `VERCEL` is set at build and run time; `VERCEL_PROJECT_PRODUCTION_URL` is the production domain without `https://`, always set.
- On Hobby, Vercel Authentication can protect preview deployments (the default, "Standard Protection") or all deployments including the production domain; password protection is not available.
- `vercel --prod` deploys the local folder to production; `vercel env add NAME --environment production --sensitive` adds a variable, reading the value from standard input.
- The Hobby page does not state whether commercial use is allowed (a question for the owner before launch).

## Approach

**Cleanup job.** A (picked): a route handler that Vercel's cron calls, guarded by `CRON_SECRET`, sharing its body with the Netlify function through one server module. B: move the job into the database (pg_cron): it removes files from storage through the storage API, which a SQL job cannot do cleanly. C: an outside scheduler calling the route: another account for nothing.

**Both hosts at once.** A (picked): add Vercel's parts beside Netlify's, and choose by environment where text differs; remove Netlify's parts at cutover. B: switch in one commit: the Netlify site could not take another deploy if Vercel disappointed.

## Design

1. **One cleanup body.** `src/server/cleanupDaily.ts` exports `runDailyCleanup(): Promise<Response>`: today's function body moved as is (the `unconfigured` 503, the four stages, the log line, the counts). `netlify/functions/cleanup-logs.mts` becomes a wrapper that returns it and keeps its `config`.
2. **The cron route.** `src/app/api/cron/cleanup/route.ts`: `GET`, Node runtime, never cached, `maxDuration = 60`. It answers 401 with an empty body unless `CRON_SECRET` is set, is at least 16 characters, and the request's `Authorization` header equals `Bearer <CRON_SECRET>` (compared in constant time); then it returns `runDailyCleanup()`. Unset or short secret: always 401, so on Netlify, or on a Vercel project not yet configured, the route does nothing. No other method is exported.
3. **`vercel.json`:** the schema line and `"crons": [{ "path": "/api/cron/cleanup", "schedule": "0 0 * * *" }]`. Nothing else: the framework, the build command and Node come from the defaults and `package.json`.
4. **`siteUrl()`** gains a third source after `URL`: `VERCEL_PROJECT_PRODUCTION_URL`, read as `https://` + its value. `NEXT_PUBLIC_SITE_URL` stays first, and the guide sets it.
5. **The privacy page** names the host that is serving it: Vercel when `process.env.VERCEL` is `'1'`, otherwise Netlify. One helper in `src/server/site.ts`, `hostName(): 'Vercel' | 'Netlify'`, tested.
6. **`.gitignore`** gains `.vercel` (the CLI's link folder).
7. **The guide.** `docs/vercel-setup.md`, for the owner, in the numbered style of `docs/accounts-setup.md`, with a "Done when" under each part:
   - Sign in (`npx vercel login`) and link the folder to a new project (`npx vercel link`), without connecting GitHub.
   - Project settings to check: Node 24.x, "expose System Environment Variables" on, the function region nearest the Supabase project's region, Deployment Protection left at Standard (previews protected, production public: the same as the test site today), or "All Deployments" to keep the site private while it is checked.
   - Environment variables for Production: the four the Netlify site has (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` marked sensitive, `NEXT_PUBLIC_SITE_URL` set to the Vercel address) and `CRON_SECRET` (a random 32-character value the owner generates with the command given, never pasted into chat).
   - The first deploy (`npx vercel --prod`), sent by the owner.
   - Supabase: add the Vercel address to the redirect list (`…/auth/callback`), leave the Site URL on Netlify until cutover.
   - The check: the pages load, a static asset under `/_next/static` answers 200, sign-in with each provider lands back signed in, a ranked run shows `verified`, a run page's share image loads, the cron job is listed under the project's Cron Jobs and "Run" there logs the `cleanup-logs` line.
   - Cutover, later: Supabase Site URL to the Vercel address; tell the controller, who removes Netlify's code; then delete or pause the Netlify site.
   `docs/accounts-setup.md` gets one line at its top pointing to the new guide; its Netlify sections stay until cutover.
8. **A report, not a change:** the implementer lists every route handler that accepts a request body with the largest body it accepts, against Vercel's request body limit for functions (to be read from Vercel's documentation, not from memory), and whether `next/image` is used anywhere (Hobby includes 5,000 image transformations a month). Anything over a limit is reported to the controller, not fixed.

## Cutover (not built now)

Remove `netlify/`, the `URL` source and `hostName()`'s Netlify branch, the Netlify sections of `docs/accounts-setup.md`; the privacy page names Vercel plainly.

## Calls made (the controller's; the owner can change any)

1. Deploys stay manual from the owner's Mac; GitHub is not connected to Vercel.
2. The free (Hobby) plan to start.
3. Netlify stays up and working until the owner has checked the Vercel site.
4. The cleanup keeps its time, 00:00 UTC (on Hobby it runs at some point in that hour).

## How success is judged

- Unit tests for the cron route's guard, the shared cleanup body, `siteUrl()` and `hostName()`; type check, lint, vitest, build; the browser specs that touch the privacy page.
- The owner follows `docs/vercel-setup.md` and its check passes.

## As built

Built as designed, with the controller's pre-flight rulings:

- `src/server/cleanupDaily.ts` holds the shared body; `netlify/functions/cleanup-logs.mts` returns it and keeps `config.schedule = '@daily'`. The shared body's tests are in `src/server/cleanupDaily.test.ts`.
- The route guard is `src/server/cronAuth.ts` (`CRON_SECRET_MIN = 16`, `cronAuthorized`, constant-time compare); the route `src/app/api/cron/cleanup/route.ts` exports GET, `runtime`, `dynamic` and `maxDuration = 60` only. The build lists it as a dynamic route. `vercel.json` has the one cron, `0 0 * * *`; a test ties its path to the route file's location.
- `siteUrl()` takes a third source, `https://` + `VERCEL_PROJECT_PRODUCTION_URL`, accepted only when it is a bare host name; `hostName()` reads only `process.env.VERCEL`. The privacy page builds its first hosting sentence with `hostingSentence(hostName())` (`src/app/privacy/hosting.ts`); the page stays static, so the host is read at build time.
- `.gitignore` has `.vercel`; `docs/vercel-setup.md` is the owner's guide; `docs/accounts-setup.md` points to it.
- A test header with trailing spaces cannot reach the route (the Request type trims header values), so that case is tested on `cronAuthorized` directly.

Request bodies against Vercel's limit. Vercel's limits page says: "Vercel Functions accept request bodies up to 4.5 MB by default ... Request bodies up to 20 MiB are available in Public Beta for the Node.js, Python, and Bun runtimes." Over the limit answers 413 FUNCTION_PAYLOAD_TOO_LARGE.

| route | largest body accepted | against 4.5 MB |
|---|---|---|
| POST /api/runs | 4 MiB + 64 KiB = 4,259,840 bytes | under (4.5 MB is 4,500,000 if decimal, 4,718,592 if MiB) |
| POST /api/tickets | 1,024 bytes | under |
| POST /api/avatar | 65,536 bytes | under |
| POST /api/banner | 524,288 bytes | under |
| POST /api/account/delete | no body read | under |

The ranked-run route is the closest to the limit: a maximal body of 4,259,840 bytes is under it either way. `next/image` is not used as a component anywhere (only type imports of `StaticImageData`), so the image-transformation quota does not apply.

### Fix round 1 (after the review)

The review approved the code and found two Important problems with deploying from this Mac, plus guide wording:

- No `.vercelignore`: the Vercel CLI does not read `.gitignore`, so the upload would have been about 206 MB against Hobby's 100 MB CLI limit (`.next-probe/` 123 MB, `.superpowers/` 72 MB, more). Fixed: `.vercelignore` lists the local-only paths (`.next-probe`, `.superpowers`, `.claude`, `perf/results`, `test-results`, `playwright-report`, `blob-report`, `playwright`, `supabase/.temp`, `coverage`, `.data`, `dist`, `*.tsbuildinfo`, `AGENTS.md`, `.DS_Store`); `e2e`, `scripts`, `netlify` and `perf` stay because `tsconfig.json` includes `**/*.ts` and the build type-checks them. The upload is now 844 files, 7.17 MB. `src/vercelignore.test.ts` pins the entries.
- `vercel link` asks "Pull development environment variables into .env.local?" (default yes), which could put `VERCEL=1` and a login token in `.env.local`. The guide now says to answer no, never to use `--yes`, and to delete any `VERCEL…` line.
- Minor: the guide's cleanup check now describes a 200, 503 or 401 (no `unconfigured` log line exists); part 3's "Done when" lists the five variables; the deploy step says plainly that anyone with the address can open the site; the env step notes the harmless "Removed trailing newline" line and warns about screen sharing. The privacy test now renders the page and checks its paragraph follows `hostName()`; the needless module reset in `loadHost()` is gone.

Setup done by the controller on 2026-12-07 at the owner's request: Vercel project `aimver-test-356ebr`, team `nexus` (Hobby), production address `https://aimver-test-356ebr.vercel.app`, folder linked (`.vercel/`, git-ignored), GitHub not connected, framework Next.js, Node 24.x, and five Production variables stored (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `NEXT_PUBLIC_SITE_URL` as config; `SUPABASE_SECRET_KEY` and `CRON_SECRET` as sensitive). Nothing is deployed.

Two side effects of `vercel link --yes` were seen and undone: it appended a `VERCEL_OIDC_TOKEN` line (with a comment) to `.env.local`, and appended `.env*` to `.gitignore`. Both lines were removed.


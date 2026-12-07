# Vercel Move Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One commit that runs correctly on both Netlify and Vercel: the daily cleanup as a guarded Vercel cron route, the site's address and host name read from Vercel's variables, and a setup guide for the owner.

**Architecture:** The cleanup's body moves to `src/server/cleanupDaily.ts`; the Netlify function and a new route handler `src/app/api/cron/cleanup/route.ts` are thin wrappers over it. `vercel.json` declares the cron. `src/server/site.ts` learns Vercel's variables. Nothing is deployed.

**Tech Stack:** Next.js 16 (read `node_modules/next/dist/docs/` before writing the route handler), TypeScript, vitest (node environment), Playwright.

**Spec:** docs/superpowers/specs/2026-12-07-vercel-move-design.md

## Global Constraints

**Git:** never push; commit locally on `overhaul`; stage by path, never `git add -A`; no attribution lines of any kind; never commit `AGENTS.md`.

**Secrets and outside services:** never read `.env.local`; never run `npm run live`; never run `vercel`, `netlify` or any deploy, login or link command; no database migration; no request to Vercel's or Netlify's API. The Supabase secret key appears only in `src/server/**` and `scripts/*.mts`. No secret value in any file, test or log line (tests use made-up values).

**Test runs:** browser tests headless, at most 2 workers, port 3100, one Playwright run at a time; never touch port 3000; vitest, a build and Playwright never run together (8 GB machine). Before the commit: `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, `npm run build`, then the browser spec that covers the privacy page. A browser test that fails on a 5 s first-load wait while the machine is loaded is rerun once alone; report both runs. Test first: each test is written and seen failing before the code.

**What must not change:** what the cleanup removes and logs (`src/server/cleanup.ts` is not edited); the Netlify function's behaviour and its `config.schedule`; `next.config.mjs`; any page's look. Interface copy stays lowercase labels and plain text as the privacy page has today.

**Code:** do not read or use the code on `main`.

## Review Focus

1. **A request to the cron route without the secret, with a wrong one, with the right one in the wrong form** (`CRON_SECRET` unset, empty, shorter than 16; header missing, `bearer` lowercase, no `Bearer ` prefix, extra spaces, a right-length wrong value): 401 with an empty body every time, and the cleanup is not run.
2. **The route on Netlify** (no `CRON_SECRET`): always 401; nothing thrown at import.
3. **`VERCEL_PROJECT_PRODUCTION_URL` holding something unexpected** (empty, a value that already starts with `https://`, a value with a path or spaces): `siteUrl()` skips what does not parse to an https origin and never returns a doubled scheme.
4. **Both hosts' variables set at once** (a Vercel build with `URL` also defined): the documented order holds and is tested.
5. **A stage of the cleanup throwing** through the new shared body: reported as `error`, the next stage still runs, the response is still 200 with the counts (guard: this is today's behaviour, now tested against the shared module).

---

### Task 1: Vercel beside Netlify

**Files:**
- Create: `src/server/cleanupDaily.ts`, `src/server/cleanupDaily.test.ts` (or keep the wrapper tests in `cleanup.test.ts`, retargeted), `src/app/api/cron/cleanup/route.ts`, `src/app/api/cron/cleanup/route.test.ts`, `vercel.json`, `docs/vercel-setup.md`
- Modify: `netlify/functions/cleanup-logs.mts`, `src/server/cleanup.test.ts` (the two tests that import the function file), `src/server/site.ts`, `src/server/site.test.ts`, `src/app/privacy/page.tsx`, `.gitignore`, `docs/accounts-setup.md` (one pointer line at the top), `docs/superpowers/specs/2026-12-07-vercel-move-design.md` (As built), any test that pins the privacy page's hosting sentence

**Interfaces:**
- Produces:
  - `src/server/cleanupDaily.ts`: `export async function runDailyCleanup(): Promise<Response>`
  - `src/app/api/cron/cleanup/route.ts`: `export const runtime = 'nodejs'`, `export const dynamic = 'force-dynamic'`, `export const maxDuration = 60`, `export async function GET(request: Request): Promise<Response>`; `export const CRON_SECRET_MIN = 16` lives in a server module the route imports (a route file may export only what Next allows: check the docs).
  - `src/server/site.ts`: `siteUrl()` with the third source; `export function hostName(): 'Vercel' | 'Netlify'`
- Consumes: `serverDeps()` (`src/server/env.ts`), the four cleanup stages (`src/server/cleanup.ts`).

- [ ] **Step 1: Write the failing tests.**
  - `runDailyCleanup`: unconfigured → 503 `{ error: 'unconfigured' }`; configured → the counts object and one `cleanup-logs` log line; a stage that throws → that stage is `error`, later stages ran, status 200 (Review Focus 5). Retarget the two existing wrapper tests so the Netlify file is still tested as returning the shared body and keeping `config.schedule === '@daily'`.
  - The cron route (Review Focus 1 and 2), with `runDailyCleanup` mocked: each bad case listed in Review Focus 1 answers 401, an empty body, and the mock is not called; the exact header `Bearer <secret>` with a 16-character and a 40-character secret calls it once and returns its response; the module exports no `POST`, `PUT`, `PATCH` or `DELETE`.
  - `siteUrl()` (Review Focus 3 and 4): `NEXT_PUBLIC_SITE_URL` first, then `URL`, then `https://` + `VERCEL_PROJECT_PRODUCTION_URL`, then localhost; a Vercel value that is empty, has a scheme already, a path or a space is skipped (the result is always something `new URL()` parses with protocol `https:` and no doubled scheme); the production warning's text names all three variables.
  - `hostName()`: `'Vercel'` when `VERCEL` is `'1'`, `'Netlify'` otherwise (unset, empty, `'0'`).
  - `vercel.json`: a unit test that reads the file and expects exactly one cron with path `/api/cron/cleanup` and schedule `0 0 * * *`, and that the path matches the route file's location (so a rename breaks the test).
  - The privacy page: where its hosting sentence is tested today (search `e2e/` and `src/` for `Netlify`), assert the sentence names `hostName()`'s value; if nothing tests it, add a unit test on a small pure function that builds the sentence.
- [ ] **Step 2: See them fail; implement** per the spec's Design 1 to 6. Compare the secret in constant time (`crypto.timingSafeEqual` over equal-length buffers; unequal lengths are a mismatch without calling it).
- [ ] **Step 3: Write `docs/vercel-setup.md`** per the spec's Design 7, for a reader who is not a developer: one action per numbered step, the exact command or the exact place in Vercel's dashboard, a "Done when" line under each part, no secret values, and the command that makes a random `CRON_SECRET` and adds it without showing it (`openssl rand -hex 16 | npx vercel env add CRON_SECRET --environment production --sensitive`, checked against the flags in the spec's "Facts" list). Mark clearly which steps the owner types themselves and that the deploy command is theirs to send. Add the pointer line to `docs/accounts-setup.md`.
- [ ] **Step 4: The report items** (spec Design 8): every route handler that accepts a body, its largest accepted body (from the code's own limits), Vercel's documented request body limit for functions (fetch the page `https://vercel.com/docs/functions/limitations` and quote it; if it cannot be fetched say so and do not guess), and whether `next/image` is used. Put the table in the report and in As built.
- [ ] **Step 5: Run tsc, lint, vitest, `npm run build`, then the browser spec covering the privacy page.** Confirm the build's route list shows `/api/cron/cleanup` as a dynamic route.
- [ ] **Step 6: Write As built** in the spec and commit (`feat: the site runs on Vercel as well as Netlify`, then `docs: Vercel setup guide and as built`).

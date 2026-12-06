# Quick Wins Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A public `/convert` page, `top N%` on all-time ranks of 20 players or more, a `share` button and a share image for a verified personal best, monthly seasons (a `this month` board, past podiums, profile podiums) and six more colour themes under the existing mode.

**Architecture:** The converter is a pure view model (`src/app/convert/logic.ts`) over `GAMES` and `cm360FromSens` / `sensFromCm360`. A server page renders it from the query string, a client component replaces the URL as the player types, and a route handler draws the parameterised share image. Percentiles stay in one helper in `src/account/boards.ts`. The server's submit core adds `newBest` to its result, and sync carries it into the run status the result screen reads. Seasons are computed on read: migration 000014 moves the board rule into one internal windowed function. `board_ranked` and `season_podiums()` are both built on it, the fake mirrors it, and an app route (`GET /api/seasons`) serves the podiums with a one-hour CDN cache. Themes extend `src/app/mode.ts`: two more localStorage keys, the pre-paint script also sets `data-theme`, and `globals.css` gains six `[data-theme='…']` blocks.

**Tech Stack:** Next.js 16 (read `node_modules/next/dist/docs/` before Next code), React 19, TypeScript, three.js, Supabase (Postgres, PostgREST), PGlite, `next/og` (satori), vitest, Playwright.

**Spec:** docs/superpowers/specs/2026-12-05-quick-wins-design.md

## Global Constraints

- Never push. Commit locally on `overhaul`. Stage files by path (never `git add -A`). No Co-Authored-By or "Generated with" lines. Never commit `AGENTS.md`.
- `RULES_VERSION` stays 5 and `FINDER_RULES` stays 2. The `aimver` IndexedDB stays v2 and `aimver-finder` v1 (and `aimver-sync` v1: its status rows are untyped, so `newBest` needs no upgrade). Synced settings stay in `aimver.settings.v1`, and this plan adds no settings field. The theme picks go in their own localStorage keys (`aimver.theme.dark`, `aimver.theme.light`) beside `aimver.mode`.
- UI copy is labels and numbers only: no sentences, helper text, tooltips or `title=`. Lowercase except proper nouns (`src/app/copy.ts`). `aimVer` is the brand, a proper noun. Enforced by `noSentences` / `labelCaseOk` in e2e. Player content (handles) is exempt.
- Colours come only from the palette variables in `src/app/globals.css`, and every page works in every theme. Text carrying information needs 4.5:1 on `--bg`, `--bg2` and `--bg3`, and `--edge` needs 3:1. The play stage stays on ice. Share images cannot read CSS variables (satori), so they draw from one TS constant, `ICE`, which a unit test holds equal to `globals.css`'s ice block.
- The Supabase secret key appears only in `src/server/**` and `scripts/*.mts`, and `src/server/secret.test.ts` stays green. Server-side public reads (share images, `/api/seasons`) use the publishable key only, as `src/server/og.ts` does.
- Migrations 000001–000013 are not edited. The new migration is `supabase/migrations/20261204000014_seasons.sql` (every migration so far carries the `20261204` prefix) and has PGlite tests. The live `db push` is the controller's, after review. Deploys follow the deploy gates in the UI pass spec's As built: audit the live policies, push, run the live checks, then deploy to the Netlify test site from a clean scratch copy with `deploy --build` and check a `/_next/static` asset.
- Browser tests run headless, at most 2 workers, on port 3100, never port 3000, one Playwright run at a time. Never run vitest, the build or `npm run stills` at the same time as Playwright.
- Before each commit: `npx tsc --noEmit`, `npm run lint`, `npx vitest run` clean, plus the task's Playwright specs.
- Next.js 16 facts this plan relies on:
  - `params` and `searchParams` are Promises in pages and in `generateMetadata`.
  - An `opengraph-image` file receives `params` only, never search params.
  - A client page calling `useSearchParams` sits in `<Suspense>`.
  - Route handlers run on Node (keep `export const runtime = 'nodejs'` as `/api/banner` does).
  - Static route segments win over `[[...board]]`.
  - `window.history.replaceState` is integrated with the App Router.
  - `ImageResponse` lays out with flexbox only and takes PNG, JPEG, GIF, SVG and WebP images (not AVIF).
- No synchronous `setState` inside an effect (eslint-config-next's `react-hooks` rules): derive from `useSyncExternalStore` or state-during-render as the codebase does.

## Review Focus

1. **Converter text that is not a plain number.** `0,4`, ` 800 `, `0`, `-1`, `1e3`, `abc`, an empty field, `0x10`, a sens above 10000 or a dpi above 100000. Expected: a comma reads as a decimal point and spaces are trimmed. Everything else shows `-` in the outputs, never `NaN`, `Infinity` or `6.4e+300`. Task 1 `logic.test.ts` "positiveOf reads plain numbers and a comma decimal, nothing else" and "bad input shows dashes, never NaN".
2. **Old run statuses and outcomes without `newBest`.** Statuses persisted in `aimver-sync`, and submission outcomes recorded before this change, lack the field. Expected: no share button and nothing breaks. Task 3 `send.test.ts` "an outcome without newBest reads false"; Task 4 `share.test.ts` "shareShown only for a verified new best".
3. **Share cancelled or clipboard refused.** Expected: the label stays `share`, there is no unhandled rejection, and `copied` never shows. Task 4 `share.test.ts` "shareRun: shared, copied, or none when the sheet or the clipboard refuses".
4. **A rank above its total.** The rank and the total can come from reads at different moments. Expected: no percentile, never `top 101%`. Task 3 `boards.test.ts` "percentileOf is null off the board".
5. **Storage unavailable when picking a theme or on first paint.** Expected: the pick holds for the page, nothing throws, and the pre-paint script marks nothing, so the page shows ice. Task 7 `mode.test.ts` "a theme pick without storage applies for the page and does not throw" and the "storage throws" row of the pre-paint table.

## Decisions this plan makes where the spec is silent or the code disagrees

1. **Percentiles already exist.** `topPercent` and `topLabel` live in `src/account/boards.ts`, and the result screen, the pinned leaderboard row and the profile readout already use them.
   - `percentileOf` replaces `topPercent` and adds the 20-player threshold.
   - `topLabel` keeps `TOP_SHOWN_MAX` (50): a placement past 50% still shows no `top n%`, as before. The spec does not revoke it.
2. **Percentiles show for the `all` period only.** Today the pinned row shows the percentile of whatever period is open.
3. **`RunStatus`'s `newBest` is optional, and absent means false.** Persisted statuses and old outcomes lack it.
4. **The share button sits in the result's board line, after the rank.** Its URL is `location.origin + runHref(ticket.uid, summary.id)`.
5. **Seasons are read through `GET /api/seasons`.** The route proxies `season_podiums()` with the publishable key, cached `public, max-age=0, s-maxage=3600`. It has no stale-while-revalidate, so a ban clears within the hour. Today's public board reads go straight to Supabase and are not CDN-cached; this is the one public read the CDN caches. The fake answers from its own state.
6. **`season_podiums()` wraps an internal `season_podiums_at(p_now)`.** PGlite can then test month bounds without the wall clock.
7. **Past seasons live at `/leaderboards/seasons`** (a static segment beside `[[...board]]`), linked `past seasons` beside the period tabs.
8. **Period order:** `all`, `month`, `week`, `today` (`all time`, `this month`, `this week`, `today`).
9. **Board label in season lines.** A profile season line uses the app's board label: `dec 2026 · gridshot 60 s · #1`. The spec's example writes `gridshot 60`.
10. **Converter inputs:**
    - An unknown or missing `game` reads Valorant.
    - A comma decimal reads as a point.
    - With stored settings and no parameters, the page opens on the player's own game, dpi and in-game sens, and the URL stays `/convert` until they type.
11. **The converter's share image is a route handler** (`/convert/image?…`), because an `opengraph-image` file gets no search params. `generateMetadata` points og:image and twitter:image at it with the normalised query, never the raw input. The canonical URL is `/convert`.
12. **New share cards use `ICE`.** The run and converter cards use the ice palette. The profile card keeps its One Dark `theme` (`src/theme.ts`), unchanged by this plan.
13. **The run card's avatar is fetched and inlined by the server.** It must be an https URL or the fake's `data:` URL, PNG, JPEG or WebP, at most 256 KiB, within 2 s. On any failure the card draws the handle's initial on a disc.
14. **Theme pickers are `.opt` radio cards.** Each option's swatch strip carries `data-theme="<name>"`, so `[data-theme='ice']` and `[data-theme='frost']` join the ice and frost selector lists, with values unchanged. The test ids are `display-dark-theme-*` and `display-light-theme-*`, because `display-theme-*` is the map theme's.
15. **Podium colours stay distinct.** Each pair of `--yellow`, `--silver` and `--orange` has a CIE76 ΔE of at least 15. Ice's closest pair measures 16.1 and frost's 18.0.
16. **The convert card has no still.** `cardStyle`'s still becomes optional, the colour is `var(--cyan)`, and the tools grid becomes three columns at 1440.
17. **The finder dashboard's `convert` link** sits beside the `your sens` in-game value, carrying the player's game, in-game sens and dpi.
18. **The profile's `seasons` section is absent on a failed read too.** It is absent when the player has none, and a secondary section's failure adds nothing.
19. **Profile placement percentile.** The profile header's placement and each best cell get `top n%` beside `#rank`.
20. **Replays on the month board.** The daily cleanup (`src/server/cleanup.ts`) keeps a log only while its run is an all-time or this-week best. A `this month` row whose run is neither has `has_log` false and shows no replay, as any run without a log does today. This plan does not widen the cleanup.

---

### Task 1: The converter page and its share image

**Files:**
- Create: `src/app/convert/logic.ts`, `src/app/convert/logic.test.ts`, `src/app/convert/page.tsx`, `src/app/convert/ConvertClient.tsx`, `src/app/convert/image/route.tsx`, `src/app/og/ice.tsx`, `src/app/og/ice.test.ts`, `e2e/convert.spec.ts`
- Modify: `src/store/settings.ts` (+ `settings.test.ts`), `src/app/ui.css` (`.cv-*`), `e2e/helpers.ts` (`expectPng`, moved out of `e2e/profile.spec.ts`), `e2e/profile.spec.ts` (uses it)

**Interfaces:**
- Consumes: `GAMES`, `getGame`, `cm360FromSens`, `sensFromCm360`, `formatSens` (`src/sens`); `activeMouse`, `loadSettings`, `SETTINGS_KEY`, `Settings` (`src/store`); `useSettings` (`src/app/components/useSettings.ts`).
- Produces:
  ```ts
  // src/app/convert/logic.ts (pure)
  export interface ConvertInput { game: string; sens: string; dpi: string } // game: a GAMES id; sens, dpi: text as typed or linked
  export const CONVERT_DEFAULT: ConvertInput; // { game: 'valorant', sens: '0.4', dpi: '800' }
  export const SENS_MAX = 10_000;
  export const DPI_MAX = 100_000;
  export type Query = Record<string, string | string[] | undefined>;
  export function positiveOf(text: string): number | null; // trimmed /^\d+([.,]\d+)?$|^[.,]\d+$/, comma as point, > 0; else null
  export function inputFromQuery(q: Query): ConvertInput | null; // null when none of game, sens, dpi is present; arrays take the first;
  //   an unknown or missing game reads 'valorant'; a missing sens or dpi reads ''; values trimmed; longer than 16 characters reads ''
  export function prefillOf(s: Settings | null): ConvertInput; // null → CONVERT_DEFAULT; else game = s.gameId when a GAMES id, else 'valorant';
  //   dpi = String(activeMouse(s).dpi); sens = formatSens(sensFromCm360(getGame(game)!, s.cm360, dpi)), '' when not computable
  export function queryOf(i: ConvertInput): string; // 'game=cs2&sens=1.2&dpi=400' (URLSearchParams, that order)
  export function convertHref(i: ConvertInput): string; // '/convert?' + queryOf(i)
  export interface ConvertRow { id: string; name: string; sens: string; unit: '%' | ''; provisional: boolean; source: string; from: boolean }
  export interface ConvertView { cm360: string; in360: string; rows: ConvertRow[] }
  export function convertView(i: ConvertInput): ConvertView; // rows in GAMES order; cm360 to 1 decimal, in360 = cm/2.54 to 2;
  //   row sens formatSens(...), unit '%' when sensIsPercent; provisional = provisional includes 'yaw'; '-' wherever sens ∉ (0, SENS_MAX],
  //   dpi ∉ (0, DPI_MAX] or a figure is not finite
  export const CONVERT_TITLE = 'sens converter · aimVer';
  export function convertDescription(): string; // 'mouse sensitivity converter: ' + GAMES names joined ', ' + ' by cm/360'
  // src/store/settings.ts
  export function hasStoredSettings(): boolean; // localStorage holds SETTINGS_KEY; false when storage is unavailable
  // src/app/og/ice.tsx
  export type IceToken = 'bg' | 'bg2' | 'bg3' | 'line' | 'edge' | 'fg' | 'dim' | 'hi' | 'silver' | 'red' | 'green' | 'yellow' | 'blue' | 'purple' | 'cyan' | 'orange';
  export const ICE: Readonly<Record<IceToken, string>>; // globals.css's ice block (`:root, [data-sky]`), e.g. bg '#1b2230', blue '#5cc2ff'
  export const OG_SIZE = { width: 1200, height: 630 } as const;
  export function IceFrame(p: { children: ReactNode }): ReactElement; // full card, ICE.bg, ICE.fg, padding 64
  export function IceWordmark(): ReactElement; // 'aimVer' centred in ICE.blue, as the profile card's wordmark
  // src/app/convert/page.tsx (server)
  export async function generateMetadata(p: { searchParams: Promise<Query> }): Promise<Metadata>;
  //   title CONVERT_TITLE, description convertDescription(), alternates.canonical '/convert',
  //   openGraph { title, description, images: [{ url: '/convert/image' + (parsed ? '?' + queryOf(parsed) : ''), width: 1200, height: 630 }] },
  //   twitter { card: 'summary_large_image', images: same url }
  export default async function ConvertPage(p: { searchParams: Promise<Query> }): Promise<ReactElement>;
  //   <main className="page cv" data-testid="convert"><h1>sens converter</h1><ConvertClient initial={parsed ?? CONVERT_DEFAULT} fromLink={parsed !== null} /></main>
  // src/app/convert/ConvertClient.tsx
  export function ConvertClient(p: { initial: ConvertInput; fromLink: boolean }): ReactElement;
  //   select aria-label 'game' (convert-game), input aria-label 'sens' (convert-sens, inputMode decimal, '%' after it for a percent game),
  //   input aria-label 'dpi' (convert-dpi, inputMode numeric); outputs convert-cm360, convert-in360 with units 'cm/360', 'in/360';
  //   table rows data-testid convert-row, data-game=<id>, aria-current="true" on the source row; cells: name, sens (convert-sens-<id>) + unit,
  //   'provisional' (convert-provisional), link 'source' (target _blank, rel 'noopener noreferrer')
  //   shown = edit ?? (fromLink ? initial : stored && settings ? prefillOf(settings) : initial), where stored = useSyncExternalStore(noop, hasStoredSettings, () => false)
  //   and settings = useSettings(); each change: setEdit(next) and window.history.replaceState(null, '', convertHref(next))
  // src/app/convert/image/route.tsx
  export const runtime = 'nodejs';
  export const CONVERT_IMAGE_CACHE = 'public, max-age=0, s-maxage=86400';
  export async function GET(request: Request): Promise<Response>; // ImageResponse OG_SIZE: inputFromQuery(searchParams) with a computable view →
  //   the source game's name, sens and dpi, cm/360 large, the other games' sens; else 'sens converter' with the wordmark. Cache CONVERT_IMAGE_CACHE.
  // e2e/helpers.ts — profile.spec.ts's nested png() moved out unchanged (status 200, image/png, the cache, PNG magic, 1200 × 630, > 10000 bytes, SCREENS copy)
  export async function expectPng(request: APIRequestContext, url: string, name: string, cache: string): Promise<void>;
  ```

- [ ] **Step 1: Failing unit tests.**
  - In `src/app/convert/logic.test.ts`:
    - `positiveOf reads plain numbers and a comma decimal, nothing else`: `'0.4'` → 0.4, `' 800 '` → 800, `'0,4'` → 0.4, `'.5'` → 0.5. These are null: `''`, `'0'`, `'-1'`, `'abc'`, `'1e3'`, `'0x10'`, `'Infinity'`, `'1.2.3'`.
    - `inputFromQuery`:
      - `{}` and `{ foo: '1' }` → null.
      - `{ game: 'cs2', sens: '1.2', dpi: '400' }` → the same.
      - `{ game: 'nope', sens: '1' }` → `{ game: 'valorant', sens: '1', dpi: '' }`.
      - `{ game: ['cs2', 'apex'] }` → game `'cs2'`.
      - A 17-character sens reads `''`.
    - `queryOf and convertHref`: `queryOf({ game: 'cs2', sens: '1.2', dpi: '400' })` → `'game=cs2&sens=1.2&dpi=400'`, and `convertHref` prefixes `/convert?`. `&` and spaces in a value are encoded.
    - `prefillOf`:
      - null → `CONVERT_DEFAULT`.
      - `{ ...DEFAULT_SETTINGS, gameId: 'apex', cm360: 30, mice: [{ id: 'm', name: 'm', dpi: 1600 }], activeMouseId: 'm' }` → `{ game: 'apex', dpi: '1600', sens: formatSens(sensFromCm360(getGame('apex')!, 30, 1600)) }`.
      - `gameId: null` and `gameId: 'gone'` → game `'valorant'`.
    - `convertView over GAMES`: `{ game: 'cs2', sens: '1.2', dpi: '400' }` →
      - `cm360` `'86.6'`, `in360` `'34.09'`;
      - `rows.map((r) => r.id)` equals `GAMES.map((g) => g.id)`;
      - the cs2 row has `from: true`, `sens: '1.2'`;
      - the valorant row has sens `'0.377'`;
      - the fortnite row has unit `'%'`;
      - `provisional` is true for valorant, siege, overwatch2 and fortnite, and false for cs2 and apex;
      - each row's `source` equals its game's `source`.
    - `bad input shows dashes, never NaN`: each of sens `''`, `'abc'`, `'0'`, `'20000'`, `'1e-300'` and dpi `'200000'` gives `cm360` `'-'`, `in360` `'-'` and every row's sens `'-'`. `JSON.stringify(view)` contains neither `NaN`, `Infinity` nor `e+`.
    - `title and description`: `CONVERT_TITLE` is `'sens converter · aimVer'`; `convertDescription()` contains every `GAMES` name and `'cm/360'`.
  - In `src/store/settings.test.ts`: `hasStoredSettings` is false with no key and true after `saveSettings`.
  - In `src/app/og/ice.test.ts`: `ICE equals the ice block of globals.css` reads the file and finds the block whose selector list holds `:root` and `[data-sky]`. Every `ICE[k]` equals that block's `--k`, and the block declares no custom property `ICE` lacks.
- [ ] **Step 2:** `npx vitest run src/app/convert src/app/og src/store/settings.test.ts` → FAIL (modules missing).
- [ ] **Step 3:** Implement `logic.ts`, `hasStoredSettings`, `ice.tsx`.
- [ ] **Step 4: Failing e2e** in `e2e/convert.spec.ts`:
  - `the server paints a linked conversion, with its title, description and share image`, as a bot (`user-agent: Twitterbot/1.0`), `request.get('/convert?game=cs2&sens=1.2&dpi=400')`:
    - the HTML contains `86.6` and `0.377`;
    - `<title>` is `sens converter · aimVer`;
    - `meta description` contains `Counter-Strike 2`;
    - `og:image` is `http://localhost:3100/convert/image?game=cs2&sens=1.2&dpi=400`;
    - `twitter:card` is `summary_large_image`;
    - the canonical link is `http://localhost:3100/convert`;
    - `expectPng(request, ogImage, 'convert', 'public, max-age=0, s-maxage=86400')`;
    - `expectPng` on `/convert/image` with no query, same cache;
    - `/convert?game=%3Cb%3E&sens=1&dpi=800`'s og:image reads `game=valorant&sens=1&dpi=800`.
  - `typing replaces the URL without adding history, and a reload keeps it`:
    - open the cs2 link and read `history.length`;
    - fill `convert-dpi` with `800` → the URL is `/convert?game=cs2&sens=1.2&dpi=800`, `history.length` is unchanged and `convert-cm360` reads `43.3`;
    - select `apex` → the URL holds `game=apex`;
    - reload → the same three values.
  - `no parameters: Valorant 0.4 800 without settings, the player's own setup with them`:
    - fresh: `convert-game` is `valorant`, sens `0.4`, dpi `800`, the URL is `/convert`;
    - with stored settings (Apex, 30 cm/360, an active mouse at 1600 dpi): apex, `1600`, the prefill's sens; the URL is still `/convert`.
  - `bad values show dashes`: `?game=valorant&sens=abc&dpi=800` → `convert-cm360` is `-`, every `convert-sens-*` is `-`, and `page.locator('main').innerText()` has no `NaN`.
  - `provisional and source on each row`:
    - the valorant row has `convert-provisional` and the cs2 row has none;
    - every row's `source` link has `href` equal to its game's `source`, `target` `_blank` and `rel` `noopener noreferrer`;
    - the source game's row has `aria-current="true"`.
  - `labels only`: `noSentences(page, 'convert')` on the cs2 link.
- [ ] **Step 5:** `npx playwright test e2e/convert.spec.ts` → FAIL.
- [ ] **Step 6:** Implement `page.tsx`, `ConvertClient.tsx`, `image/route.tsx` (layout as the profile card's: `IceFrame`, `aimVer` small at the top, figures in `ICE.hi`, labels in `ICE.dim`) and the `.cv-*` CSS: inputs on one line, outputs large, a quiet table, `provisional` in `--dim`, the source row's name in `--blue`, one column at 390.
- [ ] **Step 7:** `npx vitest run` green; `npx playwright test e2e/convert.spec.ts` green.
- [ ] **Step 8:** Commit `feat(convert): a public sens converter at /convert, its inputs in the query string, with a share image of the conversion`.

### Task 2: Links into the converter (home card, footer, finder dashboard)

**Files:**
- Create: `src/app/home/ConvertCard.tsx`, `src/app/home/convert.ts`, `src/app/home/convert.test.ts`
- Modify:
  - `src/app/page.tsx`, `src/app/components/DrillCard.tsx` (`cardStyle` still optional), `src/app/ui.css` (`.tools` three columns at 1440, `.foot` gap);
  - `src/app/components/chrome.ts` (+ `chrome.test.ts`), `src/app/components/Footer.tsx`;
  - `src/finder/view.ts` (+ `view.test.ts`), `src/app/finder/Dashboard.tsx`;
  - `e2e/home.spec.ts`, `e2e/nav.spec.ts`, `e2e/finder.spec.ts`.

**Interfaces:**
- Consumes: `convertHref`, `ConvertInput` (Task 1); `playerContext`, `inGameLabel`, `inGameSens` (`src/finder`); `formatCm360` (`src/app/settings/logic.ts`).
- Produces:
  ```ts
  // src/app/home/convert.ts (pure)
  export interface ConvertCardView { cm360: string; game: string | null; inGame: string | null; unit: string }
  export function convertCardView(s: Settings): ConvertCardView; // formatCm360(s.cm360); the game's name, in-game sens and unit, or nulls and '' without a game
  // src/app/home/ConvertCard.tsx
  export function ConvertCard(p: { view: ConvertCardView | null }): ReactElement; // .mode.tool, cardStyle('var(--cyan)'), data-testid="convert-card",
  //   h3 'convert'; convert-card-cm360 + 'cm/360'; convert-card-ingame + the game's name; link 'open' → /convert
  // src/app/components/DrillCard.tsx
  export function cardStyle(colour: string, still?: StaticImageData): React.CSSProperties; // no --still without one
  // src/app/components/chrome.ts
  export interface FooterLink { href: '/convert' | '/privacy'; label: 'convert' | 'privacy' }
  export const FOOTER_LINKS: readonly FooterLink[]; // convert, privacy
  // src/finder/view.ts: FinderDashboardView['yours'] gains { gameId: string | null; dpi: number } (from the PlayerContext)
  // src/app/finder/Dashboard.tsx: beside finder-game-sens, when yours.inGame and yours.gameId: <Link data-testid="finder-convert"
  //   href={convertHref({ game: gameId, sens: inGame, dpi: String(dpi) })}>convert</Link>
  ```

- [ ] **Step 1: Failing unit tests.**
  - `convert.test.ts`:
    - Valorant at 34 cm/360 and 800 dpi → `{ cm360: '34.0', game: 'Valorant', inGame: formatSens(sensFromCm360(getGame('valorant')!, 34, 800)), unit: '' }`;
    - no game → `game: null, inGame: null`;
    - Fortnite → unit `'%'`.
  - `chrome.test.ts`: `FOOTER_LINKS` labels are `['convert', 'privacy']`, with hrefs to match.
  - `view.test.ts`: `dashboardView(...).yours` holds `gameId` and `dpi` from the context.
- [ ] **Step 2:** `npx vitest run src/app/home src/app/components src/finder/view.test.ts` → FAIL.
- [ ] **Step 3:** Implement the view, the card, the optional still, `FOOTER_LINKS` (Footer maps it, each link `aria-current="page"` on its own path), the view's two fields and the dashboard link. Update `view.test.ts` cases that deep-equal `yours`.
- [ ] **Step 4: Failing e2e.**
  - `home.spec.ts`:
    - `the convert card shows cm/360 and the in-game sens and opens /convert`: with settings at Valorant and 34 cm/360, the card shows `34.0` and the in-game sens with `Valorant`; `open` → `/convert`; `noSentences(page, 'convert-card')`.
    - The existing tools test expects `finder-card`, `custom-card` and `convert-card`.
  - `nav.spec.ts`:
    - the footer server-HTML test also expects `href="/convert"`;
    - `the footer links convert then privacy, each current on its own page`: `/convert` has `convert` `aria-current="page"` and privacy has none; the reverse holds on `/privacy`.
  - `finder.spec.ts` `the dashboard links convert with the player's game, sens and dpi`:
    - with settings at Valorant and 800 dpi, `finder-convert`'s `href` is `/convert?game=valorant&sens=<finder-game-sens text>&dpi=800`; clicking it opens `/convert` showing those values;
    - with no game there is no `finder-convert`.
- [ ] **Step 5:** Run them → FAIL; implement the CSS (`.tools` `repeat(3, minmax(0, 1fr))` at 1440, stacked at 390 as now); run again → PASS.
- [ ] **Step 6:** `npx vitest run` green; `npx playwright test e2e/home.spec.ts e2e/nav.spec.ts e2e/finder.spec.ts e2e/convert.spec.ts` green.
- [ ] **Step 7:** Commit `feat(convert): a convert card under tools, a footer link and a link beside the finder's in-game sens`.

### Task 3: Percentiles at 20 players or more, and the submit result's `newBest`

**Files:**
- Modify:
  - `src/account/boards.ts` (+ `boards.test.ts`), `src/app/leaderboards/logic.ts` (+ `logic.test.ts`), `src/app/leaderboards/BoardTable.tsx`, `src/app/play/result/stats.ts` (+ `stats.test.ts`), `src/app/u/parts/Bests.tsx`, `src/app/u/parts/Header.tsx`, `src/app/ui.css` (`.pf-top`);
  - `src/account/backend.ts` (`SubmitResult`), `src/server/runs.ts` (+ `runs.test.ts`), `src/sync/hooks.ts` (`RunStatus`), `src/sync/send.ts` (+ `send.test.ts`), `src/sync/engine.test.ts`, `src/account/contract.ts`;
  - `e2e/sync.spec.ts`, `e2e/boards.spec.ts`, `e2e/profile.spec.ts`.

**Interfaces:**
- Consumes: `bestOf` (read before the write in `judge`), `rankOf` (`ServerStore`).
- Produces:
  ```ts
  // src/account/boards.ts — topPercent is removed (its tests move to percentileOf)
  export const PERCENTILE_MIN_TOTAL = 20;
  export function percentileOf(rank: number, total: number): number | null; // max(1, ceil(rank / total × 100)); null when total < 20, rank < 1 or rank > total
  export function topLabel(rank: number, total: number): string | null; // `top ${p}%` from percentileOf; null without one or past TOP_SHOWN_MAX (50)
  // src/app/leaderboards/logic.ts
  export function ownTop(period: Period, rank: number, total: number): string | null; // topLabel on 'all', else null
  // src/account/backend.ts
  export interface SubmitResult { status; reason; rank; total; logStored; newBest: boolean } // verified, not held, score > the player's
  //   counted all-time best read before the write (bestOf, null = first counted run); an equal score is not; false otherwise
  // src/sync/hooks.ts
  export type RunStatus = ... | { state: 'verified'; rank: number | null; total: number | null; newBest?: boolean } | ...; // absent is false
  // src/sync/send.ts
  export function statusOf(r: SubmitResult): RunStatus; // now exported; verified carries newBest: r.newBest === true
  // BoardTable: Row takes `top: string | null` from its caller: in place for the own row ownTop(period, r.rank, data.total), pinned ownTop(period, rank, pinRow.total)
  // Bests cell: `<span className="pf-top">top n%</span>` after #rank when topLabel gives one; Header placement the same
  ```

- [ ] **Step 1: Failing unit tests.**
  - `boards.test.ts`:
    - `percentileOf at the bounds`: `(1, 20)` → 1, `(20, 20)` → 100, `(1, 19)` → null, `(19, 20)` → 95, `(12, 400)` → 3, `(1, 1000)` → 1;
    - `percentileOf is null off the board`: `(0, 30)`, `(31, 30)` and `(3, -1)` → null;
    - `topLabel`: `(10, 20)` → `'top 50%'`, `(11, 20)` → null, `(1, 19)` → null, `(12, 400)` → `'top 3%'`.
  - `logic.test.ts` `ownTop`: `('all', 2, 20)` → `'top 10%'`; `('week', 2, 20)`, `('month', 2, 20)` and `('all', 2, 19)` → null.
  - `stats.test.ts` `boardText`: verified 12 of 400 → `'#12 · top 3%'`; 1 of 19 → `'#1'`; 12 with a null total → `'#12'`.
  - `runs.test.ts`:
    - `newBest: a first counted run is a new best, a higher one is, an equal or lower one is not` (the `honest(seed)` runs at known scores; an equal score is a second ticket on the same seed);
    - `newBest: held and unverified runs are not new bests`.
    - Every exact `SubmitResult` expectation in `runs.test.ts`, `contract.ts` and `src/account/fake/*.test.ts` gains its `newBest` (grep `logStored:`).
  - `send.test.ts`:
    - `statusOf passes newBest through`;
    - `an outcome without newBest reads false`: `statusOf({ status: 'verified', reason: null, rank: 2, total: 30, logStored: false } as SubmitResult)` → `{ state: 'verified', rank: 2, total: 30, newBest: false }`.
  - `engine.test.ts`:
    - the ticketed-run case expects `{ state: 'verified', rank: 1, total: 1, newBest: true }`;
    - `a second, lower ranked run records newBest false`.
- [ ] **Step 2:** `npx vitest run src/account src/server/runs.test.ts src/sync src/app/leaderboards src/app/play` → FAIL.
- [ ] **Step 3:** Implement:
  - `percentileOf` and `topLabel` over it;
  - `ownTop`, and `Row`'s `top` from its caller (in place and pinned, `all` only);
  - the cells and the placement;
  - `result(..., newBest)` in `runs.ts`: `newBest = !held && (allTime === null || score > allTime)` in the verified path, false everywhere else, including the stored-verified retry;
  - `RunStatus` and `statusOf`. `submitResOf` keeps its cast: a body from a server deployed before this change lacks `newBest`, and `statusOf` reads that as false. `RunClient`'s status needs no change, because the field is optional and the run page passes no `shareUrl`.
  - The fake backend submits through `handleSubmit`, so it gains `newBest` with no change of its own.
- [ ] **Step 4: Failing e2e.**
  - `sync.spec.ts` `a ranked run`: `result-board` reads exactly `#1` (a board of 1 has no percentile).
  - `boards.spec.ts`:
    - `a board of 20 gives top n%, a board of 19 does not`: build a state with demo second on gridshot 30 among 20 players (one verified run each), and again with 19. Signed in as demo:
      - the in-place own row shows `top 10%`, and none at 19;
      - demo's run page `result-board` reads `#2 · top 10%`, and `#2` at 19.
    - `this week's pinned row has no top n%`: the existing page-2 pinned case at `?period=week`.
  - `profile.spec.ts` `best cells carry top n% beside the rank on boards of 20 or more`: a demo cell on gridshot 30 of the fixture shows `#r` and `topLabel(r, total)`; the header placement shows its `top n%`. Update cell-text expectations that now gain the percentile.
- [ ] **Step 5:** Run → FAIL; implement any remaining markup and CSS; run → PASS.
- [ ] **Step 6:** `npx vitest run` green; `npx playwright test e2e/sync.spec.ts e2e/boards.spec.ts e2e/profile.spec.ts e2e/home.spec.ts` green.
- [ ] **Step 7:** Commit `feat(ranks): top n% on all-time ranks of 20 players or more, everywhere a rank shows; the submit result's newBest`.

### Task 4: The personal-best `share` button and the run share image

**Files:**
- Create:
  - `src/app/play/result/share.ts`, `src/app/play/result/share.test.ts`, `src/app/play/result/ShareButton.tsx`;
  - `src/app/run/[user]/[id]/og.ts`, `src/app/run/[user]/[id]/og.test.ts`, `src/app/run/[user]/[id]/opengraph-image.tsx`, `src/app/run/[user]/[id]/twitter-image.tsx`.
- Modify:
  - `src/app/play/result/RunDetail.tsx`, `src/app/play/[drill]/PlayClient.tsx`, `src/app/run/[user]/[id]/page.tsx` (twitter card);
  - `src/server/og.ts` (+ `og.test.ts`), `src/app/og/ice.tsx` (cache constants), `src/app/u/[handle]/opengraph-image.tsx` (imports the shared cache constants);
  - `src/app/ui.css` (`.rv-share`), `e2e/sync.spec.ts`, `e2e/boards.spec.ts`.

**Interfaces:**
- Consumes: `RunStatus` with `newBest` (Task 3); `topLabel` (Task 3); `ICE`, `IceFrame`, `IceWordmark`, `OG_SIZE` (Task 1); `runHref`, `accCell` (`src/app/leaderboards/logic.ts`); `runLabel` (`stats.ts`); `formatScore` (`src/game/setup`); `UUID` (`src/account/summary`).
- Produces:
  ```ts
  // src/app/play/result/share.ts
  export const COPIED_MS = 2000;
  export function shareShown(s: RunStatus | undefined): boolean; // verified and newBest === true
  export function runShareUrl(origin: string, userId: string, runId: string): string; // origin + runHref(userId, runId)
  export type ShareNav = { share?: (d: { url: string }) => Promise<void>; clipboard?: { writeText(t: string): Promise<void> } };
  export function shareRun(url: string, nav: ShareNav): Promise<'shared' | 'copied' | 'none'>; // share when a function, else clipboard; any rejection 'none'; never rejects
  // src/app/play/result/ShareButton.tsx
  export function ShareButton(p: { url: string }): ReactElement; // button.rv-share data-testid="result-share": 'share', 'copied' for COPIED_MS after a copy
  // RunDetail.tsx: ResultNumbersProps gains `shareUrl?: string | null` — the ShareButton after result-board when non-null
  // PlayClient.tsx: ResultView gains `run?: { userId: string; runId: string }` (ticket.uid, summary.id) for a ticketed saved run;
  //   shareUrl = result.run && shareShown(result.board) ? runShareUrl(location.origin, result.run.userId, result.run.runId) : null
  // src/app/og/ice.tsx
  export const CARD_CACHE = 'public, max-age=0, s-maxage=600, stale-while-revalidate=86400';
  export const WORDMARK_CACHE = 'public, max-age=0, s-maxage=86400, stale-while-revalidate=86400';
  // src/server/og.ts
  export interface RunOgData { handle: string; avatarUrl: string | null; drill: DrillId; durationMs: number; total?: number; score: number; accuracy: number; rank: { rank: number; total: number } | null }
  export async function loadRunOgData(userId: string, runId: string): Promise<RunOgData | null>; // UUIDs only (else null, no read); public reads:
  //   run (counted runs only: missing, hidden, held, banned → null; not on a board → null), then bests(userId): rank only when the
  //   board's row has this runId; a failed read throws
  export async function avatarSrc(url: string | null): Promise<string | null>; // https: fetched (2000 ms, image/png|jpeg|webp, ≤ 262144 bytes) → data URI;
  //   'data:image/(png|jpeg|webp);base64,…' as given; anything else or any failure null
  // src/app/run/[user]/[id]/og.ts (pure)
  export interface RunOgModel { drill: DrillId; length: string; score: string; accuracy: string | null; handle: string; rank: string | null; top: string | null }
  export function runOgModel(d: RunOgData): RunOgModel; // length runLabel(drill, durationMs, total); score formatScore; accuracy '93.4%' (null for tracking);
  //   rank '#12' and top topLabel(rank, total) when d.rank, else both null
  // opengraph-image.tsx: size OG_SIZE, contentType 'image/png', alt 'aimVer', dynamic 'force-dynamic'; null → IceWordmark with WORDMARK_CACHE;
  //   else the card (drill in its drill colour, length, score large, accuracy, avatar or initial disc, handle, rank and top in podium colours, aimVer) with CARD_CACHE
  // twitter-image.tsx: re-exports alt, contentType, default, size and repeats `export const dynamic = 'force-dynamic'`
  // page.tsx: metadata { title: 'run · aimVer', twitter: { card: 'summary_large_image' } }
  ```

- [ ] **Step 1: Failing unit tests.**
  - `share.test.ts`:
    - `shareShown only for a verified new best`: true for `{ state: 'verified', rank: 1, total: 1, newBest: true }`; false without `newBest`, with `false`, and for `queued`, `held`, `unverified` and undefined.
    - `runShareUrl`: `('http://localhost:3100', uid, id)` → `http://localhost:3100/run/<uid>/<id>`.
    - `shareRun: shared, copied, or none when the sheet or the clipboard refuses`:
      - a `share` that resolves → `'shared'`, called with `{ url }`, the clipboard untouched;
      - a `share` rejecting with an `AbortError` → `'none'`;
      - no `share` and a clipboard that resolves → `'copied'`, with the URL written;
      - a clipboard that rejects → `'none'`; neither → `'none'`.
  - `og.test.ts` (run):
    - a gridshot 30 best ranked 12 of 400 → `{ length: '30 s', score: formatScore('gridshot', s), accuracy: '93.4%', rank: '#12', top: 'top 3%' }`;
    - rank null → `rank` and `top` null;
    - 3 of 19 → `rank: '#3', top: null`;
    - tracking → `accuracy: null`;
    - clusters → `length: '150 kills'`.
  - `src/server/og.test.ts`, `loadRunOgData without keys`:
    - demo's best gridshot 30 run gives the rank and total of demo's bests row;
    - another counted gridshot 30 run of demo's gives `rank: null`;
    - the fixture's held run, its hidden run, and the banned player's run → null;
    - malformed ids → null.
  - `src/server/og.test.ts`, `loadRunOgData with the publishable key`: it reads `public_run` then `profile_bests`, as anyone signed out (the stubbed fetch, as the profile case).
  - `src/server/og.test.ts`, `avatarSrc`:
    - a PNG answer → a `data:image/png;base64,` URI;
    - `text/html` → null; 262145 bytes → null; `http:` → null without a fetch;
    - `data:image/webp;base64,AAAA` → as given; `data:text/html,…` → null;
    - a fetch past 2000 ms → null.
- [ ] **Step 2:** `npx vitest run src/app/play/result src/app/run src/server/og.test.ts` → FAIL.
- [ ] **Step 3:** Implement:
  - `share.ts` and `ShareButton` (`shareRun(url, navigator)`; on `'copied'` the label reads `copied` and goes back after `COPIED_MS`; the timer is cleared on unmount);
  - the `shareUrl` prop;
  - `PlayClient`'s `run` field and `shareUrl`;
  - `loadRunOgData` and `avatarSrc`;
  - `runOgModel`, the image files and the page's twitter card;
  - the shared cache constants (the profile image imports them; values unchanged).
- [ ] **Step 4: Failing e2e.**
  - `sync.spec.ts` (signed in):
    - `a first ranked run: share on the new best copies the run's link`:
      - grant `clipboard-read`/`clipboard-write`, and make `Navigator.prototype.share` undefined in an init script;
      - play as `a ranked run` does → `result-board` `#1`, `result-share` visible;
      - click it → it reads `copied`, and `navigator.clipboard.readText()` equals `http://localhost:3100/run/<the fake's run userId>/<its id>`;
      - after 2.5 s it reads `share`.
    - `share uses the system share sheet where there is one`: an init script stubs `navigator.share` to record its argument → click → the recorded `url` is the run's link, and the label stays `share`.
    - `a run below the player's best has no share`: the state holds the player's verified gridshot 15 s run at score 1e9 → play → `result-board` matches `/^#1/`, and `result-share` has count 0.
    - The signed-out case at line 225 also expects `result-share` count 0.
  - `boards.spec.ts` `run share card: twitter card, open graph image and a 1200 x 630 png; the wordmark for runs that are not shown` (as a bot):
    - demo's best gridshot 30 run page has `twitter:card` `summary_large_image`, and `og:image` matches `/run/<uid>/<id>/opengraph-image`;
    - `expectPng(request, og, 'run', CARD_CACHE)`, and the same for `twitter:image`;
    - the fixture's held run, its hidden run, an unknown UUID pair and `/run/x/y` each pass `expectPng` with `WORDMARK_CACHE`.
- [ ] **Step 5:** Run → FAIL; fix; run → PASS.
- [ ] **Step 6:** `npx vitest run` green; `npx playwright test e2e/sync.spec.ts e2e/boards.spec.ts e2e/profile.spec.ts` green.
- [ ] **Step 7:** Commit `feat(share): share on a verified personal best (system sheet or copied link); run pages get a share image`.

### Task 5: The month period and migration 000014 (the shared board rule, season podiums)

**Files:**
- Create: `supabase/migrations/20261204000014_seasons.sql`, `supabase/tests/seasons.test.ts`
- Modify:
  - `src/account/periods.ts` (+ `periods.test.ts`), `src/account/boards.ts` (+ `boards.test.ts`);
  - `src/account/fake/state.ts`, `src/account/fake/reads.test.ts`, `src/account/contract.ts` (month in the period loop);
  - `supabase/tests/harness.ts`, `supabase/tests/functions.test.ts`, `e2e/boards.spec.ts`.

**Interfaces:**
- Consumes: `BOARDS`, `rankRuns` (`boards.ts`); `counted`, `ranked` (`fake/state.ts`).
- Produces:
  ```ts
  // src/account/periods.ts
  export const PERIODS = ['all', 'month', 'week', 'today'] as const; // PERIOD_LABEL.month = 'this month'
  // periodStart('month', now) = 00:00 UTC on the 1st
  export const FIRST_SEASON = '2026-12';
  export function finishedSeasons(now: Date): string[]; // 'yyyy-mm' from FIRST_SEASON whose month ended at or before now, newest first
  export function seasonWindow(month: string): { since: string; until: string }; // ISO [00:00 UTC on the 1st, the next 1st)
  export function seasonLabel(month: string): string; // '2026-12' → 'dec 2026'
  // src/account/boards.ts
  export function rankRuns(runs: readonly RankableRun[], since: string | null, until: string | null = null): RankedRun[]; // runs at or after `until` left out
  // src/account/fake/state.ts
  export function ranked(runs: readonly FakeRun[], board: Board, since: string | null, until: string | null = null): RankedRun[];
  export interface SeasonStanding { month: string; board: Board; rank: 1 | 2 | 3; userId: string; score: number }
  export function seasonStandings(s: FakeState, now: number): SeasonStanding[]; // each finished season newest first, BOARDS order, top 3 of ranked(counted(s), board, since, until)
  // supabase/tests/harness.ts
  export async function openDb(opts?: { before?: Record<string, readonly string[]>; through?: string }): Promise<Db>; // through: the last migration file applied
  // Db gains exec(text: string): Promise<void> — several statements as the superuser (pg.exec)
  ```
  ```sql
  -- 20261204000014_seasons.sql
  -- Internal: the board rule over [p_since, p_until), either end open when null; board_ranked's body plus `and (p_until is null or r.at < p_until)`.
  create function public.board_window(p_drill text, p_duration_ms integer, p_since timestamptz, p_until timestamptz)
    returns table (rank bigint, total bigint, user_id uuid, handle text, avatar_url text, country text, run_id uuid,
      score double precision, accuracy double precision, cm360 double precision, at timestamptz, has_log boolean)
    language sql stable security definer set search_path = '';
  -- board_ranked re-created over it (same signature and columns): select * from public.board_window(p_drill, p_duration_ms, p_since, null)
  create or replace function public.board_ranked(p_drill text, p_duration_ms integer, p_since timestamptz) returns table (...);
  -- Internal: every season finished by p_now (UTC months from 2026-12-01 whose end <= p_now), each board's top 3 by board_window
  create function public.season_podiums_at(p_now timestamptz)
    returns table (month date, drill text, duration_ms integer, rank integer, user_id uuid, handle text, avatar_url text, score double precision)
    language sql stable security definer set search_path = '';  -- order by month desc, boards().ord, rank
  create function public.season_podiums() returns table (...same...) language sql stable security definer set search_path = '';  -- season_podiums_at(now())
  -- revoke board_window, season_podiums_at and (stated again) board_ranked from public, anon, authenticated, service_role;
  -- revoke season_podiums from public, anon, authenticated; grant it to anon, authenticated, service_role
  ```

- [ ] **Step 1: Failing unit tests.**
  - `periods.test.ts`:
    - `month starts 00:00 UTC on the 1st`: `2026-12-31T23:59:59.999Z` → `2026-12-01T00:00:00.000Z`; `2027-01-01T00:00:00.000Z` → itself.
    - `parsePeriod('month')` → `'month'`; `PERIOD_LABEL.month` is `'this month'`; `PERIODS` equals `['all', 'month', 'week', 'today']`.
    - `finishedSeasons`: `2026-12-31T23:59:59.999Z` → `[]`; `2027-01-01T00:00:00.000Z` → `['2026-12']`; `2027-03-15T00:00:00Z` → `['2027-02', '2027-01', '2026-12']`; `2026-06-01` → `[]`.
    - `seasonWindow('2026-12')` → `{ since: '2026-12-01T00:00:00.000Z', until: '2027-01-01T00:00:00.000Z' }`.
    - `seasonLabel`: `'2026-12'` → `'dec 2026'`, `'2027-01'` → `'jan 2027'`.
  - `boards.test.ts` `rankRuns leaves out runs at or after until`: a run at `until` is out, one 1 ms before is in, and each player's best inside the window ranks.
  - `reads.test.ts` `seasonStandings: the top 3 of each board in each finished month, by the board rule`: a small state with runs in Dec 2026 and Jan 2027, now `2027-02-02` →
    - January's rows before December's;
    - held, hidden and unverified runs never count; a banned player never counts;
    - a fourth player gives no fourth row;
    - a board with one player gives one row.
- [ ] **Step 2:** `npx vitest run src/account` → FAIL.
- [ ] **Step 3:** Implement `periods.ts`, `rankRuns`'s `until`, `ranked`'s `until`, `seasonStandings`, and the month in `contract.ts`'s period loop.
- [ ] **Step 4: Failing PGlite tests** in `supabase/tests/seasons.test.ts`. They call `season_podiums_at($1)` as the superuser and `season_podiums()` as anon, over rows inserted as `functions.test.ts` does.
  - `board_ranked answers as it did before 000014, on the fixtures`:
    - `openDb({ through: '20261204000013_avatars.sql' })`, then `loadState(fixtureState(FIXTURE_NOW))`;
    - for every board of `BOARDS`, and `since` of null, a far-past instant and each of `PERIODS`' starts at `FIXTURE_NOW`, read `select * from public.board_ranked($1, $2, $3)`;
    - `db.exec` the 000014 file and read again → deep-equal.
  - `counting: verified, not held, not hidden, a shown player, each player's best inside the month`. A December window with five players:
    - an unverified, a held and a hidden run that would top the board are absent;
    - a banned player is absent;
    - a player whose all-time best is in January ranks in December by their December best;
    - three rows only.
  - `month bounds`:
    - a run at `2026-12-01T00:00:00Z` counts in December;
    - one at `2026-12-31T23:59:59.999Z` counts in December;
    - one at `2027-01-01T00:00:00Z` counts in January, not December;
    - one at `2026-11-30T23:59:59.999Z` counts in no season.
  - `ties as the boards break them`: equal scores → the earlier `at` first; equal score and `at` → the lower run id first.
  - `a player banned after the month leaves its podium`: at `2027-01-15` the player is December's #1; set `banned` → absent, and #2 moves to #1; set a run `hidden` → that run no longer counts.
  - `the current month is absent`:
    - at `2026-12-31T23:59:59Z`, no rows;
    - at `2027-01-01T00:00:00Z`, December only;
    - at `2027-01-15`, January's runs absent;
    - `season_podiums()` as anon equals `season_podiums_at(now())`.
  - `sql and the fake agree`: a seeded state with runs from Dec 2026 to Feb 2027 → `seasonStandings(state, Date.parse('2027-03-02'))` equals the SQL rows (month by `utcDay(d.getTime()).slice(0, 7)`).
  - In `functions.test.ts`:
    - `PUBLIC_CALLS` gains `select * from public.season_podiums()`;
    - `INTERNAL_FUNCTIONS` gains `board_window(text,integer,timestamp with time zone,timestamp with time zone)` and `season_podiums_at(timestamp with time zone)`;
    - the 20000-player cost test also times `season_podiums_at(date_trunc('month', now()) + interval '1 month')` as the superuser, under 1500 ms.
- [ ] **Step 5:** `npx vitest run supabase/tests` → FAIL; write the migration and the harness options; run → PASS (the existing "sql and the fake agree" now covers `month` through `PERIODS`).
- [ ] **Step 6: Failing e2e** in `boards.spec.ts`, `this month: its tab, its URL and its players`:
  - open `/leaderboards/gridshot/30` with the clock pinned to the fixture's;
  - the period group lists `all time`, `this month`, `this week`, `today`;
  - click `this month` → the URL ends `?period=month`, the link is `aria-current="page"`, and the first rows' handles equal `standings(state, grid30, 'month')`'s.
  - Run → FAIL until the tab exists (it comes from `PERIODS`), then PASS.
- [ ] **Step 7:** `npx vitest run` green; `npx playwright test e2e/boards.spec.ts` green.
- [ ] **Step 8:** Commit `feat(seasons): this month on the boards; one windowed board rule (board_window) under board_ranked and season_podiums (migration 000014)`.

### Task 6: Seasons read path, past seasons, profile podiums

**Files:**
- Create:
  - `src/server/seasons.ts` (+ `seasons.test.ts`), `src/app/api/seasons/route.ts` (+ `route.test.ts`);
  - `src/app/leaderboards/seasons.ts` (+ `seasons.test.ts`), `src/app/leaderboards/seasons/page.tsx`, `src/app/leaderboards/SeasonsClient.tsx`;
  - `src/app/u/parts/Seasons.tsx`.
- Modify:
  - `src/account/backend.ts`, `src/account/fake/backend.ts` (+ `backend.test.ts`), `src/account/fake/state.ts` (`failing` doc);
  - `src/account/supabase/backend.ts` (+ `backend.test.ts`), `src/account/supabase/map.ts` (+ `map.test.ts`), `src/account/contract.ts`;
  - `src/server/og.ts` (exports `publicDb`), `src/server/live.test.ts` (route table);
  - `src/app/leaderboards/BoardsClient.tsx`, `src/app/u/[handle]/ProfileClient.tsx`, `src/app/u/logic.ts` (+ `logic.test.ts`), `src/app/ui.css` (`.ss-*`, `.pf-seasons`, podium selectors);
  - `e2e/boards.spec.ts`, `e2e/profile.spec.ts`.

**Interfaces:**
- Consumes: `seasonStandings`, `finishedSeasons`, `seasonLabel`, `FIRST_SEASON` (Task 5); `boardLabel` (`src/app/u/logic.ts`); `avatarOf`, `boardRowOf` (`map.ts`); `errorOf` (`src/account/supabase/backend.ts`'s import).
- Produces:
  ```ts
  // src/account/backend.ts
  export interface SeasonPodium { month: string; board: Board; rank: 1 | 2 | 3; userId: string; handle: string; avatarUrl: string | null; score: number } // month 'yyyy-mm'
  // Backend gains: every finished season's top 3 of every board, newest month first, BOARDS order, rank order
  seasons(): Promise<Res<SeasonPodium[]>>;
  // fake: seasonStandings(s, now) with handle and avatarShown as boardRowOf; failing 'seasons' answers failed
  // supabase: this.api('/api/seasons', { method: 'GET' }) (no session needed); 200 → array rows → seasonRowOf(r, this.origin); else failed (offline as errorOf)
  // src/account/supabase/map.ts
  export function seasonRowOf(row: unknown, storageOrigin?: string | null): SeasonPodium | null; // month 'yyyy-mm-01' → 'yyyy-mm'; a board; rank 1..3; uuid; handle; finite score
  // src/server/og.ts
  export function publicDb(): SupabaseClient | null; // the publishable-key client publicReads builds on (memoised by url and key, READ_TIMEOUT_MS); null without keys
  // src/server/seasons.ts
  export async function loadSeasonRows(): Promise<unknown[] | null>; // publicDb()?.rpc('season_podiums'); null without keys; a failed read throws
  // src/app/api/seasons/route.ts
  export const runtime = 'nodejs';
  export const dynamic = 'force-dynamic';
  export const SEASONS_CACHE = 'public, max-age=0, s-maxage=3600';
  export async function GET(): Promise<Response>; // 200 the rows as JSON, SEASONS_CACHE; null → 503 { error: 'unconfigured' }; throw → 503 { error: 'failed' }; both 'cache-control: no-store'
  // src/app/leaderboards/seasons.ts (pure)
  export interface SeasonBoardView { board: Board; label: string; places: { rank: 1 | 2 | 3; handle: string; userId: string }[] }
  export interface SeasonView { month: string; label: string; boards: SeasonBoardView[] }
  export function seasonsView(rows: readonly SeasonPodium[]): SeasonView[]; // newest month first; boards in BOARDS order, only boards with a place; places by rank
  // src/app/u/logic.ts
  export interface SeasonLine { key: string; text: string; rank: 1 | 2 | 3 }
  export function profileSeasons(rows: readonly SeasonPodium[], userId: string): SeasonLine[]; // `${seasonLabel} · ${boardLabel} · #${rank}`, newest first, then BOARDS order
  // src/app/leaderboards/seasons/page.tsx: metadata { title: 'past seasons · aimVer' }; <main className="page lb" data-testid="seasons"><SeasonsClient /></main>
  // SeasonsClient: h1 'past seasons'; loading '-'; failed: its label and 'retry'; none: <span className="state-empty">no seasons</span>;
  //   each month <section data-testid="season" data-month>: h2 label, then per board its label and up to three handle links (/u/<handle>, rk-<n>); a 'leaderboard' link
  // BoardsClient: <Link href="/leaderboards/seasons" data-testid="lb-seasons">past seasons</Link> beside the period group
  // src/app/u/parts/Seasons.tsx
  export function Seasons(p: { lines: readonly SeasonLine[] }): ReactElement | null; // null when empty; section data-testid="profile-seasons", h2 'seasons', li data-testid="profile-season" class rk-<n>
  // ProfileClient: a 'seasons' part read with the others, left out of the offline check; its section shows only when ok and non-empty
  ```

- [ ] **Step 1: Failing unit tests.**
  - `map.test.ts` `seasonRowOf`:
    - a well-formed row → its `SeasonPodium` (month `'2026-12'`);
    - month `'2026-12-02'`, an unknown board, rank 4, a bad uuid or a non-finite score → null;
    - a storage avatar URL under the origin maps as `boardRowOf` maps it.
  - `supabase/backend.test.ts` `seasons calls GET /api/seasons and maps its rows`:
    - the `api` stub sees `('/api/seasons', { method: 'GET' })` with no authorization header;
    - a 503 → `failed`; a rejected fetch while offline → `offline`.
  - `fake/backend.test.ts` `seasons: finished months of the fake's state, with handles and avatars; failing answers failed`.
  - `contract.ts` `seasons: finished months only, ranks 1 to 3, boards only` (signed out): every row's month is ≥ `FIRST_SEASON` and before the current UTC month, `rank` is in 1..3, and `isBoard(row.board)`.
  - `route.test.ts`:
    - rows → 200, the same JSON, `cache-control` `public, max-age=0, s-maxage=3600`;
    - null → 503 `{ error: 'unconfigured' }`, `no-store`;
    - throw → 503 `{ error: 'failed' }`, `no-store`.
  - `src/server/seasons.test.ts`: no keys → null without a request; with the publishable key → one POST to `/rest/v1/rpc/season_podiums` under the publishable key, and its rows answered.
  - `seasons.test.ts` (leaderboards) `seasonsView`:
    - two months → newest first, labels `'jan 2027'`, `'dec 2026'`;
    - boards in `BOARDS` order, a board with two places keeps two, a board with none is left out;
    - `[]` → `[]`.
  - `logic.test.ts` (profile) `profileSeasons`:
    - a player with #1 on gridshot 60 in Dec 2026 and #3 on flicks 15 in Jan 2027 → `['jan 2027 · flicks 15 s · #3', 'dec 2026 · gridshot 60 s · #1']`;
    - other players' rows are left out; none → `[]`.
- [ ] **Step 2:** `npx vitest run src/account src/server src/app/api/seasons src/app/leaderboards src/app/u` → FAIL.
- [ ] **Step 3:** Implement:
  - the type and the `Backend` method on both backends;
  - `seasonRowOf`, `publicDb` (refactor `publicReads` onto it; `og.test.ts` stays green), `loadSeasonRows` and the route;
  - `'/api/seasons': { GET }` in `live.test.ts`'s route table;
  - the views, the page, the client, the link, the profile part and the CSS (podium colours by adding `.ss-place.rk-n` and `.pf-season.rk-n` to the existing `rk-n` selectors).
- [ ] **Step 4: Failing e2e.**
  - `boards.spec.ts`:
    - `past seasons: a link beside the periods; none yet at the fixture's now`:
      - `lb-seasons` reads `past seasons` → `/leaderboards/seasons`;
      - the title is `past seasons · aimVer`;
      - `.state-empty` reads `no seasons`;
      - `noSentences(page, 'seasons')`.
    - `past seasons: each finished month newest first with every board's top 3`:
      - the fixture plus January runs, the clock pinned to `2027-02-10T12:00:00Z`;
      - the `season` sections' `data-month` are `['2027-01', '2026-12']`, with h2 `jan 2027`, `dec 2026`;
      - December's gridshot 30 names equal `seasonStandings(state, now)`'s handles in rank order, the first with class `rk-1`;
      - the banned player's handle appears nowhere;
      - `noSentences(page, 'seasons')`.
  - `profile.spec.ts` `seasons: a podium player's finishes newest first in the podium colours; absent without any`, with the same state and clock:
    - a podium player's `profile-season` texts equal `profileSeasons(...)`'s;
    - a `rk-1` line's computed colour equals `paletteColour(page, '--yellow')`;
    - `/u/empty` has no `profile-seasons`;
    - at the fixture's clock, demo has none.
- [ ] **Step 5:** Run → FAIL; fix; run → PASS.
- [ ] **Step 6:** `npx vitest run` green; `npx playwright test e2e/boards.spec.ts e2e/profile.spec.ts e2e/account.spec.ts` green.
- [ ] **Step 7:** Commit `feat(seasons): past seasons on the leaderboards and podium finishes on profiles, served by /api/seasons with an hour at the CDN`.

### Task 7: The theme engine (keys, pre-paint script, settings pickers)

**Files:**
- Create: `src/app/settings/sections/ThemePicker.tsx`
- Modify:
  - `src/app/mode.ts` (+ `mode.test.ts`), `src/app/useMode.ts`, `src/app/settings/sections/Display.tsx`;
  - `src/app/globals.css` (selector lists only), `src/app/ui.css` (`.theme-*`);
  - `e2e/display.spec.ts`, `e2e/nav.spec.ts`.

**Interfaces:**
- Consumes: `CheckIcon` (`src/app/components/icons.tsx`); `.opt`, `.opt-check` (ui.css).
- Produces:
  ```ts
  // src/app/mode.ts
  export const DARK_THEMES = ['ice', 'ember', 'moss', 'dusk', 'graphite'] as const;
  export const LIGHT_THEMES = ['frost', 'paper', 'mint'] as const;
  export type DarkTheme = (typeof DARK_THEMES)[number];
  export type LightTheme = (typeof LIGHT_THEMES)[number];
  export type Theme = DarkTheme | LightTheme;
  export const DARK_THEME_KEY = 'aimver.theme.dark';
  export const LIGHT_THEME_KEY = 'aimver.theme.light';
  export function parseDarkTheme(v: unknown): DarkTheme; // a DARK_THEMES name, else 'ice'
  export function parseLightTheme(v: unknown): LightTheme; // a LIGHT_THEMES name, else 'frost'
  export function shownTheme(light: boolean, dark: DarkTheme, lightPick: LightTheme): Theme;
  export function themeAttr(t: Theme): Theme | null; // null for 'ice' and 'frost'
  export function readDarkTheme(): DarkTheme; // default where storage is unavailable
  export function readLightTheme(): LightTheme;
  export function setDarkTheme(t: DarkTheme): void; // the default removes its key; applies and notifies; never throws
  export function setLightTheme(t: LightTheme): void;
  // applyMode(mode): also sets data-theme="<themeAttr(shownTheme(...))>" on <html>, or removes it
  // MODE_SCRIPT: also reads both keys, accepts only the listed names (embedded with JSON.stringify), sets data-theme for a non-default shown theme
  // onStorage: MODE_KEY, DARK_THEME_KEY, LIGHT_THEME_KEY (and a cleared storage) re-apply and notify
  // src/app/useMode.ts
  export function useDarkTheme(): DarkTheme; // useSyncExternalStore(subscribeMode, readDarkTheme, () => 'ice')
  export function useLightTheme(): LightTheme; // server snapshot 'frost'
  // src/app/settings/sections/ThemePicker.tsx
  export function ThemePicker<T extends Theme>(p: { id: 'dark-theme' | 'light-theme'; label: 'dark theme' | 'light theme'; themes: readonly T[]; value: T; onPick: (t: T) => void }): ReactElement;
  //   <div role="radiogroup" aria-label={label}> per theme <label className="opt theme-opt[ on]" data-testid={`display-${id}-${t}`}>
  //   <input type="radio" name={id} className="theme-in" checked={t === value} /> <span className="theme-strip" data-theme={t} aria-hidden="true">
  //   six <i> filled var(--bg), var(--fg), var(--blue), var(--red), var(--green), var(--yellow)</span> <span>{t}</span> <span className="opt-check"><CheckIcon size={14} /></span></label>
  // Display.tsx: fields 'dark theme' and 'light theme' after 'mode'
  // globals.css: `:root, [data-sky], [data-theme='ice']` and `[data-mode='light'], [data-theme='frost']` (values unchanged)
  ```

- [ ] **Step 1: Failing unit tests** in `mode.test.ts`.
  - `parses the theme picks, unknown names as the defaults`:
    - `parseDarkTheme('ember')` → `'ember'`; `parseDarkTheme('paper')` and `parseDarkTheme(null)` → `'ice'`;
    - `parseLightTheme('mint')` → `'mint'`; `parseLightTheme('ember')` → `'frost'`.
  - `shows the light pick on light and the dark pick on dark`:
    - `shownTheme(true, 'ember', 'paper')` → `'paper'`; `shownTheme(false, 'ember', 'paper')` → `'ember'`;
    - `themeAttr('ice')` and `themeAttr('frost')` → null; `themeAttr('moss')` → `'moss'`.
  - `the pre-paint script marks mode and theme`: evaluate `MODE_SCRIPT` with `new Function('localStorage', 'matchMedia', 'document', MODE_SCRIPT)` over stubs, for each row `{ mode, dark, light, systemLight } → { 'data-mode', 'data-theme' }`:

    | mode | dark | light | system light | → data-mode | → data-theme |
    |---|---|---|---|---|---|
    | none | none | none | false | none | none |
    | `light` | none | `paper` | false | `light` | `paper` |
    | `dark` | `ember` | `paper` | true | none | `ember` |
    | none | `moss` | `mint` | true | `light` | `mint` |
    | none | `moss` | `mint` | false | none | `moss` |
    | `light` | `ember` | none | false | `light` | none |
    | `dark` | `neon` | none | false | none | none |
    | `dark` | `ice` | none | false | none | none |

    A storage whose `getItem` throws → no attributes, and the call does not throw.
  - `a storage event of a theme key re-applies and notifies`: the existing stub, plus a fired `storage` event `{ key: DARK_THEME_KEY }` with a stored `'dusk'` → `data-theme` `'dusk'`, and the listener called once.
  - `setDarkTheme stores and applies; the default removes the key`: `'graphite'` → stored and applied; `'ice'` → the key removed and the attribute removed.
  - `a theme pick without storage applies for the page and does not throw`: `setItem` and `removeItem` throw → `data-theme` is still set.
- [ ] **Step 2:** `npx vitest run src/app/mode.test.ts` → FAIL.
- [ ] **Step 3:** Implement the `mode.ts` additions (the script stays one IIFE in a try, unchanged for `data-mode`), the hooks, `ThemePicker`, the two fields, the selector lists, and the CSS (options in a wrapping row, the strip six 12 px squares with `border: 1px solid var(--edge)`).
- [ ] **Step 4: Failing e2e.**
  - `display.spec.ts`:
    - `the theme pickers: a dark pick on dark, a light pick on light, kept per browser and not in the synced settings`:
      - `/settings?tab=display` → `display-dark-theme-ember` → `html[data-theme="ember"]`, localStorage `aimver.theme.dark` is `ember`, and the option's radio is checked;
      - the navbar toggle → `data-mode="light"` and no `data-theme`;
      - `display-light-theme-paper` → `data-theme="paper"`; reload → still paper;
      - the toggle → `ember`;
      - `display-dark-theme-ice` → no `data-theme`, and the key removed;
      - `localStorage['aimver.settings.v1']` contains neither `ember` nor `paper`.
    - `each option names its theme with six swatches, in the selected-state vocabulary`:
      - five dark options in `DARK_THEMES` order and three light ones;
      - each has 6 `.theme-strip > i`;
      - the checked option's background is `--bg3`, its border `--blue`, and its `.opt-check` visible; an unchecked one's check is hidden;
      - `noSentences(page, 'display-panel')`.
  - `nav.spec.ts`:
    - `the pre-paint theme does not flash`:
      - an init script stores `aimver.mode` `dark` and `aimver.theme.dark` `ember`, and installs a `MutationObserver` on `document.documentElement` that records its `data-theme` when `body` is added (`window.__firstTheme`) → `__firstTheme` is `ember` and still `ember` after load;
      - likewise `light` + `mint` → `data-mode` `light` and `data-theme` `mint` at the body's arrival;
      - `request.get('/')`'s HTML has no `data-theme=`.
    - `another tab's theme pick shows here`: two pages in one context; in A, pick `display-dark-theme-moss` → B's `html` gets `data-theme="moss"`.
- [ ] **Step 5:** Run → FAIL; fix; run → PASS.
- [ ] **Step 6:** `npx vitest run` green; `npx playwright test e2e/display.spec.ts e2e/nav.spec.ts e2e/settings.spec.ts e2e/affordance.spec.ts` green.
- [ ] **Step 7:** Commit `feat(themes): a dark and a light theme pick under the mode, kept per browser and applied before the first paint`.

### Task 8: The six palettes, held to the contrast rule in every theme

**Files:**
- Create: `src/app/palettes.test.ts`
- Modify: `src/app/globals.css`, `src/app/ui.css` (only where a light or dark override keyed on `data-mode` fails in a new theme), `e2e/helpers.ts`, `e2e/nav.spec.ts`, `e2e/boards.spec.ts`, `e2e/home.spec.ts`, `e2e/ui-screens.spec.ts`

**Interfaces:**
- Consumes: `DARK_THEMES`, `LIGHT_THEMES`, `DARK_THEME_KEY`, `LIGHT_THEME_KEY`, `MODE_KEY` (Task 7).
- Produces:
  - `globals.css`:
    - `[data-theme='ember']`, `[data-theme='moss']`, `[data-theme='dusk']` and `[data-theme='graphite']` after the ice block, each `color-scheme: dark`;
    - `[data-theme='paper']` and `[data-theme='mint']` after the frost block, each `color-scheme: light`;
    - each block declares the same 16 custom properties as ice and frost (`--bg --bg2 --bg3 --line --edge --fg --dim --hi --silver --red --green --yellow --blue --purple --cyan --orange`), with a one-line comment naming its colour (ember warm brown with orange accents, moss deep green, dusk violet, graphite neutral grey, paper warm off-white, mint cool green-white);
    - the ice block (`:root, [data-sky], [data-theme='ice']`) unchanged.
  ```ts
  // e2e/helpers.ts
  export const THEMES: readonly { theme: Theme; mode: 'dark' | 'light' }[]; // the five dark, then the three light
  export async function withTheme(page: Page, t: { theme: Theme; mode: 'dark' | 'light' }): Promise<void>; // init script: aimver.mode and the matching theme key
  ```

- [ ] **Step 1: Failing unit test** `src/app/palettes.test.ts` parses `globals.css` into blocks by selector. Ice is the block holding `:root`, frost the one holding `[data-mode='light']`, the rest `[data-theme='<name>']`.
  - `every theme declares the same 16 tokens and its colour scheme`: for each of the 8, exactly the 16 custom properties as `#rrggbb`, with `color-scheme` `dark` for `DARK_THEMES` and `light` for `LIGHT_THEMES`.
  - `text tokens clear 4.5:1 and --edge 3:1 on --bg, --bg2 and --bg3, in every theme`: `--fg --dim --hi --silver --red --green --yellow --blue --purple --cyan --orange` at ≥ 4.5 and `--edge` at ≥ 3 by the WCAG formula, listing failures as `<theme> <token> on <ground>: <ratio>` and expecting `[]`.
  - `the podium's three colours stay apart`: each pair of `--yellow`, `--silver` and `--orange` has a CIE76 ΔE ≥ 15.
  - `the play stage keeps ice`: the ice block's selector list holds `[data-sky]`, and no `[data-theme=…]` block names `[data-sky]`.
- [ ] **Step 2:** `npx vitest run src/app/palettes.test.ts` → FAIL (six themes missing).
- [ ] **Step 3:** Write the six palettes (values the builder's, under the rule; start from each theme's description, keep the accents' hues recognisable as red, green, yellow, blue, purple, cyan, orange) until the test passes.
- [ ] **Step 4: Failing e2e.**
  - `nav.spec.ts`: the token test becomes `every theme: each text token reads at 4.5:1 and --edge at 3:1 on --bg, --bg2 and --bg3, on home, settings, leaderboards and the finder`:
    - `for (const t of THEMES)`, then `withTheme`, then each of `/`, `/settings`, `/leaderboards`, `/finder`;
    - `html` has `data-theme` per `themeAttr`, and the ratios hold as now plus `--edge` ≥ 3;
    - `low` equals `[]`.
  - `nav.spec.ts`: `the play stage stays dark in light mode, and has no toggle` also runs under `ember` and `paper`, and the stage's `--bg` is `#1b2230` in each.
  - `boards.spec.ts`: the own-row test loops `THEMES` instead of the two modes.
  - `home.spec.ts`: the frost strip test runs for `frost`, `paper` and `mint`.
- [ ] **Step 5:** Run → fix any token or `data-mode`-keyed override in `ui.css` that fails in a new theme → PASS.
- [ ] **Step 6: Visual check.**
  - Add `paper` and `mint` home (and every theme's home at 1440) to `e2e/ui-screens.spec.ts` behind `SCREENS`.
  - Run `SCREENS=<scratchpad>/themes npx playwright test e2e/ui-screens.spec.ts` and view the shots with the Read tool. The stills' light inversion keys on `data-mode="light"`: confirm paper and mint read well, the podium colours are apart, and selected states show. Adjust values; re-run Step 1 and Step 4.
- [ ] **Step 7:** `npx vitest run` green; `npx playwright test e2e/nav.spec.ts e2e/boards.spec.ts e2e/home.spec.ts e2e/display.spec.ts` green.
- [ ] **Step 8:** Commit `feat(themes): ember, moss, dusk and graphite dark, paper and mint light, each held to 4.5:1 text and 3:1 edges`.

### Task 9: Full suite, build, secret greps, production 404s, As built

**Files:**
- Modify: `e2e/ui-screens.spec.ts` (the new pages), `docs/superpowers/specs/2026-12-05-quick-wins-design.md` (a new "As built" section), whatever the checks find

**Interfaces:**
- Consumes: everything above.
- Produces: the spec's As built: deviations, and this project's deploy gates.

- [ ] **Step 1: Screens.**
  - Add to `e2e/ui-screens.spec.ts` (skipped unless `SCREENS`), at 1440 × 900 and 390 × 844, ice and frost:
    - `/convert` linked and bad;
    - `/leaderboards/seasons` empty and filled;
    - a profile with seasons;
    - the result screen with `share`;
    - settings display with the pickers;
    - home with the convert card.
  - Run `SCREENS=<scratchpad>/qw-1 npx playwright test e2e/ui-screens.spec.ts`.
  - View each shot and fix anything that breaks layout, contrast, selected states or the labels-only rule (tests for any markup change).
- [ ] **Step 2: Full suite:** `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, then `npx playwright test` (full, headless, 2 workers, port 3100) → all green.
- [ ] **Step 3: Build and greps.** `npm run build` succeeds. `grep -rl SUPABASE_SECRET_KEY .next/static` and `grep -rl sb_secret_ .next/static` both print nothing.
- [ ] **Step 4: Production checks.**
  - Run `npx next start -p 3100` (no Playwright running).
  - `curl -s -o /dev/null -w '%{http_code}' localhost:3100/dev/still/gridshot` → `404`; the same for `/dev/replay` → `404`.
  - `/convert?game=cs2&sens=1.2&dpi=400` → `200`, and its body contains `86.6`.
  - `/leaderboards/seasons` → `200`.
  - Stop the server.
- [ ] **Step 5: As built.**
  - Record in the spec's new "As built" section the decisions above that deviate from or add to the spec: Decisions 1, 2, 5, 9, 11, 12, 14 and 16, and the palette values chosen.
  - Record the deploy gates, in order:
    1. audit the live policies (`storage.objects` scoped per bucket, as before; the public functions' grants match 000002–000013);
    2. push `20261204000014_seasons.sql`;
    3. run the live checks (`npm run live`: the contract's seasons case through `/api/seasons`, and `select * from season_podiums()` as anon);
    4. deploy to the Netlify test site from a clean scratch copy with `deploy --build`, then fetch a `/_next/static` asset.
  - Note that the migration goes first: the new app's `/api/seasons` calls `season_podiums`, and the old app runs unchanged on the new database because `board_ranked` keeps its signature and answers.
- [ ] **Step 6:** Commit `docs(spec): quick wins as built: deviations and the deploy gates` (plus any fix commits from Step 1).

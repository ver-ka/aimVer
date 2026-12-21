import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { BOARDS } from '../src/account/boards';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { FIXTURE_NOW, fixtureState } from '../src/account/fake/fixtures';
import { PROVIDER_USERS, counted, ranked, type FakeRun } from '../src/account/fake/state';
import { boardHref } from '../src/app/leaderboards/logic';
import { boardName } from '../src/app/leaderboards/logic';
import { fmtCm, inGameSens, roundCm, sessionRecord, type FinderEstimate } from '../src/finder';
import { RETIRED_PRESETS, ROUTINES } from '../src/preset';
import { suggestedRoutine } from '../src/app/routines/logic';
import { CLUSTERS_CAP_MS, DRILL_IDS, clustersScore, resolveParams, type RunConfig } from '../src/sim';
import { SKILLS } from '../src/app/home/skills';
import { DEFAULT_SETTINGS, PRESETS_KEY, SETTINGS_KEY, type FinderSession, type RunSummary } from '../src/store';
import { SESSION_HINT_KEY } from '../src/account/sessionHint';
import { newPreset } from '../src/app/custom/logic';
import { FUNBOX_KEY } from '../src/app/play/funbox';
import { asPlayer, signedIn, useFake } from './account';
import { PLAYERS, scriptSession } from './finder-script';
import { ACCENT_TOKEN, SHEET_THEMES, TOOL_TOKEN, THEMES, contrast, declaredToken, noSentences, paletteColour, playScript, withTheme, withoutDevIndicator } from './helpers';
import { TINTS, tintId } from '../src/app/home/TintFilters';
import { CARD_MARKER, cardDisplay } from '../src/app/dev/still/scene';
import { drillName } from '../src/app/copy';
import { playlistWithLogs, seedHistory, summary } from './history-seed';
import { K, scriptFor } from './scripts';
import { BOARD_TODAY, dailyWorld, idOf, scoreAt } from './daily';
import { dailyRanked } from '../src/account/fake/daily';
import { FIXTURE_DAILY_EPOCH } from '../src/account/fake/state';
import { dailyFor } from '../src/daily/def';
import { easternDay } from '../src/time/eastern';
import { TWIST_NAME } from '../src/daily/twists';
import { runLabel } from '../src/app/play/result/stats';
import { formatScoreFigure, scoreUnit } from '../src/game/setup';

// Home's "this week" strip: signed in only, from the local history at once (the network can be gone),
// read again after a pull and after a saved run; the best placements from the ranks the cards read.
// The clock is pinned to the fixture's Friday 2026-12-04 (the week from Monday 2026-11-30) except
// where a run is played.

const week = (page: Page) => page.getByTestId('week');
/** The drill cards in the page's order: by skill (SKILLS), each skill's in its own grid. */
const HOME_ORDER = SKILLS.flatMap((k) => k.drills);
/** The drills with boards, whose bests the fake's demo player has (its runs are made board by board). */
const slotHeight = (page: Page) => page.locator('.wk-slot').evaluate((e) => e.getBoundingClientRect().height);
const marked = (page: Page) => page.evaluate(() => document.documentElement.hasAttribute('data-session'));

async function open(page: Page): Promise<void> {
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.goto('/');
}

/** Steers the fake from the page, once its backend has loaded. */
async function fake(page: Page, set: Record<string, unknown>): Promise<void> {
  await page.waitForFunction(() => window.__aimverFake !== undefined);
  await page.evaluate((s) => window.__aimverFake!.set(s), set);
}

function accountRun(userId: string, s: RunSummary): FakeRun {
  return { userId, summary: s, verified: false, held: false, hidden: false, logPath: null, updatedAt: s.at };
}

test('signed out, or with no account service, home has no strip', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('stage')).toBeVisible();
  await expect(page.getByTestId('best-gridshot')).toHaveText('-');
  await expect(week(page)).toHaveCount(0);
  expect(await slotHeight(page)).toBe(0);
  expect(await marked(page)).toBe(false);
  // One heading for the page, read by screen readers only.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('home');

  await useFake(page, signedIn('player'));
  await page.reload();
  await expect(week(page)).toBeVisible();
  await expect(week(page)).toHaveAttribute('aria-busy', 'false');
  expect(await marked(page)).toBe(true);
  await fake(page, { session: null });
  await page.reload();
  await expect(page.getByRole('link', { name: 'sign in', exact: true })).toBeVisible();
  await expect(page.getByTestId('stage')).toBeVisible();
  await expect(week(page)).toHaveCount(0);
  // The session read cleared the hint: no room is held.
  expect(await marked(page)).toBe(false);
  expect(await page.evaluate((k) => localStorage.getItem(k), SESSION_HINT_KEY)).toBeNull();
  expect(await slotHeight(page)).toBe(0);
});

test('before any script runs, the strip room is held only with a session hint', async ({ page }) => {
  // The app's scripts never load: only the layout's inline script runs. The hint is stored before
  // each load unless the tab says not to.
  await page.route('**/_next/static/**/*.js', (r) => r.abort());
  await page.addInitScript((k) => {
    if (sessionStorage.getItem('no-hint') === null) localStorage.setItem(k, '1');
  }, SESSION_HINT_KEY);
  await open(page);
  expect(await marked(page)).toBe(true);
  expect(await slotHeight(page)).toBe(85);
  await page.evaluate((k) => {
    sessionStorage.setItem('no-hint', '1');
    localStorage.removeItem(k);
  }, SESSION_HINT_KEY);
  await page.reload();
  expect(await marked(page)).toBe(false);
  expect(await slotHeight(page)).toBe(0);
});

test('the profile read hanging: the strip shows the local week at once', async ({ page }) => {
  await useFake(page, { ...signedIn('player'), stalled: ['ownProfile'] });
  await open(page);
  await seedHistory(page, { runs: [summary({ id: randomUUID(), at: '2026-12-01T10:00:00.000Z' }), summary({ id: randomUUID(), at: '2026-12-03T10:00:00.000Z', drill: 'flicks' })] });
  await page.reload();
  await expect(page.getByTestId('week-runs')).toHaveText('2');
  await expect(page.getByTestId('week-time')).toHaveText('0:01:00');
  await expect(page.getByTestId('week-drills')).toHaveText('2');
  await expect(page.getByTestId('week-bests')).toHaveText('2');
  await expect(page.getByTestId('week-places')).toHaveCount(0);
  // Still unread: the navbar has neither the player nor sign in.
  await expect(page.getByRole('link', { name: 'sign in', exact: true })).toHaveCount(0);
});

test('signed in with no handle yet: the strip, no placements', async ({ page }) => {
  const me = PROVIDER_USERS.discord;
  await useFake(page, { session: me, users: [{ id: me, avatarUrl: null }] });
  await open(page);
  await seedHistory(page, { runs: [summary({ id: randomUUID(), at: '2026-12-02T10:00:00.000Z' })] });
  await page.reload();
  await expect(page.getByTestId('week-runs')).toHaveText('1');
  await expect(page.getByTestId('week-bests')).toHaveText('1');
  await expect(page.getByTestId('week-places')).toHaveCount(0);
});

test('a page left open into Monday shows the new week', async ({ page }) => {
  await page.clock.install({ time: Date.parse('2026-12-07T04:59:30.000Z') });
  await useFake(page, signedIn('player'));
  await page.goto('/');
  await seedHistory(page, { runs: [summary({ id: randomUUID(), at: '2026-12-06T10:00:00.000Z' })] });
  await page.reload();
  await expect(page.getByTestId('week-runs')).toHaveText('1');
  await page.clock.fastForward('01:00');
  await expect(page.getByTestId('week-runs')).toHaveText('0');
  await expect(page.getByTestId('week-time')).toHaveText('0:00:00');
});

test('signed in: the local week at once with the service offline, more after a pull', async ({ page }) => {
  const me = PROVIDER_USERS.discord;
  const local = [
    summary({ id: randomUUID(), at: '2026-11-30T04:59:00.000Z', score: 1000 }), // last week (Sunday 23:59 Eastern)
    summary({ id: randomUUID(), at: '2026-11-30T05:00:00.000Z', score: 900 }), // Monday 00:00 Eastern, below last week's best
    summary({ id: randomUUID(), at: '2026-12-02T10:00:00.000Z', drill: 'flicks', score: 5 }), // first flicks: a new best
    summary({ id: randomUUID(), at: '2026-12-02T11:00:00.000Z', score: 2000, playlistId: 'p1' }), // a playlist step: no best
    // clusters cleared in 45 s, scored under the current rules: its first, a new best
    summary({ id: randomUUID(), at: '2026-12-03T10:00:00.000Z', drill: 'clusters', durationMs: CLUSTERS_CAP_MS, endedAtMs: 45_000, score: clustersScore(90, 10, 45_000) }),
  ];
  const theirs = [accountRun(me, summary({ id: randomUUID(), at: '2026-12-04T09:00:00.000Z', drill: 'tracking', durationMs: 60000, score: 3 }))];
  await useFake(page, { ...signedIn('player'), runs: theirs, offline: true });
  await open(page);
  await seedHistory(page, { runs: local });
  await page.reload();

  // Offline: the account is signed in but unread, the pull cannot run; the strip shows what is here.
  await expect(week(page)).toBeVisible();
  await expect(week(page).getByRole('heading')).toHaveText('this week');
  await expect(page.getByTestId('week-runs')).toHaveText('4');
  await expect(page.getByTestId('week-time')).toHaveText('0:02:15');
  await expect(page.getByTestId('week-drills')).toHaveText('3');
  await expect(page.getByTestId('week-days')).toHaveText('3');
  await expect(page.getByTestId('week-bests')).toHaveText('2');
  await expect(page.getByTestId('week-places')).toHaveCount(0);
  await noSentences(page, 'week');

  // Back online: the pull brings the account's tracking run in, and the strip reads again.
  await fake(page, { offline: false });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByTestId('week-runs')).toHaveText('5', { timeout: 15000 });
  await expect(page.getByTestId('week-time')).toHaveText('0:03:15');
  await expect(page.getByTestId('week-drills')).toHaveText('4');
  await expect(page.getByTestId('week-days')).toHaveText('4');
  await expect(page.getByTestId('week-bests')).toHaveText('3');
});

test('no runs this week: zeros and no new bests', async ({ page }) => {
  await useFake(page, signedIn('player'));
  await open(page);
  await seedHistory(page, { runs: [summary({ id: randomUUID(), at: '2026-11-20T10:00:00.000Z' })] });
  await page.reload();
  for (const id of ['week-runs', 'week-drills', 'week-days']) await expect(page.getByTestId(id)).toHaveText('0');
  await expect(page.getByTestId('week-time')).toHaveText('0:00:00');
  await expect(page.getByTestId('week-bests')).toHaveCount(0);
});

test('the best three placements, podium coloured, each linking its board', async ({ page }) => {
  const state = fixtureState(FIXTURE_NOW);
  const demo = state.profiles.find((p) => p.handle === 'demo')!;
  const runs = counted(state);
  const mine = BOARDS.flatMap((board) => {
    const all = ranked(runs, board, null);
    const row = all.find((r) => r.userId === demo.id);
    return row ? [{ board, rank: row.rank, total: all.length }] : [];
  })
    .sort((a, b) => a.rank - b.rank || b.total - a.total)
    .slice(0, 3);
  expect(mine).toHaveLength(3);
  expect(mine[0].rank).toBeLessThanOrEqual(3);

  await useFake(page, asPlayer(state, 'demo'));
  await open(page);
  const places = page.getByTestId('week-place');
  await expect(places).toHaveCount(3);
  for (const [i, p] of mine.entries()) {
    await expect(places.nth(i)).toHaveText(`#${p.rank} ${boardName(p.board)}`);
    await expect(places.nth(i)).toHaveAttribute('href', boardHref(p.board, 'all'));
    const b = places.nth(i).locator('b');
    if (p.rank <= 3) await expect(b).toHaveClass(`rk-${p.rank}`);
    else await expect(b).not.toHaveClass(/rk-/);
  }
  await noSentences(page, 'week');
  await places.first().click();
  await expect(page).toHaveURL(new RegExp(`${boardHref(mine[0].board, 'all')}$`), { timeout: 30000 });
});

for (const theme of ['frost', 'paper', 'mint'] as const) {
  test(`${theme}: the strip's podium placements and its new bests clear 4.5:1 on the strip`, async ({ page }) => {
    await withTheme(page, { theme, mode: 'light' });
    await useFake(page, asPlayer(fixtureState(FIXTURE_NOW), 'demo'));
    await open(page);
    await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
    await expect(page.getByTestId('week-place')).toHaveCount(3);
    await expect(page.getByTestId('week-bests')).toBeVisible();
    const strip = await week(page).evaluate((e) => getComputedStyle(e).backgroundColor);
    const figures = page.locator('.wk-places b[class^="rk-"], .wk-pb b');
    expect(await figures.count()).toBeGreaterThan(1);
    for (const c of await figures.evaluateAll((els) => els.map((e) => getComputedStyle(e).color))) expect(contrast(c, strip)).toBeGreaterThanOrEqual(4.5);
  });
}

test('a run saved and home again: the strip counts it', async ({ page }) => {
  const MS = 15000;
  const value = JSON.stringify({ ...DEFAULT_SETTINGS, durationMs: MS, start: 'countdown' });
  await page.addInitScript(([key, v]) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, v);
  }, [SETTINGS_KEY, value] as const);
  await useFake(page, signedIn('player'));
  await page.goto('/');
  await expect(page.getByTestId('week-runs')).toHaveText('0');

  await page.goto('/play/gridshot?e2e=1');
  const cfg: RunConfig = { drill: 'gridshot', seed: 1, durationMs: MS, degPerCount: K, params: resolveParams('gridshot') };
  await playScript(page, scriptFor(cfg).evs, MS);
  await expect(page.getByTestId('result-best')).not.toHaveText('-');
  await page.getByTestId('result').getByRole('link', { name: 'home' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('week-runs')).toHaveText('1');
  await expect(page.getByTestId('week-time')).toHaveText('0:00:15');
  await expect(page.getByTestId('week-bests')).toHaveText('1');
});

// The cards: the drills, then the tools (the finder, custom and convert). The drills, finder and custom wear a still; convert has none.

const CARDS = '[data-testid="finder-card"], [data-testid="custom-card"]';
/** The tools section's cards. */
const TOOL_CARDS = '.tools > .tool';
const finderCard = (page: Page) => page.getByTestId('finder-card');
const customCard = (page: Page) => page.getByTestId('custom-card');

/** A first finder session played by the found player (finder-script's), as the page saves it, with its result. */
function foundSession(gameId: string | null): { rec: FinderSession; est: FinderEstimate } {
  const s = scriptSession(PLAYERS.found);
  const mouse = DEFAULT_SETTINGS.mice[0];
  const rec = sessionRecord(s.progress, { id: 'found-1', at: '2026-12-03T18:00:00.000Z', mouseId: mouse.id, dpi: mouse.dpi, gameId });
  rec.result = s.expected;
  return { rec, est: s.expected! };
}

/** Stores finder sessions straight into the finder's database, creating its stores as the app would. Reload to read them. */
async function storeFinder(page: Page, sessions: readonly FinderSession[]): Promise<void> {
  await page.evaluate(
    (list) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('aimver-finder', 1);
        req.onupgradeneeded = () => {
          for (const name of ['sessions', 'logs']) {
            if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: 'id' });
          }
        };
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('sessions', 'readwrite');
          for (const s of list) tx.objectStore('sessions').put(s);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    sessions,
  );
}

test('the convert card shows cm/360 and the in-game sens and opens /convert', async ({ page }) => {
  await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, gameId: 'valorant', cm360: 34 })] as const);
  await page.goto('/');
  const card = page.getByTestId('convert-card');
  await expect(card.getByRole('heading', { level: 3 })).toHaveText('convert');
  await expect(page.getByTestId('convert-card-cm360')).toHaveText('34.0');
  await expect(page.getByTestId('convert-card-ingame')).toHaveText(inGameSens({ gameId: 'valorant', dpi: 800, cm360: 34 }, 34)!);
  await expect(card).toContainText('Valorant');
  await noSentences(page, 'convert-card');
  await card.getByRole('link', { name: 'open' }).click();
  await expect(page).toHaveURL('/convert');
});

test('the funbox card sits after custom and opens /funbox', async ({ page }) => {
  await page.goto('/');
  const tools = page.locator(TOOL_CARDS);
  await expect(tools).toHaveCount(5);
  const ids = await tools.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(ids).toEqual(['finder-card', 'custom-card', 'funbox-card', 'rooms-card', 'convert-card']);
  const card = page.getByTestId('funbox-card');
  await expect(card.getByRole('heading', { level: 3 })).toHaveText('funbox');
  // before a first pick: how many twists there are
  await expect(page.getByTestId('funbox-card-twists')).toHaveText('7');
  await expect(card).toContainText('twists');
  await expect(page.getByTestId('funbox-card-pick')).toHaveCount(0);
  await noSentences(page, 'funbox-card');
  // with a last pick: the pick itself
  await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ drill: 'gridshot', durationMs: 30000, twist: 'tiny' })), FUNBOX_KEY);
  await page.reload();
  await expect(page.getByTestId('funbox-card-pick')).toHaveText('tiny targets · gridshot 30 s');
  await noSentences(page, 'funbox-card');
  const open = card.getByRole('link', { name: 'open' });
  await expect(open).toHaveClass(/\bbtn\b/);
  await open.click();
  await expect(page).toHaveURL('/funbox');
  await expect(page.getByRole('group', { name: 'twist' }).locator('[aria-pressed="true"]')).toContainText('tiny targets');
});

test('the rooms card sits after funbox and opens /rooms', async ({ page }) => {
  await page.goto('/');
  const ids = await page.locator(TOOL_CARDS).evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(ids.indexOf('rooms-card')).toBe(ids.indexOf('funbox-card') + 1);
  const card = page.getByTestId('rooms-card');
  await expect(card.getByRole('heading', { level: 3 })).toHaveText('rooms');
  await expect(card.getByTestId('rooms-card-players')).toHaveText('2–8');
  await expect(card).toContainText('players');
  await noSentences(page, 'rooms-card');
  const open = card.getByRole('link', { name: 'open' });
  await expect(open).toHaveClass(/\bbtn\b/);
  await open.click();
  await expect(page).toHaveURL('/rooms');
});

test('home: the skills then tools; each drill, finder and custom card with its still', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('stage')).toBeVisible();
  await expect(finderCard(page)).toBeVisible();
  await expect(customCard(page)).toBeVisible();
  // The convert card has no still: nothing set, and nothing drawn behind it.
  await expect(page.getByTestId('convert-card')).toBeVisible();
  expect(await page.getByTestId('convert-card').evaluate((e) => [getComputedStyle(e).getPropertyValue('--still').trim(), getComputedStyle(e, '::before').backgroundImage])).toEqual(['', 'none']);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['tools']);
  // The length bar sits in the drill bar (the routines line has none).
  await expect(page.getByTestId('drill-bar').getByRole('group', { name: 'duration' })).toBeVisible();
  await expect(page.getByTestId('routines-line').getByRole('group', { name: 'duration' })).toHaveCount(0);
  // Each card's still, its own: a statically imported WebP drawn on the card's ::before layer.
  const names = ['finder', 'custom'];
  const stills = await page.locator(CARDS).evaluateAll((els) => els.map((e) => ({ v: getComputedStyle(e).getPropertyValue('--still').trim(), bg: getComputedStyle(e, '::before').backgroundImage })));
  expect(stills).toHaveLength(names.length);
  stills.forEach((s, i) => {
    expect(s.v).toMatch(new RegExp(`^url\\(["']?/_next/static/media/${names[i]}\\.[^/]+\\.webp["']?\\)$`));
    expect(s.bg).toMatch(new RegExp(`^url\\("http://localhost:3100/_next/static/media/${names[i]}\\.[^/]+\\.webp"\\)$`));
  });
  await expect(finderCard(page).getByRole('heading', { level: 3 })).toHaveText('finder');
  await expect(customCard(page).getByRole('heading', { level: 3 })).toHaveText('custom');
  // Nothing played: dashes and zeros.
  await expect(page.getByTestId('finder-card-value')).toHaveText('-');
  await expect(page.getByTestId('finder-card-state')).toHaveCount(0);
  await expect(page.getByTestId('finder-card-ingame')).toHaveCount(0);
  await expect(page.getByTestId('finder-card-sessions')).toHaveText('0');
  // /custom lists only the player's own presets (routines have their own section): none yet.
  await expect(page.getByTestId('custom-card-presets')).toHaveText('0');
  await expect(page.getByTestId('custom-card-playlists')).toHaveText('0');
  await noSentences(page, 'finder-card');
  await noSentences(page, 'custom-card');
});

test('the finder card shows the estimate and opens /finder', async ({ page }) => {
  await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, gameId: 'valorant' })] as const);
  const { rec, est } = foundSession('valorant');
  expect(est.state).toBe('found');
  await page.goto('/');
  await expect(page.getByTestId('finder-card-sessions')).toHaveText('0');
  await storeFinder(page, [rec]);
  await page.reload();
  const value = fmtCm(roundCm(est.cm360));
  await expect(page.getByTestId('finder-card-value')).toHaveText(value);
  await expect(page.getByTestId('finder-card-state')).toHaveText('best sens found');
  const ctx = { gameId: 'valorant', dpi: DEFAULT_SETTINGS.mice[0].dpi, cm360: DEFAULT_SETTINGS.cm360 };
  await expect(page.getByTestId('finder-card-ingame')).toHaveText(inGameSens(ctx, roundCm(est.cm360))!);
  await expect(page.getByTestId('finder-card-game')).toHaveText('Valorant');
  await expect(page.getByTestId('finder-card-sessions')).toHaveText('1');
  await noSentences(page, 'finder-card');
  await finderCard(page).getByRole('link', { name: 'open' }).click();
  await expect(page).toHaveURL(/\/finder$/);
  await expect(page.getByTestId('finder-estimate')).toHaveText(`${value} cm/360`);
});

test('the custom card counts the presets /custom lists and the playlists not played as a routine, and opens /custom', async ({ page }) => {
  const mine = [newPreset('a0000000-0000-4000-8000-000000000001', '2026-12-01T10:00:00.000Z'), newPreset('a0000000-0000-4000-8000-000000000002', '2026-12-01T10:00:00.000Z')];
  await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [PRESETS_KEY, JSON.stringify(mine)] as const);
  await page.goto('/');
  await expect(page.getByTestId('custom-card-presets')).toHaveText(String(mine.length));
  await expect(page.getByTestId('custom-card-playlists')).toHaveText('0');
  // a retired built-in's playlist counts; a routine's does not (it is the routines section's)
  const pl = playlistWithLogs('pl-1', '2026-12-02T10:00:00.000Z', RETIRED_PRESETS[0]);
  const routine = playlistWithLogs('pl-2', '2026-12-02T11:00:00.000Z', ROUTINES.find((r) => r.id === 'pre-game')!.levels[0]);
  await seedHistory(page, { runs: [...pl.runs, ...routine.runs], logs: [...pl.logs, ...routine.logs], playlists: [pl.result, routine.result] });
  await page.reload();
  await expect(page.getByTestId('custom-card-playlists')).toHaveText('1');
  await noSentences(page, 'custom-card');
  await customCard(page).getByRole('link', { name: 'open' }).click();
  await expect(page).toHaveURL(/\/custom$/);
  // The card's count is the list's length.
  await expect(page.getByTestId('preset-row')).toHaveCount(mine.length);
});

test('at 1440 and 390 no still puts a target under its card\'s text, nor an outline along a card\'s edge', async ({ page }) => {
  // Each still file, drawn as the card draws it (cover, at its position, on the padding box), read back pixel by
  // pixel: a target is the red marker (r well over g); the arena's outline is the card display's map accent, a
  // grey lighter than the grid's (cardDisplay), so a grey near it.
  const outlineGrey = parseInt(cardDisplay().map.accent!.slice(1, 3), 16);
  const gridGrey = parseInt(cardDisplay().map.grid!.slice(1, 3), 16);
  expect(outlineGrey - gridGrey, 'the outline stands apart from the grid').toBeGreaterThanOrEqual(16);
  // Clusters is left out: its still is the whole first wave, behind everything on purpose.
  await useFake(page, asPlayer(fixtureState(FIXTURE_NOW), 'demo'));
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    await expect(page.getByTestId('week-place')).toHaveCount(3);
    await expect(page.getByTestId('rank-gridshot')).toBeVisible();
    // the best reads: the figure, not its dash
    await expect(page.getByTestId('best-gridshot')).not.toHaveText('-');
    const found = await page.locator(CARDS).evaluateAll(async (cards, [og, gg]) => {
      const out: string[] = [];
      for (const card of cards) {
        const name = card.getAttribute('data-drill') ?? card.getAttribute('data-testid')!;
        if (name === 'clusters') continue;
        const src = /url\("?([^")]+)"?\)/.exec(getComputedStyle(card, '::before').backgroundImage)![1];
        const img = new Image();
        img.src = src;
        await img.decode();
        const cv = document.createElement('canvas');
        [cv.width, cv.height] = [img.naturalWidth, img.naturalHeight];
        const ctx = cv.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(img, 0, 0);
        const b = card.getBoundingClientRect();
        const left = b.left + card.clientLeft;
        const top = b.top + card.clientTop;
        const s = Math.max(card.clientWidth / cv.width, card.clientHeight / cv.height);
        // how far into the drawn still the card starts: its background-position, a share of the overflow (centred unless set) or an offset
        const at = (v: string, over: number) => (v.endsWith('%') ? (over * parseFloat(v)) / 100 : -parseFloat(v));
        const pos = getComputedStyle(card, '::before');
        const ox = at(pos.backgroundPositionX, cv.width * s - card.clientWidth);
        const oy = at(pos.backgroundPositionY, cv.height * s - card.clientHeight);
        // the still's pixels under a page rectangle that `hit`: how many, and the most in one column
        const count = (x0: number, y0: number, x1: number, y1: number, hit: (r: number, g: number, bl: number) => boolean) => {
          const ix = Math.max(0, Math.floor((x0 - left + ox) / s));
          const iy = Math.max(0, Math.floor((y0 - top + oy) / s));
          const iw = Math.min(cv.width, Math.ceil((x1 - left + ox) / s)) - ix;
          const ih = Math.min(cv.height, Math.ceil((y1 - top + oy) / s)) - iy;
          if (iw <= 0 || ih <= 0) return { n: 0, column: 0 };
          const px = ctx.getImageData(ix, iy, iw, ih).data;
          const cols = new Array<number>(iw).fill(0);
          for (let i = 0; i < px.length; i += 4) if (hit(px[i], px[i + 1], px[i + 2])) cols[(i / 4) % iw]++;
          return { n: cols.reduce((a, c) => a + c, 0), column: Math.max(...cols) / ih };
        };
        const red = (r: number, g: number) => r - g > 50;
        // a grey (channels within 8) nearer the outline's grey than the grid's
        const outline = (r: number, g: number, bl: number) => Math.abs(r - g) <= 8 && Math.abs(g - bl) <= 8 && g >= (og + gg) / 2 && g <= og + 24;
        // the text on the still: its title, figures, units, tags and the start link (framed, not filled)
        for (const el of card.querySelectorAll('h3, .n, .u, .tag, .go')) {
          const range = document.createRange();
          range.selectNodeContents(el);
          const t = range.getBoundingClientRect();
          const { n } = count(t.left - 2, t.top - 2, t.right + 2, t.bottom + 2, red);
          if (n > 0) out.push(`${name}: ${n} target px under "${el.textContent}"`);
        }
        // the card's own sides, 12 px in: no outline runs down them (a wall's top or bottom edge
        // crossing a side is a few rows; one running down it is most of a column)
        const edge = 12;
        for (const [side, x0] of [['left', left], ['right', left + card.clientWidth - edge]] as const) {
          const { column } = count(x0, top, x0 + edge, top + card.clientHeight, outline);
          if (column > 0.25) out.push(`${name}: an outline down its ${side} side (${Math.round(column * 100)}% of a column)`);
        }
      }
      return out;
    }, [outlineGrey, gridGrey] as const);
    expect(found, `at ${width}`).toEqual([]);
  }
});

test('the stills do not hold up first paint', async ({ page }) => {
  // No still is preloaded by the page's HTML.
  const html = await (await page.request.get('/')).text();
  expect(html).toContain('/_next/static/media/gridshot.');
  expect(html).not.toMatch(/<link[^>]*\.webp/);
  // Every still request is held until the end: the cards' text paints without them.
  const held: Route[] = [];
  await page.route('**/*.webp', (route) => {
    held.push(route);
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('home-play')).toBeVisible({ timeout: 1000 });
  await expect.poll(() => held.length).toBeGreaterThan(0);
  // A still asked for and still held, the cards' text is on screen.
  await expect(page.getByTestId('stage')).toBeVisible();
  for (const card of await page.locator(CARDS).all()) await expect(card.getByRole('heading', { level: 3 })).toBeVisible();
  expect(held.length).toBeGreaterThan(0);
  for (const r of held) await r.continue();
  await page.unroute('**/*.webp');
});

// Screenshots of the strip for review, not assertions: skipped unless SCREENS names the directory.
test.describe('screens', () => {
  const DIR = process.env.SCREENS;
  test.skip(!DIR, 'set SCREENS to a directory to write home screenshots');
  test.use({ reducedMotion: 'reduce' });

  async function shoot(page: Page, name: string): Promise<void> {
    for (const [w, h] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(DIR!, `home-${name}-${w}.png`), fullPage: true });
    }
  }

  test('home screens', async ({ page }) => {
    await useFake(page, asPlayer(fixtureState(FIXTURE_NOW), 'demo'));
    await open(page);
    await expect(page.getByTestId('week-place')).toHaveCount(3);
    await expect(page.getByTestId('week-runs')).not.toHaveText('0');
    await expect(page.getByTestId('rank-gridshot')).toBeVisible();
    await shoot(page, 'week');
    await page.evaluate(() => window.__aimverFake!.set({ session: null }));
    await page.reload();
    await expect(page.getByRole('link', { name: 'sign in', exact: true })).toBeVisible();
    await shoot(page, 'signed-out');
  });

  test('home screens, a new player', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await open(page);
    await expect(page.getByTestId('week-runs')).toHaveText('0');
    await shoot(page, 'week-new');
  });

  // The cards over their stills in both modes, signed out: nothing played, then a finder result and bests.
  for (const mode of ['dark', 'light'] as const) {
    test(`home cards (${mode})`, async ({ page }) => {
      if (mode === 'light') await page.addInitScript(() => localStorage.setItem('aimver.mode', 'light'));
      await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, gameId: 'valorant' })] as const);
      await open(page);
      await expect(page.getByTestId('finder-card-sessions')).toHaveText('0');
      // The dev server's indicator is not the page: kept off the cards. Every still decodes before the shot.
      await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
      await page.waitForLoadState('load');
      await shoot(page, `cards-empty-${mode}`);
      const scores = { gridshot: 3120, flicks: 4.48, precision: 1370, tracking: 81.9, switchtrack: 24, switchflick: 31 };
      const runs = DRILL_IDS.map((drill, i) =>
        drill === 'clusters'
          ? summary({ id: randomUUID(), at: `2026-12-0${i + 1}T10:00:00.000Z`, drill, durationMs: CLUSTERS_CAP_MS, endedAtMs: 45_000, score: clustersScore(90, 10, 45_000) })
          : summary({ id: randomUUID(), at: `2026-12-0${i + 1}T10:00:00.000Z`, drill, score: scores[drill] }),
      );
      await seedHistory(page, { runs });
      await storeFinder(page, [foundSession('valorant').rec]);
      await page.reload();
      await expect(page.getByTestId('finder-card-state')).toHaveText('best sens found');
      await expect(page.getByTestId('best-gridshot')).not.toHaveText('-');
      await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
      await page.waitForLoadState('load');
      await shoot(page, `cards-found-${mode}`);
    });
  }
});

const routinesLine = (page: Page): Locator => page.getByTestId('routines-line').locator('.home-line');

test('home: no routine cards, one line suggesting core at level 1 with a play link; the word routines opens /routines', async ({ page }) => {
  await useFake(page, dailyWorld());
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.goto('/');
  await expect(routinesLine(page)).toBeVisible();
  await expect(page.getByTestId('routine-card')).toHaveCount(0);
  await expect(page.getByTestId('routines')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 2, name: 'routines', exact: true })).toHaveCount(0);
  await expect(routinesLine(page).locator('> span')).toHaveText('routines · suggested · core · level 1');
  const play = routinesLine(page).getByRole('link', { name: 'play' });
  await expect(play).toHaveAttribute('href', '/play/custom/routine-core-1');
  await expect(play).toHaveClass(/\bgo\b/);
  // the word is styled as the other links, not the browser's default blue, purple or underline
  const word = routinesLine(page).getByRole('link', { name: 'routines', exact: true });
  const look = await word.evaluate((e) => ({ colour: getComputedStyle(e).color, line: getComputedStyle(e).textDecorationLine }));
  expect(['rgb(0, 0, 238)', 'rgb(85, 26, 139)', 'rgb(158, 158, 255)']).not.toContain(look.colour);
  expect(look.line).toBe('none');
  // and the play link looks as a drill card's: a bordered button, not bare text
  expect(await play.evaluate((e) => getComputedStyle(e).borderTopWidth)).not.toBe('0px');
  // under the daily, over the first skill
  const order = await page.locator('[data-testid="daily-card"], [data-testid="routines-line"], .home-sec:has([data-testid="finder-card"])').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? 'skill'));
  expect(order.slice(0, 2)).toEqual(['daily-card', 'routines-line']);
  await routinesLine(page).getByRole('link', { name: 'routines', exact: true }).click();
  await expect(page).toHaveURL(/\/routines$/);
  await expect(page.getByTestId('routine-card')).toHaveCount(5);
});

test('home: the routines line says done today once core and the focus routine are played today', async ({ page }) => {
  await useFake(page, dailyWorld());
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.goto('/');
  const at = new Date(FIXTURE_NOW - 3_600_000).toISOString();
  const core = playlistWithLogs('core-today', at, ROUTINES.find((r) => r.id === 'core')!.levels[0]);
  await seedHistory(page, { runs: core.runs, logs: core.logs, playlists: [core.result] });
  await page.reload();
  // core is done: the line moves on to the focus routine
  const focus = suggestedRoutine([core.result], core.runs, FIXTURE_NOW)!.id;
  expect(focus).not.toBe('core');
  await expect(routinesLine(page).locator('> span')).toContainText(`routines · suggested · ${focus} · level 1`);
  await expect(routinesLine(page).getByRole('link', { name: 'play' })).toHaveAttribute('href', `/play/custom/routine-${focus}-1`);
  // playing the focus routine makes another skill the least played, so every focus routine is played: nothing is left to suggest
  const rest = ['tracking', 'clicking', 'switching'].map((id, i) => playlistWithLogs(`${id}-today`, at, ROUTINES.find((r) => r.id === id)!.levels[0], 6 + i));
  const all = [core, ...rest];
  expect(rest.some((r) => r.result.presetId === `routine-${focus}-1`)).toBe(true);
  await seedHistory(page, { runs: all.flatMap((p) => p.runs), logs: all.flatMap((p) => p.logs), playlists: all.map((p) => p.result) });
  await page.reload();
  await expect(routinesLine(page).locator('> span')).toHaveText('routines · done today');
  await expect(routinesLine(page).getByRole('link', { name: 'play' })).toHaveCount(0);
  await routinesLine(page).getByRole('link', { name: 'routines', exact: true }).click();
  await expect(page).toHaveURL(/\/routines$/);
});

test('home: the routines line at 390 and 1440 is inside the view, its link and play button apart, no sideways scroll', async ({ page }) => {
  await page.clock.setFixedTime(FIXTURE_NOW);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    const line = routinesLine(page);
    await expect(line.getByRole('link', { name: 'play' })).toBeVisible();
    const lb = (await line.boundingBox())!;
    expect(lb.x, `${width}: the line starts inside`).toBeGreaterThanOrEqual(0);
    expect(lb.x + lb.width, `${width}: the line ends inside`).toBeLessThanOrEqual(width);
    expect(await line.evaluate((e) => e.scrollWidth - e.clientWidth), `${width}: the line scrolls sideways`).toBeLessThanOrEqual(0);
    const text = (await line.locator('> span').boundingBox())!;
    const play = (await line.getByRole('link', { name: 'play' }).boundingBox())!;
    expect(play.x + play.width, `${width}: play ends inside`).toBeLessThanOrEqual(width);
    expect(play.x + play.width, `${width}: play ends inside the line`).toBeLessThanOrEqual(lb.x + lb.width + 0.5);
    expect(Math.min(text.x + text.width, play.x + play.width) - Math.max(text.x, play.x) > 0.5 && Math.min(text.y + text.height, play.y + play.height) - Math.max(text.y, play.y) > 0.5, `${width}: the text and play overlap`).toBe(false);
    // the text may wrap onto a second row at 390, but stays inside the line
    expect(text.x, `${width}: the text starts inside the line`).toBeGreaterThanOrEqual(lb.x - 0.5);
    expect(text.x + text.width, `${width}: the text ends inside the line`).toBeLessThanOrEqual(lb.x + lb.width + 0.5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${width}: the page scrolls sideways`).toBeLessThanOrEqual(0);
  }
});

test('the tool cards each have an open link as a button, and no sentences', async ({ page }) => {
  await page.goto('/');
  for (const id of ['finder-card', 'custom-card', 'convert-card']) {
    await expect(page.getByTestId(id).getByRole('link', { name: 'open' })).toHaveClass(/\bbtn\b/);
    await noSentences(page, id);
  }
});

// The a2 cards: the drills, then the tools, each row of five at 1440; each card a 3 px top edge in its
// colour (a drill's the theme's accent, a tool's the text colour), its name, figures with a label under
// each, and its action at the bottom.

const TOOLS = [
  ['finder-card', '/finder'],
  ['custom-card', '/custom'],
  ['funbox-card', '/funbox'],
  ['rooms-card', '/rooms'],
  ['convert-card', '/convert'],
] as const;

/** The boxes of what `selector` matches, rounded to tenths of a pixel. */
const boxesOf = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      const t = (v: number) => Math.round(v * 10) / 10;
      return { x: t(r.x), y: t(r.y), w: t(r.width), h: t(r.height), bottom: t(r.bottom) };
    }),
  );

test("the tool cards: one row of five at 1440, each the theme's second colour on top, figures with labels and an open link", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, gameId: 'valorant', cm360: 34 })] as const);
  await page.goto('/');
  const tools = page.locator(TOOL_CARDS);
  await expect(tools).toHaveCount(5);
  expect(await tools.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))).toEqual(TOOLS.map(([id]) => id));
  const boxes = await boxesOf(page, TOOL_CARDS);
  expect(new Set(boxes.map((b) => b.y)).size, 'one row').toBe(1);
  expect(Math.max(...boxes.map((b) => b.w)) - Math.min(...boxes.map((b) => b.w)), 'one width').toBeLessThan(0.5);
  expect(Math.max(...boxes.map((b) => b.h)) - Math.min(...boxes.map((b) => b.h)), 'one height').toBeLessThan(0.5);
  const opens = await boxesOf(page, `${TOOL_CARDS} .go`);
  expect(Math.max(...opens.map((b) => b.bottom)) - Math.min(...opens.map((b) => b.bottom)), 'open links level').toBeLessThanOrEqual(1);
  // today's figures, each with its label under it
  await expect(page.getByTestId('finder-card-value')).toHaveText('-');
  await expect(page.getByTestId('finder-card-sessions')).toHaveText('0');
  await expect(page.getByTestId('custom-card-presets')).toHaveText('0');
  await expect(page.getByTestId('custom-card-playlists')).toHaveText('0');
  await expect(page.getByTestId('funbox-card-twists')).toHaveText('7');
  await expect(page.getByTestId('rooms-card-players')).toHaveText('2–8');
  await expect(page.getByTestId('convert-card-cm360')).toHaveText('34.0');
  for (const [id, href] of TOOLS) {
    const card = page.getByTestId(id);
    const top = await card.evaluate((e) => [getComputedStyle(e).borderTopWidth, getComputedStyle(e).borderTopColor]);
    expect(top, id).toEqual(['3px', await paletteColour(page, TOOL_TOKEN.ice)]);
    const stats = card.locator('.tool-stat');
    expect(await stats.count(), id).toBeGreaterThan(0);
    for (const stat of await stats.all()) {
      // a figure, then its label under it
      const [fig, label] = await stat.evaluate((s) => [s.querySelector('.n, .tool-pick')!.getBoundingClientRect().bottom, s.querySelector('.u')!.getBoundingClientRect().top]);
      expect(label, id).toBeGreaterThanOrEqual(fig - 1);
    }
    const open = card.getByRole('link', { name: 'open' });
    await expect(open).toHaveAttribute('href', href);
    await expect(open).toHaveClass(/\bbtn\b/);
    await expect(open).not.toHaveClass(/primary/);
    await noSentences(page, id);
  }
});

// One colour per theme: the drill cards, the daily and the logo in the theme's accent, the colour the
// theme is known by (globals.css --accent); the tools in its text colour; each card's art recoloured to
// its card's colour by the page's tint filters, whose colour is the theme's CSS.

/** `#rrggbb` as the browser reports a colour, `rgb(r, g, b)`. */
const rgbOfHex = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

/**
 * What the tint filter `id` makes of flat colours, as the screen shows them: a 24 px square of each of
 * `hexes` drawn through it on the page, shot, and its middle pixel read back (`rgb(r, g, b)`).
 */
async function tinted(page: Page, id: string, hexes: readonly string[]): Promise<string[]> {
  await page.evaluate(
    ([f, hs]) => {
      const box = document.createElement('div');
      box.id = 'tint-probes';
      box.style.cssText = 'position: fixed; left: 0; top: 0; z-index: 2147483647; display: flex';
      for (const h of hs) {
        const sq = document.createElement('i');
        sq.style.cssText = `display: block; width: 24px; height: 24px; background: ${h}; filter: url(#${f})`;
        box.append(sq);
      }
      document.body.append(box);
    },
    [id, hexes] as const,
  );
  const out: string[] = [];
  for (const sq of await page.locator('#tint-probes > i').all()) {
    const png = await sq.screenshot({ animations: 'disabled' });
    out.push(
      await page.evaluate(async (data) => {
        const img = new Image();
        img.src = `data:image/png;base64,${data}`;
        await img.decode();
        const cv = document.createElement('canvas');
        [cv.width, cv.height] = [img.naturalWidth, img.naturalHeight];
        const g = cv.getContext('2d', { willReadFrequently: true })!;
        g.drawImage(img, 0, 0);
        const [r, gr, b] = g.getImageData(cv.width >> 1, cv.height >> 1, 1, 1).data;
        return `rgb(${r}, ${gr}, ${b})`;
      }, png.toString('base64')),
    );
  }
  await page.evaluate(() => document.getElementById('tint-probes')!.remove());
  return out;
}

/** Two `rgb(r, g, b)` colours within `tol` in each channel (the filter's sums round to 8 bits). */
function expectNearRgb(got: string, want: string, what: string, tol = 2): void {
  const ch = (c: string) => c.match(/\d+/g)!.map(Number);
  const [a, b] = [ch(got), ch(want)];
  expect(Math.max(...a.map((v, i) => Math.abs(v - b[i]))), `${what}: ${got}, wanted ${want}`).toBeLessThanOrEqual(tol);
}

/** The marker and a grey of the card art (dev/still/scene.ts cardDisplay's floor) through a card colour's filter, against what they should become. */
async function expectTint(page: Page, t: 'accent' | 'tool', light: boolean, colour: string, what: string): Promise<void> {
  const floor = cardDisplay().map.floor!;
  const inverse = `#${(255 - parseInt(floor.slice(1, 3), 16)).toString(16).padStart(2, '0').repeat(3)}`;
  const [marker, grey] = await tinted(page, tintId(t, light), [CARD_MARKER, floor]);
  expectNearRgb(marker, rgbOfHex(colour), `${what}: the marker`);
  expectNearRgb(grey, rgbOfHex(light ? inverse : floor), `${what}: a grey`);
}

for (const t of THEMES) {
  test(`${t.theme}: the drills, the daily and the logo in the theme's accent, the tools in its second colour, and their art tinted to match`, async ({ page }) => {
    await withTheme(page, t);
    await useFake(page, asPlayer(fixtureState(FIXTURE_NOW), 'demo'));
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    const accent = declaredToken(t.theme, ACCENT_TOKEN[t.theme]);
    const tool = declaredToken(t.theme, TOOL_TOKEN[t.theme]);
    const light = t.mode === 'light';
    const daily = page.getByTestId('daily-card');
    await expect(daily).toHaveAttribute('data-drill', /.+/);
    await expect(page.getByTestId('stage')).toBeVisible();
    await expect(daily).toHaveCSS('border-top-color', rgbOfHex(accent));
    await expect(page.locator('.nav .logo')).toHaveCSS('color', rgbOfHex(accent));
    await expect(page.locator('.nav .logo-v')).toHaveCSS('color', rgbOfHex(accent));
    for (const card of await page.locator('.tools > .tool').all()) await expect(card).toHaveCSS('border-top-color', rgbOfHex(tool));
    // the art: a drill's and the daily's through the accent's filter, a tool's through the second colour's, each the mode's
    for (const card of [page.getByTestId('stage'), daily]) {
      expect(await card.evaluate((e) => getComputedStyle(e, '::before').filter)).toBe(`url("#${tintId('accent', light)}")`);
    }
    expect(await page.getByTestId('finder-card').evaluate((e) => getComputedStyle(e, '::before').filter)).toBe(`url("#${tintId('tool', light)}")`);
    await expectTint(page, 'accent', light, accent, `${t.theme} accent`);
    await expectTint(page, 'tool', light, tool, `${t.theme} tool`);
  });
}

test('the tint filters are in the page as served, so the art is tinted from its first paint', async ({ page }) => {
  const html = await (await page.request.get('/')).text();
  for (const t of TINTS) {
    for (const light of [false, true]) expect(html).toContain(`id="${tintId(t, light)}"`);
    expect(html).toContain(`flood-color:var(--${t})`);
  }
});

test("a theme changed on the page retints the cards' art at once", async ({ page }) => {
  await withTheme(page, { theme: 'ice', mode: 'dark' });
  await open(page);
  await expectTint(page, 'accent', false, declaredToken('ice', '--blue'), 'ice');
  await page.locator('.nav .modebtn').click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
  await expect.poll(() => page.getByTestId('stage').evaluate((e) => getComputedStyle(e, '::before').filter)).toBe('url("#tint-accent-light")');
  await expectTint(page, 'accent', true, declaredToken('frost', '--blue'), 'frost');
  await expectTint(page, 'tool', true, declaredToken('frost', TOOL_TOKEN.frost), 'frost tool');
});

// The hover clips: resting on a drill card (or keyboard focus inside it) plays its clip in the card, in
// place of its still; one card at a time; nothing is fetched before.

const isClip = (url: string) => new URL(url).pathname.startsWith('/previews/');

/** Every clip the page asks for, from now on. */
function clipRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => {
    if (isClip(r.url())) seen.push(new URL(r.url()).pathname);
  });
  return seen;
}

/** The pointer off every card: on a section's heading line (the first skill's by default), scrolled into view, beside its label. */
async function away(page: Page, label: string = 'daily'): Promise<void> {
  const line = page.locator('.home-line').filter({ hasText: label });
  await line.scrollIntoViewIfNeeded();
  const b = (await line.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
}

const stillOpacity = (card: Locator) => card.evaluate((e) => getComputedStyle(e, '::before').opacity);

/**
 * A card's text read against its art: the card `sel` (named `name` in its text), its clip paused at `at`
 * seconds and its fade done (or, with `at` null, its still at rest), every text of the card made
 * transparent, the card shot, and the shot decoded in the page. Each text (its glyphs' box) must clear
 * `4.5` against 95% of the pixels behind it; each button's icon 3 against 95% of its box; each button's
 * edge 3 against 95% of a ring 1 to 4 px outside it (what the edge sits on). Returns what falls short,
 * with the share that clears.
 */
async function clipContrasts(page: Page, sel: string, name: string, at: number | null): Promise<string[]> {
  const card = page.locator(sel);
  if (at !== null) {
    const clip = card.getByTestId('clip');
    await expect(clip).toHaveClass(/\bon\b/);
    await clip.evaluate(async (v: HTMLVideoElement, t) => {
      v.pause();
      const seeked = new Promise((r) => v.addEventListener('seeked', r, { once: true }));
      v.currentTime = t;
      await seeked;
    }, at);
  }
  await card.evaluate((c) => Promise.all(c.getAnimations({ subtree: true }).map((a) => a.finished)));
  const box = (await card.boundingBox())!;
  const clipRect = { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.x + box.width) - Math.floor(box.x), height: Math.ceil(box.y + box.height) - Math.floor(box.y) };
  type Item = { what: string; ink: number[]; min: number; box: number[]; hole?: number[] };
  const items: Item[] = await card.evaluate((c, o) => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 1;
    const g = cv.getContext('2d', { willReadFrequently: true })!;
    const rgb = (css: string) => {
      g.clearRect(0, 0, 1, 1);
      g.fillStyle = css;
      g.fillRect(0, 0, 1, 1);
      return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    const rel = (r: DOMRect, pad = 0) => [r.left - o.x - pad, r.top - o.y - pad, r.right - o.x + pad, r.bottom - o.y + pad];
    const out: Item[] = [];
    const walk = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) {
      const el = n.parentElement!;
      const text = n.textContent!.trim();
      const eb = el.getBoundingClientRect();
      if (text === '' || el.closest('.sr-only') !== null || eb.width <= 1 || eb.height <= 1 || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      out.push({ what: text, ink: rgb(getComputedStyle(el).color), min: 4.5, box: rel(range.getBoundingClientRect()) });
    }
    for (const go of c.querySelectorAll('.go')) {
      const label = go.textContent!.trim();
      for (const svg of go.querySelectorAll('svg')) out.push({ what: `${label} icon`, ink: rgb(getComputedStyle(svg).color), min: 3, box: rel(svg.getBoundingClientRect()) });
      const gb = go.getBoundingClientRect();
      out.push({ what: `${label} edge`, ink: rgb(getComputedStyle(go).borderTopColor), min: 3, box: rel(gb, 4), hole: rel(gb, 1) });
    }
    return out;
  }, clipRect);
  expect(items.map((i) => i.what)).toContain(name);
  // every text and icon of the card transparent, its fills and edges kept
  const hide = await page.addStyleTag({ content: `${sel}, ${sel} * { color: transparent !important; caret-color: transparent !important; }` });
  await card.evaluate((c) => Promise.all(c.getAnimations({ subtree: true }).map((a) => a.finished)));
  const png = await page.screenshot({ clip: clipRect, scale: 'css' });
  await hide.evaluate((e) => (e as Element).remove());
  const shares = await page.evaluate(
    async ({ data, list }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const cv = document.createElement('canvas');
      [cv.width, cv.height] = [img.naturalWidth, img.naturalHeight];
      const g = cv.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, cv.width, cv.height).data;
      const lin = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
      const lum = (r: number, gr: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(gr) + 0.0722 * lin(b);
      return list.map((it) => {
        const ink = lum(it.ink[0], it.ink[1], it.ink[2]);
        const inHole = (x: number, y: number) => it.hole !== undefined && x >= it.hole[0] && x < it.hole[2] && y >= it.hole[1] && y < it.hole[3];
        let ok = 0;
        let all = 0;
        for (let y = Math.max(0, Math.floor(it.box[1])); y < Math.min(cv.height, Math.ceil(it.box[3])); y++) {
          for (let x = Math.max(0, Math.floor(it.box[0])); x < Math.min(cv.width, Math.ceil(it.box[2])); x++) {
            if (inHole(x + 0.5, y + 0.5)) continue;
            const i = (y * cv.width + x) * 4;
            const l = lum(px[i], px[i + 1], px[i + 2]);
            all++;
            if ((Math.max(ink, l) + 0.05) / (Math.min(ink, l) + 0.05) >= it.min) ok++;
          }
        }
        return { what: it.what, share: all === 0 ? 0 : ok / all };
      });
    },
    { data: png.toString('base64'), list: items },
  );
  // the lowest reads, for the report
  const lowest = [...shares].sort((a, b) => a.share - b.share).slice(0, 3);
  const when = at === null ? 'at rest' : `at ${at} s`;
  test.info().annotations.push({ type: 'clip-contrast', description: `${name} ${when}: ${lowest.map((s) => `"${s.what}" ${Math.round(s.share * 1000) / 10}%`).join(', ')}` });
  return shares.filter((s) => s.share < 0.95).map((s) => `${name} ${when}: "${s.what}" clears on ${Math.round(s.share * 1000) / 10}% of its pixels`);
}

// The daily's text runs across the whole card, over its drill's still and, on a rest, its clip, in the
// theme's accent: read in every theme, at 1440, 800 and on a phone (390, stacked), at rest over every
// drill's still (the day's drill changes daily; each still borrowed from its drill card), and over the
// day's clip at 2 s and a frame either side.
for (const t of THEMES) {
  test(`${t.theme}: the daily card's text clears 4.5:1 and its buttons' edges 3:1, over every drill's still and over its playing clip`, async ({ page }) => {
    test.setTimeout(180_000);
    await withoutDevIndicator(page);
    await withTheme(page, t);
    await useFake(page, asPlayer(fixtureState(FIXTURE_NOW), 'demo'));
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    const daily = page.getByTestId('daily-card');
    await expect(daily).toHaveAttribute('data-drill', /.+/);
    await expect(page.getByTestId('daily-card-streak')).toBeVisible();
    const title = (await page.getByTestId('daily-card-title').textContent())!;
    const sel = '[data-testid="daily-card"]';
    const day = (await daily.getAttribute('data-drill'))!;
    // each drill's still, as the stage draws it: the bar picks the drill
    const stills: (readonly [string, string])[] = [];
    for (const d of HOME_ORDER) {
      await page.getByTestId(`bar-drill-${d}`).click();
      await expect(page.getByTestId('stage')).toHaveAttribute('data-drill', d);
      stills.push([d, await page.getByTestId('stage').evaluate((c) => getComputedStyle(c, '::before').backgroundImage)] as const);
    }
    expect(stills.map(([d]) => d)).toEqual(HOME_ORDER);
    const low: string[] = [];
    for (const width of [1440, 800, 390]) {
      await page.setViewportSize({ width, height: 900 });
      // the daily's own line: the routines line now sits between the daily and the first skill, which can scroll the card out of view
      await away(page, 'daily');
      await expect(daily.getByTestId('clip')).toHaveCount(0);
      for (const [drill, image] of stills) {
        await daily.evaluate((c, [d, img]) => {
          c.setAttribute('data-drill', d);
          (c as HTMLElement).style.setProperty('--still', img);
        }, [drill, image] as const);
        await expect.poll(() => daily.evaluate((c) => getComputedStyle(c, '::before').backgroundImage)).toBe(image);
        await expect.poll(() => daily.evaluate((c) => getComputedStyle(c, '::before').opacity)).not.toBe('0');
        low.push(...(await clipContrasts(page, sel, title, null)).map((m) => `${width}, ${drill}'s still: ${m}`));
      }
      await daily.evaluate((c, [d, img]) => {
        c.setAttribute('data-drill', d);
        (c as HTMLElement).style.setProperty('--still', img);
      }, [day, stills.find(([d]) => d === day)![1]] as const);
      await daily.scrollIntoViewIfNeeded();
      const db = (await daily.boundingBox())!;
      await page.mouse.move(db.x + db.width * 0.55, db.y + 10);
      await expect.poll(() => daily.getByTestId('clip').evaluate((v: HTMLVideoElement) => !v.paused && v.readyState >= 2)).toBe(true);
      expect(await daily.evaluate((c) => getComputedStyle(c.querySelector('video')!).filter)).toBe(`url("#${tintId('accent', t.mode === 'light')}")`);
      for (const at of [1, 2, 3]) low.push(...(await clipContrasts(page, sel, title, at)).map((m) => `${width}: ${m}`));
    }
    expect(low).toEqual([]);
  });
}

test('home: the week strip is in lowercase', async ({ page }) => {
  await useFake(page, signedIn('player'));
  await open(page);
  await expect(week(page)).toBeVisible();
  await expect(week(page).getByRole('heading')).toHaveText('this week');
  await noSentences(page, 'week');
});

test.describe('the daily card', () => {
  const card = (page: Page) => page.getByTestId('daily-card');

  // On a phone the card is too narrow for its three parts side by side: they stack, name and tags, then
  // the figures, then the buttons, each whole and inside the card. Wider, side by side, it still fits.
  test('at 390 and 600 the card stacks its name, its figures and its buttons, nothing past its edges; at 620 and 820 nothing either', async ({ page }) => {
    await useFake(page, asPlayer(fixtureState(FIXTURE_NOW), 'demo'));
    for (const width of [620, 820]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      await expect(page.getByTestId('daily-card-streak')).toBeVisible();
      expect(await card(page).evaluate((e) => e.scrollWidth - e.clientWidth), `${width}: the card scrolls sideways`).toBe(0);
    }
    for (const width of [390, 600]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      await expect(page.getByTestId('daily-card-streak')).toBeVisible();
      const c = card(page);
      expect(await c.evaluate((e) => e.scrollWidth - e.clientWidth), `${width}: the card scrolls sideways`).toBe(0);
      const box = (await c.boundingBox())!;
      const parts = await Promise.all(['.head', '.dc-stats', '.dc-acts'].map(async (sel) => (await c.locator(sel).boundingBox())!));
      for (const [i, b] of parts.entries()) {
        expect(b.x, `${width}: part ${i} starts inside`).toBeGreaterThanOrEqual(box.x);
        expect(b.x + b.width, `${width}: part ${i} ends inside`).toBeLessThanOrEqual(box.x + box.width + 0.5);
        if (i > 0) expect(b.y, `${width}: part ${i} sits under part ${i - 1}`).toBeGreaterThanOrEqual(parts[i - 1].y + parts[i - 1].height - 0.5);
      }
      for (const a of await c.getByRole('link').all()) {
        const b = (await a.boundingBox())!;
        expect(b.x + b.width, `${width}: "${await a.textContent()}" inside`).toBeLessThanOrEqual(box.x + box.width + 0.5);
      }
      // the title on one line
      const title = page.getByTestId('daily-card-title');
      const lineHeight = await title.evaluate((e) => parseFloat(getComputedStyle(e).lineHeight) || parseFloat(getComputedStyle(e).fontSize) * 1.3);
      expect((await title.boundingBox())!.height, `${width}: the title on one line`).toBeLessThan(lineHeight * 1.5);
    }
  });
  const today = dailyFor(easternDay(FIXTURE_NOW), FIXTURE_DAILY_EPOCH)!;

  test('the daily card: number, drill, twist, best, rank and streak; play opens /play/daily; board opens /daily', async ({ page }) => {
    const s = asPlayer(dailyWorld(), 'demo');
    await useFake(page, s);
    await open(page);
    // between the week strip and the drills, in its own section
    // signed in: the week strip, then the daily over the skills
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['this week', 'daily', 'tools']);
    await expect(page.getByTestId('daily-card-title')).toHaveText(`daily #${BOARD_TODAY}`);
    await expect(card(page).locator('.dc-tags li')).toHaveText([drillName(today.drill), runLabel(today.drill, today.durationMs), TWIST_NAME[today.twist]]);
    await expect(card(page)).toHaveAttribute('data-drill', today.drill);
    const board = dailyRanked(s, BOARD_TODAY);
    const mine = board.findIndex((r) => r.userId === idOf(s, 'demo'));
    await expect(page.getByTestId('daily-card-best')).toHaveText(formatScoreFigure(today.drill, board[mine].score));
    await expect(page.getByTestId('daily-card-rank')).toHaveText(`#${mine + 1} of ${board.length}`);
    await expect(page.getByTestId('daily-card-streak')).toHaveText('4');
    await expect(page.getByTestId('daily-card-best-streak')).toHaveText('4');
    await expect(page.getByTestId('daily-card-prompt')).toHaveCount(0);
    await noSentences(page, 'daily-card');
    const play = card(page).getByRole('link', { name: 'play' });
    await expect(play).toHaveAttribute('href', '/play/daily');
    await expect(play.locator('svg')).toHaveCount(1);
    await card(page).getByRole('link', { name: 'leaderboard' }).click();
    await expect(page).toHaveURL('/daily');
    await expect(page.getByTestId('daily').getByRole('heading', { level: 1 })).toHaveText(`daily #${BOARD_TODAY}`);
  });

  test('signed out: the prompt, and the device best', async ({ page }) => {
    await useFake(page, dailyWorld());
    await open(page);
    await seedHistory(page, { runs: [summary({ id: 'd1', at: new Date(FIXTURE_NOW).toISOString(), drill: today.drill, durationMs: today.durationMs, score: scoreAt(today.drill, 0.4), daily: BOARD_TODAY, twist: today.twist })] });
    await page.reload();
    await expect(page.getByTestId('daily-card-prompt')).toHaveText('sign in for the leaderboard and streak');
    await expect(page.getByTestId('daily-card-prompt')).toHaveAttribute('href', '/account');
    await expect(page.getByTestId('daily-card-best')).toHaveText(formatScoreFigure(today.drill, scoreAt(today.drill, 0.4)));
    await expect(page.getByTestId('daily-card-rank')).toHaveCount(0);
    await expect(page.getByTestId('daily-card-streak')).toHaveCount(0);
    await noSentences(page, 'daily-card');
    await card(page).getByRole('link', { name: 'play' }).click();
    await expect(page).toHaveURL('/play/daily');
  });

  test("resting on the daily card plays its drill's clip in the card; the stage's own clip plays on", async ({ page }) => {
    const asked = clipRequests(page);
    // the stage plays another drill's clip all the while: the daily's is the one asked of
    const other = DRILL_IDS.find((d) => d !== today.drill)!;
    await page.addInitScript((d) => localStorage.setItem('aimver.home.drill.v1', d), other);
    const dailyAsked = () => [...new Set(asked)].filter((u) => u !== `/previews/${other}.mp4`);
    await useFake(page, dailyWorld());
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    await expect(card(page)).toHaveAttribute('data-drill', today.drill);
    const atRest = await stillOpacity(card(page));
    expect(Number(atRest)).toBeGreaterThan(0);
    await page.waitForTimeout(300);
    expect(dailyAsked(), 'nothing fetched before a rest').toEqual([]);
    const b = (await card(page).boundingBox())!;
    await page.mouse.move(b.x + b.width * 0.55, b.y + 10);
    const clip = card(page).getByTestId('clip');
    await expect(clip).toHaveCount(1);
    await expect(page.getByTestId('clip')).toHaveCount(2);
    expect(await clip.getAttribute('src')).toBe(`/previews/${today.drill}.mp4`);
    await expect.poll(() => clip.evaluate((v: HTMLVideoElement) => !v.paused && v.readyState >= 2)).toBe(true);
    await expect.poll(() => stillOpacity(card(page))).toBe('0');
    expect(dailyAsked()).toEqual([`/previews/${today.drill}.mp4`]);
    await away(page);
    await expect(card(page).getByTestId('clip')).toHaveCount(0);
    await expect.poll(() => stillOpacity(card(page))).toBe(atRest);
  });

  test('keyboard focus inside the daily card plays its clip, across both its links, until focus leaves it', async ({ page }) => {
    await useFake(page, dailyWorld());
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    await expect(card(page)).toHaveAttribute('data-drill', today.drill);
    await card(page).getByRole('link', { name: 'play' }).focus();
    await expect(card(page).getByTestId('clip')).toHaveCount(1);
    await page.keyboard.press('Tab');
    await expect(card(page).getByRole('link', { name: 'leaderboard', exact: true })).toBeFocused();
    await page.waitForTimeout(300);
    await expect(card(page).getByTestId('clip')).toHaveCount(1);
    await page.getByTestId('stage').focus();
    await expect(card(page).getByTestId('clip')).toHaveCount(0);
  });

  test('no daily (epoch in the future) or a failed read: no card, and the drills still show', async ({ page }) => {
    await useFake(page, { ...dailyWorld(), dailyEpoch: '2099-01-01' });
    await open(page);
    await expect(page.getByTestId('stage')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['tools']);
    await expect(card(page)).toHaveCount(0);
    await fake(page, { dailyEpoch: undefined, failing: ['daily'] });
    await page.reload();
    await expect(page.getByTestId('stage')).toBeVisible();
    await page.waitForTimeout(500);
    await expect(card(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['tools']);
  });
});

test.describe('drill section', () => {
  const BAR_ORDER = ['gridshot', 'flicks', 'precision', 'clusters', 'tracking', 'switchtrack', 'switchflick'];
  const pressed = (page: Page, d: string) => expect(page.getByTestId(`bar-drill-${d}`)).toHaveAttribute('aria-pressed', 'true');
  const seconds = (page: Page, n: number) => page.getByRole('group', { name: 'duration' }).getByRole('button', { name: String(n), exact: true });

  test('bar lists the seven drills in order with lengths', async ({ page }) => {
    await page.goto('/');
    const bar = page.getByTestId('drill-bar');
    await expect(bar.locator('[data-testid^="bar-drill-"]')).toHaveText(['gridshot', 'flicks', 'precision', 'clusters', 'tracking', 'switch track', 'switch flick']);
    expect(await bar.locator('[data-testid^="bar-drill-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice('bar-drill-'.length)))).toEqual(BAR_ORDER);
    await pressed(page, 'gridshot');
    await expect(seconds(page, 30)).toHaveAttribute('aria-pressed', 'true');
    await expect(bar.getByRole('group', { name: 'drill' })).toBeVisible();
  });

  test('choosing a drill updates the stage, line and best, and is remembered', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('bar-drill-tracking').click();
    await expect(page.getByTestId('stage')).toHaveAttribute('href', '/play/tracking');
    await expect(page.getByTestId('stage-line')).toHaveText('tracking · tracking · 30 s');
    await expect(page.getByTestId('best-tracking')).toBeVisible();
    await page.reload();
    await pressed(page, 'tracking');
  });

  test('arrows change drill from the page; space starts it', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('stage')).toBeVisible();
    // hydrated: the stage's clip mounts only on the client
    await expect(page.getByTestId('stage').getByTestId('clip')).toHaveCount(1);
    await page.keyboard.press('ArrowRight');
    await pressed(page, 'flicks');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await pressed(page, 'switchflick');
    await page.keyboard.press(' ');
    await expect(page).toHaveURL(/\/play\/switchflick$/, { timeout: 30000 });
  });

  test('space on a focused bar button or length does not start a drill', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('stage').getByTestId('clip')).toHaveCount(1);
    await page.getByTestId('bar-drill-precision').focus();
    await page.keyboard.press(' ');
    await pressed(page, 'precision');
    await expect(page).toHaveURL(/\/$/);
    await seconds(page, 60).focus();
    await page.keyboard.press('Enter');
    await expect(seconds(page, 60)).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/\/$/);
    await page.getByRole('link', { name: 'leaderboard', exact: true }).first().focus();
    await page.keyboard.press('ArrowRight');
    await pressed(page, 'precision');
  });

  test('keys are ignored while a menu is open', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('footer-theme').click();
    await expect(page.getByTestId('footer-theme')).toHaveAttribute('aria-expanded', 'true');
    await page.locator('body').evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('ArrowRight');
    await pressed(page, 'gridshot');
    await expect(page).toHaveURL(/\/$/);
  });

  test('space on the focused stage starts it', async ({ page }) => {
    await page.goto('/');
    // hydrated: the stage's clip mounts only on the client
    await expect(page.getByTestId('stage').getByTestId('clip')).toHaveCount(1);
    await page.getByTestId('stage').focus();
    await page.keyboard.press(' ');
    await expect(page).toHaveURL(/\/play\/gridshot$/, { timeout: 30000 });
  });

  test('new player: dash best and no last runs', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('stage')).toBeVisible();
    await expect(page.getByTestId('best-gridshot')).toHaveText('-');
    await expect(page.getByTestId('last-run')).toHaveCount(0);
  });

  test('stage size steady while the history arrives', async ({ page }) => {
    await page.goto('/');
    await seedHistory(page, {
      runs: [1, 2, 3].map((n) => summary({ id: randomUUID(), at: `2026-12-0${n}T10:00:00.000Z`, score: 900 + n * 100 })),
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    const stage = page.getByTestId('stage');
    await expect(stage).toBeVisible();
    const before = await stage.boundingBox();
    await expect(page.getByTestId('best-gridshot')).not.toHaveText('-');
    await expect(page.getByTestId('last-run')).toHaveCount(3);
    const after = await stage.boundingBox();
    expect(after).toEqual(before);
  });

  test('enter on the focused stage follows it', async ({ page }) => {
    await page.goto('/');
    // hydrated: the stage's clip mounts only on the client
    await expect(page.getByTestId('stage').getByTestId('clip')).toHaveCount(1);
    await page.getByTestId('stage').focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/play\/gridshot$/, { timeout: 30000 });
  });

  test('a clip the browser will not play leaves the still showing on the stage', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __refused: number }).__refused = 0;
      HTMLMediaElement.prototype.play = () => {
        (window as unknown as { __refused: number }).__refused++;
        return Promise.reject(new DOMException('not allowed', 'NotAllowedError'));
      };
    });
    await page.goto('/');
    const stage = page.getByTestId('stage');
    const atRest = await stillOpacity(stage);
    expect(Number(atRest)).toBeGreaterThan(0);
    const clip = stage.getByTestId('clip');
    await expect(clip).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __refused: number }).__refused)).toBeGreaterThan(0);
    await page.waitForTimeout(400);
    expect(await clip.evaluate((v) => getComputedStyle(v).opacity)).toBe('0');
    expect(await stillOpacity(stage)).toBe(atRest);
  });

  for (const mode of ['dark', 'light'] as const) {
    test(`the stage's still and clip wear the accent tint (${mode})`, async ({ page }) => {
      await page.addInitScript((m) => localStorage.setItem('aimver.mode', m), mode);
      await page.goto('/');
      const stage = page.getByTestId('stage');
      const want = `url("#${tintId('accent', mode === 'light')}")`;
      expect(await stage.evaluate((e) => getComputedStyle(e, '::before').filter)).toBe(want);
      await expect(stage.getByTestId('clip')).toHaveCount(1);
      expect(await stage.getByTestId('clip').evaluate((v) => getComputedStyle(v).filter)).toBe(want);
    });

    test(`a podium rank on the stage wears the podium colour (${mode})`, async ({ page }) => {
      await page.addInitScript((m) => localStorage.setItem('aimver.mode', m), mode);
      await useFake(page, asPlayer(fixtureState(FIXTURE_NOW), 'demo'));
      await open(page);
      await expect(page.getByTestId('rank-gridshot')).toBeVisible();
      let found = 0;
      for (const d of HOME_ORDER) {
        await page.getByTestId(`bar-drill-${d}`).click();
        const tag = page.locator('.stage-n .rank');
        if ((await tag.count()) === 0) continue;
        const cls = (await tag.getAttribute('class')) ?? '';
        const n = /\brk-([123])\b/.exec(cls)?.[1];
        if (n === undefined) continue;
        found++;
        // the colour the old card's tag had: a `.mode .rank.rk-N` read on a probe
        const want = await page.evaluate((k) => {
          const probe = document.createElement('div');
          probe.className = 'mode';
          probe.innerHTML = `<span class="tag rank rk-${k}">x</span>`;
          document.body.append(probe);
          const c = getComputedStyle(probe.firstElementChild!).color;
          probe.remove();
          return c;
        }, n);
        expect(await tag.evaluate((e) => getComputedStyle(e).color), `${d} rank ${n}`).toBe(want);
      }
      expect(found, 'the demo player has a podium rank on some drill').toBeGreaterThan(0);
    });
  }

  test('last runs: bars for seeded runs, newest marked', async ({ page }) => {
    await page.goto('/');
    await seedHistory(page, {
      runs: [
        summary({ id: randomUUID(), at: '2026-12-01T10:00:00.000Z', score: 900 }),
        summary({ id: randomUUID(), at: '2026-12-02T10:00:00.000Z', score: 1100 }),
        summary({ id: randomUUID(), at: '2026-12-03T10:00:00.000Z', score: 1000 }),
        summary({ id: randomUUID(), at: '2026-12-04T10:00:00.000Z', score: 500, durationMs: 15000 }),
      ],
    });
    await page.reload();
    await expect(page.getByTestId('last-run')).toHaveCount(3);
    await expect(page.getByTestId('last-run').last()).toHaveClass(/\bnew\b/);
    await expect(page.getByTestId('last-run').first()).not.toHaveClass(/\bnew\b/);
    await expect(page.getByTestId('last-runs')).toHaveAttribute('aria-hidden', 'true');
    await seconds(page, 15).click();
    await expect(page.getByTestId('last-run')).toHaveCount(0);
    await expect(page.getByTestId('last-runs')).toHaveCount(0);
  });

  test('clusters line shows its kill count whatever the length', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('bar-drill-clusters').click();
    await expect(page.getByTestId('stage-line')).toHaveText('clicking · clusters · 150 kills');
    await seconds(page, 60).click();
    await expect(page.getByTestId('stage-line')).toHaveText('clicking · clusters · 150 kills');
  });

  test('reduced motion: the stage shows the still, no video', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.getByTestId('stage')).toBeVisible();
    await expect(page.locator('[data-testid="stage"] video')).toHaveCount(0);
    expect(await page.getByTestId('stage').evaluate((e) => (e as HTMLElement).style.getPropertyValue('--still'))).toContain('url(');
  });

  test('a stored garbage drill shows gridshot', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('aimver.home.drill.v1', 'nope'));
    await page.goto('/');
    await pressed(page, 'gridshot');
  });
});

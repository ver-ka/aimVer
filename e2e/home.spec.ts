import { expect, test, type Page, type Route } from '@playwright/test';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { BOARDS } from '../src/account/boards';
import { FIXTURE_NOW, fixtureState } from '../src/account/fake/fixtures';
import { PROVIDER_USERS, counted, ranked, type FakeRun } from '../src/account/fake/state';
import { boardHref } from '../src/app/leaderboards/logic';
import { boardName } from '../src/app/leaderboards/logic';
import { fmtCm, inGameSens, roundCm, sessionRecord, type FinderEstimate } from '../src/finder';
import { BUILTIN_PRESETS } from '../src/preset';
import { CLUSTERS_CAP_MS, DRILL_IDS, clustersScore, resolveParams, type RunConfig } from '../src/sim';
import { DEFAULT_SETTINGS, PRESETS_KEY, SETTINGS_KEY, type FinderSession, type RunSummary } from '../src/store';
import { SESSION_HINT_KEY } from '../src/account/sessionHint';
import { newPreset } from '../src/app/custom/logic';
import { FUNBOX_KEY } from '../src/app/play/funbox';
import { asPlayer, signedIn, useFake } from './account';
import { PLAYERS, scriptSession } from './finder-script';
import { contrast, noSentences, playScript, withTheme } from './helpers';
import { drillName } from '../src/app/copy';
import { playlistWithLogs, seedHistory, summary } from './history-seed';
import { K, scriptFor } from './scripts';
import { BOARD_TODAY, dailyWorld, idOf, scoreAt } from './daily';
import { dailyRanked } from '../src/account/fake/daily';
import { FIXTURE_DAILY_EPOCH } from '../src/account/fake/state';
import { dailyFor, utcDate } from '../src/daily/def';
import { TWIST_NAME } from '../src/daily/twists';
import { runLabel } from '../src/app/play/result/stats';
import { formatScoreFigure } from '../src/game/setup';

// Home's "this week" strip: signed in only, from the local history at once (the network can be gone),
// read again after a pull and after a saved run; the best placements from the ranks the cards read.
// The clock is pinned to the fixture's Friday 2026-12-04 (the week from Monday 2026-11-30) except
// where a run is played.

const week = (page: Page) => page.getByTestId('week');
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
  await expect(page.getByTestId('drill-card')).toHaveCount(5);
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
  await expect(page.getByTestId('drill-card')).toHaveCount(5);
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
  expect(await slotHeight(page)).toBe(83);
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
  await page.clock.install({ time: Date.parse('2026-12-06T23:59:30.000Z') });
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
    summary({ id: randomUUID(), at: '2026-11-29T23:59:00.000Z', score: 1000 }), // last week
    summary({ id: randomUUID(), at: '2026-11-30T00:00:00.000Z', score: 900 }), // below last week's best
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
  await expect(page).toHaveURL(new RegExp(`${boardHref(mine[0].board, 'all')}$`));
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

const CARDS = '[data-testid="drill-card"], [data-testid="finder-card"], [data-testid="custom-card"]';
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
  const tools = page.locator('.tools > .tool');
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
  // the cards two by two, each the same width: finder and custom, then funbox and rooms, then convert
  const boxes = await tools.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) })));
  expect(new Set(boxes.map((b) => b.w)).size).toBe(1);
  expect(boxes[0].y).toBe(boxes[1].y);
  expect(boxes[2].y).toBe(boxes[3].y);
  expect(boxes[2].y).toBeGreaterThan(boxes[0].y);
  expect(boxes[2].x).toBe(boxes[0].x);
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
  const ids = await page.locator('.tools > .tool').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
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

test('home: drills then tools; each drill, finder and custom card with its still', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('drill-card')).toHaveCount(5);
  await expect(finderCard(page)).toBeVisible();
  await expect(customCard(page)).toBeVisible();
  // The convert card has no still: nothing set, and nothing drawn behind it.
  await expect(page.getByTestId('convert-card')).toBeVisible();
  expect(await page.getByTestId('convert-card').evaluate((e) => [getComputedStyle(e).getPropertyValue('--still').trim(), getComputedStyle(e, '::before').backgroundImage])).toEqual(['', 'none']);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['drills', 'tools']);
  // The length bar sits on the drills line.
  await expect(page.locator('.home-line').first().getByRole('group', { name: 'duration' })).toBeVisible();
  // Each card's still, its own: a statically imported WebP drawn on the card's ::before layer.
  const names = [...DRILL_IDS, 'finder', 'custom'];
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
  // The built-ins are presets /custom lists: counted from the first visit.
  await expect(page.getByTestId('custom-card-presets')).toHaveText(String(BUILTIN_PRESETS.length));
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

test('the custom card counts the presets /custom lists and the playlists, and opens /custom', async ({ page }) => {
  const mine = [newPreset('a0000000-0000-4000-8000-000000000001', '2026-12-01T10:00:00.000Z'), newPreset('a0000000-0000-4000-8000-000000000002', '2026-12-01T10:00:00.000Z')];
  await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [PRESETS_KEY, JSON.stringify(mine)] as const);
  await page.goto('/');
  await expect(page.getByTestId('custom-card-presets')).toHaveText(String(BUILTIN_PRESETS.length + mine.length));
  await expect(page.getByTestId('custom-card-playlists')).toHaveText('0');
  const pl = playlistWithLogs('pl-1', '2026-12-02T10:00:00.000Z', BUILTIN_PRESETS[0]);
  await seedHistory(page, { runs: pl.runs, logs: pl.logs, playlists: [pl.result] });
  await page.reload();
  await expect(page.getByTestId('custom-card-playlists')).toHaveText('1');
  await noSentences(page, 'custom-card');
  await customCard(page).getByRole('link', { name: 'open' }).click();
  await expect(page).toHaveURL(/\/custom$/);
  // The card's count is the list's length.
  await expect(page.getByTestId('preset-row')).toHaveCount(BUILTIN_PRESETS.length + mine.length);
});

test('at 1440 and 390 no still puts a target under its card\'s text, nor an outline along a card\'s edge', async ({ page }) => {
  // Each still file, drawn as the card draws it (cover, centred, on the padding box), read back pixel by
  // pixel: a target is red (r well over g); the arena's outline is blue (b well over r and over g; the grid is grey).
  // Clusters is left out: its still is the whole first wave, behind everything on purpose.
  await useFake(page, asPlayer(fixtureState(FIXTURE_NOW), 'demo'));
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    await expect(page.getByTestId('week-place')).toHaveCount(3);
    for (const d of ['gridshot', 'flicks', 'precision', 'tracking']) await expect(page.getByTestId(`rank-${d}`)).toBeVisible();
    // the bests read: every drill's figure, not its dash
    await expect.poll(() => page.locator('[data-testid="drill-card"] .n').allTextContents()).not.toContain('-');
    const found = await page.locator(CARDS).evaluateAll(async (cards) => {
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
        const ox = (cv.width * s - card.clientWidth) / 2;
        const oy = (cv.height * s - card.clientHeight) / 2;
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
        const outline = (r: number, g: number, bl: number) => bl > 90 && bl - r > 35 && bl - g > 15;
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
    });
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
  const first = page.getByTestId('drill-card').first();
  await expect(first.getByRole('heading', { level: 3 })).toBeVisible({ timeout: 1000 });
  await expect(first.getByRole('link', { name: 'play' })).toBeVisible({ timeout: 1000 });
  await expect.poll(() => held.length).toBeGreaterThan(0);
  // A still asked for and still held, the cards' text is on screen.
  await expect(page.getByTestId('drill-card')).toHaveCount(5);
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
      const scores = { gridshot: 3120, flicks: 4.48, precision: 1370, tracking: 81.9 };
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

test('home: sectioned Drills and Tools; each drill card is named for its drill and plays by a button link with the play icon', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['drills', 'tools']);
  const cards = page.getByTestId('drill-card');
  await expect(cards).toHaveCount(5);
  for (const [i, d] of DRILL_IDS.entries()) {
    const card = cards.nth(i);
    await expect(card.getByRole('heading', { level: 3 })).toHaveText(drillName(d));
    const play = card.getByRole('link', { name: 'play' });
    await expect(play).toHaveClass(/\bbtn\b/);
    await expect(play).not.toHaveClass(/primary/);
    await expect(play).toHaveAttribute('href', `/play/${d}`);
    await expect(play.locator('svg')).toHaveCount(1);
    await noSentences(page, card);
  }
  for (const id of ['finder-card', 'custom-card', 'convert-card']) {
    await expect(page.getByTestId(id).getByRole('link', { name: 'open' })).toHaveClass(/\bbtn\b/);
    await noSentences(page, id);
  }
});

test('home: the week strip is in lowercase', async ({ page }) => {
  await useFake(page, signedIn('player'));
  await open(page);
  await expect(week(page)).toBeVisible();
  await expect(week(page).getByRole('heading')).toHaveText('this week');
  await noSentences(page, 'week');
});

test.describe('the daily card', () => {
  const card = (page: Page) => page.getByTestId('daily-card');
  const today = dailyFor(utcDate(FIXTURE_NOW), FIXTURE_DAILY_EPOCH)!;

  test('the daily card: number, drill, twist, best, rank and streak; play opens /play/daily; board opens /daily', async ({ page }) => {
    const s = asPlayer(dailyWorld(), 'demo');
    await useFake(page, s);
    await open(page);
    // between the week strip and the drills, in its own section
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['daily', 'drills', 'tools']);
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

  test('no daily (epoch in the future) or a failed read: no card, and the drills still show', async ({ page }) => {
    await useFake(page, { ...dailyWorld(), dailyEpoch: '2099-01-01' });
    await open(page);
    await expect(page.getByTestId('drill-card')).toHaveCount(5);
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['drills', 'tools']);
    await expect(card(page)).toHaveCount(0);
    await fake(page, { dailyEpoch: undefined, failing: ['daily'] });
    await page.reload();
    await expect(page.getByTestId('drill-card')).toHaveCount(5);
    await page.waitForTimeout(500);
    await expect(card(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['drills', 'tools']);
  });
});

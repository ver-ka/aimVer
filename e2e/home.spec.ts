import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { BOARDS } from '../src/account/boards';
import { FIXTURE_NOW, fixtureState } from '../src/account/fake/fixtures';
import { PROVIDER_USERS, counted, ranked, type FakeRun } from '../src/account/fake/state';
import { boardHref } from '../src/app/leaderboards/logic';
import { boardLabel } from '../src/app/u/logic';
import { CLUSTERS_CAP_MS, clustersScore, resolveParams, type RunConfig } from '../src/sim';
import { DEFAULT_SETTINGS, SETTINGS_KEY, type RunSummary } from '../src/store';
import { SESSION_HINT_KEY } from '../src/account/sessionHint';
import { asPlayer, signedIn, useFake } from './account';
import { noSentences, playScript } from './helpers';
import { seedHistory, summary } from './history-seed';
import { K, scriptFor } from './scripts';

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
  await expect(page.getByTestId('best-gridshot')).toHaveText('–');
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
  await expect(page.getByRole('link', { name: 'sign in' })).toBeVisible();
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
  await expect(page.getByRole('link', { name: 'sign in' })).toHaveCount(0);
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
    await expect(places.nth(i)).toHaveText(`#${p.rank} ${boardLabel(p.board)}`);
    await expect(places.nth(i)).toHaveAttribute('href', boardHref(p.board, 'all'));
    const b = places.nth(i).locator('b');
    if (p.rank <= 3) await expect(b).toHaveClass(`rk-${p.rank}`);
    else await expect(b).not.toHaveClass(/rk-/);
  }
  await noSentences(page, 'week');
  await places.first().click();
  await expect(page).toHaveURL(new RegExp(`${boardHref(mine[0].board, 'all')}$`));
});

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
    await expect(page.getByRole('link', { name: 'sign in' })).toBeVisible();
    await shoot(page, 'signed-out');
  });

  test('home screens, a new player', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await open(page);
    await expect(page.getByTestId('week-runs')).toHaveText('0');
    await shoot(page, 'week-new');
  });
});

import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { topPercent, type Board } from '../src/account/boards';
import { FIXTURE_NOW, fixtureState } from '../src/account/fake/fixtures';
import { counted, ranked, type FakeState } from '../src/account/fake/state';
import { periodStart, type Period } from '../src/account/periods';
import { CLUSTERS_CAP_MS } from '../src/sim';
import { SETTINGS_KEY } from '../src/store/settings';
import { asPlayer, useFake } from './account';
import { noSentences } from './helpers';

// The leaderboards at /leaderboards, against the in-page fake and its seeded fixture. The page's
// clock (and so the fake's) is pinned to the fixture's Friday: on a Monday this week would be today.

const boards = (page: Page) => page.getByTestId('boards');
const rows = (page: Page) => page.getByTestId('lb-row');
const grid30: Board = { drill: 'gridshot', durationMs: 30000 };
const NOW = new Date(FIXTURE_NOW);

/** Opens `url` with the page's clock pinned to the fixture's; the test has stored the fake's state. */
async function open(page: Page, url: string): Promise<void> {
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.goto(url);
}

/** A board's players as the fake ranks them, at the pinned clock. */
function standings(state: FakeState, board: Board, period: Period = 'all') {
  return ranked(counted(state), board, periodStart(period, NOW));
}

function handleOf(state: FakeState, userId: string): string {
  return state.profiles.find((p) => p.id === userId)!.handle;
}

test.describe('boards', () => {
  test('the bare path is gridshot at the stored length; a deep link selects its drill, length and period', async ({ page }) => {
    await page.addInitScript(([key]) => localStorage.setItem(key, JSON.stringify({ durationMs: 60000 })), [SETTINGS_KEY] as const);
    await useFake(page, fixtureState(FIXTURE_NOW));
    await open(page, '/leaderboards');
    const current = (id: string) => page.getByTestId(id).locator('[aria-current="page"]');
    await expect(current('lb-drills')).toHaveText('gridshot');
    await expect(current('lb-lengths')).toHaveText('60 s');
    await expect(current('lb-periods')).toHaveText('all time');
    await expect(rows(page).first()).toBeVisible();

    await page.goto('/leaderboards/flicks/60?period=week');
    await expect(current('lb-drills')).toHaveText('flicks');
    await expect(current('lb-lengths')).toHaveText('60 s');
    await expect(current('lb-periods')).toHaveText('this week');
    await expect(rows(page).first()).toBeVisible();
  });

  test('pages of 100 ranked rows; prev and next; the periods hold different players', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const all = standings(state, grid30);
    expect(all.length).toBeGreaterThan(100);
    await useFake(page, state);
    await open(page, '/leaderboards/gridshot/30');

    await expect(rows(page)).toHaveCount(100);
    const ranks = await rows(page).getByTestId('lb-rank').allInnerTexts();
    expect(ranks).toEqual(Array.from({ length: 100 }, (_, i) => String(i + 1)));
    const scores = (await rows(page).getByTestId('lb-score').allInnerTexts()).map(Number);
    for (let i = 1; i < scores.length; i++) expect(scores[i]).toBeLessThanOrEqual(scores[i - 1]);
    expect(scores).toEqual(all.slice(0, 100).map((r) => r.score));
    await expect(page.getByTestId('lb-page')).toHaveText('1 / 2');
    await expect(page.getByTestId('lb-pager').getByRole('link', { name: 'prev' })).toHaveCount(0);

    await page.getByTestId('lb-pager').getByRole('link', { name: 'next' }).click();
    await expect(page).toHaveURL(/\/leaderboards\/gridshot\/30\?page=2$/);
    await expect(rows(page)).toHaveCount(all.length - 100);
    await expect(rows(page).first().getByTestId('lb-rank')).toHaveText('101');
    await expect(page.getByTestId('lb-page')).toHaveText('2 / 2');
    await expect(page.getByTestId('lb-pager').getByRole('link', { name: 'next' })).toHaveCount(0);
    await page.getByTestId('lb-pager').getByRole('link', { name: 'prev' }).click();
    await expect(page).toHaveURL(/\/leaderboards\/gridshot\/30$/);
    await expect(rows(page)).toHaveCount(100);

    // The period links, from the keyboard: each period's players, all different counts.
    const week = standings(state, grid30, 'week').length;
    const today = standings(state, grid30, 'today').length;
    expect(new Set([100, week, today]).size).toBe(3);
    expect(today).toBeGreaterThan(0);
    await page.getByTestId('lb-periods').getByRole('link', { name: 'this week' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\?period=week$/);
    await expect(rows(page)).toHaveCount(week);
    await expect(page.getByTestId('lb-page')).toHaveText('1 / 1');
    await page.getByTestId('lb-periods').getByRole('link', { name: 'today' }).click();
    await expect(page).toHaveURL(/\?period=today$/);
    await expect(rows(page)).toHaveCount(today);
    await page.getByTestId('lb-periods').getByRole('link', { name: 'all time' }).click();
    await expect(page).toHaveURL(/\/leaderboards\/gridshot\/30$/);
    await expect(rows(page)).toHaveCount(100);
  });

  test('podium colours, profile links, and a score links its run only with a log', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const all = standings(state, grid30).slice(0, 100);
    expect(all.some((r) => r.hasLog)).toBe(true);
    expect(all.some((r) => !r.hasLog)).toBe(true);
    await useFake(page, state);
    await open(page, '/leaderboards/gridshot/30');
    await expect(rows(page)).toHaveCount(100);

    for (const [i, cls] of ['lb-r1', 'lb-r2', 'lb-r3'].entries()) await expect(rows(page).nth(i)).toHaveClass(new RegExp(`\\b${cls}\\b`));
    await expect(rows(page).nth(3)).not.toHaveClass(/\blb-r\d\b/);

    const first = rows(page).first();
    const handle = handleOf(state, all[0].userId);
    await expect(first.getByRole('link', { name: handle })).toHaveAttribute('href', `/u/${handle}`);

    const hrefs = await rows(page)
      .getByTestId('lb-score')
      .evaluateAll((els) => els.map((e) => e.querySelector('a')?.getAttribute('href') ?? null));
    expect(hrefs).toEqual(all.map((r) => (r.hasLog ? `/run/${r.userId}/${r.runId}` : null)));
  });

  test('the own row: pinned under the table off its page, with its rank and top n%', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const all = standings(state, grid30);
    const own = all[104];
    expect(own.rank).toBe(105);
    await useFake(page, asPlayer(state, handleOf(state, own.userId)));
    await open(page, '/leaderboards/gridshot/30');

    const pin = page.getByTestId('lb-pinned');
    await expect(pin).toBeVisible();
    await expect(pin.getByTestId('lb-rank')).toHaveText('#105');
    await expect(pin).toContainText(`top ${topPercent(105, all.length)}%`);
    await expect(pin.getByRole('link', { name: handleOf(state, own.userId) })).toBeVisible();

    await page.getByTestId('lb-pager').getByRole('link', { name: 'next' }).click();
    await expect(rows(page).first().getByTestId('lb-rank')).toHaveText('101');
    await expect(pin).toHaveCount(0);
    // On its page the own row is marked in place.
    await expect(page.locator('[data-testid="lb-row"].lb-me')).toHaveCount(1);
    await expect(page.locator('[data-testid="lb-row"].lb-me').getByTestId('lb-rank')).toHaveText('105');
  });

  test('a top-10 player has no pinned row on page 1', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const top = standings(state, grid30).slice(0, 10);
    const demo = state.profiles.find((p) => p.handle === 'demo')!;
    expect(top.some((r) => r.userId === demo.id)).toBe(true);
    await useFake(page, asPlayer(state, 'demo'));
    await open(page, '/leaderboards/gridshot/30');
    await expect(page.locator('[data-testid="lb-row"].lb-me')).toHaveCount(1);
    await expect(page.getByTestId('lb-pinned')).toHaveCount(0);
  });

  test('an empty board, a bad path, and clusters', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const clusters: Board = { drill: 'clusters', durationMs: CLUSTERS_CAP_MS };
    expect(standings(state, clusters, 'today')).toHaveLength(0);
    await useFake(page, state);
    await open(page, '/leaderboards/clusters/150?period=today');
    await expect(page.getByTestId('lb-empty')).toContainText('-');
    await expect(rows(page)).toHaveCount(0);
    await expect(page.getByTestId('lb-lengths')).toHaveText('150 kills');
    await expect(page.getByTestId('lb-page')).toHaveCount(0);

    await page.goto('/leaderboards/clusters/150');
    await expect(rows(page).first()).toBeVisible();
    await expect(page.getByTestId('lb-lengths')).toHaveText('150 kills');
    // From clusters, a timed drill opens at the stored length.
    await expect(page.getByTestId('lb-drills').getByRole('link', { name: 'gridshot' })).toHaveAttribute('href', '/leaderboards/gridshot/30');

    for (const bad of ['/leaderboards/gridshot/45', '/leaderboards/aim/30', '/leaderboards/clusters/120', '/leaderboards/gridshot/30/x']) {
      await page.goto(bad);
      await expect(boards(page).getByRole('heading', { level: 1 })).toHaveText('not found');
      await expect(boards(page).getByRole('link', { name: 'boards' })).toHaveAttribute('href', '/leaderboards');
    }
    // The profile's not-found links here, and it resolves.
    await page.goto('/u/nobody');
    await page.getByTestId('profile').getByRole('link', { name: 'boards' }).click();
    await expect(page).toHaveURL(/\/leaderboards$/);
    await expect(rows(page).first()).toBeVisible();
  });

  test('offline shows its label and retry; a failed read fails in its own place', async ({ page }) => {
    await useFake(page, { ...fixtureState(FIXTURE_NOW), offline: true });
    await open(page, '/leaderboards/gridshot/30');
    const failed = page.getByTestId('lb-failed');
    await expect(failed).toHaveText('offlineretry');
    // The switches stay: only the table's place fails.
    await expect(page.getByTestId('lb-drills')).toBeVisible();
    await page.evaluate(() => window.__aimverFake!.set({ offline: false }));
    await failed.getByRole('button', { name: 'retry' }).click();
    await expect(rows(page)).toHaveCount(100);
    await expect(failed).toHaveCount(0);

    await page.evaluate(() => window.__aimverFake!.set({ failing: ['board'] }));
    await page.getByTestId('lb-periods').getByRole('link', { name: 'this week' }).click();
    await expect(failed).toHaveText('failedretry');
    await page.evaluate(() => window.__aimverFake!.set({ failing: [] }));
    await failed.getByRole('button', { name: 'retry' }).click();
    await expect(rows(page).first()).toBeVisible();
  });

  test('the own row read fails alone', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const own = standings(state, grid30)[104];
    await useFake(page, { ...asPlayer(state, handleOf(state, own.userId)), failing: ['boardRank'] });
    await open(page, '/leaderboards/gridshot/30');
    await expect(rows(page)).toHaveCount(100);
    const failed = page.getByTestId('lb-own-failed');
    await expect(failed).toHaveText('failedretry');
    await page.evaluate(() => window.__aimverFake!.set({ failing: [] }));
    await failed.getByRole('button', { name: 'retry' }).click();
    await expect(page.getByTestId('lb-pinned').getByTestId('lb-rank')).toHaveText('#105');
  });

  test('labels only, and no sideways scroll on a phone', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const own = standings(state, grid30)[104];
    await useFake(page, asPlayer(state, handleOf(state, own.userId)));
    await open(page, '/leaderboards/gridshot/30');
    await expect(page.getByTestId('lb-pinned')).toBeVisible();
    await noSentences(page, 'boards');
    await page.goto('/leaderboards/flicks/60?period=today');
    await expect(page.getByTestId('lb-table')).toBeVisible();
    await noSentences(page, 'boards');
    await page.setViewportSize({ width: 390, height: 844 });
    for (const url of ['/leaderboards/gridshot/30', '/leaderboards/tracking/15?period=week', '/leaderboards/clusters/150?period=today']) {
      await page.goto(url);
      await expect(page.getByTestId('lb-drills')).toBeVisible();
      await expect(page.locator('[data-testid="lb-row"], [data-testid="lb-empty"]').first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    }
  });
});

// Screenshots of the boards for review, not assertions: skipped unless SCREENS names the directory
// to write them to.
test.describe('screens', () => {
  const DIR = process.env.SCREENS;
  test.skip(!DIR, 'set SCREENS to a directory to write board screenshots');
  test.use({ reducedMotion: 'reduce' });

  async function shoot(page: Page, name: string): Promise<void> {
    for (const [w, h] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(DIR!, `boards-${name}-${w}.png`) });
      await page.screenshot({ path: path.join(DIR!, `boards-${name}-${w}-full.png`), fullPage: true });
    }
  }

  test('board screens', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const own = standings(state, grid30)[104];
    await useFake(page, asPlayer(state, handleOf(state, own.userId)));
    await open(page, '/leaderboards/gridshot/30');
    await expect(page.getByTestId('lb-pinned')).toBeVisible();
    await shoot(page, 'all-pinned');
    await page.goto('/leaderboards/gridshot/30?period=week');
    await expect(rows(page).first()).toBeVisible();
    await shoot(page, 'week');
    await page.goto('/leaderboards/gridshot/30?period=today');
    await expect(rows(page).first()).toBeVisible();
    await shoot(page, 'today');
    await page.goto('/leaderboards/tracking/60');
    await expect(rows(page).first()).toBeVisible();
    await shoot(page, 'tracking');
    await page.goto('/leaderboards/gridshot/30?page=2');
    await expect(rows(page).first()).toBeVisible();
    await shoot(page, 'page-2');
    await page.goto('/leaderboards/clusters/150?period=today');
    await expect(page.getByTestId('lb-empty')).toBeVisible();
    await shoot(page, 'empty');
    await page.goto('/leaderboards/gridshot/45');
    await expect(boards(page).getByRole('heading', { level: 1 })).toHaveText('not found');
    await shoot(page, 'not-found');
    await page.evaluate(() => window.__aimverFake!.set({ failing: ['boardRank'] }));
    await page.goto('/leaderboards/gridshot/30');
    await expect(page.getByTestId('lb-own-failed')).toBeVisible();
    await shoot(page, 'own-failed');
    await page.evaluate(() => window.__aimverFake!.set({ failing: [], offline: true }));
    await page.goto('/leaderboards/gridshot/30');
    await expect(page.getByTestId('lb-failed')).toBeVisible();
    await shoot(page, 'offline');
  });
});

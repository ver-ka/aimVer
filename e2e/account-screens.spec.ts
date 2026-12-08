import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { FIXTURE_NOW, fixtureState } from '../src/account/fake/fixtures';
import { counted, ranked, type FakeState } from '../src/account/fake/state';
import { periodStart } from '../src/account/periods';
import { DEFAULT_DISPLAY, DEFAULT_SETTINGS, MAP_THEMES, SETTINGS_KEY } from '../src/store';
import { asPlayer, signedIn, useFake, withLoggedRun } from './account';

// Screenshots of the account pages for design review, not assertions: skipped unless SCREENS names
// the directory to write them to. Each state at 1440 x 900 and 390 x 844, the whole page, with the
// page's clock pinned to the fixture's. One test checks that no map theme reaches these pages.

const DIR = process.env.SCREENS;
test.skip(!DIR, 'set SCREENS to a directory to write account screenshots');
test.use({ reducedMotion: 'reduce' });

const NOW = new Date(FIXTURE_NOW);

/** The fixture at its own clock. */
const base = (): FakeState => fixtureState(FIXTURE_NOW);

/** Opens `url` with the page's clock pinned to the fixture's. */
async function open(page: Page, url: string): Promise<void> {
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.goto(url);
}

/** The page at both sizes, whole; at 390 nothing may scroll sideways. */
async function shoot(page: Page, name: string): Promise<void> {
  for (const [w, h] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(DIR!, `${name}-${w}.png`), fullPage: true });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over, `${name} at ${w} scrolls sideways`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

function handleOf(state: FakeState, userId: string): string {
  return state.profiles.find((p) => p.id === userId)!.handle;
}

test('sign in and the handle claim', async ({ page }) => {
  await useFake(page, base());
  await open(page, '/account');
  const account = page.getByTestId('account');
  await expect(account.getByRole('button', { name: 'sign in with Discord', exact: true })).toBeVisible();
  await shoot(page, 'sign-in');
  await account.getByRole('button', { name: 'sign in with Discord', exact: true }).click();
  const input = account.getByRole('textbox', { name: 'handle', exact: true });
  await expect(input).toBeVisible();
  await shoot(page, 'claim');
  await input.fill('demo');
  await account.getByRole('button', { name: 'claim', exact: true }).click();
  await expect(page.getByTestId('claim-error')).toHaveText('taken');
  await shoot(page, 'claim-taken');
});

test('the account page', async ({ page }) => {
  await useFake(
    page,
    signedIn('player', {
      bio: 'flicks, tracking and the odd 1v5',
      country: 'se',
      socials: { x: 'player_aim', twitch: 'player', kovaaks: '76561198000000000', website: 'https://demo.gg/' },
      handleChangedAt: new Date(FIXTURE_NOW - 10 * 86_400_000).toISOString(),
    }),
  );
  await open(page, '/account');
  await expect(page.getByTestId('handle-until')).toBeVisible();
  await shoot(page, 'account');
  await page.getByTestId('account').getByRole('textbox', { name: 'website', exact: true }).fill('http://a.b');
  await page.getByTestId('account').getByRole('button', { name: 'save', exact: true }).click();
  await expect(page.getByTestId('website-error')).toBeVisible();
  await shoot(page, 'account-invalid');
  await page.evaluate(() => window.__aimverFake!.set({ offline: true }));
  await page.reload();
  await expect(page.getByTestId('account').getByRole('button', { name: 'retry', exact: true })).toBeVisible();
  await shoot(page, 'account-offline');
});

test('profiles', async ({ page }) => {
  const state = base();
  const held = state.runs.find((r) => r.held)!;
  const owner = handleOf(state, held.userId);
  // Another player, from the middle of the boards, with a setup card.
  const other = state.profiles[40].handle;
  state.profiles[40] = { ...state.profiles[40], setup: { mouse: 'superlight 2', dpi: 800, cm360: 41.6, gameId: 'cs2' }, finder: { state: 'found', cm360: 40.9 } };
  await useFake(page, asPlayer(state, owner));
  await open(page, `/u/${owner}`);
  await expect(page.getByTestId('profile-head')).toBeVisible();
  await shoot(page, 'profile-own');
  await page.evaluate(() => window.__aimverFake!.set({ session: null }));
  for (const [handle, name] of [
    [other, 'profile-other'],
    ['demo', 'profile-demo'],
    ['empty', 'profile-empty'],
  ] as const) {
    await open(page, `/u/${handle}`);
    await expect(page.getByTestId('profile-head')).toBeVisible();
    await page.waitForTimeout(300);
    await shoot(page, name);
  }
  await open(page, '/u/nobody');
  await expect(page.getByTestId('profile').getByRole('heading')).toHaveText('not found');
  await shoot(page, 'profile-not-found');
  await page.evaluate(() => window.__aimverFake!.set({ failing: ['bests', 'recent', 'activity'] }));
  await open(page, '/u/demo');
  await expect(page.getByTestId('bests-failed')).toBeVisible();
  await shoot(page, 'profile-sections-failed');
  await page.evaluate(() => window.__aimverFake!.set({ failing: [], offline: true }));
  await open(page, '/u/demo');
  await expect(page.getByTestId('profile').getByRole('button', { name: 'retry', exact: true })).toBeVisible();
  await shoot(page, 'profile-offline');
  await page.evaluate(() => window.__aimverFake!.set({ offline: false, delayMs: 60_000 }));
  await open(page, '/u/demo');
  await page.waitForTimeout(500);
  await shoot(page, 'profile-loading');
});

test('boards', async ({ page }) => {
  const state = base();
  const all = ranked(counted(state), { drill: 'gridshot', durationMs: 30000 }, periodStart('all', NOW));
  const own = all[104];
  await useFake(page, asPlayer(state, handleOf(state, own.userId)));
  const rows = page.getByTestId('lb-row');
  await open(page, '/leaderboards/gridshot/30');
  await expect(page.getByTestId('lb-pinned')).toBeVisible();
  await shoot(page, 'boards-all-pinned');
  // The fold, where the own row is pinned while the rows scroll; a switch focused by keyboard.
  await page.keyboard.press('Tab');
  await page.getByTestId('lb-drills').getByRole('link', { name: 'flicks' }).focus();
  for (const [w, h] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(DIR!, `boards-fold-${w}.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const period of ['week', 'today'] as const) {
    await open(page, `/leaderboards/gridshot/30?period=${period}`);
    await expect(rows.first()).toBeVisible();
    await shoot(page, `boards-${period}`);
  }
  await open(page, '/leaderboards/flicks/60');
  await expect(rows.first()).toBeVisible();
  await shoot(page, 'boards-flicks');
  await open(page, '/leaderboards/clusters/150?period=today');
  await expect(page.getByTestId('lb-empty')).toBeVisible();
  await shoot(page, 'boards-empty');
  await page.evaluate(() => window.__aimverFake!.set({ offline: true }));
  await open(page, '/leaderboards/gridshot/30');
  await expect(page.getByTestId('lb-failed')).toBeVisible();
  await shoot(page, 'boards-offline');
  await page.evaluate(() => window.__aimverFake!.set({ offline: false, delayMs: 60_000 }));
  await open(page, '/leaderboards/gridshot/30');
  await page.waitForTimeout(500);
  await shoot(page, 'boards-loading');
});

test('a run view', async ({ page }) => {
  const b = base();
  const demo = b.profiles.find((p) => p.handle === 'demo')!;
  const { state, run } = withLoggedRun(b, demo.id, new Date(FIXTURE_NOW - 3_600_000).toISOString());
  await useFake(page, state);
  await open(page, `/run/${demo.id}/${run.summary.id}`);
  await expect(page.getByTestId('result-graph')).toBeVisible();
  await shoot(page, 'run');
});

test('home', async ({ page }) => {
  await useFake(page, asPlayer(base(), 'demo'));
  await open(page, '/');
  await expect(page.getByTestId('rank-clusters')).toBeVisible();
  await shoot(page, 'home-ranks');
  await page.evaluate(() => window.__aimverFake!.set({ session: null }));
  await open(page, '/');
  await expect(page.locator('nav').getByRole('link', { name: 'sign in', exact: true })).toBeVisible();
  await shoot(page, 'home-signed-out');
});

test('an address no page answers', async ({ page }) => {
  await useFake(page, base());
  await open(page, '/no-such-page');
  await expect(page.getByTestId('not-found')).toBeVisible();
  await shoot(page, 'not-found');
});

test('the share card', async ({ request }) => {
  const res = await request.get('/u/demo/opengraph-image');
  expect(res.status()).toBe(200);
  fs.writeFileSync(path.join(DIR!, 'og-demo.png'), await res.body());
});

test('no map theme reaches the profile or the boards', async ({ page }) => {
  await useFake(page, base());
  for (const theme of MAP_THEMES) {
    const value = JSON.stringify({ ...DEFAULT_SETTINGS, display: { ...DEFAULT_DISPLAY, map: { ...DEFAULT_DISPLAY.map, theme } } });
    for (const url of ['/u/demo', '/leaderboards/gridshot/30']) {
      await open(page, url);
      await page.evaluate(([key, v]) => localStorage.setItem(key, v), [SETTINGS_KEY, value] as const);
      await page.reload();
      await expect(page.getByTestId(url.startsWith('/u') ? 'profile-head' : 'lb-table')).toBeVisible();
      expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), `${theme} on ${url}`).toBe('rgb(40, 44, 52)');
    }
  }
});

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { BOARDS } from '../src/account/boards';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { FIXTURE_NOW, fixtureState } from '../src/account/fake/fixtures';
import { PROVIDER_USERS, counted, ranked, type FakeRun } from '../src/account/fake/state';
import { boardHref } from '../src/app/leaderboards/logic';
import { boardName } from '../src/app/leaderboards/logic';
import { ROUTINES } from '../src/preset';
import { suggestedRoutine } from '../src/app/routines/logic';
import { CLUSTERS_CAP_MS, DRILL_IDS, clustersScore, resolveParams, type RunConfig } from '../src/sim';
import { SKILLS } from '../src/app/home/skills';
import { DEFAULT_SETTINGS, SETTINGS_KEY, type RunSummary } from '../src/store';
import { SESSION_HINT_KEY } from '../src/account/sessionHint';
import { asPlayer, signedIn, useFake } from './account';
import { ACCENT_TOKEN, TOOL_TOKEN, THEMES, contrast, declaredToken, noSentences, playScript, withTheme } from './helpers';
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
import { formatScoreFigure } from '../src/game/setup';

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

test('the stills do not hold up first paint', async ({ page }) => {
  // No still is preloaded by the page's HTML.
  const html = await (await page.request.get('/')).text();
  expect(html).toContain('/_next/static/media/gridshot.');
  expect(html).not.toMatch(/<link[^>]*\.webp/);
  // Every still request is held until the end: the stage's text paints without them.
  const held: Route[] = [];
  await page.route('**/*.webp', (route) => {
    held.push(route);
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('home-play')).toBeVisible({ timeout: 1000 });
  await expect.poll(() => held.length).toBeGreaterThan(0);
  // A still asked for and still held, the stage's text is on screen.
  await expect(page.getByTestId('stage')).toBeVisible();
  await expect(page.getByTestId('stage-line')).toBeVisible();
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

  // The home page in both modes, signed out: nothing played, then bests.
  for (const mode of ['dark', 'light'] as const) {
    test(`home (${mode})`, async ({ page }) => {
      if (mode === 'light') await page.addInitScript(() => localStorage.setItem('aimver.mode', 'light'));
      await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, gameId: 'valorant' })] as const);
      await open(page);
      await expect(page.getByTestId('best-gridshot')).toHaveText('-');
      // The dev server's indicator is not the page: kept off it. Every still decodes before the shot.
      await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
      await page.waitForLoadState('load');
      await shoot(page, `home-empty-${mode}`);
      const scores = { gridshot: 3120, flicks: 4.48, precision: 1370, tracking: 81.9, switchtrack: 24, switchflick: 31 };
      const runs = DRILL_IDS.map((drill, i) =>
        drill === 'clusters'
          ? summary({ id: randomUUID(), at: `2026-12-0${i + 1}T10:00:00.000Z`, drill, durationMs: CLUSTERS_CAP_MS, endedAtMs: 45_000, score: clustersScore(90, 10, 45_000) })
          : summary({ id: randomUUID(), at: `2026-12-0${i + 1}T10:00:00.000Z`, drill, score: scores[drill] }),
      );
      await seedHistory(page, { runs });
      await page.reload();
      await expect(page.getByTestId('best-gridshot')).not.toHaveText('-');
      await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
      await page.waitForLoadState('load');
      await shoot(page, `home-bests-${mode}`);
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
  // under the stage and the daily line
  const order = await page.locator('[data-testid="daily-line"], [data-testid="routines-line"], [data-testid="stage"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(order).toEqual(['stage', 'daily-line', 'routines-line']);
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
  test(`${t.theme}: the stage and the logo in the theme's accent, and the art tinted to match`, async ({ page }) => {
    await withTheme(page, t);
    await useFake(page, asPlayer(fixtureState(FIXTURE_NOW), 'demo'));
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    const accent = declaredToken(t.theme, ACCENT_TOKEN[t.theme]);
    const tool = declaredToken(t.theme, TOOL_TOKEN[t.theme]);
    const light = t.mode === 'light';
    await expect(page.getByTestId('stage')).toBeVisible();
    await expect(page.locator('.nav .logo')).toHaveCSS('color', rgbOfHex(accent));
    await expect(page.locator('.nav .logo-v')).toHaveCSS('color', rgbOfHex(accent));
    // the art: the stage's through the accent's filter, the mode's
    expect(await page.getByTestId('stage').evaluate((e) => getComputedStyle(e, '::before').filter)).toBe(`url("#${tintId('accent', light)}")`);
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

const stillOpacity = (card: Locator) => card.evaluate((e) => getComputedStyle(e, '::before').opacity);

// The bottom area: quiet lines under the drill section, no boxes: the daily, the routines, the week.
test.describe('bottom area', () => {
  const line = (page: Page) => page.getByTestId('daily-line');
  const today = dailyFor(easternDay(FIXTURE_NOW), FIXTURE_DAILY_EPOCH)!;

  test('home has no cards', async ({ page }) => {
    await useFake(page, dailyWorld());
    await open(page);
    await expect(page.getByTestId('stage')).toBeVisible();
    await expect(line(page)).toBeVisible();
    for (const id of ['drill-card', 'daily-card', 'finder-card', 'custom-card', 'funbox-card', 'rooms-card', 'convert-card']) await expect(page.getByTestId(id), id).toHaveCount(0);
    await expect(page.locator('.tools')).toHaveCount(0);
    for (const name of ['clicking', 'tracking', 'switching', 'tools', 'daily']) await expect(page.getByRole('heading', { level: 2, name, exact: true }), name).toHaveCount(0);
  });

  test('daily line: title, tags, prompt, play and leaderboard', async ({ page }) => {
    await useFake(page, dailyWorld());
    await open(page);
    await expect(page.getByTestId('daily-card-title')).toHaveText(`daily #${BOARD_TODAY}`);
    await expect(page.getByTestId('daily-card-tags')).toHaveText([drillName(today.drill), runLabel(today.drill, today.durationMs), TWIST_NAME[today.twist]].join(' · '));
    await expect(page.getByTestId('daily-card-prompt')).toBeVisible();
    await expect(line(page).getByRole('link', { name: 'play' })).toHaveAttribute('href', '/play/daily');
    await expect(line(page).getByRole('link', { name: 'leaderboard', exact: true })).toHaveAttribute('href', '/daily');
    // quiet: no box, no still, no clip
    await expect(line(page).getByTestId('clip')).toHaveCount(0);
    expect(await line(page).evaluate((e) => [getComputedStyle(e).borderTopWidth, getComputedStyle(e).backgroundImage])).toEqual(['0px', 'none']);
    await noSentences(page, 'daily-line');
    await line(page).getByRole('link', { name: 'play' }).click();
    await expect(page).toHaveURL('/play/daily');
  });

  test('daily line signed in: best, rank, streak', async ({ page }) => {
    const s = asPlayer(dailyWorld(), 'demo');
    await useFake(page, s);
    await open(page);
    await expect(page.getByTestId('daily-card-title')).toHaveText(`daily #${BOARD_TODAY}`);
    const board = dailyRanked(s, BOARD_TODAY);
    const mine = board.findIndex((r) => r.userId === idOf(s, 'demo'));
    await expect(page.getByTestId('daily-card-best')).toHaveText(formatScoreFigure(today.drill, board[mine].score));
    await expect(line(page)).toContainText('your best');
    await expect(page.getByTestId('daily-card-rank')).toHaveText(`#${mine + 1} of ${board.length}`);
    await expect(line(page).locator('.sr-only')).toHaveText(`rank ${mine + 1} of ${board.length}`);
    await expect(page.getByTestId('daily-card-streak')).toHaveText('streak 4');
    await expect(page.getByTestId('daily-card-prompt')).toHaveCount(0);
    await noSentences(page, 'daily-line');
    await line(page).getByRole('link', { name: 'leaderboard', exact: true }).click();
    await expect(page).toHaveURL('/daily');
    await expect(page.getByTestId('daily').getByRole('heading', { level: 1 })).toHaveText(`daily #${BOARD_TODAY}`);
  });

  test('daily line signed out: the prompt, and the device best', async ({ page }) => {
    await useFake(page, dailyWorld());
    await open(page);
    await seedHistory(page, { runs: [summary({ id: 'd1', at: new Date(FIXTURE_NOW).toISOString(), drill: today.drill, durationMs: today.durationMs, score: scoreAt(today.drill, 0.4), daily: BOARD_TODAY, twist: today.twist })] });
    await page.reload();
    await expect(page.getByTestId('daily-card-prompt')).toHaveText('sign in for the leaderboard and streak');
    await expect(page.getByTestId('daily-card-prompt')).toHaveAttribute('href', '/account');
    await expect(page.getByTestId('daily-card-best')).toHaveText(formatScoreFigure(today.drill, scoreAt(today.drill, 0.4)));
    await expect(page.getByTestId('daily-card-rank')).toHaveCount(0);
    await expect(page.getByTestId('daily-card-streak')).toHaveCount(0);
    await noSentences(page, 'daily-line');
  });

  test('daily line hidden when the daily read fails (or there is no daily)', async ({ page }) => {
    await useFake(page, { ...dailyWorld(), dailyEpoch: '2099-01-01' });
    await open(page);
    await expect(page.getByTestId('stage')).toBeVisible();
    await expect(line(page)).toHaveCount(0);
    await fake(page, { dailyEpoch: undefined, failing: ['daily'] });
    await page.reload();
    await expect(page.getByTestId('stage')).toBeVisible();
    await page.waitForTimeout(500);
    await expect(line(page)).toHaveCount(0);
    await expect(page.getByTestId('home-bottom')).toBeVisible();
  });

  test('bottom order: daily, routines, week', async ({ page }) => {
    await useFake(page, asPlayer(dailyWorld(), 'demo'));
    await open(page);
    await expect(page.getByTestId('week')).toBeVisible();
    await expect(page.getByTestId('routines-line')).toBeVisible();
    await expect(line(page)).toBeVisible();
    const order = await page.getByTestId('home-bottom').evaluate((el) => [...el.children].map((c) => c.getAttribute('data-testid') ?? c.querySelector('[data-testid]')?.getAttribute('data-testid')));
    expect(order).toEqual(['daily-line', 'routines-line', 'week']);
    // under the drill section
    const stage = (await page.getByTestId('stage').boundingBox())!;
    const bottom = (await page.getByTestId('home-bottom').boundingBox())!;
    expect(bottom.y).toBeGreaterThanOrEqual(stage.y + stage.height);
  });

  test('daily line at 390 and 1440 stays inside the view', async ({ page }) => {
    await useFake(page, asPlayer(dailyWorld(), 'demo'));
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      await expect(page.getByTestId('daily-card-streak')).toBeVisible();
      const b = (await line(page).boundingBox())!;
      expect(b.x, `${width}`).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width, `${width}`).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${width}: sideways scroll`).toBeLessThanOrEqual(0);
      for (const a of await line(page).getByRole('link').all()) {
        const lb = (await a.boundingBox())!;
        expect(lb.x + lb.width, `${width}`).toBeLessThanOrEqual(width);
      }
    }
  });

  for (const t of THEMES) {
    test(`${t.theme}: the daily line's text clears 4.5:1 on the page`, async ({ page }) => {
      await withTheme(page, t);
      await useFake(page, asPlayer(dailyWorld(), 'demo'));
      await open(page);
      await expect(page.getByTestId('daily-card-streak')).toBeVisible();
      await page.mouse.move(5, 5);
      const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      const inks = await line(page).evaluate((root) => {
        const out: [string, string][] = [];
        const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) {
          const el = n.parentElement!;
          if (n.textContent!.trim() === '' || el.closest('.sr-only') !== null || el.closest('.btn') !== null) continue;
          out.push([n.textContent!.trim(), getComputedStyle(el).color]);
        }
        return out;
      });
      expect(inks.length).toBeGreaterThan(3);
      for (const [text, c] of inks) expect(contrast(c, bg), text).toBeGreaterThanOrEqual(4.5);
    });
  }
});

test('home: the week strip is in lowercase', async ({ page }) => {
  await useFake(page, signedIn('player'));
  await open(page);
  await expect(week(page)).toBeVisible();
  await expect(week(page).getByRole('heading')).toHaveText('this week');
  await noSentences(page, 'week');
});

test.describe('drill section', () => {
  const BAR_ORDER = ['gridshot', 'flicks', 'precision', 'clusters', 'tracking', 'switchtrack', 'switchflick'];
  const pressed = (page: Page, d: string) => expect(page.getByTestId(`bar-drill-${d}`)).toHaveAttribute('aria-pressed', 'true');
  const seconds = (page: Page, n: number) => page.getByRole('group', { name: 'duration' }).getByRole('button', { name: String(n), exact: true });
  /** Waits for hydration: the arrow keys only act once the page's listener is on (the clip is not mounted under reduced motion). */
  const hydrated = async (page: Page) => {
    await page.waitForFunction(() => Object.keys(document.querySelector('[data-testid="bar-drill-flicks"]')!).some((k) => k.startsWith('__reactProps$')));
    // the listener goes on just after hydration: press again until the drill steps (and only while it has not)
    await expect
      .poll(async () => {
        const on = await page.locator('[data-testid^="bar-drill-"][aria-pressed="true"]').getAttribute('data-testid');
        if (on === 'bar-drill-gridshot') await page.keyboard.press('ArrowRight');
        return on;
      }, { intervals: [100, 250, 500] })
      .toBe('bar-drill-flicks');
    await page.keyboard.press('ArrowLeft');
    await pressed(page, 'gridshot');
  };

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

  test('keys are ignored while the tools menu is open', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('stage').getByTestId('clip')).toHaveCount(1);
    await page.getByTestId('tools-menu-button').click();
    await expect(page.getByTestId('tools-menu-button')).toHaveAttribute('aria-expanded', 'true');
    await page.locator('body').evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('ArrowRight');
    await pressed(page, 'gridshot');
    await page.keyboard.press(' ');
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
    await hydrated(page);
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
    await hydrated(page);
    await expect(page.locator('[data-testid="stage"] video')).toHaveCount(0);
    expect(await page.getByTestId('stage').evaluate((e) => (e as HTMLElement).style.getPropertyValue('--still'))).toContain('url(');
  });

  test('a stored garbage drill shows gridshot', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('aimver.home.drill.v1', 'nope'));
    await page.goto('/');
    await hydrated(page);
    await pressed(page, 'gridshot');
  });

  /** Three gridshot runs seeded, the page reloaded to its first paint; flicks has none. */
  const withRuns = async (page: Page) => {
    await page.goto('/');
    await seedHistory(page, {
      runs: [1, 2, 3].map((n) => summary({ id: randomUUID(), at: `2026-12-0${n}T10:00:00.000Z`, score: 900 + n * 100 })),
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
  };
  const playTop = async (page: Page) => (await page.getByTestId('home-play').boundingBox())!.y;

  test('the play button stays put when the history arrives', async ({ page }) => {
    await withRuns(page);
    await expect(page.getByTestId('home-play')).toBeVisible();
    const before = await playTop(page);
    await expect(page.getByTestId('last-run')).toHaveCount(3);
    expect(await playTop(page)).toBe(before);
  });

  test('the play button stays put switching between a drill with runs and one without', async ({ page }) => {
    await withRuns(page);
    await expect(page.getByTestId('last-run')).toHaveCount(3);
    const withBars = await playTop(page);
    await page.getByTestId('bar-drill-flicks').click();
    await expect(page.getByTestId('last-run')).toHaveCount(0);
    expect(await playTop(page)).toBe(withBars);
  });

  test('after a mouse click on the bar, space starts the drill', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('stage').getByTestId('clip')).toHaveCount(1);
    await page.getByTestId('bar-drill-tracking').click();
    await pressed(page, 'tracking');
    await page.keyboard.press(' ');
    await expect(page).toHaveURL(/\/play\/tracking$/, { timeout: 30000 });
  });

  test('after a mouse click on a length, space starts the drill', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('stage').getByTestId('clip')).toHaveCount(1);
    await seconds(page, 60).click();
    await expect(seconds(page, 60)).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press(' ');
    await expect(page).toHaveURL(/\/play\/gridshot$/, { timeout: 30000 });
  });

  test('a repeated space (a key held from another page) does not start a drill', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('stage').getByTestId('clip')).toHaveCount(1);
    await hydrated(page);
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', repeat: true, bubbles: true, cancelable: true })));
    await page.waitForTimeout(4000);
    await expect(page).toHaveURL(/\/$/);
  });

  test('the best figure stays put when its rank tag arrives', async ({ page }) => {
    await useFake(page, asPlayer(fixtureState(FIXTURE_NOW), 'demo'));
    await open(page);
    await expect(page.getByTestId('rank-gridshot')).toBeVisible();
    const withTag = (await page.getByTestId('best-gridshot').boundingBox())!;
    await page.addStyleTag({ content: '.stage-n .tag { display: none !important; }' });
    const without = (await page.getByTestId('best-gridshot').boundingBox())!;
    expect(withTag.x).toBe(without.x);
  });

  test('the daily line keeps its links 10px apart', async ({ page }) => {
    await useFake(page, asPlayer(dailyWorld(), 'demo'));
    await open(page);
    const play = page.getByTestId('daily-line').getByRole('link', { name: 'play' });
    await expect(play).toBeVisible();
    expect(await play.locator('..').evaluate((e) => getComputedStyle(e).columnGap)).toBe('10px');
  });
});

import { expect, test, type Page } from '@playwright/test';
import { fmtCm, inGameSens, roundCm, stepSeed } from '../src/finder';
import { SETTINGS_KEY } from '../src/store';
import { noSentences } from './helpers';
import { LENGTHS, PLAYERS, URL, cut, drive, savedFinder, scriptSession, withSettings } from './finder-script';

// The sens finder, end to end in test mode: short warm-up, countdowns and blocks, each step's input
// scripted from a local mirror and sent as the step opens.

/** The arena canvas, shown only while a session runs or is paused. */
const arena = (page: Page) => page.getByTestId('finder-stage').locator('canvas');

async function startSession(page: Page): Promise<void> {
  await page.getByTestId('finder-go').click();
  await expect(page.getByTestId('finder-start')).toBeHidden();
  await expect(arena(page)).toBeVisible();
}

async function resultState(page: Page, state: string): Promise<void> {
  await expect(page.getByTestId('finder-result')).toHaveAttribute('data-state', state, { timeout: 20000 });
}

test('a scripted session plays the warm-up and ten blocks to a found result, and saves it', async ({ page }) => {
  const s = scriptSession(PLAYERS.found);
  expect(s.expected?.state).toBe('found');
  await withSettings(page);
  await page.goto(URL);
  await expect(page.getByTestId('finder-cm360')).toHaveText('34.0');
  await expect(page.getByTestId('finder-game')).toHaveText('none');
  await expect(page.getByTestId('finder-sessions')).toHaveText('0');
  await expect(page.getByTestId('finder-estimate')).toHaveText('-');
  await noSentences(page, 'finder-start');
  await drive(page, s.steps);
  await startSession(page);
  await resultState(page, 'found');
  await expect(page.getByTestId('finder-state')).toHaveText('found');
  await expect(page.getByTestId('finder-value')).toHaveText(fmtCm(roundCm(s.expected!.cm360)));
  await expect(page.getByTestId('finder-range-low')).toHaveText(fmtCm(s.expected!.low));
  await expect(page.getByTestId('finder-range-high')).toHaveText(fmtCm(s.expected!.high));
  await expect(page.getByTestId('finder-result')).toContainText('80%');
  // The diagnostics row: the five tested values in order, one marked best.
  const cms = s.progress.plan.values.map(fmtCm);
  await expect(page.getByTestId('finder-row-cm').locator('.fd-td')).toHaveText(cms);
  await expect(page.getByTestId('finder-row-cm').locator('.fd-best')).toHaveCount(1);
  await expect(page.getByTestId('finder-use')).toBeVisible();
  await expect(page.getByTestId('finder-again')).toBeVisible();
  await expect(page.getByTestId('finder-continue')).toHaveCount(0);
  await expect(arena(page)).toBeHidden();
  await noSentences(page, 'finder-result');

  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);
  const saved = await savedFinder(page);
  const session = saved.sessions[0];
  expect(session.rules).toBe(2);
  expect(session.raw).toBe(true);
  expect(session.seed).toBe(s.progress.plan.seed);
  expect(session.blocks.map((b) => b.seed)).toEqual(s.progress.plan.blockSeeds);
  // Every block ended on the return from its last flick: a return saved for each flick.
  expect(session.blocks.map((b) => [b.mtMs.length, b.returns.mtMs.length])).toEqual(session.blocks.map(() => [LENGTHS.flicks, LENGTHS.flicks]));
  expect(session.result?.state).toBe('found');
  expect(saved.logs).toBe(11);

  // Back on the start screen the session and its estimate show.
  await page.goto(URL);
  await expect(page.getByTestId('finder-sessions')).toHaveText('1');
  await expect(page.getByTestId('finder-estimate')).toHaveText(`${fmtCm(roundCm(s.expected!.cm360))} cm/360`);
});

test('use sets cm/360 to the estimate', async ({ page }) => {
  const s = scriptSession(PLAYERS.found);
  await withSettings(page);
  await page.goto(URL);
  await drive(page, s.steps);
  await startSession(page);
  await resultState(page, 'found');
  const value = fmtCm(roundCm(s.expected!.cm360));
  expect(value).not.toBe('34.0');
  await expect(page.getByTestId('chip')).toContainText('34.0 cm/360');
  await page.getByTestId('finder-use').click();
  await expect(page.getByTestId('finder-use')).toBeDisabled();
  await expect(page.getByTestId('chip')).toContainText(`${value} cm/360`);
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).cm360, SETTINGS_KEY);
  expect(stored).toBe(roundCm(s.expected!.cm360));
});

test('esc mid-block pauses; resuming plays that block again on a fresh seed and keeps the finished blocks', async ({ page }) => {
  const s = scriptSession(PLAYERS.found, { index: 2, clicks: 5 });
  await withSettings(page);
  await page.goto(URL);
  await drive(page, s.steps);
  await startSession(page);
  // Block 3: two flicks in (centre, flick, centre, flick, centre), then the lock goes.
  await expect(page.getByTestId('hud-step')).toHaveText('3 / 10', { timeout: 15000 });
  await expect(page.getByTestId('hud-count')).toHaveText(`2 / ${LENGTHS.flicks}`);
  await page.evaluate(() => window.__aimverInput!.loseLock());
  await expect(page.getByTestId('finder-paused')).toBeVisible();
  await expect(page.getByTestId('finder-paused-place')).toHaveText('block 3 / 10');
  await noSentences(page, 'finder-paused');
  // No crosshair and no target behind the pause; resume is offered once a new lock can be had.
  await expect(page.locator('[data-testid="finder-stage"] canvas + div')).toHaveCSS('visibility', 'hidden');
  expect(await page.evaluate(() => window.__aimverArena!.drawn.visibleTargets)).toBe(0);
  await expect(page.getByTestId('finder-resume')).toHaveText('-');
  await expect(page.getByTestId('finder-resume')).toHaveText('click to resume', { timeout: 3000 });
  expect((await savedFinder(page)).sessions).toHaveLength(0);

  await page.getByTestId('finder-paused').click();
  await expect(page.getByTestId('finder-paused')).toBeHidden();
  await resultState(page, s.expected!.state);
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);
  const blocks = (await savedFinder(page)).sessions[0].blocks;
  const plan = s.progress.plan;
  expect(blocks).toHaveLength(10);
  expect(blocks[2].seed).toBe(stepSeed(plan, { kind: 'block', index: 2 }, 1));
  expect(blocks.filter((_, i) => i !== 2).map((b) => b.seed)).toEqual(plan.blockSeeds.filter((_, i) => i !== 2));
});

test('quitting while paused saves nothing and goes back to the start', async ({ page }) => {
  const s = scriptSession(PLAYERS.found);
  await withSettings(page);
  await page.goto(URL);
  await drive(page, [s.steps[0], s.steps[1], cut(s.steps[2], 3)]);
  await startSession(page);
  await expect(page.getByTestId('hud-step')).toHaveText('2 / 10', { timeout: 15000 });
  await page.evaluate(() => window.__aimverInput!.loseLock());
  await page.getByTestId('finder-quit').click();
  await expect(page.getByTestId('finder-start')).toBeVisible();
  await expect(arena(page)).toBeHidden();
  await expect(page.getByTestId('finder-sessions')).toHaveText('0');
  expect((await savedFinder(page)).sessions).toHaveLength(0);
});

test('an edge result names its side and offers continue, which starts the shifted session', async ({ page }) => {
  const s = scriptSession(PLAYERS.edge);
  expect(s.expected?.state).toBe('edge');
  await withSettings(page);
  await page.goto(URL);
  await drive(page, s.steps);
  await startSession(page);
  await resultState(page, 'edge');
  await expect(page.getByTestId('finder-edge')).toHaveText('slower');
  await expect(page.getByTestId('finder-bound')).toHaveText(`>${fmtCm(s.expected!.testedMax)}`);
  await expect(page.getByTestId('finder-use')).toHaveCount(0);
  await noSentences(page, 'finder-result');
  await page.getByTestId('finder-continue').click();
  await expect(arena(page)).toBeVisible();
  await expect(page.getByTestId('hud')).toContainText('warm-up');
});

test('a flat result keeps the current cm/360 when it lies in the flat range: its in-game value, the range, use and continue', async ({ page }) => {
  const s = scriptSession(PLAYERS.flat);
  expect(s.expected?.state).toBe('flat');
  await withSettings(page, { gameId: 'valorant' });
  await page.goto(URL);
  await drive(page, s.steps);
  await startSession(page);
  await resultState(page, 'flat');
  await expect(page.getByTestId('finder-pick')).toHaveText('keep');
  await expect(page.getByTestId('finder-value')).toHaveText('34.0');
  await expect(page.getByTestId('finder-ingame-value')).toHaveText(inGameSens({ gameId: 'valorant', dpi: 800, cm360: 34 }, 34)!);
  await expect(page.getByTestId('finder-range-low')).toHaveText(`<${fmtCm(s.expected!.low)}`);
  await expect(page.getByTestId('finder-continue')).toBeVisible();
  await noSentences(page, 'finder-result');
  await page.getByTestId('finder-use').click();
  await expect(page.getByTestId('finder-use')).toBeDisabled();
  await expect(page.getByTestId('chip')).toContainText('34.0 cm/360');
});

test('a session whose save fails still shows its result and is not counted', async ({ page }) => {
  const s = scriptSession(PLAYERS.found);
  await withSettings(page);
  await page.addInitScript(() => {
    // The finder's database refuses to open; the drills' is left alone.
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name: string, version?: number) => {
      if (name === 'aimver-finder') throw new Error('storage unavailable');
      return version === undefined ? open(name) : open(name, version);
    };
  });
  await page.goto(URL);
  await drive(page, s.steps);
  await startSession(page);
  await resultState(page, 'found');
  await expect(page.getByTestId('finder-value')).toHaveText(fmtCm(roundCm(s.expected!.cm360)));
  await page.waitForTimeout(500);
  // Back to the start screen without re-reading storage: start the next session, pause, quit.
  await page.getByTestId('finder-again').click();
  await expect(arena(page)).toBeVisible();
  await page.evaluate(() => window.__aimverInput!.loseLock());
  await page.getByTestId('finder-quit').click();
  await expect(page.getByTestId('finder-sessions')).toHaveText('0');
  await expect(page.getByTestId('finder-estimate')).toHaveText('-');
});

test('reset clears every finder session and log', async ({ page }) => {
  const s = scriptSession(PLAYERS.flat);
  await withSettings(page);
  await page.goto(URL);
  await drive(page, s.steps);
  await startSession(page);
  await resultState(page, 'flat');
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);
  await page.getByTestId('finder-reset').click();
  await noSentences(page, 'finder-result');
  await page.getByTestId('finder-reset-yes').click();
  await expect(page.getByTestId('finder-start')).toBeVisible();
  await expect(page.getByTestId('finder-sessions')).toHaveText('0');
  await expect(page.getByTestId('finder-estimate')).toHaveText('-');
  const saved = await savedFinder(page);
  expect(saved.sessions).toHaveLength(0);
  expect(saved.logs).toBe(0);
});

test('the navbar links the finder between history and boards, then settings', async ({ page }) => {
  await page.goto('/');
  const links = await page.locator('nav.nav a').allInnerTexts();
  expect(links.slice(links.indexOf('history'), links.indexOf('settings') + 1)).toEqual(['history', 'finder', 'boards', 'settings']);
  await page.locator('nav.nav a', { hasText: 'finder' }).click();
  await expect(page).toHaveURL(/\/finder$/);
  await expect(page.getByTestId('finder-start')).toBeVisible();
});

test('a session played without raw input is saved as not raw', async ({ page }) => {
  const s = scriptSession(PLAYERS.flat);
  await withSettings(page);
  await page.goto(`${URL}&raw=0`);
  await drive(page, s.steps);
  await startSession(page);
  await expect(page.getByTestId('raw-notice')).toBeVisible();
  await resultState(page, 'flat');
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);
  expect((await savedFinder(page)).sessions[0].raw).toBe(false);
});

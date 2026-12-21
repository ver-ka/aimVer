import { expect, test, type Page } from '@playwright/test';
import { fmtCm, inGameSens, roundCm, stepSeed } from '../src/finder';
import { SETTINGS_KEY } from '../src/store';
import { STRICT, noSentences, paletteColour } from './helpers';

/** An outlined button's fill. */
const CLEAR = 'rgba(0, 0, 0, 0)';
import { LENGTHS, PLAYERS, URL, cut, drive, loseLockAndRead, savedFinder, scriptSession, seedBefore, withSettings } from './finder-script';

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

/** On a phone the `Likely range` label stays on one line, in each column that has one. */
async function likelyRangeOneLine(page: Page, columns: number): Promise<void> {
  await page.setViewportSize({ width: 390, height: 844 });
  const labels = page.getByTestId('finder-result').locator('.fd-ci .fd-pct');
  await expect(labels).toHaveCount(columns);
  for (const label of await labels.all()) expect((await label.boundingBox())!.height).toBeLessThan(20);
  await page.setViewportSize({ width: 1440, height: 900 });
}

test('a scripted session plays the warm-up and ten blocks to a found result, and saves it', async ({ page }) => {
  const s = scriptSession(PLAYERS.found);
  expect(s.expected?.state).toBe('found');
  await withSettings(page);
  await page.goto(URL);
  await expect(page.getByTestId('finder-cm360')).toHaveText('34.0');
  await expect(page.getByTestId('finder-game')).toHaveText('no game');
  await expect(page.getByTestId('finder-sessions')).toHaveText('0');
  await expect(page.getByTestId('finder-estimate')).toHaveCount(0);
  await expect(page.getByTestId('finder-how')).toBeVisible();
  await noSentences(page, 'finder-start', [], STRICT);
  await drive(page, s.steps);
  await startSession(page);
  await resultState(page, 'found');
  await expect(page.getByTestId('finder-state')).toHaveText('best sens found');
  await expect(page.getByTestId('finder-reason')).toHaveText('your scores peak here in 1 session');
  await expect(page.getByTestId('finder-progress')).toHaveCount(0);
  await expect(page.getByTestId('finder-pooled')).toHaveText('1 session');
  await expect(page.getByTestId('finder-value')).toHaveText(fmtCm(roundCm(s.expected!.cm360)));
  await expect(page.getByTestId('finder-range')).toHaveText(`${fmtCm(s.expected!.low)} – ${fmtCm(s.expected!.high)}`);
  await expect(page.getByTestId('finder-result')).toContainText('likely range');
  await expect(page.getByTestId('finder-result')).not.toContainText('80%');
  await likelyRangeOneLine(page, 1);
  // The diagnostics row: the five tested values in order, one marked best.
  const cms = s.progress.plan.values.map(fmtCm);
  await expect(page.getByTestId('finder-row-cm').locator('.fd-td')).toHaveText(cms);
  await expect(page.getByTestId('finder-row-cm').locator('.fd-best')).toHaveCount(1);
  await expect(page.getByTestId('finder-use')).toHaveText('use this sens');
  await expect(page.getByTestId('finder-next')).toHaveText('next session');
  await expect(page.getByTestId('finder-back')).toHaveText('back');
  // No game set: a link to the sens settings where the in-game value would be, and no in-game range
  await expect(page.getByTestId('finder-ingame')).toHaveCount(0);
  await expect(page.getByTestId('finder-setgame')).toHaveText('set your game for in-game sens');
  await expect(page.getByTestId('finder-setgame')).toHaveAttribute('href', '/settings?tab=sens');
  await expect(arena(page)).toBeHidden();
  await noSentences(page, 'finder-result', [], STRICT);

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

  // Back on the dashboard the session and its estimate show.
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
  // One primary: `Use this sens` filled in the blue, `Next session` and `Back` outlined.
  const [blue, dim] = [await paletteColour(page, '--blue'), await paletteColour(page, '--dim')];
  await expect(page.getByTestId('finder-use')).toHaveCSS('background-color', blue);
  await expect(page.getByTestId('finder-next')).toHaveCSS('background-color', CLEAR);
  await expect(page.getByTestId('finder-back')).toHaveCSS('background-color', CLEAR);
  await page.getByTestId('finder-use').click();
  await expect(page.getByTestId('finder-use')).toBeDisabled();
  // Used, it goes quiet and `Next session` is the primary.
  await expect(page.getByTestId('finder-use')).toHaveText('in use');
  await expect(page.getByTestId('finder-use')).toHaveCSS('color', dim);
  await expect(page.getByTestId('finder-use')).toHaveCSS('background-color', CLEAR);
  await expect(page.getByTestId('finder-next')).toHaveCSS('background-color', blue);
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
  // Resume is offered once a new lock can be had: not as the pause first paints.
  const first = await loseLockAndRead(page, ['finder-resume']);
  expect(first['finder-resume'].text).toBe('-');
  await expect(page.getByTestId('finder-paused')).toBeVisible();
  await expect(page.getByTestId('finder-paused-place')).toHaveText('block 3 / 10');
  await expect(page.getByTestId('finder-paused').locator('h1')).toHaveText('paused');
  await expect(page.getByTestId('finder-quit')).toHaveText('quit');
  await noSentences(page, 'finder-paused', [], STRICT);
  // No crosshair and no target behind the pause.
  await expect(page.locator('[data-testid="finder-stage"] canvas + div')).toHaveCSS('visibility', 'hidden');
  expect(await page.evaluate(() => window.__aimverArena!.drawn.visibleTargets)).toBe(0);
  await expect(page.getByTestId('finder-resume')).toHaveText('click to resume', { timeout: 3000 });
  // Resume is the main action: Quit is smaller and dimmer than it, never the brightest thing on the pause
  const look = (id: string) => page.getByTestId(id).evaluate((e) => ({ size: parseFloat(getComputedStyle(e).fontSize), color: getComputedStyle(e).color }));
  const [resume, quit, heading] = [await look('finder-resume'), await look('finder-quit'), await page.getByTestId('finder-paused').locator('h1').evaluate((e) => getComputedStyle(e).color)];
  expect(quit.size).toBeLessThan(resume.size);
  expect(quit.color).not.toBe(heading);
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

test('quitting while paused saves nothing and goes back to the dashboard', async ({ page }) => {
  const s = scriptSession(PLAYERS.found);
  await withSettings(page);
  await page.goto(URL);
  await drive(page, [s.steps[0], s.steps[1], cut(s.steps[2], 3)]);
  await startSession(page);
  await expect(page.getByTestId('hud-step')).toHaveText('2 / 10', { timeout: 15000 });
  // the site footer (its palette button) stays off the arena during a block
  await expect(page.getByTestId('footer')).toBeHidden();
  await page.evaluate(() => window.__aimverInput!.loseLock());
  await page.getByTestId('finder-quit').click();
  await expect(page.getByTestId('finder-start')).toBeVisible();
  // and is back on the dashboard
  await expect(page.getByTestId('footer')).toBeVisible();
  await expect(arena(page)).toBeHidden();
  await expect(page.getByTestId('finder-sessions')).toHaveText('0');
  expect((await savedFinder(page)).sessions).toHaveLength(0);
});

test('an edge result names its side, offers the tested end to try with use, and next session starts the shifted session', async ({ page }) => {
  const s = scriptSession(PLAYERS.edge);
  expect(s.expected?.state).toBe('edge');
  await withSettings(page);
  await page.goto(URL);
  await drive(page, s.steps);
  await startSession(page);
  await resultState(page, 'edge');
  await expect(page.getByTestId('finder-state')).toHaveText('your best is slower');
  // the tested end the best lies past is the value to try (`slower than 92.6` only without a value)
  const end = fmtCm(roundCm(s.expected!.testedMax));
  await expect(page.getByTestId('finder-pick')).toHaveText('try');
  await expect(page.getByTestId('finder-value')).toHaveText(end);
  await expect(page.getByTestId('finder-bound')).toHaveCount(0);
  await expect(page.getByTestId('finder-reason')).toHaveText('the slowest sens tested scored best');
  await expect(page.getByTestId('finder-progress')).toHaveText('the next session tests slower sens');
  await expect(page.getByTestId('finder-result')).not.toContainText('>');
  // `Use this sens` is the primary until used, as on a found result; then `Next session`.
  const blue = await paletteColour(page, '--blue');
  await expect(page.getByTestId('finder-use')).toHaveText('use this sens');
  await expect(page.getByTestId('finder-use')).toHaveCSS('background-color', blue);
  await expect(page.getByTestId('finder-next')).toHaveCSS('background-color', CLEAR);
  await expect(page.getByTestId('finder-back')).toHaveCSS('background-color', CLEAR);
  await noSentences(page, 'finder-result', [], STRICT);
  await page.getByTestId('finder-use').click();
  await expect(page.getByTestId('finder-use')).toHaveText('in use');
  await expect(page.getByTestId('finder-next')).toHaveCSS('background-color', blue);
  await expect(page.getByTestId('chip')).toContainText(`${end} cm/360`);
  await page.getByTestId('finder-next').click();
  await expect(arena(page)).toBeVisible();
  await expect(page.getByTestId('hud')).toContainText('warm-up');
});

test('a first-session flat result says no clear best yet, keeps the current cm/360 and shows the range, in use and next session the primary', async ({ page }) => {
  const s = scriptSession(PLAYERS.flat);
  expect(s.expected?.state).toBe('flat');
  await withSettings(page, { gameId: 'valorant' });
  await page.goto(URL);
  await drive(page, s.steps);
  await startSession(page);
  await resultState(page, 'flat');
  await expect(page.getByTestId('finder-state')).toHaveText('no clear best yet');
  await expect(page.getByTestId('finder-pick')).toHaveText('keep');
  await expect(page.getByTestId('finder-value')).toHaveText('34.0');
  await expect(page.getByTestId('finder-reason')).toHaveText('the sens values tested scored about the same so far');
  await expect(page.getByTestId('finder-progress')).toHaveText('session 1 of about 4');
  await expect(page.getByTestId('finder-pooled')).toHaveText('1 session');
  // the cm/360 range and the in-game range each carry the label once
  await expect(page.getByTestId('finder-result').getByText('likely range')).toHaveCount(2);
  await expect(page.getByTestId('finder-ingame').getByText('likely range')).toHaveCount(1);
  // the score table: caption, best word, and the help that toggles
  await expect(page.getByTestId('finder-caption')).toHaveText('scores by sens');
  await expect(page.locator('.fd-bestword', { hasText: 'top score' })).toHaveCount(1);
  const toggle = page.getByTestId('finder-help-toggle');
  await expect(toggle).toHaveText('what these mean');
  expect(await toggle.evaluate((e) => e.tagName)).toBe('BUTTON');
  await expect(page.getByTestId('finder-help')).toHaveCount(0);
  await toggle.click();
  await expect(page.getByTestId('finder-help').locator('dt')).toHaveText(['throughput', 'corrections', 'overshoot', 'click']);
  await expect(page.getByTestId('finder-help').locator('dd')).toHaveText([
    'speed and accuracy together · higher is better',
    'extra adjustments before the click · lower is better',
    'flicks that went past the target · lower is better',
    'crosshair speed at the click · lower is steadier',
  ]);
  await noSentences(page, 'finder-result', [], STRICT);
  await toggle.click();
  await expect(page.getByTestId('finder-help')).toHaveCount(0);
  // a game is set: no link to set one
  await expect(page.getByTestId('finder-setgame')).toHaveCount(0);
  await expect(page.getByTestId('finder-ingame-value')).toHaveText(inGameSens({ gameId: 'valorant', dpi: 800, cm360: 34 }, 34)!);
  // open at both ends: worded, not signed
  await expect(page.getByTestId('finder-range')).toHaveText(`wider than ${fmtCm(s.expected!.low)} – ${fmtCm(s.expected!.high)}`);
  await expect(page.getByTestId('finder-ingame-range')).toContainText('wider than');
  await likelyRangeOneLine(page, 2);
  await expect(page.getByTestId('finder-result')).not.toContainText('<');
  await expect(page.getByTestId('finder-result')).not.toContainText('>');
  await expect(page.getByTestId('finder-next')).toBeVisible();
  await noSentences(page, 'finder-result', [], STRICT);
  // Keep is the cm/360 the settings hold: `use` would change nothing, so it reads in use, quiet and
  // disabled from the start, and `Next session` is the one primary (as the dashboard has it).
  await expect(page.getByTestId('chip')).toContainText('34.0 cm/360');
  await expect(page.getByTestId('finder-use')).toHaveText('in use');
  await expect(page.getByTestId('finder-use')).toBeDisabled();
  await expect(page.getByTestId('finder-use')).toHaveCSS('color', await paletteColour(page, '--dim'));
  await expect(page.getByTestId('finder-next')).toHaveCSS('background-color', await paletteColour(page, '--blue'));
  await expect(page.getByTestId('finder-back')).toHaveCSS('background-color', CLEAR);
  await page.goto(URL);
  await expect(page.getByTestId('finder-use')).toHaveText('in use');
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
  // Back to the dashboard without re-reading storage: start the next session, pause, quit.
  await page.getByTestId('finder-next').click();
  await expect(arena(page)).toBeVisible();
  await page.evaluate(() => window.__aimverInput!.loseLock());
  await page.getByTestId('finder-quit').click();
  await expect(page.getByTestId('finder-sessions')).toHaveText('0');
  await expect(page.getByTestId('finder-how')).toBeVisible();
});

test('reset clears every finder session and log', async ({ page }) => {
  const s = scriptSession(PLAYERS.flat);
  await withSettings(page);
  await page.goto(URL);
  await drive(page, s.steps);
  await startSession(page);
  await resultState(page, 'flat');
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);
  await expect(page.getByTestId('finder-reset')).toHaveText('reset');
  await page.getByTestId('finder-reset').click();
  // the ask says what a yes clears
  await expect(page.locator('.fd-asklabel')).toHaveText('reset all sessions');
  await expect(page.getByTestId('finder-reset-yes')).toHaveText('yes');
  await expect(page.getByTestId('finder-reset-no')).toHaveText('no');
  // a yes clears everything: it keeps the danger red of its ask, No stays plain
  const ink = (id: string) => page.getByTestId(id).evaluate((e) => getComputedStyle(e).color);
  expect(await ink('finder-reset-yes')).toBe(await page.locator('.fd-asklabel').evaluate((e) => getComputedStyle(e).color));
  expect(await ink('finder-reset-no')).not.toBe(await ink('finder-reset-yes'));
  await noSentences(page, 'finder-result', [], STRICT);
  await page.getByTestId('finder-reset-yes').click();
  await expect(page.getByTestId('finder-start')).toBeVisible();
  await expect(page.getByTestId('finder-sessions')).toHaveText('0');
  await expect(page.getByTestId('finder-how')).toBeVisible();
  const saved = await savedFinder(page);
  expect(saved.sessions).toHaveLength(0);
  expect(saved.logs).toBe(0);
});

test('the finder is not in the navbar, and opens from the tools menu', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('nav.nav a', { hasText: 'finder' })).toHaveCount(0);
  await page.getByTestId('tools-menu-button').click();
  await page.getByTestId('tools-menu').getByRole('link', { name: 'finder', exact: true }).click();
  await expect(page).toHaveURL(/\/finder$/);
  await expect(page.getByTestId('finder-start')).toBeVisible();
  await expect(page.locator('nav.nav a', { hasText: 'finder' })).toHaveCount(0);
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

test('empty finder: the three numbered lines, start session, no graph, no history', async ({ page }) => {
  await withSettings(page, { gameId: 'valorant' });
  await page.goto(URL);
  await expect(page.getByTestId('finder-go')).toBeEnabled();
  await expect(page.getByTestId('finder-go')).toHaveText('start session');
  // Start is the page's one primary button, filled
  await expect(page.getByTestId('finder-go')).toHaveClass(/\bbtn\b.*\bprimary\b/);
  await expect(page.getByTestId('finder-go')).toHaveCSS('background-color', await paletteColour(page, '--blue'));
  // the three lines are hints
  await expect(page.getByTestId('finder-estimate')).toHaveCount(0);
  await expect(page.getByTestId('finder-how').locator('[data-hint]')).toHaveCount(3);
  await expect(page.getByTestId('finder-how').locator('li')).toHaveText(['1a 5 minute test at 5 hidden sens values', '2the sens changes between rounds on purpose', '3about 4 sessions to find your best sens']);
  await expect(page.getByTestId('finder-use')).toHaveCount(0);
  await expect(page.getByTestId('finder-graph')).toHaveCount(0);
  await expect(page.getByTestId('finder-history')).toHaveCount(0);
  await expect(page.getByTestId('finder-session')).toHaveCount(0);
  await expect(page.getByTestId('finder-reset')).toHaveCount(0);
  // your sens from settings
  await expect(page.getByTestId('finder-cm360')).toHaveText('34.0');
  await expect(page.getByTestId('finder-game')).toHaveText('Valorant');
  await expect(page.getByTestId('finder-game-sens')).toHaveText(inGameSens({ gameId: 'valorant', dpi: 800, cm360: 34 }, 34)!);
  await noSentences(page, 'finder-start', [], STRICT);
});

test('after a session: result then back to the dashboard', async ({ page }) => {
  const s = scriptSession(PLAYERS.found);
  await withSettings(page);
  await page.goto(URL);
  await drive(page, s.steps);
  await startSession(page);
  await resultState(page, 'found');
  await expect(page.getByTestId('finder-use')).toHaveText('use this sens');
  await expect(page.getByTestId('finder-next')).toHaveText('next session');
  await expect(page.getByTestId('finder-back')).toHaveText('back');
  await expect(page.getByTestId('finder-again')).toHaveCount(0);
  await expect(page.getByTestId('finder-continue')).toHaveCount(0);
  await expect(page.getByTestId('finder-result')).not.toContainText('again');
  await expect(page.getByTestId('finder-result')).not.toContainText('continue');
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);
  await page.getByTestId('finder-back').click();
  await expect(page.getByTestId('finder-start')).toBeVisible();
  const value = fmtCm(roundCm(s.expected!.cm360));
  await expect(page.getByTestId('finder-estimate')).toHaveText(`${value} cm/360`);
  await expect(page.getByTestId('finder-state')).toHaveText('best sens found');
  await expect(page.getByTestId('finder-start').getByText('likely range')).toHaveCount(1);
  await expect(page.getByTestId('finder-start')).not.toContainText('80%');
  await expect(page.getByTestId('finder-session')).toContainText('best found');
  await expect(page.getByTestId('finder-range')).toHaveText(`${fmtCm(s.expected!.low)} – ${fmtCm(s.expected!.high)}`);
  await expect(page.getByTestId('finder-sessions')).toHaveText('1');
  await expect(page.getByTestId('finder-session')).toHaveCount(1);
  await expect(page.getByTestId('finder-session')).toContainText(value);
  await expect(page.getByTestId('finder-session')).toContainText('no game · 800 dpi');
  // one session: no graph
  await expect(page.getByTestId('finder-graph')).toHaveCount(0);
  await noSentences(page, 'finder-start', [], STRICT);
});

test('three sessions: the graph has three points and the history three rows; use sets cm/360', async ({ page }) => {
  const s = scriptSession(PLAYERS.found);
  await withSettings(page);
  await page.goto(URL);
  await drive(page, s.steps);
  await startSession(page);
  await resultState(page, 'found');
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);
  // Two sessions of the same dpi and game played before it.
  await seedBefore(page, [
    { minutes: 60, scale: 1.12 },
    { minutes: 30, scale: 1.05 },
  ]);
  await page.goto(URL);
  await expect(page.getByTestId('finder-session')).toHaveCount(3);
  await expect(page.getByTestId('finder-session').and(page.locator('[data-pooled="true"]'))).toHaveCount(3);
  await expect(page.getByTestId('finder-graph').getByTestId('finder-point')).toHaveCount(3);
  // the graph names what it draws
  await expect(page.getByTestId('finder-legend').locator('li')).toHaveText(['estimate', 'likely range', 'your sens']);
  // the range's swatch has an edge, so the faint band still shows at its small size
  expect(await page.locator('[data-testid=finder-legend] .lg-band').evaluate((e) => getComputedStyle(e).stroke)).not.toBe('none');
  // on a phone it stays one line above the plot
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 800 });
  expect((await page.getByTestId('finder-legend').boundingBox())!.height).toBeLessThan(20);
  await page.setViewportSize(viewport);
  await expect(page.getByTestId('finder-sessions')).toHaveText('3');
  await noSentences(page, 'finder-start', [], STRICT);
  // use sets cm/360 to the newest estimate, then reads in use
  const value = fmtCm(roundCm(s.expected!.cm360));
  await expect(page.getByTestId('finder-estimate')).toHaveText(`${value} cm/360`);
  await expect(page.getByTestId('chip')).toContainText('34.0 cm/360');
  await expect(page.getByTestId('finder-use')).toHaveText('use this sens');
  const before = await page.getByTestId('finder-session').allTextContents();
  await page.getByTestId('finder-use').click();
  await expect(page.getByTestId('chip')).toContainText(`${value} cm/360`);
  await expect(page.getByTestId('finder-cm360')).toHaveText(value);
  await expect(page.getByTestId('finder-use')).toHaveText('in use');
  await expect(page.getByTestId('finder-use')).toBeDisabled();
  // quiet beside the one primary action: the grey, not next session's blue fill
  await expect(page.getByTestId('finder-use')).toHaveCSS('color', await paletteColour(page, '--dim'));
  await expect(page.getByTestId('finder-go')).toHaveCSS('background-color', await paletteColour(page, '--blue'));
  // the history is the sessions' own results: a use changes none of it
  expect(await page.getByTestId('finder-session').allTextContents()).toEqual(before);
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).cm360, SETTINGS_KEY);
  expect(stored).toBe(roundCm(s.expected!.cm360));
  // in use is read from the settings alone: another tab changing cm/360 offers use again
  await page.evaluate((key) => {
    const v = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify({ ...v, cm360: v.cm360 + 5 }));
    window.dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage }));
  }, SETTINGS_KEY);
  await expect(page.getByTestId('finder-use')).toHaveText('use this sens');
  await expect(page.getByTestId('finder-use')).toBeEnabled();
});

test("another dpi's session lists dimmed and is not plotted", async ({ page }) => {
  const s = scriptSession(PLAYERS.found);
  await withSettings(page);
  await page.goto(URL);
  await drive(page, s.steps);
  await startSession(page);
  await resultState(page, 'found');
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);
  // One session at the same setup and one, with its stored result, at another dpi.
  await seedBefore(page, [
    { minutes: 60, scale: 1.1 },
    { minutes: 30, dpi: 1600, scale: 1.4 },
  ]);
  await page.goto(URL);
  await expect(page.getByTestId('finder-session')).toHaveCount(3);
  const other = page.getByTestId('finder-session').and(page.locator('[data-pooled="false"]'));
  await expect(other).toHaveCount(1);
  await expect(other).toContainText('no game · 1600 dpi');
  await expect(page.getByTestId('finder-graph').getByTestId('finder-point')).toHaveCount(2);
  await expect(page.getByTestId('finder-sessions')).toHaveText('2');
  // the axis numbers the plotted sessions only: session 2 keeps its place as a gap, unnumbered
  await expect(page.getByTestId('finder-graph-session')).toHaveText(['1', '3']);
  await noSentences(page, 'finder-start', [], STRICT);
  // The rows bleed past the edge for their stripes; the history label, the rows' text and the reset
  // button's edge stay on the edge with the estimate's label, at 1440 and on a phone.
  const left = async (sel: string) => (await page.locator(sel).first().boundingBox())!.x;
  const word = async () => (await page.getByTestId('finder-reset').boundingBox())!.x;
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const edge = await left('.fd-est .rv-label');
    await expect.poll(() => left('.fd-rhist')).toBe(edge);
    expect(await left('.fd-rn')).toBe(edge);
    expect(Math.abs((await word()) - edge)).toBeLessThan(1);
  }
});

test("the dashboard links convert with the player's game, sens and dpi", async ({ page }) => {
  await withSettings(page, { gameId: 'valorant' });
  await page.goto(URL);
  const sens = await page.getByTestId('finder-game-sens').innerText();
  const link = page.getByTestId('finder-convert');
  await expect(link).toHaveAttribute('href', `/convert?game=valorant&sens=${sens}&dpi=800`);
  await link.click();
  await expect(page).toHaveURL(`/convert?game=valorant&sens=${sens}&dpi=800`);
  await expect(page.getByTestId('convert-game')).toHaveValue('valorant');
  await expect(page.getByTestId('convert-sens')).toHaveValue(sens);
  await expect(page.getByTestId('convert-dpi')).toHaveValue('800');
});

test('with no game the dashboard has no convert link', async ({ page }) => {
  await withSettings(page, { gameId: null });
  await page.goto(URL);
  await expect(page.getByTestId('finder-yours')).toBeVisible();
  await expect(page.getByTestId('finder-convert')).toHaveCount(0);
});

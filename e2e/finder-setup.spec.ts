import { expect, test, type Page } from '@playwright/test';
import { fmtCm, roundCm } from '../src/finder';
import { DEFAULT_SETTINGS, FINDER_CHECK_KEY } from '../src/store';
import { noSentences } from './helpers';
import { PLAYERS, URL, drive, savedFinder, scriptSession, settingsOnce, withSettings } from './finder-script';

// The finder's setup check and days: the raw input mark, the turn check before the first session and
// after a settings change (test mode pre-passes it; `tc=1` turns it on), and days n / 3 with early.

/** The finder in test mode with the turn check on. */
const TC = `${URL}&tc=1`;
/** As TC with a warm-up long enough to be seen, for tests that play no session. */
const TC_LONG = TC.replace(/wu=\d+/, 'wu=60000');
/** Whole counts nearest one cm/360 of travel at the default settings. */
const TURN = Math.round((DEFAULT_SETTINGS.cm360 / 2.54) * DEFAULT_SETTINGS.mice[0].dpi);

const arena = (page: Page) => page.getByTestId('finder-stage').locator('canvas');
const passed = (page: Page) => page.evaluate((key) => localStorage.getItem(key), FINDER_CHECK_KEY);

async function go(page: Page): Promise<void> {
  await expect(page.getByTestId('finder-go')).toBeEnabled();
  await page.getByTestId('finder-go').click();
  await expect(page.getByTestId('finder-start')).toBeHidden();
  await expect(arena(page)).toBeVisible();
}

async function expectCheck(page: Page): Promise<void> {
  await expect(page.getByTestId('finder-check')).toBeVisible();
  await expect(page.getByTestId('hud')).toBeHidden();
}

/** The session is under way: its HUD shows and the check's does not. */
async function expectSession(page: Page): Promise<void> {
  await expect(page.getByTestId('hud')).toBeVisible();
  await expect(page.getByTestId('finder-check')).toBeHidden();
}

/** The session's warm-up (under TC_LONG, long enough to be seen). */
async function expectWarmup(page: Page): Promise<void> {
  await expectSession(page);
  await expect(page.getByTestId('hud')).toContainText('warm-up');
}

/** Pauses the session and quits back to the start screen. */
async function quit(page: Page): Promise<void> {
  await page.evaluate(() => window.__aimverInput!.loseLock());
  await page.getByTestId('finder-quit').click();
  await expect(page.getByTestId('finder-start')).toBeVisible();
}

/** Sends `total` horizontal counts in 100-count moves, after the sample dropped after the lock. */
function emitTurn(page: Page, total: number): Promise<void> {
  return page.evaluate((total) => {
    const input = window.__aimverInput!;
    input.emitMove(performance.now(), 0, 0);
    for (let left = total; left !== 0; ) {
      const step = Math.sign(left) * Math.min(100, Math.abs(left));
      input.emitMove(performance.now(), step, 0);
      left -= step;
    }
  }, total);
}

test('the turn check opens on a first session in place of the warm-up: no targets, turned against 360, the actions', async ({ page }) => {
  await settingsOnce(page);
  await page.goto(TC_LONG);
  await go(page);
  await expectCheck(page);
  await expect(page.getByTestId('finder-check-turned')).toHaveText('0.0');
  await expect(page.getByTestId('finder-check-goal')).toHaveText('360');
  await expect(page.getByTestId('finder-check-actions').locator(':scope > span')).toHaveText(['enter match', 'N no match', 'S skip']);
  expect(await page.evaluate(() => window.__aimverArena!.drawn.visibleTargets)).toBe(0);
  await noSentences(page, 'finder-check');
  await noSentences(page, 'finder-check-actions');
  // One cm/360 of counts at the player's sens turns one full turn, unwrapped past it.
  await emitTurn(page, TURN);
  await expect(page.getByTestId('finder-check-turned')).toHaveText('360.0');
  await emitTurn(page, TURN);
  await expect(page.getByTestId('finder-check-turned')).toHaveText('720.0');
  await page.keyboard.press('r');
  await expect(page.getByTestId('finder-check-turned')).toHaveText('0.0');
  expect(await passed(page)).toBeNull();
});

test('match stores the pass and goes on to the warm-up under the same lock; the check does not show again at the same settings; reset clears the pass', async ({ page }) => {
  const s = scriptSession(PLAYERS.found);
  await settingsOnce(page);
  await page.goto(TC);
  // The check's own attach gets nothing; the session's steps follow it.
  await drive(page, [[], ...s.steps]);
  await go(page);
  await expectCheck(page);
  await page.keyboard.press('Enter');
  await expectSession(page);
  expect(JSON.parse((await passed(page))!)).toEqual({ dpi: 800, cm360: 34, gameId: null });
  // The session after the check plays as any other.
  await expect(page.getByTestId('finder-result')).toHaveAttribute('data-state', 'found', { timeout: 20000 });
  await expect(page.getByTestId('finder-value')).toHaveText(fmtCm(roundCm(s.expected!.cm360)));
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);

  await page.goto(TC);
  await go(page);
  await expectSession(page);
  await quit(page);

  await page.getByTestId('finder-reset').click();
  await page.getByTestId('finder-reset-yes').click();
  await expect(page.getByTestId('finder-sessions')).toHaveText('0');
  expect(await passed(page)).toBeNull();
  await go(page);
  await expectCheck(page);
});

test('no match releases the lock and shows no match with the sens and mouse settings links; nothing is stored', async ({ page }) => {
  await settingsOnce(page);
  await page.goto(TC_LONG);
  await go(page);
  await expectCheck(page);
  await page.keyboard.press('n');
  await expect(page.getByTestId('finder-nomatch')).toBeVisible();
  await expect(page.getByTestId('finder-state')).toHaveText('no match');
  await expect(arena(page)).toBeHidden();
  await expect(page.getByTestId('finder-nomatch-sens')).toHaveText('sens');
  await expect(page.getByTestId('finder-nomatch-sens')).toHaveAttribute('href', '/settings?tab=sens');
  await expect(page.getByTestId('finder-nomatch-mouse')).toHaveText('mouse');
  await expect(page.getByTestId('finder-nomatch-mouse')).toHaveAttribute('href', '/settings?tab=mouse');
  await noSentences(page, 'finder-nomatch');
  expect(await passed(page)).toBeNull();

  // back goes to the start; the check shows again.
  await page.getByTestId('finder-nomatch-back').click();
  await expect(page.getByTestId('finder-start')).toBeVisible();
  await go(page);
  await expectCheck(page);
  await page.keyboard.press('n');

  // The links open those settings tabs.
  await page.getByTestId('finder-nomatch-mouse').click();
  await expect(page).toHaveURL(/\/settings\?tab=mouse$/);
  await expect(page.getByRole('tab', { name: 'mouse' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('dpi-default')).toBeVisible();
  await page.goto('/settings?tab=sens');
  await expect(page.getByRole('tab', { name: 'sens' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('cm360')).toBeVisible();
});

test('the check shows again after cm/360 changes; skip goes on without storing a pass', async ({ page }) => {
  await settingsOnce(page);
  await page.goto(TC_LONG);
  await go(page);
  await expectCheck(page);
  await page.keyboard.press('Enter');
  await expectWarmup(page);
  await quit(page);
  // Passed at these settings: straight to the warm-up.
  await go(page);
  await expectWarmup(page);
  await quit(page);

  await page.goto('/settings');
  await page.getByTestId('cm360').fill('40');
  await page.getByTestId('cm360').blur();
  await expect(page.getByTestId('chip')).toContainText('40.0 cm/360');
  await page.goto(TC_LONG);
  await expect(page.getByTestId('finder-cm360')).toHaveText('40.0');
  await go(page);
  await expectCheck(page);
  await page.keyboard.press('s');
  await expectWarmup(page);
  expect(JSON.parse((await passed(page))!)).toEqual({ dpi: 800, cm360: 34, gameId: null });
  await quit(page);
  // A skip stored nothing: the check is still due.
  await go(page);
  await expectCheck(page);
});

test('the check paused by a lost lock offers match, no match and skip; match takes a new lock and goes on to the warm-up', async ({ page }) => {
  await settingsOnce(page);
  await page.goto(TC_LONG);
  await go(page);
  await expectCheck(page);
  await page.evaluate(() => window.__aimverInput!.loseLock());
  await expect(page.getByTestId('finder-check-paused')).toBeVisible();
  await expect(page.getByTestId('finder-check-resume')).toHaveText('-');
  await expect(page.getByTestId('finder-check-match')).toBeDisabled();
  await expect(page.getByTestId('finder-check-resume')).toHaveText('click to resume', { timeout: 3000 });
  await noSentences(page, 'finder-check-paused');
  // A click turns again from a fresh zero.
  await page.getByTestId('finder-check-paused').click();
  await expect(page.getByTestId('finder-check-paused')).toBeHidden();
  await expectCheck(page);
  await page.evaluate(() => window.__aimverInput!.loseLock());
  await expect(page.getByTestId('finder-check-resume')).toHaveText('click to resume', { timeout: 3000 });
  await page.getByTestId('finder-check-match').click();
  await expectWarmup(page);
  expect(JSON.parse((await passed(page))!)).toEqual({ dpi: 800, cm360: 34, gameId: null });
});

test('a first result shows days 1 / 3 and early beside its state; the start screen shows days 1 / 3 and raw on', async ({ page }) => {
  const s = scriptSession(PLAYERS.flat);
  await withSettings(page);
  await page.goto(URL);
  await expect(page.getByTestId('finder-raw')).toHaveText('raw on');
  // No session yet: no days.
  await expect(page.getByTestId('finder-days')).toHaveCount(0);
  await drive(page, s.steps);
  await go(page);
  // Test mode pre-passes the turn check: straight to the session.
  await expectSession(page);
  await expect(page.getByTestId('finder-result')).toHaveAttribute('data-state', 'flat', { timeout: 20000 });
  await expect(page.getByTestId('finder-early')).toHaveText('early');
  await expect(page.getByTestId('finder-days')).toHaveText('days 1 / 3');
  await expect(page.getByTestId('finder-early')).toHaveCSS('color', 'rgb(92, 99, 112)');
  await expect(page.getByTestId('finder-days')).toHaveCSS('color', 'rgb(92, 99, 112)');
  await expect(page.getByTestId('finder-rawoff')).toHaveCount(0);
  // Nothing else changes: use is still offered.
  await expect(page.getByTestId('finder-use')).toBeVisible();
  await noSentences(page, 'finder-result');
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);

  await page.goto(URL);
  await expect(page.getByTestId('finder-sessions')).toHaveText('1');
  await expect(page.getByTestId('finder-days')).toHaveText('1 / 3');
  await expect(page.getByTestId('finder-raw')).toHaveText('raw on');
  await noSentences(page, 'finder-start');
});

test('without raw input the start screen shows raw off, and a result pooling the session shows raw off', async ({ page }) => {
  const s = scriptSession(PLAYERS.flat);
  await withSettings(page);
  await page.goto(`${URL}&raw=0`);
  await expect(page.getByTestId('finder-raw')).toHaveText('raw off');
  await expect(page.getByTestId('finder-raw')).toHaveCSS('color', 'rgb(229, 192, 123)');
  await drive(page, s.steps);
  await go(page);
  await expect(page.getByTestId('finder-result')).toHaveAttribute('data-state', 'flat', { timeout: 20000 });
  await expect(page.getByTestId('finder-rawoff')).toHaveText('raw off');
  await expect(page.getByTestId('finder-rawoff')).toHaveCSS('color', 'rgb(229, 192, 123)');
  await noSentences(page, 'finder-result');
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);
  // The mark on the start screen is the input's own: with raw input it is raw on again.
  await page.goto(URL);
  await expect(page.getByTestId('finder-raw')).toHaveText('raw on');
});

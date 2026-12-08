import { expect, test, type Page } from '@playwright/test';
import { fmtCm, roundCm } from '../src/finder';
import { DEFAULT_SETTINGS, FINDER_CHECK_KEY } from '../src/store';
import { CLICK_TO_START, STRICT, noSentences, paletteColour } from './helpers';

import { PLAYERS, SEED, URL, drive, loseLockAndRead, savedFinder, scriptSession, settingsOnce, withSettings } from './finder-script';

// The finder's setup check and pooling: the raw input mark, the turn check before the first session and
// after a settings change (test mode pre-passes it; `tc=1` turns it on), and sessions pooling by dpi and game.

/** The turn check draws its action keys as caps. */
const KEY_CAPS = ['N'];
/** The finder in test mode with the turn check on. */
const TC = `${URL}&tc=1`;
/** As TC with a warm-up long enough to be seen, for tests that play no session. */
const TC_LONG = TC.replace(/wu=\d+/, 'wu=60000');
/** Whole counts nearest one cm/360 of travel at the default settings. */
const TURN = Math.round((DEFAULT_SETTINGS.cm360 / 2.54) * DEFAULT_SETTINGS.mice[0].dpi);

const arena = (page: Page) => page.getByTestId('finder-stage').locator('canvas');
const passed = (page: Page) => page.evaluate((key) => localStorage.getItem(key), FINDER_CHECK_KEY);
/** Locks the test input has granted, and whether it holds one now. */
const lockState = (page: Page) => page.evaluate(() => ({ locks: window.__aimverInput!.locks, locked: window.__aimverInput!.locked }));
/** Sends keydowns to the page in one task, as fast as a player could not, before any re-render. */
const keysAtOnce = (page: Page, codes: string[], repeat = false) =>
  page.evaluate(
    ({ codes, repeat }) => {
      for (const code of codes) window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, repeat, bubbles: true }));
    },
    { codes, repeat },
  );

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

/** Pauses the session and quits back to the dashboard. */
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
  await expect(page.getByTestId('finder-check-instruction')).toHaveText('Move the mouse 34.0 cm · you should turn once');
  await expect(page.getByTestId('finder-check-why')).toHaveText('This checks your dpi setting');
  // the why sits under the instruction, in the same HUD ink
  const ink = (id: string) => page.getByTestId(id).evaluate((el) => getComputedStyle(el).color);
  expect(await ink('finder-check-why')).toBe(await ink('finder-check-instruction'));
  const under = async () => (await page.getByTestId('finder-check-why').boundingBox())!.y - (await page.getByTestId('finder-check-instruction').boundingBox())!.y;
  expect(await under()).toBeGreaterThan(0);
  // the site footer (its palette button) is not drawn over the arena
  await expect(page.getByTestId('footer')).toBeHidden();
  await expect(page.getByTestId('finder-check-actions').locator(':scope > span')).toHaveText(['Enter It matches', 'N It does not']);
  expect(await page.evaluate(() => window.__aimverArena!.drawn.visibleTargets)).toBe(0);
  // the action keys are drawn as caps
  await noSentences(page, 'finder-check', KEY_CAPS, STRICT);
  await noSentences(page, 'finder-check-actions', KEY_CAPS, STRICT);
  // One cm/360 of counts at the player's sens turns one full turn, unwrapped past it.
  await emitTurn(page, TURN);
  await expect(page.getByTestId('finder-check-turned')).toHaveText('360.0');
  await emitTurn(page, TURN);
  await expect(page.getByTestId('finder-check-turned')).toHaveText('720.0');
  await page.keyboard.press('r');
  await expect(page.getByTestId('finder-check-turned')).toHaveText('0.0');
  // There is no skip: S does nothing, and no answer means no warm-up.
  await page.keyboard.press('s');
  await expectCheck(page);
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
  // One lock, taken by start, held from the check into the session.
  expect(await lockState(page)).toEqual({ locks: 1, locked: true });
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

test('it does not releases the lock and shows fix your setup with the mouse settings link, focused; nothing is stored', async ({ page }) => {
  await settingsOnce(page);
  await page.goto(TC_LONG);
  await go(page);
  await expectCheck(page);
  await page.keyboard.press('n');
  await expect(page.getByTestId('finder-nomatch')).toBeVisible();
  await expect(page.getByTestId('finder-state')).toHaveText('Fix your setup');
  await expect(page.getByTestId('finder-nomatch-line')).toHaveText('The turn did not match so your dpi setting is off');
  await expect(page.getByTestId('finder-nomatch-raw')).toHaveCount(0);
  await expect(arena(page)).toBeHidden();
  // the fix screen is not the arena: the footer is back
  await expect(page.getByTestId('footer')).toBeVisible();
  await expect(page.getByTestId('finder-nomatch-sens')).toHaveCount(0);
  await expect(page.getByTestId('finder-nomatch-mouse')).toBeFocused();
  await expect(page.getByTestId('finder-nomatch').locator('a')).toHaveCount(1);
  await expect(page.getByTestId('finder-nomatch-mouse')).toHaveText('Mouse settings');
  await expect(page.getByTestId('finder-nomatch-mouse')).toHaveAttribute('href', '/settings?tab=mouse');
  await expect(page.getByTestId('finder-nomatch-back')).toHaveText('Back');
  await noSentences(page, 'finder-nomatch', [], STRICT);
  expect(await passed(page)).toBeNull();

  // back goes to the dashboard; the check shows again.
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

test('without raw input the fix screen adds the mouse acceleration line; with it, no such line', async ({ page }) => {
  await settingsOnce(page);
  await page.goto(`${TC_LONG}&raw=0`);
  await go(page);
  await expectCheck(page);
  await page.keyboard.press('n');
  await expect(page.getByTestId('finder-nomatch')).toBeVisible();
  await expect(page.getByTestId('finder-nomatch-line')).toHaveText('The turn did not match so your dpi setting is off');
  await expect(page.getByTestId('finder-nomatch-raw')).toHaveText('Raw input was off here so acceleration can also change the turn');
  await expect(page.getByTestId('finder-nomatch-mouse')).toBeFocused();
  await noSentences(page, 'finder-nomatch', [], STRICT);
});

test('the check shows again after cm/360 changes with the new distance; there is no skip, and the pass is stored at the new setting', async ({ page }) => {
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

  await page.goto('/settings?tab=sens');
  await page.getByTestId('cm360').fill('40');
  await page.getByTestId('cm360').blur();
  await expect(page.getByTestId('chip')).toContainText('40.0 cm/360');
  await page.goto(TC_LONG);
  await expect(page.getByTestId('finder-cm360')).toHaveText('40.0');
  await go(page);
  await expectCheck(page);
  await expect(page.getByTestId('finder-check-instruction')).toHaveText('Move the mouse 40.0 cm · you should turn once');
  await page.keyboard.press('s');
  await expectCheck(page);
  expect(JSON.parse((await passed(page))!)).toEqual({ dpi: 800, cm360: 34, gameId: null });
  await page.keyboard.press('Enter');
  await expectWarmup(page);
  expect(JSON.parse((await passed(page))!)).toEqual({ dpi: 800, cm360: 40, gameId: null });
});

test('the check paused by a lost lock offers it matches, it does not and quit; it matches takes a new lock and goes on to the warm-up', async ({ page }) => {
  await settingsOnce(page);
  await page.goto(TC_LONG);
  await go(page);
  await expectCheck(page);
  // As the pause first paints: no resume and no match until a new lock can be had.
  const first = await loseLockAndRead(page, ['finder-check-resume', 'finder-check-match']);
  expect(first['finder-check-resume'].text).toBe('-');
  expect(first['finder-check-match'].disabled).toBe(true);
  await expect(page.getByTestId('finder-check-paused')).toBeVisible();
  await expect(page.getByTestId('finder-check-resume')).toHaveText('Click to resume', { timeout: 3000 });
  await noSentences(page, 'finder-check-paused', [], STRICT);
  await expect(page.getByTestId('finder-check-paused').locator('h1')).toHaveText('Turn check');
  await expect(page.getByTestId('finder-check-paused').locator('button')).toHaveText(['It matches', 'It does not', 'Quit']);
  // the two answers outrank Quit: it is smaller and dimmer
  const look = (id: string) => page.getByTestId(id).evaluate((e) => ({ size: parseFloat(getComputedStyle(e).fontSize), color: getComputedStyle(e).color }));
  const [answer, quit] = [await look('finder-check-nomatch'), await look('finder-check-quit')];
  expect(quit.size).toBeLessThan(answer.size);
  expect(quit.color).not.toBe(answer.color);
  await expect(page.getByTestId('finder-check-skip')).toHaveCount(0);
  // no palette button over the paused check to click instead of resuming
  await expect(page.getByTestId('footer')).toBeHidden();
  // A click turns again from a fresh zero.
  await page.getByTestId('finder-check-paused').click();
  await expect(page.getByTestId('finder-check-paused')).toBeHidden();
  await expectCheck(page);
  await page.evaluate(() => window.__aimverInput!.loseLock());
  await expect(page.getByTestId('finder-check-resume')).toHaveText('Click to resume', { timeout: 3000 });
  await page.getByTestId('finder-check-match').click();
  await expectWarmup(page);
  expect(JSON.parse((await passed(page))!)).toEqual({ dpi: 800, cm360: 34, gameId: null });
  // start, the resume click and match from the pause each took a lock.
  expect(await lockState(page)).toEqual({ locks: 3, locked: true });
});

test('the check pause: quit goes back to the dashboard, it does not shows its page, nothing starts the warm-up without an answer; its keys', async ({ page }) => {
  await settingsOnce(page);
  await page.goto(TC_LONG);
  const pause = async () => {
    await go(page);
    await expectCheck(page);
    await page.evaluate(() => window.__aimverInput!.loseLock());
    await expect(page.getByTestId('finder-check-resume')).toHaveText('Click to resume', { timeout: 3000 });
  };
  await pause();
  // S answers nothing, from the pause as from the check.
  await page.keyboard.press('s');
  await expect(page.getByTestId('finder-check-paused')).toBeVisible();
  await expect(page.getByTestId('hud')).toBeHidden();
  expect(await passed(page)).toBeNull();
  await page.getByTestId('finder-check-quit').click();
  await expect(page.getByTestId('finder-start')).toBeVisible();
  await expect(arena(page)).toBeHidden();

  await pause();
  await page.getByTestId('finder-check-nomatch').click();
  await expect(page.getByTestId('finder-nomatch')).toBeVisible();
  await expect(page.getByTestId('finder-nomatch-mouse')).toBeFocused();
  await page.getByTestId('finder-nomatch-back').click();

  // The check's keys work in its pause too: N no match, enter match (a key grants the new lock).
  await pause();
  await page.keyboard.press('n');
  await expect(page.getByTestId('finder-nomatch')).toBeVisible();
  await page.getByTestId('finder-nomatch-back').click();
  await pause();
  await page.keyboard.press('Enter');
  await expectWarmup(page);
  expect(JSON.parse((await passed(page))!)).toEqual({ dpi: 800, cm360: 34, gameId: null });
});

test('no match or quit clicked while the pause is still taking a lock leaves no lock held', async ({ page }) => {
  await settingsOnce(page);
  await page.goto(TC_LONG);
  for (const leave of ['finder-check-quit', 'finder-check-nomatch']) {
    await go(page);
    await expectCheck(page);
    await page.evaluate(() => window.__aimverInput!.loseLock());
    await expect(page.getByTestId('finder-check-resume')).toHaveText('Click to resume', { timeout: 3000 });
    // match asks for a lock; the leave lands before it is granted.
    await page.evaluate((leave) => {
      (document.querySelector('[data-testid="finder-check-match"]') as HTMLButtonElement).click();
      (document.querySelector(`[data-testid="${leave}"]`) as HTMLButtonElement).click();
    }, leave);
    await expect(page.getByTestId(leave === 'finder-check-quit' ? 'finder-start' : 'finder-nomatch')).toBeVisible();
    await expect.poll(async () => (await lockState(page)).locked).toBe(false);
    await expect(arena(page)).toBeHidden();
    expect(await passed(page)).toBeNull();
    if (leave === 'finder-check-nomatch') await page.getByTestId('finder-nomatch-back').click();
  }
});

test('the check ignores chords and held keys, and a key read just after match cannot abort the session', async ({ page }) => {
  await settingsOnce(page);
  await page.goto(TC_LONG);
  await go(page);
  await expectCheck(page);
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Meta+s');
  await keysAtOnce(page, ['Enter', 'KeyS', 'KeyN'], true);
  await expectCheck(page);
  expect(await passed(page)).toBeNull();
  // Enter, then N and S in the same task: the session that enter started goes on.
  await keysAtOnce(page, ['Enter', 'KeyN', 'KeyS']);
  await expectWarmup(page);
  await expect(page.getByTestId('finder-nomatch')).toHaveCount(0);
  expect(JSON.parse((await passed(page))!)).toEqual({ dpi: 800, cm360: 34, gameId: null });
  expect(await lockState(page)).toEqual({ locks: 1, locked: true });
});

test('a first result is final: no days, no early, on the result and the dashboard', async ({ page }) => {
  const s = scriptSession(PLAYERS.flat);
  await withSettings(page);
  await page.goto(URL);
  await expect(page.getByTestId('finder-go')).toBeEnabled();
  await expect(page.getByTestId('finder-days')).toHaveCount(0);
  await drive(page, s.steps);
  await go(page);
  // Test mode pre-passes the turn check: straight to the session.
  await expectSession(page);
  await expect(page.getByTestId('finder-result')).toHaveAttribute('data-state', 'flat', { timeout: 20000 });
  await expect(page.getByTestId('finder-early')).toHaveCount(0);
  await expect(page.getByTestId('finder-days')).toHaveCount(0);
  await expect(page.getByTestId('finder-rawoff')).toHaveCount(0);
  // Nothing is held back: use is offered after the first session.
  await expect(page.getByTestId('finder-use')).toBeVisible();
  await noSentences(page, 'finder-result', [], STRICT);
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);

  await page.goto(URL);
  await expect(page.getByTestId('finder-sessions')).toHaveText('1');
  await expect(page.getByTestId('finder-estimate')).not.toHaveText('-');
  // The first session's flat result in plain words: the headline as the label, keep, the progress, and the new names.
  await expect(page.getByTestId('finder-state')).toHaveText('No clear best yet');
  await expect(page.getByTestId('finder-estimate')).toHaveText('Keep 34.0 cm/360');
  await expect(page.getByTestId('finder-progress')).toHaveText('Session 1 of about 4');
  await expect(page.getByTestId('finder-start').getByText('Likely range')).toHaveCount(1);
  await expect(page.getByTestId('finder-start').locator('.rv-label', { hasText: 'sessions' })).toHaveCount(1);
  await expect(page.getByTestId('finder-session')).toContainText('No clear best');
  await expect(page.getByTestId('finder-go')).toHaveText('Next session');
  await expect(page.getByTestId('finder-days')).toHaveCount(0);
  await expect(page.getByTestId('finder-early')).toHaveCount(0);
  await noSentences(page, 'finder-start', [], STRICT);
});

test('a session at another dpi does not pool, and lists dimmed', async ({ page }) => {
  const first = scriptSession(PLAYERS.flat);
  await withSettings(page);
  await page.goto(URL);
  await drive(page, first.steps);
  await go(page);
  await expect(page.getByTestId('finder-result')).toBeVisible({ timeout: 20000 });
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);
  // The stored session was played at another dpi than the settings now have.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('aimver-finder');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('sessions', 'readwrite');
          const store = tx.objectStore('sessions');
          const all = store.getAll();
          all.onsuccess = () => {
            for (const s of all.result) store.put({ ...s, dpi: 1600 });
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  // Played at the default settings: the other session is stored but not pooled, so the plan starts afresh
  // (the seed follows the stored count). The dashboard counts what pools: none.
  const second = scriptSession(PLAYERS.flat, null, SEED + 1);
  await page.goto(URL);
  await expect(page.getByTestId('finder-sessions')).toHaveText('0');
  await expect(page.getByTestId('finder-estimate')).toHaveText('-');
  // no result at this setup: a dash, with no headline above it and no progress line, and why
  await expect(page.getByTestId('finder-state')).toHaveCount(0);
  await expect(page.getByTestId('finder-progress')).toHaveCount(0);
  await expect(page.getByTestId('finder-nopooled')).toHaveText('No sessions with this setup yet');
  await noSentences(page, 'finder-start', [], STRICT);
  // the other setup's flat session has no number of its own in the history
  await expect(page.getByTestId('finder-session').locator('.fd-rvalue')).toHaveText('-');
  await expect(page.getByTestId('finder-session')).toHaveCount(1);
  await expect(page.getByTestId('finder-session')).toHaveAttribute('data-pooled', 'false');
  await expect(page.getByTestId('finder-session')).toContainText('No game · 1600 dpi');
  await expect(page.getByTestId('finder-session')).toHaveCSS('color', await paletteColour(page, '--dim'));
  await drive(page, second.steps);
  await go(page);
  await expect(page.getByTestId('finder-result')).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId('finder-pooled')).toHaveText('1 session');
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(2);
  // Back on the dashboard: both listed, the other dimmed; one point of this setup, so no graph.
  await page.getByTestId('finder-back').click();
  await expect(page.getByTestId('finder-session')).toHaveCount(2);
  await expect(page.getByTestId('finder-session').and(page.locator('[data-pooled="false"]'))).toHaveCount(1);
  await expect(page.getByTestId('finder-sessions')).toHaveText('1');
  await expect(page.getByTestId('finder-graph')).toHaveCount(0);
});

test('the dashboard shows no raw mark before any lock, then the last real result, kept across loads and pages, and updated by each lock', async ({ page }) => {
  await withSettings(page);
  await page.goto(URL);
  await expect(page.getByTestId('finder-go')).toBeEnabled();
  await expect(page.getByTestId('finder-raw')).toHaveCount(0);
  // A lock with raw input: raw on, live and after a reload.
  await go(page);
  await quit(page);
  await expect(page.getByTestId('finder-raw')).toHaveText('Raw on');
  await page.goto(URL);
  await expect(page.getByTestId('finder-raw')).toHaveText('Raw on');
  // A lock without raw input on a drill page counts too.
  await page.goto('/play/gridshot?e2e=1&raw=0');
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await page.goto(URL);
  await expect(page.getByTestId('finder-raw')).toHaveText('Raw off');
  await expect(page.getByTestId('finder-raw')).toHaveCSS('color', await paletteColour(page, '--yellow'));
  await noSentences(page, 'finder-start', [], STRICT);
  // The next lock here, with raw input, turns it back on.
  await go(page);
  await quit(page);
  await expect(page.getByTestId('finder-raw')).toHaveText('Raw on');
});

test('without raw input the dashboard shows raw off, and a result and the estimate pooling the session show raw off', async ({ page }) => {
  const s = scriptSession(PLAYERS.flat);
  await withSettings(page);
  await page.goto(`${URL}&raw=0`);
  await drive(page, s.steps);
  await go(page);
  await expect(page.getByTestId('finder-result')).toHaveAttribute('data-state', 'flat', { timeout: 20000 });
  await expect(page.getByTestId('finder-rawoff')).toHaveText('Raw off');
  await expect(page.getByTestId('finder-rawoff')).toHaveCSS('color', await paletteColour(page, '--yellow'));
  await noSentences(page, 'finder-result', [], STRICT);
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);
  // The dashboard then shows the lock's real result, and the estimate pooling that session is marked.
  await page.goto(`${URL}&raw=0`);
  await expect(page.getByTestId('finder-raw')).toHaveText('Raw off');
  await expect(page.getByTestId('finder-raw')).toHaveCSS('color', await paletteColour(page, '--yellow'));
  await expect(page.getByTestId('finder-rawoff')).toHaveText('Raw off');
  await expect(page.getByTestId('finder-rawoff')).toHaveCSS('color', await paletteColour(page, '--yellow'));
  await expect(page.getByTestId('finder-session').locator('.fd-rraw')).toHaveText('Raw off');
  await noSentences(page, 'finder-start', [], STRICT);
});

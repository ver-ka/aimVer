import { expect, test, type Page } from '@playwright/test';
import { BUILTIN_PRESETS, repairPreset, stepConfig } from '../src/preset';
import { degPerCount } from '../src/sens';
import { anglesTo, Run } from '../src/sim';
import { DEFAULT_SETTINGS } from '../src/store';
import { CLICK_TO_START, firstShot, firstShotWhenWaiting, firstStepHits, noSentences, pastLockGuard, withStart } from './helpers';

/** Step length: long enough that scripted input never races the end of a step on a loaded machine. */
const MS = 3000;
/** Countdown between steps. */
const CD = 400;
const SEED = 1;
const URL = `/play/custom/builtin-warmup?e2e=1&seed=${SEED}&ms=${MS}&cd=${CD}`;
/** The whole warmup playlist with these overrides, plus slack. */
const PLAYLIST_TIMEOUT = 3 * MS + 2 * CD + 8000;
/** Until a step after a countdown is waiting for its first shot. */
const NEXT_STEP_TIMEOUT = MS + CD + 5000;

/** Records in an IndexedDB store, read without creating the database. */
function storeCount(page: Page, store: 'runs' | 'playlists'): Promise<number> {
  return page.evaluate(async (store) => {
    const dbs = await indexedDB.databases();
    if (!dbs.some((d) => d.name === 'aimver')) return 0;
    return new Promise<number>((resolve, reject) => {
      const req = indexedDB.open('aimver');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(store)) {
          db.close();
          resolve(0);
          return;
        }
        const count = db.transaction(store).objectStore(store).count();
        count.onsuccess = () => {
          db.close();
          resolve(count.result);
        };
        count.onerror = () => reject(count.error);
      };
    });
  }, store);
}

async function startPlaylist(page: Page): Promise<void> {
  // The prompt is rendered only once the engine is ready, so seeing it means a click will start.
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await pastLockGuard(page);
}

/** The warmup playlist as played here: every step `MS` long. */
function playedWarmup() {
  const warmup = BUILTIN_PRESETS.find((p) => p.id === 'builtin-warmup')!;
  return { ...warmup, steps: warmup.steps.map((s) => ({ ...s, durationMs: MS })) };
}

test('warmup plays its three steps to a result with a total, which becomes the best', async ({ page }) => {
  await page.goto(URL);
  await expect(page.getByRole('heading', { name: 'warm-up' })).toBeVisible();
  await startPlaylist(page);
  await expect(page.getByTestId('hud-step')).toHaveText('1 / 3');
  await page.evaluate((moves) => {
    const input = window.__aimverInput!;
    input.emitMove(performance.now(), 0, 0); // the first sample after the lock is dropped
    for (const [dx, dy] of moves) {
      input.emitMove(performance.now(), dx, dy);
      input.emitDown(performance.now());
    }
  }, firstStepHits(playedWarmup(), SEED, 2));
  await expect(page.getByTestId('hud-primary')).toHaveText('200');

  await expect(page.getByTestId('countdown-drill')).toHaveText('flicks', { timeout: MS + 5000 });
  await expect(page.getByTestId('hud-step')).toHaveText('2 / 3', { timeout: CD + 5000 });
  // every step waits for its own first shot
  await page.waitForTimeout(500);
  await expect(page.getByTestId('hud-step')).toHaveText('2 / 3');
  await expect(page.getByTestId('hud-time')).toHaveText('3.0');
  await firstShotWhenWaiting(page);
  await expect(page.getByTestId('hud-step')).toHaveText('3 / 3', { timeout: NEXT_STEP_TIMEOUT });
  await firstShotWhenWaiting(page); // tracking: the click only starts it

  await expect(page.getByTestId('result')).toBeVisible({ timeout: PLAYLIST_TIMEOUT });
  const rows = page.getByTestId('result-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('gridshot');
  await expect(rows.nth(0)).toContainText('200 points');
  await expect(rows.nth(1)).toContainText('flicks');
  await expect(rows.nth(2)).toContainText('tracking');
  for (let i = 0; i < 3; i++) await expect(page.getByTestId('result-rating').nth(i)).toHaveText(/^\d+\.\d$/);
  const total = page.getByTestId('result-total');
  await expect(total).toHaveText(/^\d+\.\d$/);
  const totalText = (await total.textContent())!;
  expect(Number(totalText)).toBeGreaterThan(0);
  await expect(page.getByTestId('result-best')).toHaveText(totalText);
  await expect(page.getByTestId('result')).toContainText('new best');
  await expect(page.getByRole('button', { name: 'restart' })).toBeVisible();
  // A playlist result has no public page: no share.
  await expect(page.getByTestId('result-share')).toHaveCount(0);

  // a sparkline per row; the first step's detail below, then the others by click and by keyboard
  await expect(page.getByTestId('result-spark')).toHaveCount(3);
  await expect(rows.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('graph-label')).toHaveText('kills/s');
  await expect(page.getByTestId('step-score')).toHaveText('200');
  await expect(page.getByTestId('result-hitmap')).toBeVisible();
  await expect(page.getByTestId('result-step').getByTestId('hitmap-hit')).toHaveCount(2);
  // arrow keys select from anywhere, with nothing focused (Tab restarts, so rows are not tabbed to)
  await expect(page.locator('.pr-row:focus')).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(rows.nth(0)).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('graph-label')).toHaveText('flick ms');
  await expect(page.getByTestId('result-stat-flick')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('graph-label')).toHaveText('on target %');
  await expect(page.getByTestId('result-hitmap')).toHaveCount(0);
  await expect(page.getByTestId('step-accuracy')).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(2)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowUp');
  await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('graph-label')).toHaveText('flick ms');
  // and by click, after which the arrows move focus along
  await rows.nth(0).click();
  await expect(rows.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('graph-label')).toHaveText('kills/s');
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(rows.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await noSentences(page);

  expect(await storeCount(page, 'playlists')).toBe(1);
  expect(await storeCount(page, 'runs')).toBe(3);

  // Tab still restarts after the arrow keys
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('result')).toBeHidden();

  await page.reload();
  await expect(page.getByTestId('overlay-best')).toHaveText(totalText);
});

test("the playlist result fills every step's graph after it shows", async ({ page }) => {
  await page.goto(URL);
  await startPlaylist(page);
  await page.evaluate((moves) => {
    const input = window.__aimverInput!;
    input.emitMove(performance.now(), 0, 0);
    for (const [dx, dy] of moves) {
      input.emitMove(performance.now(), dx, dy);
      input.emitDown(performance.now());
    }
  }, firstStepHits(playedWarmup(), SEED, 2));
  await expect(page.getByTestId('countdown-drill')).toHaveText('flicks', { timeout: MS + 5000 });
  await expect(page.getByTestId('hud-step')).toHaveText('2 / 3', { timeout: CD + 5000 });
  await firstShotWhenWaiting(page);
  await expect(page.getByTestId('hud-step')).toHaveText('3 / 3', { timeout: NEXT_STEP_TIMEOUT });
  await firstShotWhenWaiting(page);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: PLAYLIST_TIMEOUT });
  // each row's sparkline gets its path as that step's analysis lands, one step a task
  await expect(page.getByTestId('result-spark')).toHaveCount(3);
  for (let i = 0; i < 3; i++) await expect(page.getByTestId('result-spark').nth(i).locator('path')).toHaveCount(1);
});

test('a playlist with a clusters step: its count on the HUD, the step ends on its last kill, its row and detail', async ({ page }) => {
  const entry = {
    id: 'clu',
    name: 'cluster mix',
    steps: [
      { drill: 'gridshot', durationMs: 5000 },
      { drill: 'clusters', params: { total: 12 } },
    ],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  const preset = repairPreset(entry, 'clu', entry.createdAt)!;
  expect(preset.steps[1].durationMs).toBe(120000);
  const k = degPerCount(DEFAULT_SETTINGS.cm360, DEFAULT_SETTINGS.mice[0].dpi);
  // Hits on every target of the clusters step, from a local mirror of it.
  const mirror = new Run(stepConfig(preset, 1, SEED, k));
  const moves: [number, number][] = [];
  for (let i = 0; i < 12; i++) {
    const t = mirror.targets()[0];
    const want = anglesTo(t.x, t.y, t.z);
    const dx = Math.round(-(want.yaw - mirror.aim.yaw) / k);
    const dy = Math.round(-(want.pitch - mirror.aim.pitch) / k);
    mirror.move(0, dx, dy);
    expect(mirror.down(0)).toBe(true);
    moves.push([dx, dy]);
  }
  expect(mirror.finished).toBe(true);
  await page.addInitScript((list) => localStorage.setItem('aimver.presets.v1', JSON.stringify(list)), [entry]);
  // No length override: the gridshot step is 5 s, the clusters step its 120 s cap, ended by its count.
  await page.goto(`/play/custom/clu?e2e=1&seed=${SEED}&cd=${CD}`);
  await startPlaylist(page);
  await firstShot(page);
  await expect(page.getByTestId('countdown-drill')).toHaveText('clusters', { timeout: 5000 + 5000 });
  await expect(page.getByTestId('hud-step')).toHaveText('2 / 2', { timeout: CD + 5000 });
  await expect(page.getByTestId('hud-primary')).toHaveText('0');
  await expect(page.getByTestId('hud-kills')).toHaveText('0 / 12');
  await expect(page.getByTestId('hud')).toContainText('kills');
  await page.evaluate((moves) => {
    const input = window.__aimverInput!;
    for (const [dx, dy] of moves) {
      input.emitMove(performance.now(), dx, dy);
      input.emitDown(performance.now());
    }
  }, moves);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: 5000 });
  const rows = page.getByTestId('result-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('clusters');
  await expect(rows.nth(1)).toContainText(/\d+ points/);
  await expect(page.getByTestId('result-rating').nth(1)).toHaveText(/^\d+\.\d$/);
  await rows.nth(1).click();
  await expect(page.getByTestId('graph-label')).toHaveText('score');
  await expect(page.getByTestId('result-step').getByTestId('hitmap-hit')).toHaveCount(12);
  await expect(page.getByTestId('result-stat-time')).toHaveText(/^\d+\.\d{2} s$/);
  await expect(page.getByTestId('result-stat-hits')).toHaveText('12');
  await expect(page.getByTestId('step-accuracy')).toHaveText('100.0%');
  await noSentences(page);
  expect(await storeCount(page, 'runs')).toBe(2);
});

test('esc during a countdown pauses the playlist at the next step, with no settings and nothing saved; esc quits to the start, the next goes home', async ({ page }) => {
  await page.goto(`/play/custom/builtin-warmup?e2e=1&seed=${SEED}&ms=1000&cd=20000`);
  await startPlaylist(page);
  await firstShot(page);
  await expect(page.getByTestId('countdown')).toBeVisible({ timeout: 6000 });
  await expect(page.getByTestId('countdown-drill')).toHaveText('flicks');
  await expect(page.getByTestId('countdown-seconds')).toHaveText(/^\d+$/);
  // The lock-lost event arrives first and React re-renders the overlay; then that same press's keydown,
  // built at the press (its timeStamp is the press's time) and delivered once the overlay is up.
  await page.evaluate(async () => {
    window.__aimverInput!.loseLock();
    const esc = new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' });
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    for (let i = 0; i < 30 && !document.querySelector('[data-testid="overlay"]'); i++) await frame();
    await frame();
    window.dispatchEvent(esc);
  });
  await expect(page.getByTestId('overlay')).toBeVisible();
  await expect(page.getByTestId('countdown')).toBeHidden();
  // paused before step 2 (the press that released the lock does not also quit), its settings frozen
  const heading = page.getByTestId('overlay').getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('paused · step 2 of 3');
  await page.waitForTimeout(500);
  await expect(heading).toHaveText('paused · step 2 of 3');
  await expect(page).toHaveURL(/\/play\/custom\/builtin-warmup/);
  expect(await storeCount(page, 'playlists')).toBe(0);
  expect(await storeCount(page, 'runs')).toBe(0);
  await expect(page.getByTestId('pause-settings')).toHaveCount(0);
  await expect(page.getByTestId('overlay-settings')).toHaveCount(0);
  await expect(page.getByTestId('overlay-quit')).toBeVisible();
  // esc on the paused overlay quits it: the start overlay again, nothing saved
  await page.keyboard.press('Escape');
  await expect(heading).toHaveText('warm-up');
  await expect(page.getByTestId('overlay-settings')).toBeVisible();
  await expect(page).toHaveURL(/\/play\/custom\/builtin-warmup/);
  expect(await storeCount(page, 'playlists')).toBe(0);
  expect(await storeCount(page, 'runs')).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/$/);
});

test('the keys line: esc home at the start, esc pause while the playlist plays, esc quit when paused', async ({ page }) => {
  await page.goto(URL);
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  const keys = page.locator('.keys');
  await expect(keys).toHaveText(/^R restart\s+F fullscreen\s+esc home$/);
  await startPlaylist(page);
  await expect(keys).toHaveText(/^R restart\s+F fullscreen\s+esc pause$/);
  await expect(keys.locator('b')).toHaveText(['R', 'F', 'esc']);
  await page.evaluate(() => window.__aimverInput!.loseLock());
  await expect(page.getByTestId('overlay').getByRole('heading', { level: 1 })).toHaveText('paused · step 1 of 3');
  await expect(keys).toHaveText(/^R restart\s+F fullscreen\s+esc quit$/);
});

test('an unknown preset id shows not found', async ({ page }) => {
  await page.goto('/play/custom/nope');
  await expect(page.getByText('not found')).toBeVisible();
});

test('a failed save still shows the result, without a new best', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', {
      configurable: true,
      get() {
        throw new Error('storage unavailable');
      },
    });
  });
  await page.goto(`/play/custom/builtin-warmup?e2e=1&seed=${SEED}&ms=1000&cd=${CD}`);
  await startPlaylist(page);
  for (let i = 0; i < 3; i++) await firstShotWhenWaiting(page);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: PLAYLIST_TIMEOUT });
  await expect(page.getByTestId('result-row')).toHaveCount(3);
  await expect(page.getByTestId('result-total')).toHaveText(/^\d+\.\d$/);
  // settled: the best is filled in only after the save attempt returns
  await page.waitForTimeout(500);
  await expect(page.getByTestId('result')).not.toContainText('new best');
  await expect(page.getByTestId('result-best')).toHaveText('-');
  await expect(page.getByTestId('result-diff')).toHaveCount(0);
});

test('R mid-playlist starts it again from its first step, waiting, with nothing saved', async ({ page }) => {
  await page.goto(URL);
  await startPlaylist(page);
  await firstShot(page);
  await expect(page.getByTestId('countdown-drill')).toHaveText('flicks', { timeout: MS + 5000 });
  await firstShotWhenWaiting(page, NEXT_STEP_TIMEOUT);
  await expect(page.getByTestId('hud-step')).toHaveText('2 / 3');
  await page.keyboard.press('r');
  await expect(page.getByTestId('hud-step')).toHaveText('1 / 3');
  await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', 'first shot');
  await expect(page.getByTestId('hud')).toContainText('score');
  await expect(page.getByTestId('hud-time')).toHaveText('3.0');
  await expect(page.getByTestId('overlay')).toBeHidden();
  await page.waitForTimeout(500);
  await expect(page.getByTestId('hud-time')).toHaveText('3.0');
  expect(await storeCount(page, 'runs')).toBe(0);
  for (let i = 0; i < 3; i++) await firstShotWhenWaiting(page, NEXT_STEP_TIMEOUT);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: PLAYLIST_TIMEOUT });
  expect(await storeCount(page, 'playlists')).toBe(1);
});

test('countdown: the first step counts down; each later one at once, over its targets, naming it, deaf to clicks', async ({ page }) => {
  await withStart(page, 'countdown');
  await page.goto(`/play/custom/builtin-warmup?e2e=1&seed=${SEED}&ms=1000&cd=1500`);
  await startPlaylist(page);
  await expect(page.getByTestId('start-cue')).toHaveText(/^[12]$/);
  await expect(page.getByTestId('start-note')).toBeHidden();
  await expect(page.getByTestId('hud-time')).toHaveText('1.0');
  await expect(page.getByTestId('start-cue')).toBeHidden({ timeout: 4000 });
  // The next step's countdown is the only pause: no separate one before it. It names the next step after
  // the finished one's score and accuracy (no last time on a first run).
  await expect(page.getByTestId('start-note')).toHaveText(/^gridshot \d+ · \d+% · next flicks$/, { timeout: 5000 });
  await expect(page.getByTestId('hud-step')).toHaveText('2 / 3');
  await expect(page.getByTestId('start-cue')).toHaveText(/^[12]$/);
  await expect(page.getByTestId('countdown')).toBeHidden();
  await expect(page.getByTestId('hud')).toBeVisible();
  await expect(page.getByTestId('hud')).toContainText('hits');
  // clicks during it neither start the step nor count
  await page.evaluate(() => {
    for (let i = 0; i < 5; i++) window.__aimverInput!.emitDown(performance.now());
  });
  await expect(page.getByTestId('hud-primary')).toHaveText('0');
  await expect(page.getByTestId('hud-secondary')).toHaveText('0%');
  await expect(page.getByTestId('hud-time')).toHaveText('1.0');
  await expect(page.getByTestId('start-cue')).toHaveText(/^[12]$/);
  await expect(page.getByTestId('start-cue')).toBeHidden({ timeout: 4000 });
  await expect(page.getByTestId('start-note')).toBeHidden();
  await expect(page.getByTestId('start-note')).toHaveText(/^flicks \d+\.\d\d · \d+% · next tracking$/, { timeout: 5000 });
  await expect(page.getByTestId('countdown')).toBeHidden();
  await expect(page.getByTestId('result')).toBeVisible({ timeout: PLAYLIST_TIMEOUT + 6000 });
  await expect(page.getByTestId('result-row')).toHaveCount(3);
});

test('first shot, a two-step playlist: each step waits for its own first shot, and the in-run HUD between them still names the next drill as before (lowercase)', async ({ page }) => {
  await page.goto(`/play/custom/builtin-precision?e2e=1&seed=${SEED}&ms=${MS}&cd=${CD}`);
  await expect(page.getByText('click a circle to start', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'precision', exact: true })).toBeVisible();
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await pastLockGuard(page);
  await firstShotWhenWaiting(page);
  await expect(page.getByTestId('hud-step')).toHaveText('1 / 2');
  // the in-run HUD names the next drill as it always did (its labels are not part of this pass)
  await expect(page.getByTestId('countdown-drill')).toHaveText('flicks', { timeout: MS + 5000 });
  await firstShotWhenWaiting(page, NEXT_STEP_TIMEOUT);
  await expect(page.getByTestId('hud-step')).toHaveText('2 / 2');
  await expect(page.getByTestId('result')).toBeVisible({ timeout: PLAYLIST_TIMEOUT });
});

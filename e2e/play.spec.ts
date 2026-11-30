import { expect, test, type Page } from '@playwright/test';
import { degPerCount } from '../src/sens';
import { anglesTo, Run, RULES_VERSION, type DrillId } from '../src/sim';
import { DEFAULT_SETTINGS } from '../src/store';

/** Short run for tests that only wait for the result. */
const MS = 1500;
const URL = `/play/gridshot?e2e=1&seed=1&ms=${MS}`;
/** Runs whose scripted input must not race the end of the run, even on a loaded machine. */
const SCRIPTED_MS = 8000;
const SCRIPTED_URL = `/play/gridshot?e2e=1&seed=1&ms=${SCRIPTED_MS}`;

/** Saved run count, read straight from IndexedDB without creating the database. */
function savedRuns(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    if (!dbs.some((d) => d.name === 'aimver')) return 0;
    return new Promise<number>((resolve, reject) => {
      const req = indexedDB.open('aimver');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('runs')) {
          db.close();
          resolve(0);
          return;
        }
        const count = db.transaction('runs').objectStore('runs').count();
        count.onsuccess = () => {
          db.close();
          resolve(count.result);
        };
        count.onerror = () => reject(count.error);
      };
    });
  });
}

async function startRun(page: Page): Promise<void> {
  // The prompt is rendered only once the engine is ready, so seeing it means a click will start.
  await expect(page.getByText('click to start')).toBeVisible();
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
}

/** Mouse counts that aim at each drill's first listed target in turn, hitting `n` times, from a local mirror of the run (same seed and sens). */
function hitScript(drill: DrillId, n: number): [number, number][] {
  const k = degPerCount(DEFAULT_SETTINGS.cm360, DEFAULT_SETTINGS.mice[0].dpi);
  const mirror = new Run({ drill, seed: 1, durationMs: SCRIPTED_MS, degPerCount: k });
  const script: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = mirror.targets()[0];
    const want = anglesTo(t.x, t.y, t.z);
    const dx = Math.round(-(want.yaw - mirror.aim.yaw) / k);
    const dy = Math.round(-(want.pitch - mirror.aim.pitch) / k);
    mirror.move(0, dx, dy);
    mirror.down(0);
    script.push([dx, dy]);
  }
  expect(mirror.result().hits).toBe(n);
  return script;
}

/** Sends the moves, clicking after each; `prime` first sends the movement sample dropped after the lock. */
function emitHits(page: Page, moves: [number, number][], prime = false): Promise<void> {
  return page.evaluate(
    ({ moves, prime }) => {
      const input = window.__aimverInput!;
      if (prime) input.emitMove(performance.now(), 0, 0);
      for (const [dx, dy] of moves) {
        input.emitMove(performance.now(), dx, dy);
        input.emitDown(performance.now());
      }
    },
    { moves, prime },
  );
}

/** A click where the last hit target was: it has moved, so this misses. */
function emitMiss(page: Page): Promise<void> {
  return page.evaluate(() => window.__aimverInput!.emitDown(performance.now()));
}

test('gridshot shows a running score, plays to a result and records a personal best', async ({ page }) => {
  await page.goto(SCRIPTED_URL);
  await startRun(page);
  const script = hitScript('gridshot', 5);

  await emitHits(page, script.slice(0, 2), true);
  await expect(page.getByTestId('hud-primary')).toHaveText('200');
  await emitMiss(page);
  await expect(page.getByTestId('hud-primary')).toHaveText('150');
  await expect(page.getByTestId('hud-secondary')).toHaveText('67%');
  await emitHits(page, script.slice(2));
  await expect(page.getByTestId('hud-primary')).toHaveText('450');
  await emitMiss(page);
  await expect(page.getByTestId('hud-primary')).toHaveText('400');

  await expect(page.getByTestId('result')).toBeVisible({ timeout: SCRIPTED_MS + 5000 });
  await expect(page.getByTestId('result-score')).toHaveText('400');
  await expect(page.getByTestId('result-accuracy')).toHaveText('71.4%');
  await expect(page.getByTestId('result-best')).toHaveText('400');
  await expect(page.getByRole('button', { name: 'restart' })).toBeVisible();
  expect(await savedRuns(page)).toBe(1);
  const [saved] = await savedSummaries(page);
  expect(saved.rules).toBe(RULES_VERSION);

  await page.reload();
  await expect(page.getByTestId('overlay-best')).toHaveText('400');
});

test('precision plays to a result with a running score', async ({ page }) => {
  await page.goto(`/play/precision?e2e=1&seed=1&ms=${SCRIPTED_MS}`);
  await startRun(page);
  await emitHits(page, hitScript('precision', 4), true);
  await expect(page.getByTestId('hud-primary')).toHaveText('400');
  await emitMiss(page);
  await expect(page.getByTestId('hud-primary')).toHaveText('350');
  await expect(page.getByTestId('result')).toBeVisible({ timeout: SCRIPTED_MS + 5000 });
  await expect(page.getByTestId('result-score')).toHaveText('350');
  await expect(page.getByTestId('result-accuracy')).toHaveText('80.0%');
});

test('flicks plays to a result, showing hits during the run', async ({ page }) => {
  await page.goto(`/play/flicks?e2e=1&seed=1&ms=${SCRIPTED_MS}`);
  await startRun(page);
  await emitHits(page, hitScript('flicks', 4), true);
  await emitMiss(page);
  await expect(page.getByTestId('hud-primary')).toHaveText('4');
  await expect(page.getByTestId('hud-secondary')).toHaveText('80%');
  await expect(page.getByTestId('result')).toBeVisible({ timeout: SCRIPTED_MS + 5000 });
  await expect(page.getByTestId('result-score')).toHaveText(/^\d+\.\d{2} bits\/s$/);
  await expect(page.getByTestId('result-accuracy')).toHaveText('80.0%');
});

test('tracking plays to a result', async ({ page }) => {
  await page.goto(`/play/tracking?e2e=1&seed=1&ms=${MS}`);
  await startRun(page);
  await page.evaluate(() => {
    const input = window.__aimverInput!;
    input.emitMove(performance.now(), 0, 0);
    input.emitMove(performance.now(), 10, 0);
  });
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
  await expect(page.getByTestId('result-score')).toHaveText(/^\d+\.\d%$/);
  await expect(page.getByTestId('result-accuracy')).toHaveCount(0);
});

test('losing the lock mid-run returns to the overlay and saves nothing', async ({ page }) => {
  await page.goto(SCRIPTED_URL);
  const before = await savedRuns(page);
  await startRun(page);
  await page.evaluate(() => {
    const input = window.__aimverInput!;
    input.emitMove(performance.now(), 0, 0);
    input.emitDown(performance.now());
    input.loseLock();
  });
  await expect(page.getByTestId('overlay')).toBeVisible();
  await page.waitForTimeout(SCRIPTED_MS + 500);
  await expect(page.getByTestId('result')).toBeHidden();
  expect(await savedRuns(page)).toBe(before);
});

/** Saved run summaries, read straight from IndexedDB. */
function savedSummaries(page: Page): Promise<{ raw: boolean; rules?: number }[]> {
  return page.evaluate(
    () =>
      new Promise<{ raw: boolean; rules?: number }[]>((resolve, reject) => {
        const req = indexedDB.open('aimver');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const all = db.transaction('runs').objectStore('runs').getAll();
          all.onsuccess = () => {
            db.close();
            resolve(all.result as { raw: boolean }[]);
          };
          all.onerror = () => reject(all.error);
        };
      }),
  );
}

async function expectPlayingThenResult(page: Page): Promise<void> {
  await expect(page.getByTestId('result')).toBeHidden();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
}

test('restart from the result view by the control, R and Tab', async ({ page }) => {
  await page.goto(URL);
  await startRun(page);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });

  await page.getByRole('button', { name: 'restart' }).click();
  await expectPlayingThenResult(page);

  await page.keyboard.press('r');
  await expectPlayingThenResult(page);

  await page.keyboard.press('Tab');
  await expectPlayingThenResult(page);
  await expect.poll(() => savedRuns(page)).toBe(4);
});

test('without raw input the notice shows and the run is saved as not raw', async ({ page }) => {
  await page.goto(`${URL}&raw=0`);
  await expect(page.getByText('raw input unavailable')).toBeVisible();
  await startRun(page);
  await expect(page.getByText('raw input unavailable')).toBeVisible();
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
  await expect(page.getByTestId('result-best')).not.toHaveText('-');
  const runs = await savedSummaries(page);
  expect(runs).toHaveLength(1);
  expect(runs[0].raw).toBe(false);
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
  await page.goto(URL);
  await startRun(page);
  await page.evaluate(() => {
    const input = window.__aimverInput!;
    input.emitMove(performance.now(), 0, 0);
    input.emitMove(performance.now(), 0, -100000); // straight up, off the grid: a miss
    input.emitDown(performance.now());
  });
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
  await expect(page.getByTestId('result-score')).toHaveText('0');
  // settled: the best is filled in only after the save attempt returns
  await page.waitForTimeout(500);
  await expect(page.getByTestId('result')).not.toContainText('new best');
  await expect(page.getByTestId('result-best')).toHaveText('-');
});

test('an unknown drill shows not found', async ({ page }) => {
  await page.goto('/play/nope');
  await expect(page.getByText('not found')).toBeVisible();
});

test('a click as early as possible after navigation still starts a run', async ({ page }) => {
  await page.goto(URL, { waitUntil: 'commit' });
  // Poll for the prompt and click the instant it exists; it is rendered only once the engine is ready.
  await page.getByText('click to start').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await expect(page.getByTestId('hud-time')).toBeVisible();
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
});

test('esc on the overlay goes home', async ({ page }) => {
  await page.goto(URL);
  await expect(page.getByText('click to start')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/$/);
});

test('esc on the result view goes home', async ({ page }) => {
  await page.goto(URL);
  await startRun(page);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/$/);
});

test('the home link on the overlay navigates without starting or saving a run', async ({ page }) => {
  await page.goto(URL);
  await expect(page.getByText('click to start')).toBeVisible();
  await page.getByRole('link', { name: 'home' }).click();
  await expect(page).toHaveURL(/\/$/);
  expect(await savedRuns(page)).toBe(0);
});

test('the home link on the result view navigates home', async ({ page }) => {
  await page.goto(URL);
  await startRun(page);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
  await page.getByRole('link', { name: 'home' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('esc delivered to the page during a run does not leave it', async ({ page }) => {
  await page.goto(SCRIPTED_URL);
  await startRun(page);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('hud-time')).toBeVisible();
  await expect(page).toHaveURL(/\/play\/gridshot/);
});

test('esc right after a run aborts does not leave; a later esc does', async ({ page }) => {
  await page.goto(SCRIPTED_URL);
  await startRun(page);
  // The lock-lost event arrives first and React re-renders the overlay; then that same press's keydown.
  await page.evaluate(async () => {
    window.__aimverInput!.loseLock();
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    for (let i = 0; i < 30 && !document.querySelector('[data-testid="overlay"]'); i++) await frame();
    await frame();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }));
  });
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/play\/gridshot/);
  await expect(page.getByTestId('overlay')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/$/);
});

import { expect, test, type Page } from '@playwright/test';
import { degPerCount } from '../src/sens';
import { anglesTo, Run } from '../src/sim';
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

test('gridshot plays to a result and records a personal best', async ({ page }) => {
  await page.goto(SCRIPTED_URL);
  await startRun(page);

  // Mirror the run locally (same seed and sens) to aim at each target in turn.
  const k = degPerCount(DEFAULT_SETTINGS.cm360, DEFAULT_SETTINGS.mice[0].dpi);
  const mirror = new Run({ drill: 'gridshot', seed: 1, durationMs: SCRIPTED_MS, degPerCount: k });
  const script: [number, number][] = [];
  for (let i = 0; i < 5; i++) {
    const t = mirror.targets()[0];
    const want = anglesTo(t.x, t.y, t.z);
    const dx = Math.round(-(want.yaw - mirror.aim.yaw) / k);
    const dy = Math.round(-(want.pitch - mirror.aim.pitch) / k);
    mirror.move(0, dx, dy);
    mirror.down(0);
    script.push([dx, dy]);
  }
  expect(mirror.result().hits).toBe(5);

  await page.evaluate((moves) => {
    const input = window.__aimverInput!;
    input.emitMove(performance.now(), 0, 0); // first sample after lock is dropped by design
    for (const [dx, dy] of moves) {
      input.emitMove(performance.now(), dx, dy);
      input.emitDown(performance.now());
    }
    input.emitDown(performance.now()); // the aim is now off every target: one miss
  }, script);
  await expect(page.getByTestId('hud-primary')).toHaveText('5');

  await expect(page.getByTestId('result')).toBeVisible({ timeout: SCRIPTED_MS + 5000 });
  const score = await page.getByTestId('result-score').textContent();
  expect(Number(score)).toBeGreaterThan(0);
  expect(score).toBe((5 * (5 / 6)).toFixed(1));
  await expect(page.getByTestId('result-accuracy')).toHaveText('83.3%');
  await expect(page.getByTestId('result-best')).toHaveText(score!);
  await expect(page.getByRole('button', { name: 'restart' })).toBeVisible();
  expect(await savedRuns(page)).toBe(1);

  await page.reload();
  await expect(page.getByTestId('overlay-best')).toHaveText(score!);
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
function savedSummaries(page: Page): Promise<{ raw: boolean }[]> {
  return page.evaluate(
    () =>
      new Promise<{ raw: boolean }[]>((resolve, reject) => {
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
    input.emitDown(performance.now());
  });
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
  await expect(page.getByTestId('result-score')).toHaveText('0.0');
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

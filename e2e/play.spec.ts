import { expect, test, type Page } from '@playwright/test';
import { degPerCount } from '../src/sens';
import { anglesTo, Run } from '../src/sim';
import { DEFAULT_SETTINGS } from '../src/store';

const MS = 1500;
const URL = `/play/gridshot?e2e=1&seed=1&ms=${MS}`;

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
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
}

test('gridshot plays to a result and records a personal best', async ({ page }) => {
  await page.goto(URL);
  await expect(page.getByText('click to start')).toBeVisible();
  await startRun(page);

  // Mirror the run locally (same seed and sens) to aim at each target in turn.
  const k = degPerCount(DEFAULT_SETTINGS.cm360, DEFAULT_SETTINGS.mice[0].dpi);
  const mirror = new Run({ drill: 'gridshot', seed: 1, durationMs: MS, degPerCount: k });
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

  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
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
  await page.goto(URL);
  const before = await savedRuns(page);
  await startRun(page);
  await page.evaluate(() => {
    const input = window.__aimverInput!;
    input.emitMove(performance.now(), 0, 0);
    input.emitDown(performance.now());
    input.loseLock();
  });
  await expect(page.getByTestId('overlay')).toBeVisible();
  await page.waitForTimeout(MS + 500);
  await expect(page.getByTestId('result')).toBeHidden();
  expect(await savedRuns(page)).toBe(before);
});

test('an unknown drill shows not found', async ({ page }) => {
  await page.goto('/play/nope');
  await expect(page.getByText('not found')).toBeVisible();
});

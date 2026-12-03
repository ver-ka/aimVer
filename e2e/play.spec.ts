import { expect, test, type Page } from '@playwright/test';
import { degPerCount } from '../src/sens';
import { anglesTo, CLUSTERS_CAP_MS, Run, RULES_VERSION, type DrillId } from '../src/sim';
import { DEFAULT_SETTINGS } from '../src/store';
import { noSentences } from './helpers';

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
function hitScript(drill: DrillId, n: number, durationMs = SCRIPTED_MS): [number, number][] {
  const k = degPerCount(DEFAULT_SETTINGS.cm360, DEFAULT_SETTINGS.mice[0].dpi);
  const mirror = new Run({ drill, seed: 1, durationMs, degPerCount: k });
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

/** The run graph has been drawn, with its axis label. */
async function expectGraph(page: Page, label: string): Promise<void> {
  await expect(page.getByTestId('result-graph').locator('svg')).toBeVisible();
  await expect(page.getByTestId('graph-label')).toHaveText(label);
  await expect(page.getByTestId('result-graph').locator('path.rv-line')).toHaveCount(1);
}

/** The secondary numbers shown, by name, each a number (with its unit) or -. */
async function expectStats(page: Page, names: string[]): Promise<void> {
  await expect(page.getByTestId('result').locator('[data-testid^="result-stat-"]')).toHaveCount(names.length);
  for (const n of names) await expect(page.getByTestId(`result-stat-${n}`)).toHaveText(/^(-|\d+(\.\d+)?(%|°| ms| s| bits\/s)?)$/);
}

/** Hit and miss dots on the hit map. */
async function expectHitMap(page: Page, hits: number, misses: number): Promise<void> {
  const map = page.getByTestId('result-hitmap');
  await expect(map).toBeVisible();
  await expect(map.getByTestId('hitmap-hit')).toHaveCount(hits);
  await expect(map.getByTestId('hitmap-miss')).toHaveCount(misses);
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
  await expectGraph(page, 'kills/s');
  await expectHitMap(page, 5, 2);
  await expect(page.getByTestId('hitmap-bias')).toHaveCount(1);
  await expectStats(page, ['hits', 'misses', 'kps', 'kill', 'consistency']);
  await expect(page.getByTestId('result-stat-hits')).toHaveText('5');
  await expect(page.getByTestId('result-stat-misses')).toHaveText('2');
  await expect(page.getByTestId('result-diff')).toHaveCount(0);
  await expect(page.getByTestId('result')).toContainText('new best');
  await noSentences(page);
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
  await expectGraph(page, 'kills/s');
  await expectHitMap(page, 4, 1);
  await expectStats(page, ['hits', 'misses', 'kps', 'kill', 'consistency']);
  await expect(page.getByTestId('result-stat-hits')).toHaveText('4');
  await expect(page.getByTestId('result-stat-misses')).toHaveText('1');
  await noSentences(page);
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
  await expectGraph(page, 'flick ms');
  await expectHitMap(page, 3, 1); // the opening centre hit is no flick and is not drawn
  await expectStats(page, ['hits', 'misses', 'throughput', 'flick', 'error', 'consistency']);
  await expect(page.getByTestId('result-stat-hits')).toHaveText('4');
  await expect(page.getByTestId('result-stat-misses')).toHaveText('1');
  await expect(page.getByTestId('result-stat-error')).toHaveText(/^\d+\.\d{2}°$/);
  await noSentences(page);
});

test('clusters plays to its count: points falling with time and kills of 150, then the result', async ({ page }) => {
  // No length override: a clusters run is its 120 s cap long and ends on its 150th kill.
  await page.goto('/play/clusters?e2e=1&seed=1');
  await expect(page.getByTestId('hud-primary')).toHaveText('0');
  await expect(page.getByTestId('hud-kills')).toHaveText('0 / 150');
  await expect(page.getByTestId('hud-time')).toHaveCount(0);
  await startRun(page);
  await expect(page.getByTestId('hud')).toContainText('score');
  await expect(page.getByTestId('hud')).toContainText('kills');
  const script = hitScript('clusters', 150, CLUSTERS_CAP_MS);
  await emitHits(page, script.slice(0, 47), true);
  await expect(page.getByTestId('hud-kills')).toHaveText('47 / 150');
  await emitMiss(page);
  await expect(page.getByTestId('hud-secondary')).toHaveText('98%');
  // +10 a hit, -5 a miss, then it drains with time: the points fall with no input.
  const shown = Number(await page.getByTestId('hud-primary').innerText());
  expect(shown).toBeGreaterThan(300);
  expect(shown).toBeLessThanOrEqual(465);
  await expect.poll(async () => Number(await page.getByTestId('hud-primary').innerText())).toBeLessThan(shown);
  await emitHits(page, script.slice(47));

  await expect(page.getByTestId('result')).toBeVisible({ timeout: 5000 });
  await expect(page.getByTestId('result').locator('.rv-len')).toHaveText('150 kills');
  await expect(page.getByTestId('result-score')).toHaveText(/^\d+$/);
  await expect(page.getByTestId('result-accuracy')).toHaveText('99.3%');
  await expectGraph(page, 'score');
  await expectHitMap(page, 150, 1);
  await expectStats(page, ['time', 'hits', 'misses', 'kill', 'consistency']);
  await expect(page.getByTestId('result-stat-hits')).toHaveText('150');
  await expect(page.getByTestId('result-stat-misses')).toHaveText('1');
  await expect(page.getByTestId('result-stat-time')).toHaveText(/^\d+\.\d{2} s$/);
  await expect(page.getByTestId('result')).toContainText('new best');
  await noSentences(page);

  // Saved at its cap, with when it ended; the score is 10 a hit, -5 a miss, -10 a second to that end.
  const [saved] = (await savedSummaries(page)) as unknown as { drill: string; durationMs: number; endedAtMs: number; score: number; hits: number }[];
  expect(saved).toMatchObject({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS, hits: 150 });
  expect(saved.endedAtMs).toBeLessThan(CLUSTERS_CAP_MS);
  expect(saved.score).toBe(Math.max(0, Math.round(1500 - 5 - saved.endedAtMs / 100)));
  expect(saved.score).toBeGreaterThan(0);
  await expect(page.getByTestId('result-score')).toHaveText(String(saved.score));
  // The HUD's last frame shows the run as it ended: the same points, the whole count.
  await expect(page.getByTestId('hud-primary')).toHaveText(String(saved.score));
  await expect(page.getByTestId('hud-kills')).toHaveText('150 / 150');
  const time = (await page.getByTestId('result-stat-time').textContent())!.replace(/\s*s$/, '');
  expect(time).toBe((Math.floor(saved.endedAtMs / 10) / 100).toFixed(2));

  await page.reload();
  await expect(page.getByTestId('overlay-best')).toHaveText(String(saved.score));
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
  await expectGraph(page, 'on target %');
  await expect(page.getByTestId('result-hitmap')).toHaveCount(0);
  await expectStats(page, ['best-second', 'streak', 'consistency']);
  await expect(page.getByTestId('result-stat-best-second')).toHaveText(/^\d+%$/);
  await expect(page.getByTestId('result-stat-streak')).toHaveText(/^\d+\.\d s$/);
  await noSentences(page);
});

test('a second run shows its difference to the previous best', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto(SCRIPTED_URL);
  await startRun(page);
  await emitHits(page, hitScript('gridshot', 2), true);
  await expect(page.getByTestId('hud-primary')).toHaveText('200');
  await expect(page.getByTestId('result')).toBeVisible({ timeout: SCRIPTED_MS + 5000 });
  await expect(page.getByTestId('result-best')).toHaveText('200');
  await expect(page.getByTestId('result-diff')).toHaveCount(0);

  await page.getByRole('button', { name: 'restart' }).click();
  await expect(page.getByTestId('result')).toBeHidden();
  await emitHits(page, hitScript('gridshot', 3), true);
  await expect(page.getByTestId('hud-primary')).toHaveText('300');
  await expect(page.getByTestId('result')).toBeVisible({ timeout: SCRIPTED_MS + 5000 });
  await expect(page.getByTestId('result-score')).toHaveText('300');
  await expect(page.getByTestId('result-best')).toHaveText('300');
  await expect(page.getByTestId('result')).toContainText('new best');
  await expect(page.getByTestId('result-diff')).toHaveText('+100');
  await expect(page.getByTestId('result-diff')).toHaveClass(/rv-up/);
  await noSentences(page);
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

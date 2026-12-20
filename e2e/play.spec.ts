import { expect, test, type Page } from '@playwright/test';
import { degPerCount } from '../src/sens';
import { anglesTo, CLUSTERS_CAP_MS, replay, Run, RULES_VERSION, type DrillId, type RunLog } from '../src/sim';
import { DEFAULT_SETTINGS, SETTINGS_KEY } from '../src/store';
import { DASH } from '../src/app/components/dash';
import { CLICK_TO_START, COLD, declaredToken, firstShot, noSentences, pastLockGuard, playScript, textContrasts, withStart, withTheme } from './helpers';
import { scriptFor } from './scripts';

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
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await pastLockGuard(page);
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
  await expect(page.getByTestId('result-graph').locator('svg.rv-svg')).toBeVisible();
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

/** `#rrggbb` as the browser computes it. */
function rgbOf(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
}

for (const t of [
  { theme: 'tokyo night', mode: 'dark' },
  { theme: 'paper', mode: 'light' },
] as const) {
  test(`the result screen wears the theme: ${t.theme}`, async ({ page }) => {
    await withTheme(page, t);
    await page.goto(SCRIPTED_URL);
    await startRun(page);
    await emitHits(page, hitScript('gridshot', 2), true);
    await expect(page.getByTestId('result')).toBeVisible({ timeout: SCRIPTED_MS + 5000 });
    await expect(page.getByTestId('result')).toHaveCSS('background-color', rgbOf(declaredToken(t.theme, '--bg2')));
    await expect(page.getByTestId('hitmap-hit').first()).toHaveCSS('fill', rgbOf(declaredToken(t.theme, '--green')));
  });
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
  await noSentences(page, 'result');
  // The heading names the drill; the graph names its lines; Restart is the one filled button.
  await expect(page.getByTestId('result').getByRole('heading', { level: 1 })).toHaveText('gridshot');
  await expect(page.getByTestId('graph-legend').locator('li')).toHaveText(['average', 'every second', 'miss']);
  const restart = page.getByRole('button', { name: 'restart' });
  await expect(restart).toHaveCSS('background-color', rgbOf(declaredToken('ice', '--blue')));
  await expect(page.getByTestId('result').locator('.btn.primary')).toHaveCount(1);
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
  // Clusters draws one line (its score so far): nothing to name.
  await expect(page.getByTestId('graph-legend')).toHaveCount(0);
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
    input.emitDown(performance.now()); // tracking: the first click only starts it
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
  await pastLockGuard(page);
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

test('losing the lock mid-run returns to the overlay with the settings open, and saves nothing', async ({ page }) => {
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
  await expect(page.getByTestId('pause-settings')).toBeVisible();
  await expect(page.locator('.keys')).toContainText('esc close settings');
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

/** The run is waiting again (overlay and result gone); the first shot starts it and it plays to its result. */
async function expectPlayingThenResult(page: Page): Promise<void> {
  await expect(page.getByTestId('result')).toBeHidden();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', 'first shot');
  await firstShot(page);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
}

test('restart from the result view by the control, R and Tab', async ({ page }) => {
  await page.goto(URL);
  await startRun(page);
  await firstShot(page);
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
  await firstShot(page);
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
  // Only the drills' pages exist (each prerendered): any other is a 404.
  const res = await page.goto('/play/nope');
  expect(res?.status()).toBe(404);
  await expect(page.getByText('not found')).toBeVisible();
});

test('the start screen is not held behind a lazy loader: the page lists its arena code, three.js with it', async ({ request }) => {
  const html = await (await request.get('/play/gridshot')).text();
  // A client-only lazy loader leaves a Suspense boundary for the client to fill (<!--$!-->), whose
  // content React reveals up to 300 ms after its fallback.
  expect(html.includes('<!--$!-->')).toBe(false);
  const scripts = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
  const bodies = await Promise.all(scripts.map(async (src) => (await request.get(src)).text()));
  // three.js marks itself as window.__THREE__.
  expect(bodies.some((b) => b.includes('__THREE__'))).toBe(true);
});

test('a click as early as possible after navigation still starts a run', async ({ page }) => {
  await page.goto(URL, { waitUntil: 'commit' });
  // Poll for the prompt and click the instant it exists; it is rendered only once the engine is ready.
  await page.getByText(CLICK_TO_START).click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await expect(page.getByTestId('hud-time')).toBeVisible();
  await firstShot(page);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
});

test('esc on the overlay goes home', async ({ page }) => {
  await page.goto(URL);
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/$/);
});

test('esc on the result view goes home', async ({ page }) => {
  await page.goto(URL);
  await startRun(page);
  await firstShot(page);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/$/);
});

test('the home link on the overlay navigates without starting or saving a run', async ({ page }) => {
  await page.goto(URL);
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await page.getByRole('link', { name: 'home', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  expect(await savedRuns(page)).toBe(0);
});

test('the home link on the result view navigates home', async ({ page }) => {
  await page.goto(URL);
  await startRun(page);
  await firstShot(page);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
  await page.getByRole('link', { name: 'home' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('esc delivered to the page during a run does not leave it', async ({ page }) => {
  await page.goto(SCRIPTED_URL);
  await startRun(page);
  await firstShot(page); // a running run, not one waiting to start
  await expect(page.getByTestId('start-cue')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('hud-time')).toBeVisible();
  await expect(page).toHaveURL(/\/play\/gridshot/);
});

test('esc right after a run aborts does not leave; a later esc closes the settings, the next leaves', async ({ page }) => {
  await page.goto(SCRIPTED_URL);
  await startRun(page);
  await firstShot(page); // a running run, not one waiting to start
  await expect(page.getByTestId('start-cue')).toBeHidden();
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
  await expect(page.getByTestId('pause-settings')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pause-settings')).toBeHidden();
  await expect(page).toHaveURL(/\/play\/gridshot/);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/$/);
});

// Free aim before the start: the overlay click locks the mouse and shows the run waiting, its clock at 0.

/** The saved runs' logs, rebuilt as RunLogs from IndexedDB (typed arrays survive the trip as plain arrays). */
async function savedLogs(page: Page): Promise<RunLog[]> {
  const raw = await page.evaluate(
    () =>
      new Promise<{ cfg: RunLog['cfg']; n: number; t: number[]; dx: number[]; dy: number[]; kind: number[] }[]>((resolve, reject) => {
        const req = indexedDB.open('aimver');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const all = db.transaction('logs').objectStore('logs').getAll();
          all.onsuccess = () => {
            db.close();
            resolve(
              (all.result as { cfg: RunLog['cfg']; n: number; t: Float64Array; dx: Int32Array; dy: Int32Array; kind: Uint8Array }[]).map((l) => ({
                cfg: l.cfg,
                n: l.n,
                t: Array.from(l.t),
                dx: Array.from(l.dx),
                dy: Array.from(l.dy),
                kind: Array.from(l.kind),
              })),
            );
          };
          all.onerror = () => reject(all.error);
        };
      }),
  );
  return raw.map((l) => ({ cfg: l.cfg, n: l.n, t: Float64Array.from(l.t), dx: Int32Array.from(l.dx), dy: Int32Array.from(l.dy), kind: Uint8Array.from(l.kind) }));
}

/** The aim the arena last drew. */
function drawnAim(page: Page): Promise<{ yaw: number; pitch: number } | null> {
  return page.evaluate(() => (window.__aimverArena ? { ...window.__aimverArena.aim } : null));
}

const K = degPerCount(DEFAULT_SETTINGS.cm360, DEFAULT_SETTINGS.mice[0].dpi);

test('switch tracking: a scripted hold kills targets; the result shows kills and accuracy', async ({ page }) => {
  const cfg = { drill: 'switchtrack' as const, seed: 1, durationMs: SCRIPTED_MS, degPerCount: K };
  const { evs, score } = scriptFor(cfg);
  expect(score).toBeGreaterThan(0);
  expect(evs.some((e) => e[1] === 5)).toBe(true);
  await withStart(page, 'countdown');
  await page.goto(SCRIPTED_URL.replace('gridshot', 'switchtrack'));
  await playScript(page, evs, SCRIPTED_MS);
  await expect(page.getByTestId('result-score')).toHaveText(new RegExp(`^${score} kills?$`));
  await expect(page.getByTestId('hud-primary')).toHaveText(String(score));
  const accuracy = (await page.getByTestId('result-accuracy').textContent())!;
  expect(accuracy).toMatch(/^\d+(\.\d+)?%$/);
  expect(parseFloat(accuracy)).toBeGreaterThan(0);
  await expectStats(page, ['accuracy', 'kps', 'kill', 'consistency']);
  await expect(page.getByTestId('result-stat-accuracy')).toHaveText(/^\d+(\.\d+)?%$/);
  await expect(page.getByTestId('result-hitmap')).toHaveCount(0);
  await noSentences(page);
});

test('switch flicking: a scripted hold kills targets it rests on; the HUD and result show kills, with no hit map', async ({ page }) => {
  const cfg = { drill: 'switchflick' as const, seed: 1, durationMs: SCRIPTED_MS, degPerCount: K };
  const { evs, score } = scriptFor(cfg);
  expect(score).toBeGreaterThan(0);
  // a hold drill: one press at the start, one release at the end, and no click in between
  expect(evs.filter((e) => e[1] === 1)).toHaveLength(1);
  expect(evs.filter((e) => e[1] === 5)).toHaveLength(1);
  await withStart(page, 'countdown');
  await page.goto(SCRIPTED_URL.replace('gridshot', 'switchflick'));
  await playScript(page, evs, SCRIPTED_MS);
  await expect(page.getByTestId('result-score')).toHaveText(new RegExp(`^${score} kills?$`));
  // the HUD's last frame shows the kills
  await expect(page.getByTestId('hud-primary')).toHaveText(String(score));
  const accuracy = (await page.getByTestId('result-accuracy').textContent())!;
  expect(accuracy).toMatch(/^\d+(\.\d+)?%$/);
  expect(parseFloat(accuracy)).toBeGreaterThan(0);
  await expectStats(page, ['accuracy', 'kps', 'kill', 'consistency']);
  // no hit map and no miss marks: a hit or a miss is not a click here
  await expect(page.getByTestId('result-hitmap')).toHaveCount(0);
  await expect(page.getByTestId('graph-miss')).toHaveCount(0);
  await noSentences(page);
  // saved as a run under today's switching rules, its kills the hits and the shots
  const [saved] = (await savedSummaries(page)) as unknown as { drill: string; score: number; hits: number; shots: number; switchRules?: number }[];
  expect(saved).toMatchObject({ drill: 'switchflick', score, hits: score, shots: score, switchRules: 2 });
});

test('free aim turns the view before the start, with no clock running and nothing saved', async ({ page }) => {
  await page.goto(URL);
  await startRun(page);
  await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', 'first shot');
  await expect(page.getByTestId('hud-time')).toHaveText('1.5');
  await page.evaluate(() => {
    const input = window.__aimverInput!;
    input.emitMove(performance.now(), 0, 0); // the sample dropped after the lock
    input.emitMove(performance.now(), -400, 0);
    input.emitMove(performance.now(), 0, 250);
  });
  await expect.poll(() => drawnAim(page)).toEqual({ yaw: 400 * K, pitch: -250 * K });
  // longer than the run: the clock has not run
  await page.waitForTimeout(MS + 500);
  await expect(page.getByTestId('hud-time')).toHaveText('1.5');
  await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', 'first shot');
  await expect(page.getByTestId('result')).toBeHidden();
  expect(await savedRuns(page)).toBe(0);
  // and the run that follows starts from that aim, logged at run time 0
  await firstShot(page);
  await expect(page.getByTestId('start-cue')).toBeHidden();
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
  await expect.poll(() => savedRuns(page)).toBe(1);
  const [log] = await savedLogs(page);
  // the whole wait as one move at 0, then the opening shot
  expect(Array.from(log.t)).toEqual([0, 0]);
  expect(Array.from(log.kind)).toEqual([0, 1]);
  expect([log.dx[0], log.dy[0]]).toEqual([-400, 250]);
  const [saved] = (await savedSummaries(page)) as unknown as { score: number; shots: number }[];
  expect(replay(log)).toMatchObject({ score: saved.score, shots: saved.shots });
  expect(saved.shots).toBe(1);
});

test('first shot: the opening click starts the clock and is a shot, a hit when aimed at a target', async ({ page }) => {
  await page.goto(SCRIPTED_URL);
  await startRun(page);
  const [[dx, dy]] = hitScript('gridshot', 1);
  await page.evaluate(
    ([dx, dy]) => {
      const input = window.__aimverInput!;
      input.emitMove(performance.now(), 0, 0);
      input.emitMove(performance.now(), dx, dy);
    },
    [dx, dy],
  );
  await page.waitForTimeout(600);
  await expect(page.getByTestId('hud-time')).toHaveText('8.0');
  await expect(page.getByTestId('hud-primary')).toHaveText('0');
  await firstShot(page);
  await expect(page.getByTestId('hud-primary')).toHaveText('100');
  await expect(page.getByTestId('hud-secondary')).toHaveText('100%');
  await expect(page.getByTestId('start-cue')).toBeHidden();
  await expect(page.getByTestId('hud-time')).not.toHaveText('8.0');
  await expect(page.getByTestId('result')).toBeVisible({ timeout: SCRIPTED_MS + 5000 });
  await expect(page.getByTestId('result-stat-hits')).toHaveText('1');
  await expect(page.getByTestId('result-stat-misses')).toHaveText('0');
  await expect.poll(() => savedRuns(page)).toBe(1);
  const [log] = await savedLogs(page);
  expect(Array.from(log.t.slice(0, 2))).toEqual([0, 0]);
  expect(Array.from(log.kind.slice(0, 2))).toEqual([0, 1]);
});

test('the result paints its numbers first; its analysis follows', async ({ page }) => {
  // What the frame after the result view appears draws: the analysis's graph replays the whole log.
  await page.addInitScript(() => {
    const w = window as unknown as { __firstFrame: string | null };
    w.__firstFrame = null;
    new MutationObserver((_, observer) => {
      if (!document.querySelector('[data-testid="result"]')) return;
      observer.disconnect();
      requestAnimationFrame(() => {
        const has = (id: string) => document.querySelector(`[data-testid="${id}"]`) !== null;
        w.__firstFrame = `score ${has('result-score')} graph ${has('result-graph')}`;
      });
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(URL);
  await startRun(page);
  await firstShot(page);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
  await expectGraph(page, 'kills/s');
  await expectStats(page, ['hits', 'misses', 'kps', 'kill', 'consistency']);
  expect(await page.evaluate(() => (window as unknown as { __firstFrame: string | null }).__firstFrame)).toBe('score true graph false');
});

test('the sound is made before the start, which asks for the lock first and then resumes it; the first hit plays it', async ({ page }) => {
  // The audio calls in order: the context made, its sounds ready, the lock asked for, the context resumed, a sound played.
  await page.addInitScript(() => {
    const w = window as unknown as { __audio: string[] };
    w.__audio = [];
    const Context = window.AudioContext;
    window.AudioContext = class extends Context {
      constructor(options?: AudioContextOptions) {
        w.__audio.push('new');
        super(options);
      }
    };
    const resume = Context.prototype.resume;
    Context.prototype.resume = function () {
      w.__audio.push('resume');
      return resume.call(this);
    };
    // The sounds' buffers are made once the hit sound has loaded, just before they are ready.
    const createBuffer = BaseAudioContext.prototype.createBuffer;
    BaseAudioContext.prototype.createBuffer = function (...args: Parameters<typeof createBuffer>) {
      if (!w.__audio.includes('ready')) w.__audio.push('ready');
      return createBuffer.apply(this, args);
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args: Parameters<typeof start>) {
      w.__audio.push('play');
      return start.apply(this, args);
    };
  });
  const audio = () => page.evaluate(() => (window as unknown as { __audio: string[] }).__audio);
  await page.goto(SCRIPTED_URL);
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  // Made while the start screen sits idle, with no click yet.
  await expect.poll(audio).toEqual(['new', 'ready']);
  await page.evaluate(() => {
    const input = window.__aimverInput!;
    const lock = input.lock.bind(input);
    input.lock = (el) => {
      (window as unknown as { __audio: string[] }).__audio.push('lock');
      return lock(el);
    };
  });
  await startRun(page);
  expect(await audio()).toEqual(['new', 'ready', 'lock', 'resume']);
  const [[dx, dy]] = hitScript('gridshot', 1);
  await page.evaluate(
    ([dx, dy]) => {
      const input = window.__aimverInput!;
      input.emitMove(performance.now(), 0, 0);
      input.emitMove(performance.now(), dx, dy);
    },
    [dx, dy],
  );
  await firstShot(page);
  await expect(page.getByTestId('hud-primary')).toHaveText('100');
  await expect.poll(audio).toEqual(['new', 'ready', 'lock', 'resume', 'play']);
});

test('countdown: 3, 2, 1 over free aim, clicks during it do nothing, then the clock starts', async ({ page }) => {
  await withStart(page, 'countdown');
  await page.goto(URL);
  await startRun(page);
  await expect(page.getByTestId('start-cue')).toHaveText(/^[123]$/);
  await expect(page.getByTestId('start-cue')).toHaveCSS('font-size', '64px');
  const [[dx, dy]] = hitScript('gridshot', 1, MS);
  await page.evaluate(
    ([dx, dy]) => {
      const input = window.__aimverInput!;
      input.emitMove(performance.now(), 0, 0);
      input.emitMove(performance.now(), dx, dy);
      input.emitDown(performance.now()); // on a target, but the countdown runs: nothing
    },
    [dx, dy],
  );
  await expect(page.getByTestId('hud-primary')).toHaveText('0');
  await expect(page.getByTestId('hud-secondary')).toHaveText('0%');
  await expect(page.getByTestId('start-cue')).toHaveText('2', { timeout: 3000 });
  await expect(page.getByTestId('start-cue')).toHaveText('1', { timeout: 3000 });
  await expect(page.getByTestId('hud-time')).toHaveText('1.5');
  await expect(page.getByTestId('start-cue')).toBeHidden({ timeout: 3000 });
  await expect(page.getByTestId('hud-time')).not.toHaveText('1.5');
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
  await expect.poll(() => savedRuns(page)).toBe(1);
  const [log] = await savedLogs(page);
  expect(Array.from(log.kind)).toEqual([0]); // the aim, at 0; the click was not logged
  expect(log.t[0]).toBe(0);
  const [saved] = (await savedSummaries(page)) as unknown as { shots: number }[];
  expect(saved.shots).toBe(0);
});

test('the start cue sits at the top centre, clear of the targets, under countdown; under first shot it says nothing', async ({ page }) => {
  const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
  const view = page.viewportSize()!;
  await withStart(page, 'first shot');
  await page.goto(SCRIPTED_URL);
  await startRun(page);
  await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', 'first shot');
  await expect(page.getByTestId('start-cue')).toHaveText('');
  await withStart(page, 'countdown');
  await page.goto(SCRIPTED_URL);
  await startRun(page);
  await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', 'countdown');
  await expect(page.getByTestId('start-cue')).toHaveText(/^[123]$/);
  const cue = await box('start-cue');
  const hud = await box('hud');
  expect(Math.abs(cue.x + cue.width / 2 - view.width / 2)).toBeLessThanOrEqual(1);
  // large, its top at the HUD row's
  await expect(page.getByTestId('start-cue')).toHaveCSS('font-size', '64px');
  expect(Math.abs(cue.y - hud.y)).toBeLessThanOrEqual(1);
  // in the top eighth of the view, above the arena's target area
  expect(cue.y + cue.height).toBeLessThan(view.height / 8);
});

test('R and Tab while playing restart in place: the run waits again under the same lock, nothing saved', async ({ page }) => {
  await page.goto(SCRIPTED_URL);
  await startRun(page);
  await page.evaluate(() => {
    const input = window.__aimverInput!;
    const w = window as unknown as { __unlocks: number; __locks: number };
    w.__unlocks = 0;
    w.__locks = 0;
    const unlock = input.unlock.bind(input);
    const lock = input.lock.bind(input);
    input.unlock = () => {
      w.__unlocks++;
      unlock();
    };
    input.lock = (el) => {
      w.__locks++;
      return lock(el);
    };
  });
  const counts = () =>
    page.evaluate(() => {
      const w = window as unknown as { __unlocks: number; __locks: number };
      return { unlocks: w.__unlocks, locks: w.__locks };
    });
  await emitHits(page, hitScript('gridshot', 1), true);
  await expect(page.getByTestId('hud-primary')).toHaveText('100');
  await expect(page.getByTestId('hud-time')).not.toHaveText('8.0');

  await page.keyboard.press('r');
  await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', 'first shot');
  await expect(page.getByTestId('hud-primary')).toHaveText('0');
  await expect(page.getByTestId('hud-time')).toHaveText('8.0');
  await expect(page.getByTestId('overlay')).toBeHidden();
  await page.waitForTimeout(500);
  await expect(page.getByTestId('hud-time')).toHaveText('8.0');
  // the same seed in test mode, the aim back at centre: the same opening hit
  await emitHits(page, hitScript('gridshot', 1));
  await expect(page.getByTestId('hud-primary')).toHaveText('100');

  // Tab mid-run, and while waiting
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', 'first shot');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', 'first shot');
  expect(await counts()).toEqual({ unlocks: 0, locks: 0 });
  expect(await savedRuns(page)).toBe(0);
  await firstShot(page);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: SCRIPTED_MS + 5000 });
  expect(await savedRuns(page)).toBe(1);
});

test('esc while waiting returns to the overlay and saves nothing; a later esc goes home', async ({ page }) => {
  await page.goto(SCRIPTED_URL);
  await startRun(page);
  await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', 'first shot');
  await page.evaluate(() => window.__aimverInput!.emitMove(performance.now(), 300, 0));
  // Esc delivered to the page while waiting does not leave by itself...
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', 'first shot');
  await expect(page).toHaveURL(/\/play\/gridshot/);
  // ...the browser releases the lock on that press, then the keydown arrives
  await page.evaluate(async () => {
    window.__aimverInput!.loseLock();
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    for (let i = 0; i < 30 && !document.querySelector('[data-testid="overlay"]'); i++) await frame();
    await frame();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }));
  });
  await expect(page.getByTestId('overlay')).toBeVisible();
  await expect(page.getByTestId('start-cue')).toBeHidden();
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/play\/gridshot/);
  expect(await savedRuns(page)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pause-settings')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/$/);
});

test('the overlay opens the settings: a change there holds, keys typed into a field start nothing, a click beside the card starts', async ({ page }) => {
  await page.goto(SCRIPTED_URL);
  await expect(page.getByTestId('overlay-settings')).toBeVisible({ timeout: COLD });
  await page.getByTestId('overlay-settings').click();
  const card = page.getByTestId('pause-settings');
  await expect(card).toBeVisible();
  await expect(page.getByTestId('overlay')).toBeVisible();
  await card.getByRole('tab', { name: 'sens' }).click();
  const dpi = card.getByTestId('dpi');
  await dpi.fill('1600');
  await dpi.blur();
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.mice?.[0]?.dpi, SETTINGS_KEY)).toBe(1600);
  // R and Tab typed into a field type there: no run starts and the card stays
  await dpi.focus();
  await page.keyboard.press('r');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(300);
  await expect(card).toBeVisible();
  await expect(page.getByTestId('overlay')).toBeVisible();
  await expect(page.getByTestId('start-cue')).toBeHidden();
  // A click inside the card stays in it; one on the overlay beside it starts the run and closes the card
  await card.click({ position: { x: 20, y: 20 } });
  await expect(page.getByTestId('start-cue')).toBeHidden();
  await page.mouse.click(200, 450);
  await expect(page.getByTestId('overlay')).toBeHidden();
  await expect(card).toBeHidden();
  await pastLockGuard(page);
  await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', 'first shot');
});

// The start cue sits at the top centre, clear of the HUD's numbers at the left, at a phone's width too.
for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  test(`the start cue clears the HUD at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(URL);
    await startRun(page);
    await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', 'first shot');
    const read = await page.evaluate(() => {
      const rect = (e: Element) => e.getBoundingClientRect().toJSON() as { left: number; right: number; top: number; bottom: number };
      return {
        cue: rect(document.querySelector('[data-testid="start-cue"]')!),
        hud: [...document.querySelectorAll('[data-testid="hud"] > div')].map(rect),
        width: document.documentElement.clientWidth,
      };
    });
    expect(read.hud.length).toBeGreaterThan(1);
    for (const h of read.hud) {
      const apart = read.cue.right <= h.left || h.right <= read.cue.left || read.cue.bottom <= h.top || h.bottom <= read.cue.top;
      expect(apart, `the cue overlaps a HUD number (${JSON.stringify([read.cue, h])})`).toBe(true);
    }
    expect(read.cue.left >= 0 && read.cue.right <= read.width).toBe(true);
  });
}

test('the debug overlay: dashes before a run, the run\'s numbers after it', async ({ page }) => {
  await withStart(page, 'countdown');
  await page.goto('/play/gridshot?e2e=1&seed=1&ms=3000');
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await page.keyboard.press('Backquote');
  const debug = page.getByTestId('debug');
  await expect(debug).toBeVisible();
  const cells = () => debug.locator('> span').allInnerTexts();
  const rows = async () => {
    const all = await cells();
    return { labels: all.filter((_, i) => i % 2 === 0), values: all.filter((_, i) => i % 2 === 1) };
  };
  const LABELS = ['fps', '1% low', 'worst ms', 'dropped', 'refresh hz', 'script ms', 'gpu ms', 'input hz', 'draws', 'tris', 'desync'];
  const before = await rows();
  expect(before.labels).toEqual(LABELS);
  expect(before.values).toEqual(LABELS.map(() => DASH));

  // playScript sends the whole run at once, so the run would end on its first frame and leave no
  // interval to read. Let the countdown run for real frames, then send the end of the run.
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('start-cue')).toHaveText('3');
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    const input = window.__aimverInput!;
    const now = performance.now();
    input.emitMove(now, 0, 0); // the sample dropped after the lock
    input.emitMove(now + 7000, 0, 0); // past the countdown and the run's 3 s
  });
  await expect(page.getByTestId('result')).toBeVisible();
  // The overlay polls four times a second; it keeps the run's numbers on the result view.
  await expect(async () => {
    const after = await rows();
    const at = (label: string) => after.values[LABELS.indexOf(label)];
    for (const label of ['fps', '1% low', 'refresh hz', 'draws', 'tris']) expect(Number(at(label)), label).toBeGreaterThan(0);
    expect(at('dropped')).toMatch(/^\d+$/);
  }).toPass();
  expect((await rows()).labels).toEqual(LABELS);
  // The gpu row is a dash here: nothing renders once a run has ended, so no timer query completes (on any GPU, and headless Chromium has no timer extension besides).
  expect((await rows()).values[LABELS.indexOf('gpu ms')]).toBe(DASH);
  // desync is a word, on or off (off by default)
  expect((await rows()).values[LABELS.indexOf('desync')]).toBe('off');
  await noSentences(page, 'debug');
});

for (const lowLatency of [false, true]) {
  test(`the overlay shows desync: what the browser granted, with low latency ${lowLatency ? 'on' : 'off'}`, async ({ page }) => {
    // Record what the page asks for, apart from what it is given: a browser may ignore the request.
    await page.addInitScript((on) => {
      const w = window as unknown as { __asked: { desynchronized?: boolean }[] };
      w.__asked = [];
      localStorage.setItem('aimver.performance.v1', JSON.stringify({ renderScale: 1, antialias: true, fpsCounter: false, lowLatency: on }));
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<typeof get>) {
        if (args[0] === 'webgl2') w.__asked.push(args[1] as { desynchronized?: boolean });
        return get.apply(this, args) as ReturnType<typeof get>;
      } as typeof get;
    }, lowLatency);
    await withStart(page, 'countdown');
    await page.goto('/play/gridshot?e2e=1&seed=1&ms=3000');
    await expect(page.getByText(CLICK_TO_START)).toBeVisible();
    await page.keyboard.press('Backquote');
    const debug = page.getByTestId('debug');
    await expect(debug).toBeVisible();
    await page.getByTestId('overlay').click();
    await expect(page.getByTestId('start-cue')).toHaveText('3');
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      const input = window.__aimverInput!;
      const now = performance.now();
      input.emitMove(now, 0, 0);
      input.emitMove(now + 7000, 0, 0);
    });
    await expect(page.getByTestId('result')).toBeVisible();
    // the request is what the setting says; the row is what the context reports
    const asked = await page.evaluate(() => (window as unknown as { __asked: ({ desynchronized?: boolean } | undefined)[] }).__asked.filter((a) => a !== undefined));
    // (React may make the arena twice in development: every ask says the same)
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((a) => a.desynchronized === lowLatency)).toBe(true);
    const granted = await page.locator('canvas').evaluate((c: HTMLCanvasElement) => c.getContext('webgl2')?.getContextAttributes()?.desynchronized === true);
    const row = debug.locator('> span').filter({ hasText: /^desync$/ }).locator('xpath=following-sibling::span[1]');
    await expect(row).toHaveText(granted ? 'on' : 'off');
    // with the setting off nothing can be granted
    if (!lowLatency) expect(granted).toBe(false);
  });
}

/** The performance settings as this device stores them (src/store/performance.ts), set on the open page. */
function setFpsCounter(page: Page, on: boolean): Promise<void> {
  return page.evaluate((v) => localStorage.setItem('aimver.performance.v1', JSON.stringify({ renderScale: 1, antialias: true, fpsCounter: v })), on);
}

test('fps counter on: fps and a number during a run, empty on the result; off: empty throughout', async ({ page }) => {
  const fps = page.getByTestId('fps');
  const finish = async () => {
    await page.evaluate(() => {
      const input = window.__aimverInput!;
      const now = performance.now();
      input.emitMove(now, 0, 0); // the sample dropped after the lock
      input.emitMove(now + 20000, 0, 0); // past the run's end
    });
    await expect(page.getByTestId('result')).toBeVisible();
  };

  // the countdown start: the clock runs on real frames, and the scripted end of the run follows
  await withStart(page, 'countdown');
  // on, set after the page opened: the engine reads the store at each run start
  await page.goto(URL.replace(`ms=${MS}`, 'ms=8000'));
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await expect(fps).toHaveText('');
  await setFpsCounter(page, true);
  await startRun(page);
  await expect(fps).toHaveText(/^fps \d+$/);
  await finish();
  await expect(fps).toHaveText('');
  await noSentences(page, 'result');

  // off: nothing at all, through more than one 500 ms window
  await page.goto(URL.replace(`ms=${MS}`, 'ms=8000'));
  await setFpsCounter(page, false);
  await startRun(page);
  await page.waitForTimeout(1300);
  await expect(fps).toHaveText('');
  await finish();
  await expect(fps).toHaveText('');
});

test('the test hooks report draws', async ({ page }) => {
  await page.goto(URL);
  // the prompt shows once the engine exists, and the engine draws the idle view as it starts
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  const draws = () => page.evaluate(() => (window.__aimverArena?.draws ? { ...window.__aimverArena.draws } : null));
  await expect.poll(async () => (await draws())?.calls ?? 0).toBeGreaterThan(0);
  expect((await draws())!.triangles).toBeGreaterThan(0);
});

test('the overlay names the start: a circle under first shot, a click under countdown', async ({ page }) => {
  for (const [start, prompt] of [
    ['first shot', 'click a circle to start'],
    ['countdown', 'click to start'],
  ] as const) {
    await withStart(page, start);
    await page.goto(URL);
    await expect(page.getByText(prompt, { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'gridshot' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'home', exact: true })).toBeVisible();
    await noSentences(page, 'overlay');
    await page.getByTestId('overlay').click();
    await expect(page.getByTestId('overlay')).toBeHidden();
    await pastLockGuard(page);
    // under first shot the cue says nothing, it only waits; under countdown it counts
    await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', start);
    if (start === 'first shot') await expect(page.getByTestId('start-cue')).toHaveText('');
    else await expect(page.getByTestId('start-cue')).toHaveText(/^[123]$/);
  }
});

test('the keys line: key caps in bold, the words in lowercase', async ({ page }) => {
  await page.goto(URL);
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  const keys = page.locator('.keys');
  await expect(keys).toHaveText(/^R restart\s+F fullscreen\s+esc home$/);
  await expect(keys.locator('b')).toHaveText(['R', 'F', 'esc']);
  await page.getByTestId('overlay').click();
  await pastLockGuard(page);
  await expect(keys).toHaveText(/^R restart\s+F fullscreen\s+esc settings$/);
  await firstShot(page);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
  await expect(keys).toHaveText(/^R restart\s+F fullscreen\s+esc home$/);
});

// The overlay's text over the stage's own ground, the arena hidden: it must read in every page theme.
for (const t of [
  { theme: 'frost', mode: 'light' },
  { theme: 'paper', mode: 'light' },
  { theme: 'mint', mode: 'light' },
] as const) {
  test(`the overlay's text reads over the stage ground under ${t.theme}`, async ({ page }) => {
    await withTheme(page, t);
    await page.goto(URL);
    await expect(page.getByText(CLICK_TO_START)).toBeVisible();
    await page.addStyleTag({ content: 'canvas { visibility: hidden !important; }' });
    const reads = await textContrasts(page, '[data-testid=overlay]');
    expect(reads.length).toBeGreaterThan(2);
    for (const r of reads) expect(r.ratio, `${t.theme}: ${r.text}`).toBeGreaterThanOrEqual(4.5);
  });
}

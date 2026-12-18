import { expect, test, type Page } from '@playwright/test';
import { degPerCount } from '../src/sens';
import { anglesTo, Run, resolveParams } from '../src/sim';
import { DEFAULT_SETTINGS, SETTINGS_KEY, type RunSummary } from '../src/store';
import { TICKETS_KEY } from '../src/sync/tickets';
import { FLASHLIGHT_EDGE, FUNBOX_KEY, funboxConfig } from '../src/app/play/funbox';
import { fakeState, signedIn, useFake } from './account';
import { CLICK_TO_START, firstShot, noSentences, pastLockGuard, playScript } from './helpers';
import { seedHistory, summary } from './history-seed';
import { microEvs, scriptFor } from './scripts';

// The funbox: the picker at /funbox, and twisted runs on the play page (`?twist=&len=`). A funbox run is
// practice: it takes no ticket, goes to no board, and is saved with its twist, so no plain best sees it.

const K = degPerCount(DEFAULT_SETTINGS.cm360, DEFAULT_SETTINGS.mice[0].dpi);

/** The settings with this start (and anything else), stored before every load of the test. */
async function storeSettings(page: Page, over: Record<string, unknown> = {}): Promise<void> {
  const value = JSON.stringify({ ...DEFAULT_SETTINGS, ...over });
  await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [SETTINGS_KEY, value] as const);
}

function localRuns(page: Page): Promise<RunSummary[]> {
  return page.evaluate(
    () =>
      new Promise<RunSummary[]>((resolve, reject) => {
        const req = indexedDB.open('aimver');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('runs')) {
            db.close();
            resolve([]);
            return;
          }
          const all = db.transaction('runs').objectStore('runs').getAll();
          all.onsuccess = () => {
            db.close();
            resolve(all.result as RunSummary[]);
          };
          all.onerror = () => reject(all.error);
        };
      }),
  );
}

async function startRun(page: Page): Promise<void> {
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await pastLockGuard(page);
}

/** Counts that aim at gridshot's first listed target in turn (seed 1, the default sens), hitting `n` times. */
function hitScript(n: number): [number, number][] {
  const mirror = new Run({ drill: 'gridshot', seed: 1, durationMs: 60000, degPerCount: K });
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = mirror.targets()[0];
    const want = anglesTo(t.x, t.y, t.z);
    const dx = Math.round(-(want.yaw - mirror.aim.yaw) / K);
    const dy = Math.round(-(want.pitch - mirror.aim.pitch) / K);
    mirror.move(0, dx, dy);
    mirror.down(0);
    out.push([dx, dy]);
  }
  return out;
}

const group = (page: Page, name: string) => page.getByRole('group', { name, exact: true });
const pressed = (page: Page, name: string) => group(page, name).locator('[aria-pressed="true"]');
const flashC = (page: Page) => page.getByTestId('flashlight').evaluate((e) => Number((e as HTMLElement).style.getPropertyValue('--flash-c') || '1'));
const sky = (page: Page) => page.locator('[data-sky]').getAttribute('data-sky');

test.describe('the picker', () => {
  test('picker: drill, length and twist; tracking offers only tiny, mirrored and flashlight; play opens the run page with the pick', async ({ page }) => {
    await page.goto('/funbox');
    await expect(page).toHaveTitle('funbox · aimVer');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('funbox');
    // the defaults: gridshot, the settings' 30 s, its first twist
    await expect(pressed(page, 'drill')).toHaveText('gridshot');
    await expect(pressed(page, 'length')).toHaveText('30 s');
    await expect(group(page, 'twist').getByTestId('funbox-twist')).toHaveCount(7);
    await expect(pressed(page, 'twist')).toContainText('shrinking targets');
    // each twist a row: its name and what it does
    await expect(group(page, 'twist').getByTestId('funbox-twist').nth(4)).toContainText('tiny targets');
    await expect(group(page, 'twist').getByTestId('funbox-twist').nth(4)).toContainText('targets at 60% of their size');
    await noSentences(page, 'funbox');

    // tracking takes the variant twists and the flashlight only; the chosen shrinking falls back to its first
    await group(page, 'drill').getByRole('button', { name: 'tracking', exact: true }).click();
    await expect(group(page, 'twist').locator('.fb-name')).toHaveText(['tiny targets', 'mirrored aim', 'flashlight']);
    await expect(pressed(page, 'twist')).toContainText('tiny targets');
    await group(page, 'twist').getByRole('button', { name: /flashlight/ }).click();
    await expect(page.getByTestId('funbox-play')).toHaveAttribute('href', '/play/tracking?twist=flashlight&len=30');

    // clusters runs to its count: no length, 150 kills shown; a twist it takes is kept
    await group(page, 'drill').getByRole('button', { name: 'clusters' }).click();
    await expect(group(page, 'length')).toHaveCount(0);
    await expect(page.getByTestId('funbox-kills')).toHaveText('150 kills');
    await expect(pressed(page, 'twist')).toContainText('flashlight');
    await expect(page.getByTestId('funbox-play')).toHaveAttribute('href', '/play/clusters?twist=flashlight');

    // gridshot 15 s tiny, then play
    await group(page, 'drill').getByRole('button', { name: 'gridshot' }).click();
    await expect(pressed(page, 'twist')).toContainText('flashlight');
    await group(page, 'length').getByRole('button', { name: '15 s' }).click();
    await group(page, 'twist').getByRole('button', { name: /tiny targets/ }).click();
    await expect(page.getByTestId('funbox-pick')).toHaveText('tiny targets · gridshot');
    const play = page.getByTestId('funbox-play');
    await expect(play).toHaveAttribute('href', '/play/gridshot?twist=tiny&len=15');
    await expect(play.locator('svg')).toHaveCount(1);
    await play.click();
    await expect(page).toHaveURL(/\/play\/gridshot\?twist=tiny&len=15$/);
    await expect(page.getByTestId('overlay').getByRole('heading', { level: 1 })).toHaveText('gridshot');
    await expect(page.getByTestId('overlay-note')).toHaveText('15 s · tiny targets');
    await expect(page.getByTestId('hud-time')).toHaveText('15.0');

    // the pick is remembered, for the picker and the home card
    expect(JSON.parse((await page.evaluate((k) => localStorage.getItem(k), FUNBOX_KEY))!)).toEqual({ drill: 'gridshot', durationMs: 15000, twist: 'tiny' });
    await page.goto('/funbox');
    await expect(pressed(page, 'drill')).toHaveText('gridshot');
    await expect(pressed(page, 'length')).toHaveText('15 s');
    await expect(pressed(page, 'twist')).toContainText('tiny targets');
  });

  test('a remembered pick shows from the first paint: the defaults never flash before it', async ({ page }) => {
    await page.addInitScript((key) => {
      localStorage.setItem(key, JSON.stringify({ drill: 'precision', durationMs: 60000, twist: 'sudden' }));
      // every pressed button the page ever shows, from the first parse on
      const seen = new Set<string>();
      (window as unknown as { __pressed: Set<string> }).__pressed = seen;
      new MutationObserver(() => {
        for (const b of document.querySelectorAll('[aria-pressed="true"]')) if (b.checkVisibility({ visibilityProperty: true })) seen.add(b.textContent ?? '');
      }).observe(document, { subtree: true, childList: true, attributes: true });
    }, FUNBOX_KEY);
    await page.goto('/funbox');
    await expect(pressed(page, 'twist')).toContainText('one miss ends the run');
    await expect(pressed(page, 'drill')).toHaveText('precision');
    await expect(pressed(page, 'length')).toHaveText('60 s');
    const seen = await page.evaluate(() => [...(window as unknown as { __pressed: Set<string> }).__pressed]);
    expect(seen.some((t) => t === 'gridshot' || t === '30 s' || t.includes('shrinking targets'))).toBe(false);
  });

  test('tracking\'s flashlight row says what it does there: no streak', async ({ page }) => {
    await page.goto('/funbox');
    await group(page, 'drill').getByRole('button', { name: 'tracking', exact: true }).click();
    await expect(group(page, 'twist').getByTestId('funbox-twist').nth(2).locator('.fb-note')).toHaveText('only the crosshair is lit');
    await group(page, 'drill').getByRole('button', { name: 'gridshot' }).click();
    await expect(group(page, 'twist').getByTestId('funbox-twist').nth(6).locator('.fb-note')).toHaveText('only the crosshair is lit, tighter on a streak');
  });

  test('at 390 the rows keep their name, line and best inside the row', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/funbox');
    const rows = group(page, 'twist').getByTestId('funbox-twist');
    await expect(rows).toHaveCount(7);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    for (let i = 0; i < 7; i++) {
      const row = (await rows.nth(i).boundingBox())!;
      for (const part of ['.fb-name', '.fb-note']) {
        const b = (await rows.nth(i).locator(part).boundingBox())!;
        expect(b.x).toBeGreaterThanOrEqual(row.x);
        expect(b.x + b.width).toBeLessThanOrEqual(row.x + row.width + 0.5);
      }
    }
  });
});

test.describe('twisted runs', () => {
  test('a tiny run is labelled, saved with its twist, and takes no ticket', async ({ page }) => {
    // A 15 s gridshot best of 100 on the device, before any funbox run.
    await page.goto('/');
    await seedHistory(page, { runs: [summary({ id: 'plain', at: new Date(Date.now() - 3_600_000).toISOString(), durationMs: 15000, score: 100, hits: 1, shots: 1, accuracy: 1 })] });
    await storeSettings(page, { start: 'countdown', durationMs: 15000 });
    await useFake(page, signedIn('player'));
    await page.goto('/play/gridshot?e2e=1&seed=1&cd=300&twist=tiny&len=15');
    await expect(page.getByTestId('overlay-note')).toHaveText('15 s · tiny targets');
    await expect(page.getByText(CLICK_TO_START)).toBeVisible();
    // Whatever the sync engine did on load, the run itself takes and asks for nothing.
    await page.waitForTimeout(500);
    const pool = () => page.evaluate((key) => localStorage.getItem(key), TICKETS_KEY);
    const before = { pool: await pool(), mints: (await fakeState(page)).mints.length };
    const cfg = funboxConfig({ twist: 'tiny', durationMs: 15000 }, { drill: 'gridshot', seed: 1, durationMs: 15000, degPerCount: K, params: resolveParams('gridshot') });
    await playScript(page, microEvs(scriptFor(cfg).evs), 15000, 300);
    await expect(page.getByTestId('result')).toBeVisible();
    await expect(page.getByTestId('result').locator('.rv-len')).toHaveText('15 s · tiny targets');
    await expect(page.getByTestId('result-board')).toHaveCount(0);
    await expect(page.getByTestId('result-share')).toHaveCount(0);
    await noSentences(page, 'result');

    await expect.poll(async () => (await localRuns(page)).find((r) => r.id !== 'plain')?.twist).toBe('tiny');
    const mine = (await localRuns(page)).find((r) => r.id !== 'plain')!;
    expect(mine).toMatchObject({ drill: 'gridshot', durationMs: 15000, twist: 'tiny' });
    expect(mine.daily).toBeUndefined();
    expect(mine.score).toBeGreaterThan(100);
    // it goes up only as history: an unverified summary, no submission
    await expect.poll(async () => (await fakeState(page)).runs.map((r) => [r.summary.twist, r.verified]), { timeout: 15000 }).toEqual([['tiny', false]]);
    const after = await fakeState(page);
    expect(after.submissions).toEqual([]);
    expect(after.mints.length).toBe(before.mints);
    expect(await pool()).toBe(before.pool);

    // home's gridshot best at 15 s is still the plain run's
    await page.goto('/');
    await expect(page.getByTestId('best-gridshot')).toHaveText('100');
  });

  test('flashlight: the mask shows during the run only, centred, with the stage\'s sky dark', async ({ page }) => {
    // a light map: the stage's sky is light, and the flashlight turns it dark
    await storeSettings(page, { display: { ...DEFAULT_SETTINGS.display, map: { ...DEFAULT_SETTINGS.display.map, theme: 'light' } } });
    // guard: a plain run has no mask
    await page.goto('/play/gridshot?e2e=1&seed=1&ms=1500');
    await startRun(page);
    await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', 'first shot');
    await expect(page.getByTestId('flashlight')).toHaveCount(0);
    expect(await sky(page)).toBe('light');

    await page.goto('/play/gridshot?e2e=1&seed=1&ms=6000&twist=flashlight');
    await expect(page.getByTestId('overlay-note')).toHaveText('6 s · flashlight');
    await expect(page.getByTestId('flashlight')).toHaveCount(0);
    expect(await sky(page)).toBe('light');
    await startRun(page);
    const mask = page.getByTestId('flashlight');
    await expect(mask).toBeVisible();
    expect(await sky(page)).toBe('dark');
    // the whole stage, lit at its centre, over the arena and under the crosshair and HUD
    const box = (await mask.boundingBox())!;
    const vp = page.viewportSize()!;
    expect(box).toEqual({ x: 0, y: 0, width: vp.width, height: vp.height });
    const bg = await mask.evaluate((e) => getComputedStyle(e).backgroundImage);
    expect(bg).toContain('radial-gradient');
    // centred: the browser writes `circle at 50% 50%` back as plain `circle`, centred by default
    expect(bg).toMatch(/^radial-gradient\(circle(?: at (?:50% 50%|center(?: center)?))?, rgba\(0, 0, 0, 0\) [\d.]+px, rgba\(0, 0, 0, 0\.94\) [\d.]+px\)$/);
    expect(await mask.getAttribute('aria-hidden')).toBe('true');
    expect(await mask.evaluate((e) => e.previousElementSibling?.tagName)).toBe('CANVAS');
    expect(await mask.evaluate((e) => getComputedStyle(e).pointerEvents)).toBe('none');
    // the edge comes from FLASHLIGHT_EDGE, not a number written again in the CSS
    expect(await mask.evaluate((e) => (e as HTMLElement).style.getPropertyValue('--flash-edge'))).toBe(String(FLASHLIGHT_EDGE));
    const k = await mask.evaluate((e) => Number((e as HTMLElement).style.getPropertyValue('--flash-k')));
    expect(k).toBeGreaterThan(0.05);
    expect(k).toBeLessThan(0.5);

    // the combo flashlight: each hit closes it in, a miss opens it again
    expect(await flashC(page)).toBe(1);
    const hits = hitScript(4);
    await page.evaluate((moves) => {
      const input = window.__aimverInput!;
      input.emitMove(performance.now(), 0, 0);
      for (const [dx, dy] of moves) {
        input.emitMove(performance.now(), dx, dy);
        input.emitDown(performance.now());
      }
    }, hits);
    await expect(page.getByTestId('hud-primary')).toHaveText('400');
    await expect.poll(() => flashC(page)).toBeLessThan(1);
    const tight = await flashC(page);
    await page.evaluate(() => window.__aimverInput!.emitDown(performance.now())); // a miss
    await expect.poll(() => flashC(page)).toBe(1);
    expect(tight).toBeLessThan(0.95);

    await expect(page.getByTestId('result')).toBeVisible({ timeout: 12000 });
    await expect(mask).toHaveCount(0);
    expect(await sky(page)).toBe('light');
  });

  test('a mirrored run: moving the mouse right turns the view left', async ({ page }) => {
    await page.goto('/play/gridshot?e2e=1&seed=1&ms=1500&twist=mirrored');
    await expect(page.getByTestId('overlay-note')).toHaveText('1.5 s · mirrored aim');
    await startRun(page);
    await page.evaluate(() => {
      const input = window.__aimverInput!;
      input.emitMove(performance.now(), 0, 0); // the sample dropped after the lock
      input.emitMove(performance.now(), 400, 0);
    });
    await expect.poll(() => page.evaluate(() => window.__aimverArena!.aim.yaw)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__aimverArena!.aim.yaw)).toBeCloseTo(400 * K, 9);
    await firstShot(page);
    await expect(page.getByTestId('result')).toBeVisible({ timeout: 6500 });
    await expect.poll(async () => (await localRuns(page)).map((r) => r.twist)).toEqual(['mirrored']);
  });
});

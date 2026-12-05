import { expect, test, type Page } from '@playwright/test';
import { MODE_MARKS, resolveDisplay, THEMES } from '../src/render/display';
import { anglesTo, DEFAULT_PARAMS, Run } from '../src/sim';
import { DEFAULT_DISPLAY, DEFAULT_SETTINGS, SETTINGS_KEY, type DisplaySettings } from '../src/store';
import { K } from './scripts';
import { paletteColour, pastLockGuard } from './helpers';

/** Long enough that scripted input never races the end of the run. */
const MS = 8000;
const URL = `/play/gridshot?e2e=1&seed=1&ms=${MS}`;
/** The first visit to the play page may wait on the dev server compiling it. */
const COLD = 20000;
/** Gridshot's live targets: the idle view and a run show this many. */
const LIVE = DEFAULT_PARAMS.gridshot.live;

/** The settings flat, outlined, white room, scenery off, grid off. */
function changed(): DisplaySettings {
  const d = structuredClone(DEFAULT_DISPLAY);
  d.target.shading = 'flat';
  d.target.outline.on = true;
  d.map.theme = 'white room';
  d.map.scenery = false;
  d.map.gridOn = false;
  return d;
}

/** Stores the default settings with this display, from a page already on the site. */
async function storeDisplay(page: Page, display: DisplaySettings): Promise<void> {
  const value = JSON.stringify({ ...DEFAULT_SETTINGS, display });
  await page.evaluate(([key, v]) => localStorage.setItem(key, v), [SETTINGS_KEY, value] as const);
}

function shownDisplay(page: Page) {
  return page.evaluate(() => window.__aimverArena?.display ?? null);
}

function drawn(page: Page) {
  return page.evaluate(() => (window.__aimverArena ? { ...window.__aimverArena.drawn } : null));
}

/** What the arena draws for the defaults and for changed(), with `targets` live targets. */
function drawnDefaults(targets: number) {
  return { gridVisible: true, wallGridVisible: true, sceneryVisible: true, targetMaterial: 'lit', visibleTargets: targets, visibleHulls: 0, popsVisible: 0 };
}
function drawnChanged(targets: number) {
  return { gridVisible: false, wallGridVisible: false, sceneryVisible: false, targetMaterial: 'flat', visibleTargets: targets, visibleHulls: targets, popsVisible: 0 };
}

function popCount(page: Page) {
  return page.evaluate(() => window.__aimverArena?.popCount ?? null);
}

async function startRun(page: Page): Promise<void> {
  await expect(page.getByText('click to start')).toBeVisible({ timeout: COLD });
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await pastLockGuard(page);
}

/** Counts that aim at gridshot's first listed target and click: one hit (seed 1, default sens). */
function oneHit(): [number, number] {
  const mirror = new Run({ drill: 'gridshot', seed: 1, durationMs: MS, degPerCount: K });
  const t = mirror.targets()[0];
  const want = anglesTo(t.x, t.y, t.z);
  const dx = Math.round(-(want.yaw - mirror.aim.yaw) / K);
  const dy = Math.round(-(want.pitch - mirror.aim.pitch) / K);
  mirror.move(0, dx, dy);
  mirror.down(0);
  expect(mirror.result().hits).toBe(1);
  return [dx, dy];
}

test('a run uses display changed in another tab', async ({ page }) => {
  await page.goto(URL);
  await expect(page.getByText('click to start')).toBeVisible({ timeout: COLD });
  await expect.poll(() => shownDisplay(page)).toEqual(resolveDisplay(DEFAULT_DISPLAY));
  expect(await drawn(page)).toEqual(drawnDefaults(LIVE));
  await expect(page.locator('[data-sky="dark"]')).toHaveCount(1);
  await expect(page.getByTestId('overlay')).toHaveCSS('background-color', 'rgba(33, 37, 43, 0.72)');

  const other = await page.context().newPage();
  await other.goto('/settings');
  await storeDisplay(other, changed());
  await other.close();

  await startRun(page);
  await expect.poll(() => shownDisplay(page)).toEqual(resolveDisplay(changed()));
  const shown = await shownDisplay(page);
  expect(shown?.flat).toBe(true);
  expect(shown?.scenery).toBe(false);
  expect(shown?.gridOn).toBe(false);
  expect(shown?.map.walls).toBe(THEMES['white room'].walls);
  // ...and the arena draws it: flat targets, a hull round each live one, grids and scenery hidden.
  await expect.poll(() => drawn(page)).toEqual(drawnChanged(LIVE));
  // The HUD over a light sky turns dark.
  await expect(page.locator('[data-sky="light"]')).toHaveCount(1);
  await expect(page.getByTestId('hud-primary')).toHaveCSS('color', await paletteColour(page, '--bg', '[data-sky]'));
});

test('idle view reflects display on load', async ({ page }) => {
  await page.goto('/settings');
  await storeDisplay(page, changed());
  await page.goto(URL);
  await expect(page.getByText('click to start')).toBeVisible({ timeout: COLD });
  await expect.poll(async () => (await shownDisplay(page))?.scenery).toBe(false);
  expect(await shownDisplay(page)).toEqual(resolveDisplay(changed()));
  expect(await drawn(page)).toEqual(drawnChanged(LIVE));
  await expect(page.locator('[data-sky="light"]')).toHaveCount(1);
  // Over a light sky the start overlay is a light wash with dark text.
  await expect(page.getByTestId('overlay')).toHaveCSS('background-color', 'rgba(250, 250, 250, 0.72)');
  await expect(page.getByTestId('overlay').locator('h1')).toHaveCSS('color', await paletteColour(page, '--bg', '[data-sky]'));
});

for (const on of [true, false]) {
  test(`hit effect ${on ? 'on' : 'off'}`, async ({ page }) => {
    const display = structuredClone(DEFAULT_DISPLAY);
    display.target.hitEffect = on;
    await page.goto('/settings');
    await storeDisplay(page, display);
    await page.goto(URL);
    await startRun(page);
    const move = oneHit();
    await page.evaluate(([dx, dy]) => {
      const input = window.__aimverInput!;
      input.emitMove(performance.now(), 0, 0); // the sample dropped after the lock
      input.emitMove(performance.now(), dx, dy);
      input.emitDown(performance.now());
    }, move);
    await expect(page.getByTestId('hud-primary')).toHaveText('100');
    if (on) expect(await popCount(page)).toBeGreaterThan(0);
    else expect(await popCount(page)).toBe(0);
  });
}

test('colour blind mode recolours the hit map', async ({ page }) => {
  const display = structuredClone(DEFAULT_DISPLAY);
  display.colourBlind = 'deuteranopia';
  await page.goto('/settings');
  await storeDisplay(page, display);
  await page.goto(URL);
  await startRun(page);
  const move = oneHit();
  await page.evaluate(([dx, dy]) => {
    const input = window.__aimverInput!;
    input.emitMove(performance.now(), 0, 0);
    input.emitMove(performance.now(), dx, dy);
    input.emitDown(performance.now());
    input.emitDown(performance.now()); // the target moved: a miss
  }, move);
  await expect(page.getByTestId('hud-primary')).toHaveText('50');
  await expect(page.getByTestId('result')).toBeVisible({ timeout: MS + 5000 });
  await expect(page.locator('html')).toHaveAttribute('data-cb', 'deuteranopia');
  const hex = (h: string) => {
    const n = parseInt(h.slice(1), 16);
    return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
  };
  await expect(page.getByTestId('hitmap-hit').first()).toHaveCSS('fill', hex(MODE_MARKS.deuteranopia.hit));
  await expect(page.getByTestId('hitmap-miss').first()).toHaveCSS('fill', hex(MODE_MARKS.deuteranopia.miss));
});

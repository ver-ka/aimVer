import { expect, test, type Page } from '@playwright/test';
import { MODE_MARKS, resolveDisplay, THEMES } from '../src/render/display';
import { anglesTo, DEFAULT_PARAMS, Run } from '../src/sim';
import { DEFAULT_DISPLAY, DEFAULT_SETTINGS, SETTINGS_KEY, type DisplaySettings } from '../src/store';
import { DARK_THEME_KEY, DARK_THEMES, LIGHT_THEMES, themeLabel } from '../src/app/mode';
import { K } from './scripts';
import { declaredToken, noSentences, paletteColour, pastLockGuard } from './helpers';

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

test('the theme pickers: a dark pick on dark, a light pick on light, kept per browser and not in the synced settings', async ({ page }) => {
  await page.goto('/settings?tab=display');
  const html = page.locator('html');
  const stored = (key: string) => page.evaluate((k) => localStorage.getItem(k), key);
  const ember = page.getByTestId('display-dark-theme-ember');
  await ember.click();
  await expect(html).toHaveAttribute('data-theme', 'ember');
  expect(await stored(DARK_THEME_KEY)).toBe('ember');
  await expect(ember.getByRole('radio')).toBeChecked();
  // the navbar's toggle to light: frost, the light default, has no mark
  const toggle = page.locator('nav.nav').getByRole('button', { name: 'light mode', exact: true });
  await toggle.click();
  await expect(html).toHaveAttribute('data-mode', 'light');
  await expect(html).not.toHaveAttribute('data-theme');
  await page.getByTestId('display-light-theme-paper').click();
  await expect(html).toHaveAttribute('data-theme', 'paper');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'paper');
  await expect(page.getByTestId('display-light-theme-paper').getByRole('radio')).toBeChecked();
  // back to dark: the dark pick
  await toggle.click();
  await expect(html).toHaveAttribute('data-theme', 'ember');
  await page.getByTestId('display-dark-theme-ice').click();
  await expect(html).not.toHaveAttribute('data-theme');
  expect(await stored(DARK_THEME_KEY)).toBeNull();
  // the picks are this browser's, not the account's
  const synced = (await stored(SETTINGS_KEY)) ?? '';
  expect(synced).not.toContain('ember');
  expect(synced).not.toContain('paper');
});

test('each option names its theme with six swatches, in the selected-state vocabulary', async ({ page }) => {
  await page.goto('/settings?tab=display');
  for (const [id, themes] of [
    ['dark-theme', DARK_THEMES],
    ['light-theme', LIGHT_THEMES],
  ] as const) {
    const group = page.getByRole('radiogroup', { name: id.replace('-', ' '), exact: true });
    const options = group.locator('.theme-opt');
    await expect(options).toHaveCount(themes.length);
    expect(await options.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))).toEqual(themes.map((t) => `display-${id}-${t}`));
    await expect(options).toHaveText(themes.map(themeLabel));
    await expect(group.getByRole('radio')).toHaveCount(themes.length);
    for (const t of themes) {
      // six swatches, each a token in the option's own theme, whatever the page's
      const swatches = page.getByTestId(`display-${id}-${t}`).locator('.theme-strip > i');
      await expect(swatches).toHaveCount(6);
      const hex = (h: string) => `rgb(${parseInt(h.slice(1, 3), 16)}, ${parseInt(h.slice(3, 5), 16)}, ${parseInt(h.slice(5, 7), 16)})`;
      const want = (['--bg', '--fg', '--blue', '--red', '--green', '--yellow'] as const).map((k) => hex(declaredToken(t, k)));
      expect(await swatches.evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor)), t).toEqual(want);
    }
  }
  // the default chosen on each side: filled, outlined in blue, checked; the rest unchecked
  const css = (testId: string, prop: string) => page.getByTestId(testId).evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), prop);
  await expect(page.getByTestId('display-dark-theme-ice').getByRole('radio')).toBeChecked();
  expect(await css('display-dark-theme-ice', 'background-color')).toBe(await paletteColour(page, '--bg3'));
  expect(await css('display-dark-theme-ice', 'border-top-color')).toBe(await paletteColour(page, '--blue'));
  await expect(page.getByTestId('display-dark-theme-ice').locator('.opt-check')).toBeVisible();
  await expect(page.getByTestId('display-dark-theme-ember').locator('.opt-check')).toBeHidden();
  expect(await css('display-dark-theme-ember', 'border-top-color')).toBe(await paletteColour(page, '--edge'));
  await expect(page.getByTestId('display-light-theme-frost').locator('.opt-check')).toBeVisible();
  await noSentences(page, 'display-panel');
});

test('the settings pickers name the defaults aimVer, and a pick there leaves the mode alone', async ({ page }) => {
  await page.goto('/settings?tab=display');
  await expect(page.getByTestId('display-dark-theme-ice')).toContainText('aimVer dark');
  await expect(page.getByTestId('display-light-theme-frost')).toContainText('aimVer light');
  // the page is dark: a light pick is kept for the light side, and the page stays dark and ice
  await page.getByTestId('display-light-theme-mint').click();
  await expect(page.getByTestId('display-light-theme-mint').getByRole('radio')).toBeChecked();
  await expect(page.getByTestId('display-mode-system')).toHaveAttribute('aria-pressed', 'true');
  const html = page.locator('html');
  await expect(html).not.toHaveAttribute('data-mode');
  await expect(html).not.toHaveAttribute('data-theme');
  await expect(page.getByTestId('footer-theme')).toHaveText('aimVer dark');
});

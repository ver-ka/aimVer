import { expect, test, type Locator, type Page } from '@playwright/test';
import { MODE_MARKS, resolveDisplay, THEMES } from '../src/render/display';
import { anglesTo, DEFAULT_PARAMS, Run } from '../src/sim';
import { DEFAULT_DISPLAY, DEFAULT_PERFORMANCE, DEFAULT_SETTINGS, PERFORMANCE_KEY, SETTINGS_KEY, type DisplaySettings, type Performance } from '../src/store';
import { DARK_THEME_KEY, DARK_THEMES, LIGHT_THEMES, isSupporterTheme, themeLabel, type Theme } from '../src/app/mode';
import { K } from './scripts';
import { CLICK_TO_START, COLD, STRICT, declaredToken, firstShotWhenWaiting, noSentences, paletteColour, pastLockGuard, withTheme } from './helpers';

/** A theme option's text: its name, and the supporter themes' tag. */
const optionText = (t: Theme) => (isSupporterTheme(t) ? `${themeLabel(t)} supporter` : themeLabel(t));

/** Long enough that scripted input never races the end of the run. */
const MS = 8000;
const URL = `/play/gridshot?e2e=1&seed=1&ms=${MS}`;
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
  return { gridVisible: true, wallGridVisible: true, sceneryVisible: true, targetMaterial: 'lit', visibleTargets: targets, visibleHulls: 0, popsVisible: 0, missesVisible: 0 };
}
function drawnChanged(targets: number) {
  return { gridVisible: false, wallGridVisible: false, sceneryVisible: false, targetMaterial: 'flat', visibleTargets: targets, visibleHulls: targets, popsVisible: 0, missesVisible: 0 };
}

function popCount(page: Page) {
  return page.evaluate(() => window.__aimverArena?.popCount ?? null);
}

async function startRun(page: Page): Promise<void> {
  await expect(page.getByText(CLICK_TO_START)).toBeVisible({ timeout: COLD });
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
  await expect(page.getByText(CLICK_TO_START)).toBeVisible({ timeout: COLD });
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
  await expect(page.getByTestId('hud-primary')).toHaveCSS('color', 'rgb(15, 20, 32)');
});

/** The HUD's value ink and the start overlay's panel, as the browser computes them, with the run live behind the overlay's start. */
async function inkOver(page: Page): Promise<{ value: string; panel: string; title: string }> {
  await expect(page.getByText(CLICK_TO_START)).toBeVisible({ timeout: COLD });
  const panel = await page.getByTestId('overlay').evaluate((e) => getComputedStyle(e).backgroundColor);
  const title = await page.getByTestId('overlay').locator('h1').evaluate((e) => getComputedStyle(e).color);
  await startRun(page);
  const value = await page.getByTestId('hud-primary').evaluate((e) => getComputedStyle(e).color);
  return { value, panel, title };
}

test('the ink over the arena is the map\'s, not the page theme\'s', async ({ page, context }) => {
  // ice, the default map: what the stage showed when it was always ice
  await withTheme(page, { theme: 'ice', mode: 'dark' });
  await page.goto(URL);
  const ice = await inkOver(page);
  expect(ice).toEqual({ value: 'rgb(230, 241, 251)', panel: 'rgba(33, 37, 43, 0.72)', title: 'rgb(230, 241, 251)' });
  await page.close();

  // frost, the same map: the same ink, on a stage whose own palette is frost's
  const frost = await context.newPage();
  await withTheme(frost, { theme: 'frost', mode: 'light' });
  await frost.goto(URL);
  expect(await inkOver(frost)).toEqual(ice);
  await expect(frost.getByTestId('hud-primary').locator('xpath=ancestor::*[@data-sky][1]')).toHaveCount(1);
  await frost.close();

  // ice, white room: the light sky's ink as it was
  const white = await context.newPage();
  await withTheme(white, { theme: 'ice', mode: 'dark' });
  await white.goto('/settings');
  await storeDisplay(white, changed());
  await white.goto(URL);
  expect(await inkOver(white)).toEqual({ value: 'rgb(15, 20, 32)', panel: 'rgba(250, 250, 250, 0.72)', title: 'rgb(27, 34, 48)' });
});

test('idle view reflects display on load', async ({ page }) => {
  await page.goto('/settings');
  await storeDisplay(page, changed());
  await page.goto(URL);
  await expect(page.getByText(CLICK_TO_START)).toBeVisible({ timeout: COLD });
  await expect.poll(async () => (await shownDisplay(page))?.scenery).toBe(false);
  expect(await shownDisplay(page)).toEqual(resolveDisplay(changed()));
  expect(await drawn(page)).toEqual(drawnChanged(LIVE));
  await expect(page.locator('[data-sky="light"]')).toHaveCount(1);
  // Over a light sky the start overlay is a light wash with dark text.
  await expect(page.getByTestId('overlay')).toHaveCSS('background-color', 'rgba(250, 250, 250, 0.72)');
  await expect(page.getByTestId('overlay').locator('h1')).toHaveCSS('color', await paletteColour(page, '--bg', '[data-sky]'));
});

for (const on of [true, false]) {
  test(`miss marks ${on ? 'on' : 'off'}`, async ({ page }) => {
    const display = structuredClone(DEFAULT_DISPLAY);
    display.target.missMarks = on;
    await page.goto('/settings');
    await storeDisplay(page, display);
    await page.goto(URL);
    await startRun(page);
    const down = Math.round(25 / K); // 25 degrees down: the floor, under every target
    await page.evaluate((dy) => {
      const input = window.__aimverInput!;
      input.emitMove(performance.now(), 0, 0); // the sample dropped after the lock
      input.emitMove(performance.now(), 0, dy);
      input.emitDown(performance.now());
    }, down);
    // the same click as with marks on, where it is shown to be a miss
    if (on) await expect.poll(async () => (await drawn(page))?.missesVisible).toBe(1);
    else {
      await page.waitForTimeout(200);
      expect((await drawn(page))?.missesVisible).toBe(0);
    }
  });
}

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
  const dracula = page.getByTestId('display-dark-theme-dracula');
  await dracula.click();
  await expect(html).toHaveAttribute('data-theme', 'dracula');
  expect(await stored(DARK_THEME_KEY)).toBe('dracula');
  await expect(dracula.getByRole('radio')).toBeChecked();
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
  await expect(html).toHaveAttribute('data-theme', 'dracula');
  await page.getByTestId('display-dark-theme-ice').click();
  await expect(html).not.toHaveAttribute('data-theme');
  expect(await stored(DARK_THEME_KEY)).toBeNull();
  // the picks are this browser's, not the account's
  const synced = (await stored(SETTINGS_KEY)) ?? '';
  expect(synced).not.toContain('dracula');
  expect(synced).not.toContain('paper');
});

test('each option names its theme with six swatches, in the selected-state vocabulary', async ({ page }) => {
  await page.goto('/settings?tab=display');
  for (const [id, themes] of [
    ['dark-theme', DARK_THEMES],
    ['light-theme', LIGHT_THEMES],
  ] as const) {
    const group = page.getByRole('radiogroup', { name: id === 'dark-theme' ? 'dark theme' : 'light theme', exact: true });
    const options = group.locator('.theme-opt');
    await expect(options).toHaveCount(themes.length);
    expect(await options.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))).toEqual(themes.map((t) => `display-${id}-${t}`));
    await expect(options).toHaveText(themes.map(optionText));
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
  await expect(page.getByTestId('display-dark-theme-dracula').locator('.opt-check')).toBeHidden();
  expect(await css('display-dark-theme-dracula', 'border-top-color')).toBe(await paletteColour(page, '--edge'));
  await expect(page.getByTestId('display-light-theme-frost').locator('.opt-check')).toBeVisible();
  await noSentences(page, 'display-panel', [], STRICT);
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

test('a mouse resting on a theme shows it on the page; leaving the list puts the chosen one back, and nothing is stored', async ({ page }) => {
  await page.goto('/');
  const html = page.locator('html');
  await expect(html).not.toHaveAttribute('data-theme');
  // the footer's theme panel
  await page.getByTestId('footer-theme').click();
  await page.getByTestId('theme-pop-dracula').hover();
  await expect(html).toHaveAttribute('data-theme', 'dracula');
  await page.getByTestId('theme-pop-paper').hover();
  await expect(html).toHaveAttribute('data-theme', 'paper');
  await expect(html).toHaveAttribute('data-mode', 'light');
  // only the colours follow a preview: the menu still names and presses the theme picked
  await expect(page.getByTestId('footer-theme')).toHaveText('aimVer dark');
  await expect(page.getByTestId('theme-pop-ice')).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(700, 120);
  await expect(html).not.toHaveAttribute('data-theme');
  await expect(html).not.toHaveAttribute('data-mode');
  await expect(page.getByTestId('footer-theme')).toHaveText('aimVer dark');
  // a pick while previewing sticks once the pointer leaves
  await page.getByTestId('theme-pop-tokyo night').hover();
  await page.getByTestId('theme-pop-tokyo night').click();
  await page.mouse.move(700, 120);
  await expect(html).toHaveAttribute('data-theme', 'tokyo night');
  // the settings picker previews too, and a preview stores nothing
  await page.goto('/settings?tab=display');
  await page.getByTestId('display-light-theme-mint').hover();
  await expect(html).toHaveAttribute('data-theme', 'mint');
  await page.mouse.move(5, 5);
  await expect(html).toHaveAttribute('data-theme', 'tokyo night');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'tokyo night');
});

/** Stores this browser's performance settings over the defaults, from a page already on the site. */
async function storePerformance(page: Page, p: Partial<Performance>): Promise<void> {
  await page.evaluate(([key, v]) => localStorage.setItem(key, v), [PERFORMANCE_KEY, JSON.stringify({ ...DEFAULT_PERFORMANCE, ...p })] as const);
}

function storedPerformance(page: Page): Promise<unknown> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  }, PERFORMANCE_KEY);
}

/** A canvas's drawing-buffer size and CSS size. */
function sizes(canvas: Locator) {
  return canvas.evaluate((c: HTMLCanvasElement) => ({ w: c.width, h: c.height, cssW: c.clientWidth, cssH: c.clientHeight }));
}

/** Whether a canvas's WebGL2 context has MSAA, as the browser granted it. */
function antialiased(canvas: Locator) {
  return canvas.evaluate((c: HTMLCanvasElement) => c.getContext('webgl2')?.getContextAttributes()?.antialias ?? null);
}

const isPressed = (page: Page, id: string, on: boolean) => expect(page.getByTestId(id)).toHaveAttribute('aria-pressed', String(on));

test('the performance group: its labels, the defaults pressed, and reset restores them', async ({ page }) => {
  await page.goto('/settings?tab=display');
  const panel = page.getByTestId('display-panel');
  await expect(panel).toBeVisible();
  // after the map group, before reset
  const lines = (await panel.innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
  const at = (l: string) => lines.indexOf(l);
  for (const l of ['performance', 'render scale', 'anti-aliasing', 'fps counter', 'low latency']) expect(lines, l).toContain(l);
  expect(at('map')).toBeLessThan(at('performance'));
  expect(at('scenery')).toBeLessThan(at('performance'));
  expect(at('performance')).toBeLessThan(at('render scale'));
  expect(at('render scale')).toBeLessThan(at('anti-aliasing'));
  expect(at('anti-aliasing')).toBeLessThan(at('fps counter'));
  expect(at('fps counter')).toBeLessThan(at('low latency'));
  expect(at('low latency')).toBeLessThan(at('reset'));
  for (const [name, options] of [
    ['render scale', ['100%', '75%', '50%']],
    ['anti-aliasing', ['on', 'off']],
    ['fps counter', ['off', 'on']],
    ['low latency', ['off', 'on']],
  ] as const) {
    await expect(page.getByRole('group', { name, exact: true }).getByRole('button')).toHaveText([...options]);
  }
  // the defaults: 100%, anti-aliasing on, the counter off
  await isPressed(page, 'display-render-scale-100%', true);
  await isPressed(page, 'display-render-scale-75%', false);
  await isPressed(page, 'display-render-scale-50%', false);
  await isPressed(page, 'display-anti-aliasing-on', true);
  await isPressed(page, 'display-anti-aliasing-off', false);
  await isPressed(page, 'display-fps-counter-off', true);
  await isPressed(page, 'display-fps-counter-on', false);
  await isPressed(page, 'display-low-latency-off', true);
  await isPressed(page, 'display-low-latency-on', false);
  await noSentences(page, 'display-panel', [], STRICT);

  await page.getByTestId('display-render-scale-50%').click();
  await page.getByTestId('display-anti-aliasing-off').click();
  await page.getByTestId('display-fps-counter-on').click();
  await page.getByTestId('display-low-latency-on').click();
  await isPressed(page, 'display-render-scale-50%', true);
  await isPressed(page, 'display-render-scale-100%', false);
  await isPressed(page, 'display-anti-aliasing-off', true);
  await isPressed(page, 'display-fps-counter-on', true);
  await isPressed(page, 'display-low-latency-on', true);
  // this browser's own key; the synced settings are not written
  expect(await storedPerformance(page)).toEqual({ renderScale: 0.5, antialias: false, fpsCounter: true, lowLatency: true });
  expect(await page.evaluate((key) => localStorage.getItem(key), SETTINGS_KEY)).toBeNull();
  await page.reload();
  await isPressed(page, 'display-render-scale-50%', true);
  await isPressed(page, 'display-anti-aliasing-off', true);
  await isPressed(page, 'display-fps-counter-on', true);
  await isPressed(page, 'display-low-latency-on', true);

  await page.getByTestId('display-reset').click();
  await isPressed(page, 'display-render-scale-100%', true);
  await isPressed(page, 'display-anti-aliasing-on', true);
  await isPressed(page, 'display-fps-counter-off', true);
  await isPressed(page, 'display-low-latency-off', true);
  expect(await storedPerformance(page)).toEqual(DEFAULT_PERFORMANCE);
});

test('the low latency row: off by default, saved when on', async ({ page }) => {
  await page.goto('/settings?tab=display');
  await expect(page.getByTestId('display-panel')).toBeVisible();
  await expect(page.getByRole('group', { name: 'low latency', exact: true }).getByRole('button')).toHaveText(['off', 'on']);
  await isPressed(page, 'display-low-latency-off', true);
  await isPressed(page, 'display-low-latency-on', false);
  // nothing is stored until the player changes something
  expect(await storedPerformance(page)).toBeNull();
  await page.getByTestId('display-low-latency-on').click();
  await isPressed(page, 'display-low-latency-on', true);
  await isPressed(page, 'display-low-latency-off', false);
  // this browser's own key, with the other performance settings as they were; the synced settings are not written
  expect(await storedPerformance(page)).toEqual({ ...DEFAULT_PERFORMANCE, lowLatency: true });
  expect(await page.evaluate((key) => localStorage.getItem(key), SETTINGS_KEY)).toBeNull();
  await page.reload();
  await isPressed(page, 'display-low-latency-on', true);
  await page.getByTestId('display-low-latency-off').click();
  await isPressed(page, 'display-low-latency-off', true);
  expect(await storedPerformance(page)).toEqual(DEFAULT_PERFORMANCE);
});

/** Records the attributes each WebGL2 context is asked for, on every page of this test (read back with `askedFor`). */
async function recordContextRequests(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __asked: unknown[] };
    w.__asked = [];
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<typeof get>) {
      if (args[0] === 'webgl2') w.__asked.push(args[1]);
      return get.apply(this, args) as ReturnType<typeof get>;
    } as typeof get;
  });
}
/** The attribute sets the page asked for, in order; a later call with none (a lookup of the context already made) is left out. */
function askedFor(page: Page) {
  return page.evaluate(() => (window as unknown as { __asked: ({ desynchronized?: boolean } | undefined)[] }).__asked.filter((a) => a !== undefined));
}

/** The page asked for at least once, and every time for exactly `want` (React may make the arena twice in development). */
function expectAll(asked: unknown[], want: unknown): void {
  expect(asked.length).toBeGreaterThan(0);
  for (const a of asked) expect(a).toEqual(want);
}

test('low latency reaches a play page opened after it, and off asks for today\'s attributes', async ({ page }) => {
  await recordContextRequests(page);
  await page.goto(URL);
  await expect(page.getByText(CLICK_TO_START)).toBeVisible({ timeout: COLD });
  const today = { antialias: true, powerPreference: 'high-performance', desynchronized: false, alpha: false, depth: true, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false };
  expectAll(await askedFor(page), today);
  // on: the next play page asks for desynchronized and nothing else different
  await page.goto('/settings?tab=display');
  await page.getByTestId('display-low-latency-on').click();
  await isPressed(page, 'display-low-latency-on', true);
  await page.goto(URL);
  await expect(page.getByText(CLICK_TO_START)).toBeVisible({ timeout: COLD });
  expectAll(await askedFor(page), { ...today, desynchronized: true });
  // off again
  await page.goto('/settings?tab=display');
  await page.getByTestId('display-low-latency-off').click();
  await isPressed(page, 'display-low-latency-off', true);
  await page.goto(URL);
  await expect(page.getByText(CLICK_TO_START)).toBeVisible({ timeout: COLD });
  expectAll(await askedFor(page), today);
});

test('the settings preview never asks for low latency', async ({ page }) => {
  await recordContextRequests(page);
  await page.goto('/settings?tab=display');
  await storePerformance(page, { lowLatency: true });
  await page.reload();
  const canvas = page.getByTestId('display-preview').locator('canvas');
  await expect(canvas).toHaveCount(1, { timeout: COLD });
  await expect.poll(async () => (await sizes(canvas)).w).toBeGreaterThan(0);
  const asked = await askedFor(page);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.every((a) => a?.desynchronized === false)).toBe(true);
});

test('render scale 50% halves the drawing buffer at the next run start', async ({ page }) => {
  const canvas = page.locator('canvas');
  await page.goto(`/play/gridshot?e2e=1&seed=1&ms=2000`);
  await expect(page.getByText(CLICK_TO_START)).toBeVisible({ timeout: COLD });
  await expect.poll(() => sizes(canvas)).toEqual({ w: 1280, h: 720, cssW: 1280, cssH: 720 });
  // 50% from another tab: the open page takes it at its next run start, not before
  const other = await page.context().newPage();
  await other.goto('/settings');
  await storePerformance(other, { renderScale: 0.5 });
  await other.close();
  expect(await sizes(canvas)).toEqual({ w: 1280, h: 720, cssW: 1280, cssH: 720 });
  await startRun(page);
  // half the buffer each way; the canvas still fills the screen
  await expect.poll(() => sizes(canvas)).toEqual({ w: 640, h: 360, cssW: 1280, cssH: 720 });
  await firstShotWhenWaiting(page);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: 10000 });
  // 100% again, and the next run (R from the result) starts at the full size
  await storePerformance(page, { renderScale: 1 });
  await page.keyboard.press('KeyR');
  await expect(page.getByTestId('result')).toBeHidden();
  await expect.poll(() => sizes(canvas)).toEqual({ w: 1280, h: 720, cssW: 1280, cssH: 720 });
  // and a page opened at 50% draws at it from the start
  await storePerformance(page, { renderScale: 0.5 });
  await page.reload();
  await expect(page.getByText(CLICK_TO_START)).toBeVisible({ timeout: COLD });
  await expect.poll(() => sizes(canvas)).toEqual({ w: 640, h: 360, cssW: 1280, cssH: 720 });
});

test('anti-aliasing off reaches a play page opened after it', async ({ page }) => {
  const canvas = page.locator('canvas');
  await page.goto(URL);
  await expect(page.getByText(CLICK_TO_START)).toBeVisible({ timeout: COLD });
  expect(await antialiased(canvas)).toBe(true);
  await page.goto('/settings?tab=display');
  await page.getByTestId('display-anti-aliasing-off').click();
  await isPressed(page, 'display-anti-aliasing-off', true);
  await page.goto(URL);
  await expect(page.getByText(CLICK_TO_START)).toBeVisible({ timeout: COLD });
  expect(await antialiased(canvas)).toBe(false);
});

test('the preview follows render scale and anti-aliasing at once', async ({ page }) => {
  await page.goto('/settings?tab=display');
  const canvas = page.getByTestId('display-preview').locator('canvas');
  await expect(canvas).toHaveCount(1, { timeout: COLD }); // the preview's three.js chunk may still be compiling
  await expect.poll(async () => (await sizes(canvas)).w).toBeGreaterThan(0);
  const { cssW, cssH } = await sizes(canvas);
  const at = (scale: number) => ({ w: Math.round(cssW * scale), h: Math.round(cssH * scale), cssW, cssH });
  await expect.poll(() => sizes(canvas)).toEqual(at(1));
  expect(await antialiased(canvas)).toBe(true);
  await canvas.evaluate((c: HTMLCanvasElement) => ((window as unknown as { __old: HTMLCanvasElement }).__old = c));
  const same = () => canvas.evaluate((c) => c === (window as unknown as { __old: HTMLCanvasElement }).__old);

  // render scale: the same canvas, a smaller buffer
  await page.getByTestId('display-render-scale-50%').click();
  await expect.poll(() => sizes(canvas)).toEqual(at(0.5));
  expect(await same()).toBe(true);

  // anti-aliasing: a new canvas and context, made only once the old context is lost
  await page.evaluate(() => {
    const w = window as unknown as { __old: HTMLCanvasElement; __oldLostAtNew: boolean[] };
    const old = w.__old;
    const gl = old.getContext('webgl2')!;
    const get = HTMLCanvasElement.prototype.getContext;
    w.__oldLostAtNew = [];
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<typeof get>) {
      if (this !== old) w.__oldLostAtNew.push(gl.isContextLost());
      return get.apply(this, args) as ReturnType<typeof get>;
    } as typeof get;
  });
  await page.getByTestId('display-anti-aliasing-off').click();
  await expect.poll(same).toBe(false);
  await expect(canvas).toHaveCount(1);
  expect(await antialiased(canvas)).toBe(false);
  const old = await page.evaluate(() => {
    const w = window as unknown as { __old: HTMLCanvasElement; __oldLostAtNew: boolean[] };
    return { connected: w.__old.isConnected, lost: w.__old.getContext('webgl2')!.isContextLost(), lostAtNew: w.__oldLostAtNew };
  });
  expect(old.connected).toBe(false);
  expect(old.lost).toBe(true);
  expect(old.lostAtNew.length).toBeGreaterThan(0);
  expect(old.lostAtNew.every((lost) => lost)).toBe(true);
  // the new canvas keeps the render scale, and follows the next change live
  await expect.poll(() => sizes(canvas)).toEqual(at(0.5));
  await page.getByTestId('display-render-scale-75%').click();
  await expect.poll(() => sizes(canvas)).toEqual(at(0.75));
});

test('the map theme options and the theme pickers use the new names', async ({ page }) => {
  await page.goto('/settings?tab=display');
  await expect(page.getByRole('group', { name: 'map theme', exact: true }).getByRole('button')).toHaveText(['aimVer', 'dark', 'grey', 'light', 'white room']);
  await expect(page.getByTestId('display-theme-aimver')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'mode', exact: true }).getByRole('button')).toHaveText(['system', 'dark', 'light']);
  await expect(page.getByTestId('display-dark-theme-ice')).toContainText('aimVer dark');
  await expect(page.getByTestId('display-light-theme-frost')).toContainText('aimVer light');
  await expect(page.getByTestId('display-dark-theme-dracula')).toContainText('dracula');
});

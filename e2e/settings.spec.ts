import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { SKILLS } from '../src/app/home/skills';
import { MODE_TARGET, THEMES } from '../src/render/display';
import { DEFAULT_DISPLAY, DEFAULT_SETTINGS, SETTINGS_KEY, type DisplaySettings } from '../src/store';
import { COLD, STRICT, noSentences } from './helpers';

async function setValorant(page: Page): Promise<void> {
  await page.goto('/settings?tab=sens');
  await page.getByTestId('game').selectOption('valorant');
  await page.getByTestId('sens').fill('0.35');
}

test('sens is saved and shown on the navbar chip', async ({ page }) => {
  await setValorant(page);
  await page.reload();
  await expect(page.getByTestId('chip')).toContainText('46.7 cm/360');
});

test('an invalid dpi is not saved', async ({ page }) => {
  await setValorant(page);
  const dpi = page.getByTestId('dpi');
  await dpi.fill('0');
  await dpi.blur();
  await expect(dpi).toHaveValue('800');
  await expect(page.getByTestId('chip')).toHaveText('800 dpi · 46.7 cm/360');
});

test('dpi sits on the sens tab after the game and in-game sens, before cm/360', async ({ page }) => {
  await page.goto('/settings?tab=sens');
  const rows = page.getByTestId('sens-panel').locator('[data-setting]');
  await expect(rows.first()).toBeVisible();
  expect(await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-setting')))).toEqual(['game', 'sens', 'dpi', 'cm360', 'fov']);
  await expect(page.getByTestId('dpi')).toHaveValue('800');
  await expect(page.getByTestId('dpi')).toHaveAccessibleName('dpi');
  await expect(page.getByTestId('dpi')).toHaveAccessibleDescription('the dpi your mouse is set to');
});

test('with a game set, a new dpi keeps the in-game sens and moves cm/360: Valorant 0.4 at 800, then 1600', async ({ page }) => {
  await page.goto('/settings?tab=sens');
  await page.getByTestId('game').selectOption('valorant');
  await page.getByTestId('sens').fill('0.4');
  await page.getByTestId('sens').blur();
  await expect(page.getByTestId('cm360')).toHaveValue('40.8');
  await page.getByTestId('dpi').fill('1600');
  await page.getByTestId('dpi').blur();
  await expect(page.getByTestId('sens')).toHaveValue('0.4');
  await expect(page.getByTestId('cm360')).toHaveValue('20.4');
  await expect(page.getByTestId('chip')).toHaveText('1600 dpi · 20.4 cm/360');
  await page.reload();
  await expect(page.getByTestId('dpi')).toHaveValue('1600');
  await expect(page.getByTestId('sens')).toHaveValue('0.4');
  await expect(page.getByTestId('cm360')).toHaveValue('20.4');
});

test('with no game, a new dpi keeps cm/360', async ({ page }) => {
  await page.goto('/settings?tab=sens');
  await expect(page.getByTestId('cm360')).toHaveValue('34.0');
  await page.getByTestId('dpi').fill('1600');
  await page.getByTestId('dpi').blur();
  await expect(page.getByTestId('cm360')).toHaveValue('34.0');
  await expect(page.getByTestId('chip')).toHaveText('1600 dpi · 34.0 cm/360');
});

const PREVIEWS = ['preview', 'preview-map', 'preview-room', 'preview-target'];
const fills = (page: Page, id = 'preview') => page.getByTestId(id).locator('svg rect').evaluateAll((r) => r.map((e) => e.getAttribute('fill')));

test('the crosshair tab at 1440: the 8x preview beside the controls, three real-size tiles under it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings?tab=crosshair');
  const big = (await page.getByTestId('preview-big').boundingBox())!;
  expect(Math.round(big.width)).toBe(248);
  expect(Math.round(big.height)).toBe(248);
  await expect(page.getByTestId('crosshair-panel').getByText('8× · real size below')).toBeVisible();
  const tiles = page.getByTestId('crosshair-panel').locator('figcaption');
  await expect(tiles).toHaveText(['map', 'white room', 'target']);
  const colour = (await page.getByTestId('color').boundingBox())!;
  expect(colour.x).toBeGreaterThan(big.x + big.width);
  for (const id of PREVIEWS) await expect(page.getByTestId(id)).toBeVisible();
  // the map tile is the map in the game's own look (map.webp), not a home card's marker art, and is drawn untinted
  const ground = page.getByTestId('preview-map').locator('xpath=..');
  expect(await ground.evaluate((e) => getComputedStyle(e).backgroundImage)).toMatch(/\/_next\/static\/media\/map\.[^/]*\.webp/);
  expect(await ground.evaluate((e) => getComputedStyle(e).filter)).toBe('none');
  // the tab fits the screen without the page scrolling
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(900);
  // the 8x preview really is 8x: its crosshair's dot is 8 times the tile's
  const dot = (id: string) => page.getByTestId(id).locator('svg rect').last().evaluate((e) => e.getBoundingClientRect().width);
  expect(Math.round((await dot('preview')) / (await dot('preview-map')))).toBe(8);
});

test('the colour: the picker and the hex field set every preview; a bad hex changes nothing', async ({ page }) => {
  await page.goto('/settings?tab=crosshair');
  for (const id of PREVIEWS) await expect.poll(() => fills(page, id)).toContain('#98c379');
  await page.getByTestId('color').fill('#ff0000');
  for (const id of PREVIEWS) await expect.poll(() => fills(page, id)).toContain('#ff0000');
  const hex = page.getByLabel('hex', { exact: true });
  await expect(hex).toHaveValue('#ff0000');
  await hex.fill('#e5c07b');
  await hex.press('Enter');
  await expect(page.getByTestId('color')).toHaveValue('#e5c07b');
  for (const id of PREVIEWS) await expect.poll(() => fills(page, id)).toContain('#e5c07b');
  await hex.fill('zz');
  await hex.press('Enter');
  await expect(hex).toHaveValue('#e5c07b');
  await hex.fill('98C379');
  await hex.blur();
  await expect(page.getByTestId('color')).toHaveValue('#98c379');
  await hex.fill('nope');
  await hex.blur();
  await expect(hex).toHaveValue('#98c379');
  for (const id of PREVIEWS) await expect.poll(() => fills(page, id)).toContain('#98c379');
});

test('each part is a switch; off, it dims its rows and disables their fields and sliders; the switch stays on', async ({ page }) => {
  await page.goto('/settings?tab=crosshair');
  // dot starts off, the others on
  for (const [part, checked] of [['inner', 'true'], ['dot', 'false'], ['outline', 'true']]) {
    const sw = page.getByTestId(`${part}-on`);
    await expect(sw).toHaveAttribute('role', 'switch');
    await expect(sw).toHaveAttribute('aria-checked', checked);
  }
  // the controls dim, not the row: its name and info mark stay lit
  const row = page.locator('[data-part="dot"] .xh-row').first().locator('.xh-ctl');
  const opacity = () => row.evaluate((e) => Number(getComputedStyle(e).opacity));
  await expect(page.getByTestId('dot-on')).toBeEnabled();
  await expect(page.getByTestId('dot-size')).toBeDisabled();
  await expect(page.getByTestId('dot-opacity')).toBeDisabled();
  await expect(page.getByRole('slider', { name: 'dot size slider' })).toBeDisabled();
  await expect(page.getByRole('slider', { name: 'dot opacity slider' })).toBeDisabled();
  await expect.poll(opacity).toBeLessThan(0.7);
  const rects = () => page.getByTestId('preview').locator('svg rect').count();
  const before = await rects();
  await page.getByTestId('dot-on').click();
  await expect(page.getByTestId('dot-on')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('dot-size')).toBeEnabled();
  await expect(page.getByRole('slider', { name: 'dot size slider' })).toBeEnabled();
  await expect.poll(opacity).toBe(1);
  expect(await rects()).toBeGreaterThan(before);
  // switching inner off disables its rows and leaves the others alone
  await page.getByTestId('inner-on').click();
  await expect(page.getByTestId('inner-on')).toBeEnabled();
  await expect(page.getByTestId('inner-length')).toBeDisabled();
  await expect(page.getByRole('slider', { name: 'inner length slider' })).toBeDisabled();
  await expect(page.getByTestId('dot-size')).toBeEnabled();
});

test('a switched-off part keeps its info hint whole: full strength and on top', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings?tab=crosshair');
  await expect(page.getByTestId('dot-on')).toHaveAttribute('aria-checked', 'false');
  await page.getByTestId('info-dotSize').hover();
  const hint = page.locator('[data-setting="dotSize"] .hint');
  await expect(hint).toBeVisible();
  // the row's name dims to --dim, the info mark does not dim at all
  const name = await page.locator('[data-setting="dotSize"] .fname').evaluate((e) => getComputedStyle(e).color);
  const dim = await page.evaluate(() => {
    const p = document.createElement('i');
    p.style.color = 'var(--dim)';
    document.body.append(p);
    const c = getComputedStyle(p).color;
    p.remove();
    return c;
  });
  expect(name).toBe(dim);
  const probe = await hint.evaluate((h) => {
    let opacity = 1;
    for (let e: Element | null = h; e !== null; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
    const r = h.getBoundingClientRect();
    // the hint takes no pointer in use; lift that so elementFromPoint tells what is painted there
    (h as HTMLElement).style.pointerEvents = 'auto';
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    (h as HTMLElement).style.pointerEvents = '';
    return { opacity, onTop: top !== null && h.contains(top) };
  });
  expect(probe.opacity).toBe(1);
  expect(probe.onTop).toBe(true);
});

test('the big preview shrinks to fit a long crosshair and its caption says the scale; the tiles use the arena colours', async ({ page }) => {
  await page.goto('/settings?tab=crosshair');
  const cap = page.getByTestId('crosshair-panel').locator('.xh-cap');
  await expect(cap).toHaveText('8× · real size below');
  await page.getByTestId('inner-length').fill('40');
  await expect(cap).not.toHaveText('8× · real size below');
  await expect(cap).toHaveText(/^[0-9.]+× · real size below$/);
  // the whole crosshair is inside the box
  const fits = await page.evaluate(() => {
    const box = document.querySelector('[data-testid="preview-big"]')!.getBoundingClientRect();
    return [...document.querySelectorAll('[data-testid="preview"] svg rect')].every((r) => {
      const b = r.getBoundingClientRect();
      return b.left >= box.left - 1 && b.right <= box.right + 1 && b.top >= box.top - 1 && b.bottom <= box.bottom + 1;
    });
  });
  expect(fits).toBe(true);
  const ground = (id: string) => page.getByTestId(id).evaluate((e) => getComputedStyle(e.parentElement!).backgroundColor);
  expect(await ground('preview-room')).toBe('rgb(245, 245, 245)');
  expect(await page.getByTestId('preview-target').evaluate((e) => getComputedStyle(e.parentElement!).backgroundImage)).toContain(
    `rgb(${[1, 3, 5].map((i) => parseInt(DEFAULT_DISPLAY.target.colour.slice(i, i + 2), 16)).join(', ')})`,
  );
});

test('clicking a number row\'s name focuses its field', async ({ page }) => {
  await page.goto('/settings?tab=crosshair');
  await page.locator('[data-setting="innerThickness"] .fname').click({ position: { x: 3, y: 3 } });
  await expect(page.getByTestId('inner-thickness')).toBeFocused();
});

test('tabbing through the hex field saves nothing', async ({ page }) => {
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ crosshair: { color: 'green' } }));
  }, SETTINGS_KEY);
  await page.goto('/settings?tab=crosshair');
  const hex = page.getByLabel('hex', { exact: true });
  await hex.focus();
  await hex.blur();
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).crosshair.color, SETTINGS_KEY);
  expect(stored).toBe('green');
});

test('a slider and its number field stay in step, and the previews redraw', async ({ page }) => {
  await page.goto('/settings?tab=crosshair');
  const slider = page.getByRole('slider', { name: 'inner length slider' });
  const num = page.getByTestId('inner-length');
  const width = (id: string) => page.getByTestId(id).locator('svg rect').last().evaluate((e) => e.getAttribute('width'));
  await slider.fill('20');
  await expect(num).toHaveValue('20');
  await expect.poll(() => width('preview')).not.toBeNull();
  await num.fill('12');
  await expect(slider).toHaveValue('12');
  const lens = () => page.getByTestId('preview-room').locator('svg rect').evaluateAll((r) => r.map((e) => e.getAttribute('width')));
  await expect.poll(lens).toContain('12');
  await num.fill('99');
  await expect(slider).toHaveValue('12');
  await page.getByTestId('dot-on').click();
  await page.getByRole('slider', { name: 'dot opacity slider' }).fill('0.5');
  await expect(page.getByTestId('dot-opacity')).toHaveValue('0.5');
});

test('the crosshair\'s rows are 40 px high with the number then its slider, at 1440 and 390 with nothing sideways', async ({ page }) => {
  const groups = { inner: ['length', 'thickness', 'offset', 'opacity'], dot: ['size', 'opacity'], outline: ['thickness', 'opacity'] } as const;
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/settings?tab=crosshair');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (width < 820) {
      // the columns stack: the controls under the previews
      expect((await page.getByTestId('color').boundingBox())!.y).toBeGreaterThan((await page.getByTestId('preview-big').boundingBox())!.y + 248);
    }
    for (const [part, keys] of Object.entries(groups)) {
      const head = await page.locator(`[data-part="${part}"] .xh-head`).boundingBox();
      expect(Math.round(head!.height)).toBe(40);
      const sw = (await page.getByTestId(`${part}-on`).boundingBox())!;
      expect(sw.x + sw.width).toBeLessThanOrEqual(head!.x + head!.width + 1);
      for (const key of keys) {
        const n = (await page.getByTestId(`${part}-${key}`).boundingBox())!;
        const r = (await page.getByRole('slider', { name: `${part} ${key} slider` }).boundingBox())!;
        expect(Math.round(n.width)).toBe(56);
        expect(r.x).toBeGreaterThan(n.x + n.width);
        expect(Math.abs(r.y + r.height / 2 - (n.y + n.height / 2))).toBeLessThanOrEqual(4);
        expect(r.x + r.width).toBeLessThanOrEqual(width);
        const row = (await page.locator(`[data-part="${part}"] .xh-row`).filter({ has: page.getByTestId(`${part}-${key}`) }).boundingBox())!;
        expect(Math.round(row.height)).toBe(40);
      }
    }
  }
});

test('a fixed-fov game has no fov field', async ({ page }) => {
  await page.goto('/settings?tab=sens');
  await expect(page.getByTestId('fov')).toBeVisible();
  await page.getByTestId('game').selectOption('valorant');
  await expect(page.getByTestId('fov')).toHaveCount(0);
  await page.getByTestId('game').selectOption('siege');
  await expect(page.getByTestId('fov')).toBeVisible();
});

test('home shows the drills in order on the bar, and no login or leaderboard', async ({ page }) => {
  await page.goto('/');
  const order = SKILLS.flatMap((k) => k.drills);
  const bar = page.getByTestId('drill-bar').locator('[data-testid^="bar-drill-"]');
  await expect(bar).toHaveCount(order.length);
  expect(await bar.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice('bar-drill-'.length)))).toEqual(order);
  // clusters is played to its count: the stage's line says so, and its start goes to its page
  await page.getByTestId('bar-drill-clusters').click();
  await expect(page.getByTestId('stage-line')).toContainText('150 kills');
  await expect(page.getByTestId('stage')).toHaveAttribute('href', '/play/clusters');
  await expect(page.locator('main').getByText(/login|leaderboard/i)).toHaveCount(0);
  // fits a phone: no sideways scroll at 390 px
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: '60' }).click();
  await expect(page.getByRole('button', { name: '60' })).toHaveAttribute('aria-pressed', 'true');
});

test('editing cm/360 updates the in-game sens and the other way round', async ({ page }) => {
  await setValorant(page);
  await page.getByTestId('cm360').fill('40');
  await expect(page.getByTestId('sens')).not.toBeFocused();
  await page.getByTestId('cm360').blur();
  await expect(page.getByTestId('sens')).toHaveValue('0.408');
  await expect(page.getByTestId('chip')).toContainText('40.0 cm/360');
  await page.getByTestId('sens').fill('0.5');
  await page.getByTestId('sens').blur();
  await expect(page.getByTestId('cm360')).toHaveValue('32.7');
  await expect(page.getByTestId('chip')).toContainText('32.7 cm/360');
});

const BAD = ['', '-5', 'abc', '0', '1e308', '1e-320'];

test('invalid sens and cm/360 are not saved and the field restores on blur', async ({ page }) => {
  await setValorant(page);
  for (const id of ['sens', 'cm360'] as const) {
    const field = page.getByTestId(id);
    const last = id === 'sens' ? '0.35' : '46.7';
    for (const bad of BAD) {
      await field.fill(bad);
      await field.blur();
      await expect(field).toHaveValue(last);
      await expect(page.getByTestId('chip')).toContainText('46.7 cm/360');
    }
  }
  await page.reload();
  await expect(page.getByTestId('chip')).toContainText('46.7 cm/360');
});

test('invalid fov is not saved and the field restores on blur', async ({ page }) => {
  await page.goto('/settings?tab=sens');
  const fov = page.getByTestId('fov');
  await expect(fov).toHaveValue('103');
  for (const bad of [...BAD, '29', '171']) {
    await fov.fill(bad);
    await fov.blur();
    await expect(fov).toHaveValue('103');
  }
  await fov.fill('90');
  await fov.blur();
  await page.reload();
  await expect(page.getByTestId('fov')).toHaveValue('90');
});

test('every drill shows a dash with no best and the duration survives a reload', async ({ page }) => {
  await page.goto('/');
  for (const d of ['gridshot', 'flicks', 'precision', 'tracking', 'clusters']) {
    await page.getByTestId(`bar-drill-${d}`).click();
    await expect(page.getByTestId(`best-${d}`)).toHaveText('-');
  }
  await page.getByTestId('bar-drill-gridshot').click();
  await page.getByRole('button', { name: '15' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: '15' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('best-gridshot')).toHaveText('-');
});

test('a game whose sens is a percent says so on the field', async ({ page }) => {
  await page.goto('/settings?tab=sens');
  await page.getByTestId('game').selectOption('fortnite');
  await expect(page.getByLabel('in-game sens %', { exact: true })).toBeVisible();
  await page.getByTestId('game').selectOption('valorant');
  await expect(page.getByLabel('in-game sens', { exact: true })).toBeVisible();
  await expect(page.getByLabel('in-game sens %', { exact: true })).toHaveCount(0);
});

/** Records the length of every sound started, to tell the sounds apart without listening. */
async function recordStarts(page: Page): Promise<() => Promise<number[]>> {
  await page.addInitScript(() => {
    const w = window as unknown as { __starts: number[] };
    w.__starts = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args: Parameters<typeof start>) {
      w.__starts.push(this.buffer?.duration ?? -1);
      return start.apply(this, args);
    };
  });
  return () => page.evaluate(() => (window as unknown as { __starts: number[] }).__starts);
}

/** This machine has a real local manifest: unless a test wants one, there is none. */
const noLocal = (page: Page) => page.route('**/sfx/local/manifest.json', (r) => r.fulfill({ status: 404 }));

// the free sounds and off, then the supporter group's (their own tests are in supporter.spec.ts)
const SOUND_OPTIONS = ['thock', 'tone', 'click', 'snap', 'blop', 'punch', 'chime', 'boom', 'zip', 'osu hit', 'osu clap', 'osu tick', 'osu break', 'off', 'glass', 'arcade', 'soft'];

test('each sound slot lists the public sounds, off and the supporter group, previews a choice once and keeps it across a reload', async ({ page }) => {
  await noLocal(page);
  const starts = await recordStarts(page);
  await page.goto('/settings?tab=sound');
  for (const slot of ['hit', 'kill', 'miss', 'track']) {
    await expect(page.getByTestId(`choice-${slot}`).locator('option')).toHaveText(SOUND_OPTIONS);
    await expect(page.getByTestId(`supporter-${slot}`)).toHaveAttribute('label', 'supporter');
  }
  await expect(page.getByTestId('choice-hit')).toHaveValue('thock');
  await expect(page.getByTestId('choice-kill')).toHaveValue('off');
  await noSentences(page, 'sound-panel', [], STRICT);

  await page.getByTestId('choice-hit').selectOption('click');
  await expect.poll(starts).toHaveLength(1);
  expect((await starts())[0]).toBeCloseTo(0.05, 2);

  await page.getByTestId('choice-kill').selectOption('osu-tick');
  await expect.poll(starts).toHaveLength(2);

  await page.reload();
  await expect(page.getByTestId('choice-hit')).toHaveValue('click');
  await expect(page.getByTestId('choice-kill')).toHaveValue('osu-tick');
  await expect(page.getByTestId('choice-miss')).toHaveValue('off');
});

test('choosing snap previews one buffer of about 0.03 s', async ({ page }) => {
  await noLocal(page);
  const starts = await recordStarts(page);
  await page.goto('/settings?tab=sound');
  await page.getByTestId('choice-hit').selectOption('snap');
  await expect.poll(starts).toHaveLength(1);
  expect((await starts())[0]).toBeCloseTo(0.03, 2);
});

test('off plays nothing on its play button, and a level persists', async ({ page }) => {
  await noLocal(page);
  const starts = await recordStarts(page);
  await page.goto('/settings?tab=sound');
  await expect(page.getByTestId('level-hit')).toHaveValue('100');
  await page.getByTestId('choice-hit').selectOption('off');
  await page.getByTestId('play-hit').click();
  await page.getByTestId('play-kill').click();
  await page.getByTestId('sound-move').click(); // a sound that does play, so the silence above was waited out
  await expect.poll(starts).toHaveLength(1);

  await page.getByTestId('level-miss').fill('40');
  await page.reload();
  await expect(page.getByTestId('level-miss')).toHaveValue('40');
  await expect(page.getByTestId('level-hit')).toHaveValue('100');
});

test('the hit preview in the preview row plays the hit and the kill sound together', async ({ page }) => {
  await noLocal(page);
  const starts = await recordStarts(page);
  await page.addInitScript((key) => {
    const s = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...s, sound: { ...s.sound, hit: 'click', kill: 'thock' } }));
  }, SETTINGS_KEY);
  await page.goto('/settings?tab=sound');
  await expect(page.getByTestId('choice-kill')).toHaveValue('thock');
  await page.getByTestId('sound-hit').click();
  await expect.poll(starts).toHaveLength(2);
  const [a, b] = await starts();
  expect(a).toBeCloseTo(0.05, 2);
  expect(b).toBeCloseTo(0.11, 2);
});

test('in development, a local manifest adds a local group, and its sound plays', async ({ page }) => {
  const manifest = { version: 1, sounds: [{ id: 'vice', file: 'vice.ogg', gain: 1 }] };
  await page.route('**/sfx/local/manifest.json', (r) => r.fulfill({ json: manifest }));
  const bytes = fs.readFileSync('public/sfx/osu-tick.ogg');
  await page.route('**/sfx/local/vice.ogg', (r) => r.fulfill({ body: bytes, contentType: 'audio/ogg' }));
  const starts = await recordStarts(page);
  await page.goto('/settings?tab=sound');
  const group = page.getByTestId('choice-hit').locator('optgroup[label="local"]');
  await expect(group).toHaveCount(1);
  await expect(group.locator('option')).toHaveText(['vice']);
  await page.getByTestId('choice-hit').selectOption('vice');
  await expect.poll(starts).toHaveLength(1);
});

test('a stored local choice with no manifest shows as unavailable, is not rewritten, and the hit preview plays thock', async ({ page }) => {
  await noLocal(page);
  const starts = await recordStarts(page);
  await page.addInitScript((key) => {
    if (localStorage.getItem('seeded') !== null) return;
    localStorage.setItem('seeded', '1');
    const s = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...s, sound: { ...s.sound, hit: 'vice' } }));
  }, SETTINGS_KEY);
  await page.goto('/settings?tab=sound');
  await expect(page.getByTestId('choice-hit').locator('option:checked')).toHaveText('vice (local only)');
  await expect(page.getByTestId('choice-hit').locator('option:checked')).toBeDisabled();
  const stored = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}').sound?.hit, SETTINGS_KEY);
  expect(await stored()).toBe('vice');
  await page.getByTestId('play-hit').click();
  await expect.poll(starts).toHaveLength(1);
  expect((await starts())[0]).toBeCloseTo(0.11, 2);
  expect(await stored()).toBe('vice');
});

test('the credit line names osu!, links to its credits and to the licence', async ({ page }) => {
  await noLocal(page);
  await page.goto('/settings?tab=sound');
  const credit = page.getByTestId('sound-credit');
  await expect(credit).toContainText('osu');
  await expect(credit).toContainText('ppy');
  const source = credit.getByRole('link', { name: 'osu sounds' });
  await expect(source).toHaveAttribute('href', 'https://github.com/ver-ka/aimVer/blob/main/public/sfx/README.md');
  await expect(source).toHaveAttribute('target', '_blank');
  await expect(source).toHaveAttribute('rel', 'noopener noreferrer');
  const link = credit.getByRole('link', { name: 'cc by-nc 4.0' });
  await expect(link).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-nc/4.0/');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
});

test('general: the start method persists across reload, with its hint and no length row', async ({ page }) => {
  const stored = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}'), SETTINGS_KEY);
  await page.goto('/settings');
  await expect(page.getByRole('tab', { name: 'general' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab')).toHaveText(['general', 'sens', 'crosshair', 'display', 'sound']);
  const panel = page.getByTestId('general-panel');
  await expect(panel).toContainText('start method');
  await expect(panel.locator('[data-setting="start"] .hint')).toHaveText('starts on your first shot, or after a 3 second countdown');
  await expect(page.getByTestId('start').getByRole('button')).toHaveText(['shoot to start', '3, 2, 1']);
  await expect(page.getByTestId('length')).toHaveCount(0);
  await expect(page.getByTestId('start-first-shot')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('start-countdown')).toHaveAttribute('aria-pressed', 'false');

  await page.getByTestId('start-countdown').click();
  await expect(page.getByTestId('start-countdown')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('start-first-shot')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await stored()).start).toBe('countdown');

  await page.reload();
  await expect(page.getByTestId('start-countdown')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('start-first-shot').click();
  await expect.poll(async () => (await stored()).start).toBe('first shot');
});

test('every settings tab is in lowercase, its hints short, at 1440 and 360 wide with no sideways scroll', async ({ page }) => {
  for (const width of [1440, 360]) {
    await page.setViewportSize({ width, height: 900 });
    for (const tab of ['general', 'sens', 'crosshair', 'display', 'sound']) {
      await page.goto(`/settings?tab=${tab}`);
      await expect(page.getByTestId(`${tab}-panel`)).toBeVisible();
      await noSentences(page, `${tab}-panel`, [], STRICT);
      expect(await page.locator('[data-hint]').count(), `${tab} has hints`).toBeGreaterThan(0);
      // every hint describes a control: some element names its id in aria-describedby
      const unlinked = await page.getByTestId(`${tab}-panel`).evaluate((el) =>
        [...el.querySelectorAll('[data-hint]')].map((h) => h.id).filter((id) => el.querySelector(`[aria-describedby~="${id}"]`) === null),
      );
      expect(unlinked, `${tab} hints with no control`).toEqual([]);
      const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
      expect(fits, `${tab} at ${width}`).toBe(true);
    }
  }
});

test('a stored countdown start and 15 s length show on settings and home, and picking shoot to start changes only start', async ({ page }) => {
  const stored = () => page.evaluate((key) => localStorage.getItem(key) ?? '{}', SETTINGS_KEY);
  const seeded = JSON.stringify({ ...DEFAULT_SETTINGS, start: 'countdown', durationMs: 15000 });
  await page.addInitScript(([key, v]) => { if (localStorage.getItem(key) === null) localStorage.setItem(key, v); }, [SETTINGS_KEY, seeded] as const);
  await page.goto('/settings');
  await expect(page.getByTestId('start-countdown')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'shoot to start' })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'shoot to start' }).click();
  await expect.poll(async () => (JSON.parse(await stored()) as { start: string }).start).toBe('first shot');
  const after = JSON.parse(await stored()) as Record<string, unknown>;
  const before = JSON.parse(seeded) as Record<string, unknown>;
  expect(Object.keys(after)).toEqual(Object.keys(before));
  expect({ ...after, start: 'countdown' }).toEqual(before);
  await page.goto('/');
  await expect(page.getByRole('button', { name: '15', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/play/gridshot?e2e=1&seed=1');
  await expect(page.getByTestId('hud-time')).toHaveText('15.0');
});

test('there is no mouse tab: an old link to it opens sens, with the dpi', async ({ page }) => {
  await page.goto('/settings?tab=mouse');
  await expect(page.getByRole('tab', { name: 'sens' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'mouse' })).toHaveCount(0);
  await expect(page.getByTestId('dpi')).toBeVisible();
  await expect(page.getByTestId('start')).toHaveCount(0);
});

async function openDisplay(page: Page): Promise<void> {
  await page.goto('/settings');
  await page.getByRole('tab', { name: 'display' }).click();
  await expect(page.getByTestId('display-panel')).toBeVisible();
}

function storedDisplay(page: Page): Promise<DisplaySettings | null> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw).display ?? null);
  }, SETTINGS_KEY);
}

const pressed = (page: Page, id: string) => expect(page.getByTestId(id)).toHaveAttribute('aria-pressed', 'true');

test('three.js loads with the display tab, never with the settings page', async ({ page }) => {
  // Each script the page fetches, checked for three.js (which marks itself as window.__THREE__).
  const checks: Promise<string | null>[] = [];
  page.on('response', (res) => {
    if (res.request().resourceType() !== 'script') return;
    checks.push(res.text().then((t) => (t.includes('__THREE__') ? res.url() : null), () => null));
  });
  const three = async () => (await Promise.all(checks)).filter((u) => u !== null);
  await page.goto('/settings');
  await expect(page.getByRole('tab', { name: 'general' })).toHaveAttribute('aria-selected', 'true');
  await page.waitForLoadState('networkidle');
  expect(await three()).toEqual([]);
  expect(await page.evaluate(() => '__THREE__' in window)).toBe(false);

  await page.getByRole('tab', { name: 'display' }).click();
  await expect(page.getByTestId('display-preview').locator('canvas')).toHaveCount(1, { timeout: COLD });
  expect((await three()).length).toBeGreaterThan(0);
});

test('the display tab sits after crosshair and shows a preview and labels only', async ({ page }) => {
  await openDisplay(page);
  await expect(page.getByRole('tab')).toHaveText(['general', 'sens', 'crosshair', 'display', 'sound']);
  await expect(page.getByTestId('display-preview').locator('canvas')).toHaveCount(1, { timeout: COLD });
  await noSentences(page, 'display-panel', [], STRICT);
  const lines = (await page.getByTestId('display-panel').innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
  for (const label of ['preview', 'colour blind mode', 'targets', 'colour', 'custom', 'shading', 'outline', 'width', 'hit effect', 'miss marks', 'map', 'theme', 'colours', 'walls', 'floor', 'grid', 'accent', 'grid lines', 'scenery', 'performance', 'render scale', 'anti-aliasing', 'fps counter', 'reset']) {
    expect(lines, label).toContain(label);
  }
  // every colour input has its own name; the target swatches are the group "colour"
  for (const name of ['outline colour', 'walls colour', 'floor colour', 'grid colour', 'accent colour']) {
    await expect(page.getByLabel(name, { exact: true })).toHaveCount(1);
  }
  await expect(page.getByRole('group', { name: 'colour', exact: true })).toHaveCount(1);
  await pressed(page, 'display-colour-blind-none');
  await pressed(page, 'display-colour-e06c75');
  await pressed(page, 'display-shading-lit');
  await pressed(page, 'display-outline-off');
  await pressed(page, 'display-hit-effect-on');
  await pressed(page, 'display-miss-marks-on');
  await pressed(page, 'display-theme-aimver');
  for (const key of ['walls', 'floor', 'grid', 'accent'] as const) {
    await pressed(page, `display-${key}-theme`);
    await expect(page.getByTestId(`display-${key}`)).toHaveValue(THEMES.aimver[key]);
  }
  await pressed(page, 'display-grid-lines-on');
  await pressed(page, 'display-scenery-on');
  // leaving the tab drops the preview's canvas
  await page.getByRole('tab', { name: 'sound' }).click();
  await expect(page.locator('canvas')).toHaveCount(0);
});

test('the display preview redraws when a setting changes and shows the crosshair', async ({ page }) => {
  await openDisplay(page);
  const preview = page.getByTestId('display-preview');
  await expect(preview.locator('svg rect').first()).toBeAttached({ timeout: COLD });
  await page.waitForTimeout(300); // first draw and resize settle
  const before = await preview.screenshot();
  await page.getByTestId('display-theme-white-room').click();
  await expect.poll(async () => (await preview.screenshot()).equals(before)).toBe(false);
});

test('every display control persists across a reload', async ({ page }) => {
  await openDisplay(page);
  await page.getByTestId('display-colour-blind-tritanopia').click();
  await page.getByTestId('display-colour-56b6c2').click();
  await pressed(page, 'display-colour-56b6c2');
  await page.getByTestId('display-colour-custom').fill('#a1b2c3');
  await page.getByTestId('display-shading-flat').click();
  await page.getByTestId('display-outline-on').click();
  await page.getByTestId('display-outline-colour').fill('#0000ff');
  await page.getByTestId('display-outline-width-3').click();
  await page.getByTestId('display-hit-effect-off').click();
  await page.getByTestId('display-miss-marks-off').click();
  await page.getByTestId('display-theme-white-room').click();
  await page.getByTestId('display-floor').fill('#336699');
  await page.getByTestId('display-grid').fill('#445566');
  await page.getByTestId('display-grid-lines-off').click();
  await page.getByTestId('display-scenery-off').click();
  const want: DisplaySettings = {
    colourBlind: 'tritanopia',
    target: { colour: '#a1b2c3', shading: 'flat', outline: { on: true, colour: '#0000ff', width: 3 }, hitEffect: false, missMarks: false },
    map: { theme: 'white room', walls: null, floor: '#336699', grid: '#445566', accent: null, gridOn: false, scenery: false },
  };
  await expect.poll(() => storedDisplay(page)).toEqual(want);

  await page.reload();
  await page.getByRole('tab', { name: 'display' }).click();
  await pressed(page, 'display-colour-blind-tritanopia');
  await expect(page.getByTestId('display-colour-custom')).toHaveValue('#a1b2c3');
  await expect(page.getByTestId('display-colour').getByRole('button', { pressed: true })).toHaveCount(0);
  await pressed(page, 'display-shading-flat');
  await pressed(page, 'display-outline-on');
  await expect(page.getByTestId('display-outline-colour')).toHaveValue('#0000ff');
  await pressed(page, 'display-outline-width-3');
  await pressed(page, 'display-hit-effect-off');
  await pressed(page, 'display-miss-marks-off');
  await pressed(page, 'display-theme-white-room');
  await expect(page.getByTestId('display-floor')).toHaveValue('#336699');
  await expect(page.getByTestId('display-floor-theme')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('display-grid')).toHaveValue('#445566');
  await expect(page.getByTestId('display-grid-theme')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('display-walls')).toHaveValue(THEMES['white room'].walls);
  await pressed(page, 'display-grid-lines-off');
  await pressed(page, 'display-scenery-off');
  expect(await storedDisplay(page)).toEqual(want);
});

test('a display colour blind mode sets its target colour', async ({ page }) => {
  await openDisplay(page);
  await page.getByTestId('display-colour-blind-protanopia').click();
  await expect.poll(async () => (await storedDisplay(page))?.target.colour).toBe(MODE_TARGET.protanopia);
  await expect(page.getByTestId('display-colour-custom')).toHaveValue(MODE_TARGET.protanopia);
  await expect(page.getByTestId('display-colour').getByRole('button', { pressed: true })).toHaveCount(0);
  await page.getByTestId('display-colour-blind-none').click();
  await expect.poll(async () => (await storedDisplay(page))?.target.colour).toBe('#e06c75');
  await pressed(page, 'display-colour-e06c75');
});

test('a custom display colour saves and a map colour theme button clears its override', async ({ page }) => {
  await openDisplay(page);
  await page.getByTestId('display-colour-custom').fill('#123456');
  await expect.poll(async () => (await storedDisplay(page))?.target.colour).toBe('#123456');
  await expect(page.getByTestId('display-colour').getByRole('button', { pressed: true })).toHaveCount(0);

  await page.getByTestId('display-accent').fill('#ff8800');
  await expect.poll(async () => (await storedDisplay(page))?.map.accent).toBe('#ff8800');
  await expect(page.getByTestId('display-accent-theme')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('display-accent-theme').click();
  await expect.poll(async () => (await storedDisplay(page))?.map.accent).toBeNull();
  await pressed(page, 'display-accent-theme');
  await expect(page.getByTestId('display-accent')).toHaveValue(THEMES.aimver.accent);
});

test('picking a display theme clears custom map colours', async ({ page }) => {
  await openDisplay(page);
  await page.getByTestId('display-walls').fill('#102030');
  await expect.poll(async () => (await storedDisplay(page))?.map.walls).toBe('#102030');
  await page.getByTestId('display-theme-light').click();
  await expect.poll(async () => (await storedDisplay(page))?.map).toEqual({ ...DEFAULT_DISPLAY.map, theme: 'light' });
  await pressed(page, 'display-walls-theme');
  await expect(page.getByTestId('display-walls')).toHaveValue(THEMES.light.walls);
});

test('display reset restores the defaults', async ({ page }) => {
  await openDisplay(page);
  await page.getByTestId('display-colour-blind-deuteranopia').click();
  await page.getByTestId('display-outline-on').click();
  await page.getByTestId('display-theme-grey').click();
  await page.getByTestId('display-walls').fill('#000000');
  await page.getByTestId('display-scenery-off').click();
  await expect.poll(async () => (await storedDisplay(page))?.map.scenery).toBe(false);
  await page.getByTestId('display-reset').click();
  await expect.poll(() => storedDisplay(page)).toEqual(DEFAULT_DISPLAY);
  await pressed(page, 'display-colour-blind-none');
  await pressed(page, 'display-outline-off');
  await pressed(page, 'display-theme-aimver');
  await pressed(page, 'display-walls-theme');
  await pressed(page, 'display-scenery-on');
});

test('at 1440 every settings tab sits in one centred column: the tabs and each panel share its edges', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings');
  const tabs = page.getByRole('tablist');
  const edges: number[][] = [];
  for (const name of ['general', 'sens', 'crosshair', 'display', 'sound']) {
    await page.getByRole('tab', { name, exact: true }).click();
    const panel = page.locator('main .panel').first();
    await expect(panel).toBeVisible();
    // The tab switch re-mounts the panel: read its box once it is attached and has stopped moving.
    let last = '';
    await expect
      .poll(async () => {
        const box = await panel.boundingBox();
        const now = box ? `${Math.round(box.x)},${Math.round(box.width)}` : '';
        const settled = now !== '' && now === last;
        last = now;
        return settled;
      })
      .toBe(true);
    const b = (await panel.boundingBox())!;
    edges.push([Math.round(b.x), Math.round(b.x + b.width)]);
  }
  // the same column on every tab, centred on the page
  for (const e of edges) expect(e).toEqual(edges[0]);
  const [left, right] = edges[0];
  expect(Math.abs(left - (1440 - right))).toBeLessThanOrEqual(1);
  expect(Math.round((await tabs.boundingBox())!.x)).toBe(left);
});

test('a setting\'s hint describes its control and stays out of its name', async ({ page }) => {
  await page.goto('/settings?tab=sens');
  await expect(page.getByTestId('game')).toHaveAccessibleName('game');
  await expect(page.getByTestId('game')).toHaveAccessibleDescription('converts your sens and fov from this game');
  await expect(page.getByTestId('cm360')).toHaveAccessibleName('cm/360');
  await page.goto('/settings?tab=sound');
  await expect(page.getByTestId('volume')).toHaveAccessibleName('volume');
  await expect(page.getByTestId('volume')).toHaveAccessibleDescription('how loud every sound is');
  const rows = { hit: ['hit sound', 'the sound a hit makes'], kill: ['kill sound', 'plays with every hit, since every target falls in one'], miss: ['miss sound', 'the sound a missed shot makes'], track: ['tracking sound', 'ticks while your aim is on the target in tracking'] };
  for (const [slot, [name, hint]] of Object.entries(rows)) {
    await expect(page.getByTestId(`choice-${slot}`)).toHaveAccessibleName(name);
    await expect(page.getByTestId(`choice-${slot}`)).toHaveAccessibleDescription(hint);
    await expect(page.getByTestId(`play-${slot}`)).toHaveAccessibleName(`play ${name}`);
    await expect(page.getByTestId(`level-${slot}`)).toHaveAccessibleName(`${name} level`);
  }
  await page.goto('/settings?tab=crosshair');
  await expect(page.getByTestId('color')).toHaveAccessibleName('colour');
  await expect(page.getByTestId('inner-on')).toHaveAccessibleDescription('the four lines around the centre');
  await page.goto('/settings?tab=display');
  await expect(page.getByRole('group', { name: 'hit effect', exact: true })).toHaveAccessibleDescription('a hit target grows and fades out');
});

test('a setting\'s hint hides behind its info mark: shown on hover and on a tap, closed by a tap elsewhere, and a tap never toggles the row', async ({ page }) => {
  await page.goto('/settings?tab=crosshair');
  const mark = page.getByTestId('info-dot');
  const hint = mark.locator('.hint');
  await expect(hint).toBeHidden();
  await mark.hover();
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText('a dot at the centre');
  await page.mouse.move(0, 0);
  await expect(hint).toBeHidden();
  // a click on the mark inside the checkbox's label opens the hint and leaves the box as it was
  const box = page.getByTestId('dot-on');
  const before = await box.isChecked();
  await mark.click();
  await page.mouse.move(0, 0);
  await expect(hint).toBeVisible();
  expect(await box.isChecked()).toBe(before);
  await page.getByTestId('crosshair-panel').click({ position: { x: 4, y: 4 } });
  await expect(hint).toBeHidden();
  // out of the tab order: the keyboard goes past it, the control still described by it
  await expect(mark).toHaveAttribute('tabindex', '-1');
  await expect(box).toHaveAccessibleDescription('a dot at the centre');
});

test('the sound tab\'s pitch toggle writes sound.pitchClimb', async ({ page }) => {
  await page.goto('/settings?tab=sound');
  const toggle = page.getByTestId('pitch-climb');
  await expect(toggle).toHaveAccessibleName('pitch climbs with your streak');
  await expect(toggle).toHaveAccessibleDescription('each hit in a streak plays a step higher');
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  expect(await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '{}').sound?.pitchClimb, SETTINGS_KEY)).toBe(true);
  await toggle.uncheck();
  expect(await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '{}').sound?.pitchClimb, SETTINGS_KEY)).toBe(false);
});

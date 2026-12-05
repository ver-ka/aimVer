import { expect, test, type Locator, type Page } from '@playwright/test';
import { FIXTURE_NOW, fixtureState } from '../src/account/fake/fixtures';
import { asPlayer, fixture, useFake } from './account';
import { noSentences, paletteColour } from './helpers';

// One affordance vocabulary (ui.css): a selectable card (.opt) is filled, outlined and checked when
// chosen; a segmented group (.seg) fills and rings its chosen option, the rest on a bare track.

const TRANSPARENT = 'rgba(0, 0, 0, 0)';

const css = (l: Locator, prop: string) => l.evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), prop);

async function addMouse(page: Page, name: string, dpi: string): Promise<void> {
  await page.getByTestId('new-name').fill(name);
  await page.getByTestId('new-dpi').fill(dpi);
  await page.getByTestId('add').click();
}

test('the mouse card: a click on its body selects the whole mouse', async ({ page }) => {
  await page.goto('/settings?tab=mouse');
  await addMouse(page, 'high', '1600');
  const first = page.getByTestId('mouse-default');
  const second = page.getByTestId('mouse-mouse-2');
  await expect(page.getByTestId('select-default')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('select-mouse-2')).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('radiogroup', { name: 'mouse' }).getByRole('radio')).toHaveCount(2);

  // its padding: inside the card, outside every field and button
  await second.click({ position: { x: 4, y: 4 } });
  await expect(page.getByTestId('select-mouse-2')).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => css(second, 'background-color')).toBe(await paletteColour(page, '--bg3'));
  expect(await css(second, 'border-color')).toBe(await paletteColour(page, '--blue'));
  await expect(second.locator('.opt-check')).toBeVisible();
  await expect(page.getByTestId('select-default')).toHaveAttribute('aria-checked', 'false');
  expect(await css(first, 'background-color')).toBe(await paletteColour(page, '--bg2'));
  // an unselected card's own boundary: the control edge, not the quiet rule
  expect(await css(first, 'border-top-color')).toBe(await paletteColour(page, '--edge'));
  await expect(first.locator('.opt-check')).toBeHidden();
  await expect(page.getByTestId('chip')).toContainText('high · 1600 dpi');

  // a click into a field edits it, and selects nothing
  await page.getByTestId('name-default').click();
  await page.getByTestId('name-default').pressSequentially('x');
  await expect(page.getByTestId('select-default')).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('select-mouse-2')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('name-mouse-2').fill('higher');
  await page.getByTestId('name-mouse-2').blur();
  await expect(page.getByTestId('select-mouse-2')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('chip')).toContainText('higher · 1600 dpi');

  // the check selects too, and remove is its own button
  await page.getByTestId('select-default').click();
  await expect(page.getByTestId('select-default')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('remove-mouse-2').click();
  await expect(second).toHaveCount(0);
  await expect(page.getByTestId('remove-default')).toBeDisabled();
  await noSentences(page, 'mouse-panel');
});

test('the mouse radio group: one tab stop, the arrow keys move the choice and the focus, wrapping', async ({ page }) => {
  await page.goto('/settings?tab=mouse');
  await addMouse(page, 'high', '1600');
  await addMouse(page, 'low', '400');
  const radios = page.getByRole('radiogroup', { name: 'mouse' }).getByRole('radio');
  await expect(radios).toHaveCount(3);
  // only the checked radio is in the tab order
  expect(await radios.evaluateAll((els) => els.map((e) => e.getAttribute('tabindex')))).toEqual(['0', '-1', '-1']);
  await page.getByTestId('select-default').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('select-mouse-2')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('select-mouse-2')).toBeFocused();
  await expect(page.getByTestId('chip')).toContainText('high · 1600 dpi');
  expect(await radios.evaluateAll((els) => els.map((e) => e.getAttribute('tabindex')))).toEqual(['-1', '0', '-1']);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('select-mouse-3')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('select-mouse-3')).toBeFocused();
  // past the last, round to the first; up and left go back
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('select-default')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('select-default')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('select-mouse-3')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('select-mouse-2')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('select-mouse-2')).toBeFocused();
  // Tab leaves the group from the checked radio, into its card's name field
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('name-mouse-2')).toBeFocused();
});

test('a 33-character mouse name shows whole: one line at 1440; on a phone it wraps under its radio across the card, the dpi and remove below', async ({ page }) => {
  // the screens' own long name, 33 characters; a name has no length cap, and the field wraps a longer one
  // onto more lines (proven here up to 61 characters)
  const NAME = 'Logitech G Pro X Superlight 2 Dex';
  const LONGER = 'Logitech G Pro X Superlight 2 Dex Wireless Gaming Mouse White';
  expect([NAME.length, LONGER.length]).toEqual([33, 61]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings?tab=mouse');
  await addMouse(page, NAME, '1600');
  const card = page.getByTestId('mouse-mouse-2');
  const name = page.getByTestId('name-mouse-2');
  const dpi = page.getByTestId('dpi-mouse-2');
  const whole = () => name.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight);
  await expect(name).toHaveValue(NAME);
  // at 1440: one line, as tall as the dpi field beside it
  expect(await whole()).toBe(true);
  expect(Math.abs((await name.boundingBox())!.height - (await dpi.boundingBox())!.height)).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 390, height: 844 });
  // the field wraps the name onto a second line, and nothing of it is cut off
  await expect.poll(async () => (await name.boundingBox())!.height).toBeGreaterThan((await dpi.boundingBox())!.height * 1.4);
  expect(await whole()).toBe(true);
  const [c, n, d, r] = [await card.boundingBox(), await name.boundingBox(), await dpi.boundingBox(), await page.getByTestId('remove-mouse-2').boundingBox()];
  // the name runs to the card's right padding (most of the card), and the dpi and remove sit on the line below it
  expect(n!.x + n!.width).toBeGreaterThan(c!.x + c!.width - 16);
  expect(n!.width).toBeGreaterThan(c!.width * 0.8);
  expect(d!.y).toBeGreaterThan(n!.y + n!.height - 1);
  expect(r!.y).toBeGreaterThan(n!.y + n!.height - 1);
  // the radio sits on the name's first line
  const radio = (await page.getByTestId('select-mouse-2').boundingBox())!;
  expect(radio.y + radio.height).toBeLessThan(n!.y + n!.height / 2 + 2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // Enter adds no line; a longer name grows the field again, still whole, and is saved on blur
  await name.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(name).toHaveValue(NAME);
  await name.fill(LONGER);
  await name.blur();
  await expect(name).toHaveValue(LONGER);
  await expect.poll(whole).toBe(true);
  await page.reload();
  await expect(page.getByTestId('name-mouse-2')).toHaveValue(LONGER);
  await expect.poll(whole).toBe(true);
});

test('the display\'s theme toggles: a colour that follows the theme is chosen in the one selected look', async ({ page }) => {
  await page.goto('/settings?tab=display');
  const walls = page.getByTestId('display-walls-theme');
  await expect(walls).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => css(walls, 'border-top-color')).toBe(await paletteColour(page, '--blue'));
  expect(await css(walls, 'background-color')).toBe(await paletteColour(page, '--bg3'));
  expect(await css(walls, 'color')).toBe(await paletteColour(page, '--hi'));
  // a colour of its own: the toggle is a plain button again
  await page.getByTestId('display-walls').fill('#102030');
  await expect(walls).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => css(walls, 'border-top-color')).toBe(await paletteColour(page, '--line'));
});

/** The group's chosen option is filled and ringed; another is on the bare track. */
async function segmented(group: Locator, chosen: string): Promise<void> {
  const on = group.locator(chosen);
  await expect(on).toHaveCount(1);
  await expect.poll(() => css(on, 'background-color')).toBe(await paletteColour(group.page(), '--bg3'));
  expect(await css(on, 'box-shadow')).toContain(await paletteColour(group.page(), '--blue'));
  const off = group.locator(`> :not(${chosen})`).first();
  expect(await css(off, 'background-color')).toBe(TRANSPARENT);
  expect(await css(off, 'box-shadow')).toBe('none');
}

test('segmented groups show the selected option filled and ringed', async ({ page }) => {
  const pressed = '[aria-pressed="true"]';
  await page.goto('/');
  await segmented(page.getByRole('group', { name: 'duration' }), pressed);
  await page.goto('/settings');
  await segmented(page.getByTestId('start'), pressed);
  await segmented(page.getByTestId('length'), pressed);
  await page.goto('/settings?tab=sound');
  await segmented(page.getByTestId('hit'), pressed);

  // the leaderboard's switches are links: the current one is chosen
  await useFake(page, fixtureState(FIXTURE_NOW));
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.goto('/leaderboards');
  await segmented(page.getByTestId('lb-periods'), '[aria-current="page"]');
});

test('selectable cards are checked', async ({ page }) => {
  await useFake(page, asPlayer(fixture(), 'demo'));
  await page.goto('/account');
  const picker = page.getByTestId('banner-picker');
  await expect(picker.getByRole('radio', { name: 'podium', exact: true })).toBeChecked();
  const chosen = picker.locator('.ac-bn.on');
  await expect(chosen).toHaveCount(1);
  await expect(chosen.locator('.opt-check')).toBeVisible();
  await expect.poll(() => css(chosen, 'border-color')).toBe(await paletteColour(page, '--blue'));
  const other = picker.getByTestId('banner-dusk');
  await expect(other.locator('.opt-check')).toBeHidden();

  await other.click();
  await expect(other.locator('.opt-check')).toBeVisible();
  await expect(picker.getByTestId('banner-podium').locator('.opt-check')).toBeHidden();
});

test('a placeholder, a field\'s only label, reads in the labels\' --dim in both modes', async ({ page }) => {
  for (const mode of ['dark', 'light']) {
    await page.addInitScript((m) => localStorage.setItem('aimver.mode', m), mode);
    for (const [url, testId] of [
      ['/settings?tab=mouse', 'new-name'],
      ['/settings?tab=mouse', 'new-dpi'],
    ] as const) {
      await page.goto(url);
      const field = page.getByTestId(testId);
      await expect(field).toHaveAttribute('placeholder', /.+/);
      const shown = await field.evaluate((e) => {
        const p = getComputedStyle(e, '::placeholder');
        return { color: p.color, opacity: p.opacity };
      });
      expect(shown).toEqual({ color: await paletteColour(page, '--dim'), opacity: '1' });
    }
  }
  await page.goto('/custom');
  const code = page.getByPlaceholder('paste code');
  expect(await code.evaluate((e) => getComputedStyle(e, '::placeholder').color)).toBe(await paletteColour(page, '--dim'));
});

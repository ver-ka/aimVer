import { expect, test, type Locator } from '@playwright/test';
import { FIXTURE_NOW, fixtureState } from '../src/account/fake/fixtures';
import { asPlayer, fixture, useFake } from './account';
import { paletteColour } from './helpers';

// One affordance vocabulary (ui.css): a selectable card (.opt) is filled, outlined and checked when
// chosen; a segmented group (.seg) fills and rings its chosen option, the rest on a bare track.

const TRANSPARENT = 'rgba(0, 0, 0, 0)';

const css = (l: Locator, prop: string) => l.evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), prop);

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
    await page.goto('/custom');
    const field = page.getByPlaceholder('paste code');
    const shown = await field.evaluate((e) => {
      const p = getComputedStyle(e, '::placeholder');
      return { color: p.color, opacity: p.opacity };
    });
    expect(shown).toEqual({ color: await paletteColour(page, '--dim'), opacity: '1' });
  }
});

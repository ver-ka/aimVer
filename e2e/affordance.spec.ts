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

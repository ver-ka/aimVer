import { expect, test, type Page } from '@playwright/test';

async function setValorant(page: Page): Promise<void> {
  await page.goto('/settings');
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
  await page.getByRole('tab', { name: 'mouse' }).click();
  const dpi = page.getByTestId('dpi-default');
  await dpi.fill('0');
  await dpi.blur();
  await expect(dpi).toHaveValue('800');
  await expect(page.getByTestId('chip')).toContainText('800');
  await expect(page.getByTestId('chip')).toContainText('46.7 cm/360');
});

test('selecting another mouse keeps cm/360 and changes the in-game sens', async ({ page }) => {
  await setValorant(page);
  await page.getByRole('tab', { name: 'mouse' }).click();
  await page.getByTestId('new-name').fill('high');
  await page.getByTestId('new-dpi').fill('1600');
  await page.getByTestId('add').click();
  await page.getByTestId('select-mouse-2').click();
  await expect(page.getByTestId('chip')).toContainText('46.7 cm/360');
  await expect(page.getByTestId('chip')).toContainText('1600');
  await page.getByRole('tab', { name: 'sens' }).click();
  await expect(page.getByTestId('sens')).toHaveValue('0.175');
  await expect(page.getByTestId('cm360')).toHaveValue('46.7');
});

test('the crosshair preview follows the colour', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('tab', { name: 'crosshair' }).click();
  const fills = () => page.getByTestId('preview').locator('svg rect').evaluateAll((r) => r.map((e) => e.getAttribute('fill')));
  await expect.poll(fills).toContain('#98c379');
  await page.getByTestId('color').fill('#ff0000');
  await expect.poll(fills).toContain('#ff0000');
  expect(await fills()).not.toContain('#98c379');
});

test('a fixed-fov game has no fov field', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.getByTestId('fov')).toBeVisible();
  await page.getByTestId('game').selectOption('valorant');
  await expect(page.getByTestId('fov')).toHaveCount(0);
  await page.getByTestId('game').selectOption('siege');
  await expect(page.getByTestId('fov')).toBeVisible();
});

test('home shows three drill cards and no login or leaderboard', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('drill-card')).toHaveCount(3);
  await expect(page.getByText(/login|leaderboard/i)).toHaveCount(0);
  await page.getByRole('button', { name: '60' }).click();
  await expect(page.getByRole('button', { name: '60' })).toHaveAttribute('aria-pressed', 'true');
});

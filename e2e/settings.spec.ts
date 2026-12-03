import { expect, test, type Page } from '@playwright/test';
import { noSentences } from './helpers';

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

test('home shows four drill cards in order and no login or leaderboard', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('drill-card')).toHaveCount(4);
  await expect(page.getByTestId('drill-card').locator('h4')).toHaveText(['gridshot', 'flicks', 'precision', 'tracking']);
  await expect(page.getByText(/login|leaderboard/i)).toHaveCount(0);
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
  await page.goto('/settings');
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

test('drill cards show a dash with no best and the duration survives a reload', async ({ page }) => {
  await page.goto('/');
  for (const d of ['gridshot', 'flicks', 'precision', 'tracking']) await expect(page.getByTestId(`best-${d}`)).toHaveText('–');
  await page.getByRole('button', { name: '15' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: '15' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('best-gridshot')).toHaveText('–');
});

test('a blank mouse name falls back to mouse', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('tab', { name: 'mouse' }).click();
  const name = page.getByTestId('name-default');
  await name.fill('   ');
  await name.blur();
  await expect(page.getByTestId('chip')).toContainText('mouse · 800 dpi');
  await expect(page.getByTestId('name-default')).toHaveValue('mouse');
});

test('a game whose sens is a percent says so on the field', async ({ page }) => {
  await page.goto('/settings');
  await page.getByTestId('game').selectOption('fortnite');
  await expect(page.getByLabel('in-game sens %', { exact: true })).toBeVisible();
  await page.getByTestId('game').selectOption('valorant');
  await expect(page.getByLabel('in-game sens', { exact: true })).toBeVisible();
  await expect(page.getByLabel('in-game sens %', { exact: true })).toHaveCount(0);
});

test('the hit sound choice previews once, persists across a reload and off plays nothing', async ({ page }) => {
  // Record the length of every sound started, to tell the choices apart without listening.
  await page.addInitScript(() => {
    const w = window as unknown as { __starts: number[] };
    w.__starts = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args: Parameters<typeof start>) {
      w.__starts.push(this.buffer?.duration ?? -1);
      return start.apply(this, args);
    };
  });
  const starts = () => page.evaluate(() => (window as unknown as { __starts: number[] }).__starts);
  await page.goto('/settings');
  await page.getByRole('tab', { name: 'sound' }).click();
  await expect(page.getByTestId('hit').getByRole('button')).toHaveText(['thock', 'tone', 'click', 'off']);
  await expect(page.getByTestId('hit-thock')).toHaveAttribute('aria-pressed', 'true');
  await noSentences(page, 'sound-panel');

  await page.getByTestId('hit-click').click();
  await expect.poll(starts).toHaveLength(1);
  expect((await starts())[0]).toBeCloseTo(0.05, 2);
  await expect(page.getByTestId('hit-click')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('hit-thock')).toHaveAttribute('aria-pressed', 'false');

  await page.getByTestId('hit-thock').click();
  await expect.poll(starts).toHaveLength(2);
  expect((await starts())[1]).toBeCloseTo(0.11, 2);

  await page.getByTestId('hit-off').click();
  await page.getByTestId('sound-hit').click();
  await page.getByTestId('sound-move').click();
  await expect.poll(starts).toHaveLength(3); // only the move sound
  await expect(page.getByTestId('hit-off')).toHaveAttribute('aria-pressed', 'true');

  await page.reload();
  await page.getByRole('tab', { name: 'sound' }).click();
  await expect(page.getByTestId('hit-off')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('hit-tone').click();
  await page.reload();
  await page.getByRole('tab', { name: 'sound' }).click();
  await expect(page.getByTestId('hit-tone')).toHaveAttribute('aria-pressed', 'true');
});

import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { signedIn, useFake as seedFake } from './account';
import { noSentences } from './helpers';

// The account's avatar picker against the in-page fake: signed in as a Discord user with the provider's
// picture, which the page would fetch from Discord's CDN (answered here with a small PNG).

const FIXTURE = path.join(__dirname, 'fixtures', 'avatar.png');
const PROVIDER = 'https://cdn.discordapp.com/avatars/1/provider.png';
/** The provider's picture as the navbar (22 px) and the account header (48 px) ask Discord for it: sharp at twice their size. */
const NAV_SRC = `${PROVIDER}?size=64`;
const HEADER_SRC = `${PROVIDER}?size=128`;
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function setUp(page: Page, over: Parameters<typeof signedIn>[1] = {}): Promise<void> {
  await page.route('https://cdn.discordapp.com/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await seedFake(page, signedIn('player', { avatarUrl: PROVIDER, ...over }));
  await page.goto('/account');
  await expect(page.getByTestId('avatar-picker')).toBeVisible();
}

const picker = (page: Page) => page.getByTestId('avatar-picker');
const navImg = (page: Page) => page.locator('nav img.av');
const headerImg = (page: Page) => page.getByTestId('account').locator('.ac-me img.av');
const upload = (page: Page) => picker(page).getByTestId('avatar-file').setInputFiles(FIXTURE);

test('upload a picture: it shows in the editor, the header and the navbar', async ({ page }) => {
  await setUp(page);
  await expect(navImg(page)).toHaveAttribute('src', NAV_SRC);
  await expect(picker(page).getByTestId('avatar-reset')).toHaveCount(0);

  await upload(page);
  for (const img of [picker(page).locator('img.av'), headerImg(page), navImg(page)]) {
    await expect(img).toHaveAttribute('src', /^data:image\//);
  }
  await expect.poll(() => navImg(page).evaluate((el) => [(el as HTMLImageElement).naturalWidth, (el as HTMLImageElement).naturalHeight])).toEqual([256, 256]);
  await expect(picker(page).getByTestId('avatar-reset')).toHaveText('use Discord picture');
  await expect(picker(page).getByTestId('avatar-error')).toHaveCount(0);
  await noSentences(page, 'avatar-picker');
});

test('use Discord picture puts the provider\'s back', async ({ page }) => {
  await setUp(page);
  await upload(page);
  await expect(navImg(page)).toHaveAttribute('src', /^data:image\//);
  // The slot is held for 30 s after an upload: the removal waits it out on the fake's clock.
  await page.evaluate(() => (window as unknown as { __aimverFake: { advance(ms: number): void } }).__aimverFake.advance(31_000));
  await picker(page).getByTestId('avatar-reset').click();
  await expect(navImg(page)).toHaveAttribute('src', NAV_SRC);
  await expect(headerImg(page)).toHaveAttribute('src', HEADER_SRC);
  await expect(picker(page).getByTestId('avatar-reset')).toHaveCount(0);
});

test('too fast and too large', async ({ page }) => {
  await setUp(page);
  await upload(page);
  await expect(picker(page).getByTestId('avatar-reset')).toBeVisible();
  await upload(page);
  await expect(picker(page).getByTestId('avatar-error')).toHaveText('too fast');
  // an action's error is announced
  await expect(picker(page).getByTestId('avatar-error')).toHaveAttribute('role', 'alert');
  await picker(page).getByTestId('avatar-file').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(9 * 1024 * 1024) });
  await expect(picker(page).getByTestId('avatar-error')).toHaveText('too large');
  await noSentences(page, 'avatar-picker');
});

test('hidden', async ({ page }) => {
  await setUp(page, { avatarHidden: true });
  await expect(picker(page).getByTestId('avatar-error')).toHaveText('hidden');
  // a state the page loads in, not an action's error: shown, never announced on every load
  await expect(picker(page).getByTestId('avatar-error')).not.toHaveAttribute('role');
  await expect(picker(page).getByRole('alert')).toHaveCount(0);
  await expect(picker(page).getByTestId('avatar-file')).toBeDisabled();
  await noSentences(page, 'avatar-picker');
});

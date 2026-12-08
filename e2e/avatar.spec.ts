import { expect, test, type Page, type Route } from '@playwright/test';
import path from 'node:path';
import { PROVIDER_USERS, FAKE_STORAGE_ORIGIN } from '../src/account/fake/state';
import { fakeState, signedIn, useFake as seedFake } from './account';
import { noSentences } from './helpers';

// The account's avatar picker against the in-page fake, signed in as a Discord user, and the copy of
// the provider's picture into storage (src/account/adoptAvatar.ts). Discord's CDN is answered here:
// for the picture tests with a small PNG an <img> shows but this page cannot read (BLOCKED, so a copy's
// `cors` fetch is blocked and kept for later, and the slot stays free); for the copy tests with the
// fixture and `access-control-allow-origin: *`, as Discord answers.

const FIXTURE = path.join(__dirname, 'fixtures', 'avatar.png');
const PROVIDER = 'https://cdn.discordapp.com/avatars/1/provider.png';
/** The provider's picture as the navbar (22 px) asks Discord for it: sharp at twice its size. */
const NAV_SRC = `${PROVIDER}?size=64`;
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const CORS = { 'access-control-allow-origin': '*' };

type Serve = (route: Route) => Promise<void>;
/**
 * Shown by an <img>, but blocked to a page's `cors` fetch. Not by leaving the CORS header out:
 * Playwright's fulfil then adds one that echoes the request's Origin. It names another origin instead.
 */
const BLOCKED: Serve = (route) =>
  route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': 'https://elsewhere.example' }, body: PIXEL });
/** As Discord answers: the picture, readable by any page. */
const SERVED: Serve = (route) => route.fulfill({ status: 200, path: FIXTURE, headers: CORS });

/**
 * Discord's CDN answered by `serve`; `copied` settles once the copy's request (the 256 px picture,
 * `?size=256`) has been answered or aborted.
 */
async function provider(page: Page, serve: Serve): Promise<{ copied: Promise<void> }> {
  let answered = () => {};
  const copied = new Promise<void>((resolve) => (answered = resolve));
  await page.route('https://cdn.discordapp.com/**', async (route) => {
    const copy = new URL(route.request().url()).searchParams.get('size') === '256';
    await serve(route);
    if (copy) answered();
  });
  return { copied };
}

/** A player with a handle whose profile still holds the provider's picture (claimed before 000015), on /account. */
async function setUp(page: Page, over: Parameters<typeof signedIn>[1] = {}, serve: Serve = BLOCKED): Promise<{ copied: Promise<void> }> {
  const route = await provider(page, serve);
  await seedFake(page, signedIn('player', { avatarUrl: PROVIDER, ...over }));
  await page.goto('/account');
  await expect(page.getByTestId('avatar-picker')).toBeVisible();
  return route;
}

/** Signed in as the Discord user, whose session holds the provider's picture, with no handle yet; then claims one. */
async function claim(page: Page, serve: Serve): Promise<{ copied: Promise<void> }> {
  const route = await provider(page, serve);
  const id = PROVIDER_USERS.discord;
  await seedFake(page, { session: id, users: [{ id, avatarUrl: PROVIDER }] });
  await page.goto('/account');
  await page.getByTestId('account').getByRole('textbox', { name: 'Handle', exact: true }).fill('player');
  await page.getByTestId('account').getByRole('button', { name: 'Claim', exact: true }).click();
  await expect(picker(page)).toBeVisible();
  return route;
}

const picker = (page: Page) => page.getByTestId('avatar-picker');
const navImg = (page: Page) => page.locator('nav img.av');
const headerImg = (page: Page) => page.getByTestId('account').locator('.ac-me img.av');
const upload = (page: Page) => picker(page).getByTestId('avatar-file').setInputFiles(FIXTURE);
/** The profile's avatar_url as the fake stores it. */
const storedAvatar = async (page: Page) => (await fakeState(page)).profiles[0]?.avatarUrl;

/**
 * An upload goes through at once: no copy or removal has held the 30 s slot. Either would have
 * (an upload holds it, and a removal does too), so this shows a copy attempt settled with neither.
 */
async function uploadGoesThrough(page: Page): Promise<void> {
  await upload(page);
  await expect(picker(page).getByTestId('avatar-reset')).toHaveText('Remove');
  await expect(picker(page).getByTestId('avatar-error')).toHaveCount(0);
  expect(await storedAvatar(page)).toMatch(new RegExp(`^${FAKE_STORAGE_ORIGIN}/`));
}

test('upload a picture: it shows in the editor, the header and the navbar', async ({ page }) => {
  await setUp(page);
  await expect(navImg(page)).toHaveAttribute('src', NAV_SRC);
  await expect(picker(page).getByTestId('avatar-reset')).toHaveCount(0);
  await expect(picker(page).locator('legend')).toHaveText('Avatar');
  await expect(picker(page).getByLabel('Upload', { exact: true })).toHaveAttribute('type', 'file');

  await upload(page);
  for (const img of [picker(page).locator('img.av'), headerImg(page), navImg(page)]) {
    await expect(img).toHaveAttribute('src', /^data:image\//);
  }
  await expect.poll(() => navImg(page).evaluate((el) => [(el as HTMLImageElement).naturalWidth, (el as HTMLImageElement).naturalHeight])).toEqual([256, 256]);
  await expect(picker(page).getByTestId('avatar-reset')).toHaveText('Remove');
  await expect(picker(page).getByTestId('avatar-error')).toHaveCount(0);
  await noSentences(page, 'avatar-picker', [], { strict: true });
});

test('remove clears the picture', async ({ page }) => {
  await setUp(page);
  await upload(page);
  await expect(navImg(page)).toHaveAttribute('src', /^data:image\//);
  // The slot is held for 30 s after an upload: the removal waits it out on the fake's clock.
  await page.evaluate(() => (window as unknown as { __aimverFake: { advance(ms: number): void } }).__aimverFake.advance(31_000));
  await expect(picker(page).getByTestId('avatar-reset')).toHaveText('Remove');
  await picker(page).getByTestId('avatar-reset').click();
  await expect(picker(page).getByTestId('avatar-reset')).toHaveCount(0);
  expect(await storedAvatar(page)).toBeNull();
  // The provider's picture is not put back: the handle's disc shows.
  await expect(navImg(page)).toHaveCount(0);
  await expect(headerImg(page)).toHaveCount(0);
  await noSentences(page, 'avatar-picker', [], { strict: true });
});

test('too fast and too large', async ({ page }) => {
  await setUp(page);
  await upload(page);
  await expect(picker(page).getByTestId('avatar-reset')).toBeVisible();
  await upload(page);
  await expect(picker(page).getByTestId('avatar-error')).toHaveText('Too fast');
  // an action's error is announced
  await expect(picker(page).getByTestId('avatar-error')).toHaveAttribute('role', 'alert');
  await picker(page).getByTestId('avatar-file').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(9 * 1024 * 1024) });
  await expect(picker(page).getByTestId('avatar-error')).toHaveText('Too large');
  await noSentences(page, 'avatar-picker', [], { strict: true });
});

test('hidden', async ({ page }) => {
  await setUp(page, { avatarHidden: true });
  await expect(picker(page).getByTestId('avatar-error')).toHaveText('Hidden');
  // a state the page loads in, not an action's error: shown, never announced on every load
  await expect(picker(page).getByTestId('avatar-error')).not.toHaveAttribute('role');
  await expect(picker(page).getByRole('alert')).toHaveCount(0);
  await expect(picker(page).getByTestId('avatar-file')).toBeDisabled();
  await noSentences(page, 'avatar-picker', [], { strict: true });
});

test('claiming a handle copies the provider picture into storage', async ({ page }) => {
  await claim(page, SERVED);
  await expect.poll(() => storedAvatar(page)).toMatch(new RegExp(`^${FAKE_STORAGE_ORIGIN}/`));
  await expect(navImg(page)).toHaveAttribute('src', /^data:image\//);
  await expect(picker(page).getByTestId('avatar-reset')).toHaveText('Remove');
  await noSentences(page, 'avatar-picker', [], { strict: true });
});

test('a claim whose provider picture will not load has no picture', async ({ page }) => {
  const { copied } = await claim(page, (route) => route.abort());
  await copied;
  expect(await storedAvatar(page)).toBeNull();
  await expect(navImg(page)).toHaveCount(0);
  await uploadGoesThrough(page);
});

test('a profile still holding a provider URL is copied on load', async ({ page }) => {
  await setUp(page, {}, SERVED);
  await expect.poll(() => storedAvatar(page)).toMatch(new RegExp(`^${FAKE_STORAGE_ORIGIN}/`));
  await expect(navImg(page)).toHaveAttribute('src', /^data:image\//);
  await expect(picker(page).getByTestId('avatar-reset')).toHaveText('Remove');
});

test('a provider picture that is gone is cleared on load', async ({ page }) => {
  await setUp(page, {}, (route) => route.fulfill({ status: 404, contentType: 'text/plain', headers: CORS, body: 'gone' }));
  await expect.poll(() => storedAvatar(page)).toBeNull();
  await expect(navImg(page)).toHaveCount(0);
});

test('a blocked provider picture is kept for a later load', async ({ page }) => {
  const { copied } = await setUp(page, {}, BLOCKED);
  await copied;
  expect(await storedAvatar(page)).toBe(PROVIDER);
  await expect(navImg(page)).toHaveAttribute('src', NAV_SRC);
  await uploadGoesThrough(page);
});

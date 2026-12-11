import { expect, test } from '@playwright/test';
import { useFake } from './account';

// /privacy renders (keyless, as the whole suite runs) with its headings, and is linked from the footer.

test('the privacy page renders its sections', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page).toHaveTitle('privacy · aimVer');
  const view = page.getByTestId('privacy');
  await expect(view.getByRole('heading', { level: 1 })).toHaveText('privacy');
  await expect(view.getByRole('heading', { level: 2 })).toHaveText([
    'signed out',
    'signed in',
    'what is public',
    'email',
    'ranked-run checks',
    'hosting',
    'your controls',
  ]);
  await expect(view).toContainText('last updated 2026-12-09');
  // the daily's public data is its board rows; the streak and the calendar are private
  await expect(view.getByRole('listitem').filter({ hasText: 'your dailies' })).toHaveText(
    "your dailies: your best counted score on each day's daily board and your rank there.",
  );
  await expect(view).toContainText(
    'your daily streak and calendar (the days you played the daily, and your longest run of them)',
  );
  await expect(view).not.toContainText('the days you played the daily, and your daily streak');
  // the avatar: a copy the browser makes of the provider's picture, or an upload, kept in aimVer's storage at
  // Supabase (never a link to the provider), loaded from there, and deleted with the account
  await expect(view.getByRole('listitem').filter({ hasText: 'your handle' })).toHaveText(
    "your handle, and your avatar: a copy of your sign-in provider's picture, which your browser makes when you claim your handle, or a picture you upload. aimVer keeps either in its own file storage at Supabase, not a link to your provider;",
  );
  await expect(view).toContainText(
    "When a profile shows an avatar, your browser loads it from aimVer's storage at Supabase. To make the copy, your browser downloads your provider's picture once from your provider's image host.",
  );
  await expect(view).toContainText('stored logs, avatar, banner, and your login with Supabase Auth');
  // a supporter's banner: kept while a supporter, gone 60 days after, or at once with the account
  await expect(view).toContainText(
    "Banners are stored while you're a supporter, deleted 60 days after your supporter time ends, or at once when you delete your account;",
  );
  // a ban outlives the account: deleting a banned account keeps a hash of its sign-in identity
  await expect(view).toContainText(
    'If a banned account is deleted, aimVer keeps a one-way hash of its sign-in identity (the provider and your account id there), so that a new account with the same sign-in starts banned.',
  );
  await expect(view).not.toContainText('the link only, not a copy of the picture');
  // a replay carries its sensitivity, so the page does not promise that dpi is hidden
  await expect(view).toContainText(
    "your ranked runs that count, with their scores, and the input logs of those that are stored, which anyone can replay. A run's mouse and game show only while your setup card is shown. The replay of a ranked run is public and carries its sensitivity (cm/360 and degrees per count), from which your dpi can be worked out;",
  );
  await expect(view).not.toContainText('mouse, dpi and game show only');
  expect(await view.innerText()).not.toContain('aimver');
  await expect(view.getByRole('link', { name: 'account' })).toHaveAttribute('href', '/account');
});

test('the footer links to it from the sign in page', async ({ page }) => {
  await useFake(page);
  await page.goto('/account');
  await page.getByTestId('footer').getByRole('link', { name: 'privacy' }).click();
  await expect(page).toHaveURL('/privacy');
});

test('the footer links to it on the home page, signed out, in the server HTML', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('footer').getByRole('link', { name: 'privacy' })).toHaveAttribute('href', '/privacy');
  const html = await (await page.request.get('/')).text();
  expect(html).toContain('href="/privacy"');
});

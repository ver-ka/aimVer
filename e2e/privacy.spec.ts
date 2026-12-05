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
  await expect(view).toContainText('last updated 2026-12-05');
  // an uploaded avatar: kept in aimver's storage at Supabase, loaded from there, and deleted with the account
  await expect(view.getByRole('listitem').filter({ hasText: 'your handle' })).toContainText('or a picture you upload, which aimver keeps in its own file storage at Supabase');
  await expect(view).toContainText("for a picture you uploaded, from aimver's storage at Supabase");
  await expect(view).toContainText('stored logs, banner and uploaded avatar, and your login with Supabase Auth');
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

import { expect, test } from '@playwright/test';
import { fixture, asPlayer, useFake } from './account';

// /privacy renders (keyless, as the whole suite runs) with its headings, and is linked from sign in
// and from the signed-in account menu.

test('the privacy page renders its sections', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page).toHaveTitle(/^privacy/);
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
  await expect(view.getByRole('link', { name: 'account' })).toHaveAttribute('href', '/account');
});

test('sign in links to it', async ({ page }) => {
  await useFake(page);
  await page.goto('/account');
  await page.getByTestId('account').getByRole('link', { name: 'privacy' }).click();
  await expect(page).toHaveURL('/privacy');
});

test('the signed-in menu links to it', async ({ page }) => {
  await useFake(page, asPlayer(fixture(), 'demo'));
  await page.goto('/');
  await page.locator('nav').getByRole('button', { name: 'menu' }).click();
  await expect(page.locator('nav .ac-menu').getByRole('link', { name: 'privacy' })).toHaveAttribute('href', '/privacy');
});

test('the navbar links to it on the home page, signed out', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('nav').getByRole('link', { name: 'privacy' })).toHaveAttribute('href', '/privacy');
  // in the server-rendered markup, not added by the client
  const html = await (await page.request.get('/')).text();
  expect(html).toContain('href="/privacy"');
});

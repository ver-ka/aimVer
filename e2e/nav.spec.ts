import { expect, test } from '@playwright/test';
import { asPlayer, fixture, useFake } from './account';
import { noSentences } from './helpers';

test('the navbar: mark home, history, leaderboard, settings, then the account end', async ({ page }) => {
  await page.goto('/');
  const nav = page.locator('nav.nav');
  // signed out with no backend there is no account end; the links start with these four
  await expect(nav.getByRole('link').filter({ hasNotText: /^sign in$/ })).toHaveText(['aimver', 'history', 'leaderboard', 'settings']);
  for (const name of ['home', 'finder', 'custom', 'privacy', 'boards']) await expect(nav.getByRole('link', { name, exact: true })).toHaveCount(0);
  const mark = nav.getByRole('link', { name: 'aimver' });
  await expect(mark).toHaveAttribute('aria-current', 'page');
  await expect(mark.locator('svg')).toHaveCount(1);
});

test('the footer links privacy in the server HTML of home, and not on play pages', async ({ page }) => {
  const html = await (await page.request.get('/')).text();
  expect(html).toContain('data-testid="footer"');
  expect(html).toContain('href="/privacy"');
  for (const path of ['/play/gridshot', '/check']) {
    await page.goto(path);
    await expect(page.getByTestId('footer')).toHaveCount(0);
  }
  for (const path of ['/finder', '/settings', '/account']) {
    await page.goto(path);
    await expect(page.getByTestId('footer')).toBeVisible();
  }
});

test('the footer link is current on privacy only', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page.getByTestId('footer').getByRole('link', { name: 'privacy' })).toHaveAttribute('aria-current', 'page');
  await page.goto('/');
  await expect(page.getByTestId('footer').getByRole('link', { name: 'privacy' })).not.toHaveAttribute('aria-current');
});

test('the account menu: account and sign out with its icon, no privacy', async ({ page }) => {
  await useFake(page, asPlayer(fixture(), 'demo'));
  await page.goto('/');
  await page.locator('nav.nav').getByRole('button', { name: 'menu' }).click();
  const menu = page.locator('nav.nav .ac-menu');
  await expect(menu.getByRole('link', { name: 'account', exact: true })).toBeVisible();
  const out = menu.getByRole('button', { name: 'sign out', exact: true });
  await expect(out.locator('svg')).toHaveCount(1);
  await expect(menu.getByText('privacy')).toHaveCount(0);
});

test('at 390 the navbar takes at most two rows', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  // a row is its items' vertical centre (the row centres its items, so their tops differ within it)
  const rows = await page.locator('nav.nav > *').evaluateAll((els) => [...new Set(els.map((e) => Math.round((e.getBoundingClientRect().top + e.getBoundingClientRect().bottom) / 2 / 10)))]);
  expect(rows.length).toBeLessThanOrEqual(2);
});

test('the footer is labels only', async ({ page }) => {
  await page.goto('/');
  await noSentences(page, 'footer');
});

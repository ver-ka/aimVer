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
    'supporter',
    'hosting',
    'your controls',
  ]);
  await expect(view).toContainText('last updated 2026-12-11');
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
  // supporter: payments on Stripe's page (no card data here), the grant records, kept without the account
  // after deletion; the terms of sale on /supporter; being a supporter shows through the badge and colour
  const supporter = view.locator('section').filter({ has: page.getByRole('heading', { name: 'supporter', exact: true }) });
  await expect(supporter).toContainText("Supporter time can't be bought yet.");
  await expect(supporter).toContainText("aimVer never sees or stores your card details.");
  await expect(supporter).toContainText('For each grant of supporter time, aimVer keeps a record:');
  await expect(supporter).toContainText('If you delete your account, the records stay, with your account removed from them');
  await expect(supporter.getByRole('link', { name: 'terms of sale' })).toHaveAttribute('href', '/supporter#terms');
  await expect(view.getByRole('listitem').filter({ hasText: 'the supporter badge' })).toHaveText(
    'if you have been a supporter: the supporter badge, whose tier shows whether you have supported for 1, 6 or 24 months or more, and your name colour while your supporter time lasts;',
  );
  await expect(view).toContainText('and your data is not sold.');
  await expect(view).not.toContainText('nothing is sold');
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

import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { RETURN_KEY } from '../src/app/account/logic';
import { fakeState, fixture, signedIn, useFake } from './account';
import { noSentences } from './helpers';
import { seedHistory, summary } from './history-seed';

// Sign in, the handle claim, the navbar's account menu and sign out, against the in-page fake.

const nav = (page: Page) => page.locator('nav');
const account = (page: Page) => page.getByTestId('account');

/** Two runs in the local history, as the app saved them before any sign in. */
async function seedTwoRuns(page: Page): Promise<void> {
  await seedHistory(page, { runs: [summary({ id: 'local-1', at: '2026-12-01T10:00:00.000Z' }), summary({ id: 'local-2', at: '2026-12-02T10:00:00.000Z' })] });
}

/** How many runs the local `aimver` database holds. */
function localRuns(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const req = indexedDB.open('aimver');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const count = db.transaction('runs').objectStore('runs').count();
          count.onsuccess = () => {
            db.close();
            resolve(count.result);
          };
          count.onerror = () => reject(count.error);
        };
      }),
  );
}

test.describe('with the fake backend', () => {
  test('signed out shows sign in', async ({ page }) => {
    await useFake(page);
    await page.goto('/');
    const signIn = nav(page).getByRole('link', { name: 'sign in' });
    await expect(signIn).toHaveAttribute('href', '/account?from=%2F');
    await signIn.click();
    await expect(page).toHaveURL('/account?from=%2F');
    // on the account page itself the link is plain
    await expect(nav(page).getByRole('link', { name: 'sign in' })).toHaveAttribute('href', '/account');
    await expect(account(page).getByRole('heading')).toHaveText('sign in');
    await expect(account(page).getByRole('button')).toHaveText(['discord', 'google', 'github']);
    await noSentences(page, 'account');
  });

  test('sign in, then a handle before anything syncs', async ({ page }) => {
    await useFake(page, {});
    await page.goto('/');
    await seedTwoRuns(page);
    await page.goto('/account');
    await account(page).getByRole('button', { name: 'discord' }).click();
    await expect(account(page).getByRole('textbox', { name: 'handle' })).toBeVisible();
    await expect(account(page).getByRole('button', { name: 'claim' })).toBeVisible();
    // opened with no `from`: the callback would go home
    expect(await page.evaluate((key) => sessionStorage.getItem(key), RETURN_KEY)).toBe('/');
    await expect(nav(page).getByRole('link', { name: 'account' })).toHaveAttribute('href', '/account');
    const s = await fakeState(page);
    expect(s.session).not.toBeNull();
    expect(s.runs).toHaveLength(0);
    expect(s.docs).toHaveLength(0);
    await noSentences(page, 'account');
  });

  test('claim', async ({ page }) => {
    await useFake(page, fixture());
    await page.goto('/account');
    await account(page).getByRole('button', { name: 'discord' }).click();
    const input = account(page).getByRole('textbox', { name: 'handle' });
    const claim = account(page).getByRole('button', { name: 'claim' });
    const error = page.getByTestId('claim-error');
    await expect(input).toHaveAttribute('maxlength', '16');

    await input.fill('demo');
    await claim.click();
    await expect(error).toHaveText('taken');
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(input).toHaveAttribute('aria-describedby', (await error.getAttribute('id'))!);
    await noSentences(page, 'account');

    await input.fill('ab');
    await claim.click();
    await expect(error).toHaveText('invalid');

    await input.fill('');
    await input.pressSequentially('A_Name');
    await expect(input).toHaveValue('a_name');
    await expect(error).toHaveCount(0);
    await expect(input).not.toHaveAttribute('aria-describedby');
    await claim.click();
    const link = nav(page).getByRole('link', { name: 'a_name' });
    await expect(link).toHaveAttribute('href', '/u/a_name');
    expect((await fakeState(page)).profiles.filter((p) => p.handle === 'a_name')).toHaveLength(1);
    await noSentences(page, 'account');

    await page.reload();
    await expect(nav(page).getByRole('link', { name: 'a_name' })).toHaveAttribute('href', '/u/a_name');
  });

  test('sign out keeps local data', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/');
    await seedTwoRuns(page);
    await page.reload();
    await expect(nav(page).getByRole('link', { name: 'player' })).toHaveAttribute('href', '/u/player');
    await expect(nav(page).getByRole('link', { name: 'sign in' })).toHaveCount(0);

    await nav(page).getByRole('button', { name: 'menu' }).click();
    await expect(nav(page).getByRole('link', { name: 'account' })).toHaveAttribute('href', '/account');
    await nav(page).getByRole('button', { name: 'sign out' }).click();
    await expect(nav(page).getByRole('link', { name: 'sign in' })).toBeVisible();
    await expect(nav(page).getByRole('link', { name: 'player' })).toHaveCount(0);
    expect((await fakeState(page)).session).toBeNull();
    expect(await localRuns(page)).toBe(2);
  });

  test('the menu opens account', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/');
    await nav(page).getByRole('button', { name: 'menu' }).click();
    await nav(page).getByRole('link', { name: 'account' }).click();
    await expect(page).toHaveURL('/account');
    await expect(nav(page).getByRole('link', { name: 'account' })).toHaveCount(0);
    await expect(account(page)).toContainText('player');
    await noSentences(page, 'account');
  });

  test('the menu gives focus back and closes when focus leaves it', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/');
    const button = nav(page).getByRole('button', { name: 'menu' });
    await expect(button).toHaveAttribute('aria-haspopup', 'true');
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    const menuId = await button.getAttribute('aria-controls');
    expect(menuId).not.toBeNull();
    await expect(page.locator(`[id="${menuId}"]`)).toContainText('sign out');

    await page.keyboard.press('Escape');
    await expect(nav(page).getByRole('button', { name: 'sign out' })).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute('aria-expanded', 'false');

    // open it from the keyboard, tab through it and on past its end
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(nav(page).getByRole('link', { name: 'account' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(nav(page).getByRole('button', { name: 'sign out' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(nav(page).getByRole('button', { name: 'sign out' })).toHaveCount(0);
    expect((await fakeState(page)).session).not.toBeNull();
  });

  test('sign in returns to the page it was opened from', async ({ page }) => {
    // the discord player has a handle, signed out
    await useFake(page, { ...signedIn('player'), session: null });
    await page.goto('/history');
    await nav(page).getByRole('link', { name: 'sign in' }).click();
    await expect(page).toHaveURL('/account?from=%2Fhistory');
    await account(page).getByRole('button', { name: 'discord' }).click();
    await expect(nav(page).getByRole('link', { name: 'player' })).toBeVisible();
    expect(await page.evaluate((key) => sessionStorage.getItem(key), RETURN_KEY)).toBe('/history');
    // the provider's redirect lands on the callback, which goes back
    await page.goto('/auth/callback');
    await expect(page).toHaveURL('/history');
    expect(await page.evaluate((key) => sessionStorage.getItem(key), RETURN_KEY)).toBeNull();

    // an unsafe `from` is stored as home
    await nav(page).getByRole('button', { name: 'menu' }).click();
    await nav(page).getByRole('button', { name: 'sign out' }).click();
    await page.goto('/account?from=%2F%2Fevil.com');
    await account(page).getByRole('button', { name: 'discord' }).click();
    await expect(nav(page).getByRole('link', { name: 'player' })).toBeVisible();
    expect(await page.evaluate((key) => sessionStorage.getItem(key), RETURN_KEY)).toBe('/');
  });

  test('offline', async ({ page }) => {
    await useFake(page, { ...signedIn('player'), offline: true });
    await page.goto('/account');
    await expect(account(page).getByRole('heading')).toHaveText('offline');
    const retry = account(page).getByRole('button', { name: 'retry' });
    await expect(retry).toBeVisible();
    await noSentences(page, 'account');
    await page.evaluate(() => window.__aimverFake!.set({ offline: false }));
    await retry.click();
    await expect(retry).toHaveCount(0);
    await expect(account(page)).toContainText('player');
    await expect(nav(page).getByRole('link', { name: 'player' })).toHaveAttribute('href', '/u/player');
  });

  test('the callback returns to where sign in started', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/');
    await page.evaluate((key) => sessionStorage.setItem(key, '/history'), RETURN_KEY);
    await page.goto('/auth/callback');
    await expect(page).toHaveURL('/history');

    await page.evaluate((key) => sessionStorage.setItem(key, '//evil.com'), RETURN_KEY);
    await page.goto('/auth/callback');
    await expect(page).toHaveURL('/');
  });

  test('the callback goes to the claim without a profile', async ({ page }) => {
    await useFake(page, { ...signedIn('player'), profiles: [] });
    await page.goto('/');
    await page.evaluate((key) => sessionStorage.setItem(key, '/history'), RETURN_KEY);
    await page.goto('/auth/callback');
    await expect(page).toHaveURL('/account');
    await expect(account(page).getByRole('textbox', { name: 'handle' })).toBeVisible();
  });

  test('the callback fails at once on a provider error', async ({ page }) => {
    await useFake(page, signedIn('player'));
    for (const url of ['/auth/callback?error=access_denied', '/auth/callback#error=access_denied&error_code=403']) {
      await page.goto(url);
      await expect(page.getByTestId('callback')).toContainText('failed', { timeout: 2_000 });
      await expect(page.getByRole('link', { name: 'retry' })).toHaveAttribute('href', '/account');
    }
  });

  test('the callback fails after 10 s with no session', async ({ page }) => {
    test.setTimeout(30_000);
    await useFake(page, {});
    await page.goto('/auth/callback');
    await expect(page.getByTestId('callback')).toContainText('failed', { timeout: 15_000 });
    await expect(page.getByRole('link', { name: 'retry' })).toHaveAttribute('href', '/account');
    await noSentences(page, 'callback');
  });

  test('the play pages have no navbar', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/play/gridshot');
    await expect(page.locator('nav')).toHaveCount(0);
  });
});

test.describe('without a backend', () => {
  test('no sign in, and the account page is offline', async ({ page }) => {
    await page.goto('/account');
    await expect(account(page).getByRole('heading')).toHaveText('offline');
    await expect(account(page).getByRole('button')).toHaveCount(0);
    await noSentences(page, 'account');
    await expect(nav(page).getByRole('link', { name: 'sign in' })).toHaveCount(0);
    await expect(nav(page).getByRole('link', { name: 'account' })).toHaveCount(0);
    await page.goto('/');
    await expect(page.getByTestId('drill-card')).toHaveCount(5);
    await expect(nav(page).getByRole('link', { name: 'sign in' })).toHaveCount(0);
  });
});

// Screenshots of every account screen for review, not assertions: skipped unless SCREENS names the
// directory to write them to.
test.describe('screens', () => {
  const DIR = process.env.SCREENS;
  test.skip(!DIR, 'set SCREENS to a directory to write account screenshots');
  test.use({ reducedMotion: 'reduce' });

  async function shoot(page: Page, name: string): Promise<void> {
    for (const [w, h] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.screenshot({ path: path.join(DIR!, `account-${name}-${w}.png`), fullPage: true });
    }
  }

  test('account screens', async ({ page }) => {
    await useFake(page, fixture());
    await page.goto('/account');
    await expect(account(page).getByRole('button', { name: 'discord' })).toBeVisible();
    await shoot(page, 'sign-in');

    await account(page).getByRole('button', { name: 'discord' }).click();
    const input = account(page).getByRole('textbox', { name: 'handle' });
    await expect(input).toBeVisible();
    await shoot(page, 'claim');
    await input.fill('demo');
    await account(page).getByRole('button', { name: 'claim' }).click();
    await expect(page.getByTestId('claim-error')).toHaveText('taken');
    await shoot(page, 'claim-taken');

    await input.fill('a_name');
    await account(page).getByRole('button', { name: 'claim' }).click();
    await expect(nav(page).getByRole('link', { name: 'a_name' })).toBeVisible();
    await shoot(page, 'signed-in');
    await page.setViewportSize({ width: 1440, height: 900 });
    await nav(page).getByRole('button', { name: 'menu' }).click();
    await page.screenshot({ path: path.join(DIR!, 'account-menu-1440.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(DIR!, 'account-menu-390.png') });
    await page.keyboard.press('Escape');

    await page.evaluate(() => window.__aimverFake!.set({ offline: true }));
    await page.reload();
    await expect(account(page).getByRole('button', { name: 'retry' })).toBeVisible();
    await shoot(page, 'offline');
  });

  test('navbar signed out', async ({ page }) => {
    await useFake(page);
    await page.goto('/');
    await expect(nav(page).getByRole('link', { name: 'sign in' })).toBeVisible();
    await shoot(page, 'nav-signed-out');
  });

  test('callback failed', async ({ page }) => {
    test.setTimeout(30_000);
    await useFake(page, {});
    await page.goto('/auth/callback');
    await expect(page.getByTestId('callback')).toContainText('failed', { timeout: 15_000 });
    await shoot(page, 'callback-failed');
  });
});

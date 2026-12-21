import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { HANDLE_COOLDOWN_MS } from '../src/account/handle';
import { easternDay } from '../src/time/eastern';
import { badgeDef, sortBadges } from '../src/account/badges';
import type { FakeState } from '../src/account/fake/state';
import { RETURN_KEY } from '../src/app/account/logic';
import { asPlayer, fakeState, fixture, signedIn, useFake } from './account';
import { SHEET_THEMES, noSentences, paletteColour, withTheme } from './helpers';
import { seedHistory, summary } from './history-seed';

// Sign in, the handle claim, the navbar's account menu, the account's editor, export, delete and sign
// out, against the in-page fake.

const nav = (page: Page) => page.locator('nav');
const account = (page: Page) => page.getByTestId('account');

/** The strict copy guard over the account view; the editor's country names (the browser's own spelling) are proper nouns. */
async function noSentencesIn(page: Page): Promise<void> {
  const countries = await page.getByTestId('account').locator('select option').allTextContents();
  await noSentences(page, 'account', countries);
}
const field = (page: Page, name: string) => account(page).getByRole('textbox', { name, exact: true });
const save = (page: Page) => account(page).getByRole('button', { name: 'save', exact: true });

/** The signed-in player's profile as the fake holds it. */
async function stored(page: Page, handle = 'player') {
  const p = (await fakeState(page)).profiles.find((x) => x.handle === handle);
  if (!p) throw new Error(`no profile ${handle}`);
  return p;
}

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
    const signIn = nav(page).getByRole('link', { name: 'sign in', exact: true });
    await expect(signIn).toHaveAttribute('href', '/account?from=%2F');
    await signIn.click();
    await expect(page).toHaveURL('/account?from=%2F');
    // on the account page itself the link is plain
    await expect(nav(page).getByRole('link', { name: 'sign in', exact: true })).toHaveAttribute('href', '/account');
    await expect(account(page).getByRole('heading')).toHaveText('sign in');
    await expect(account(page).getByRole('button')).toHaveText(['sign in with Discord', 'sign in with Google', 'sign in with X']);
    for (const b of await account(page).getByRole('button').all()) {
      await expect(b).toHaveClass(/\bbtn\b/);
      await expect(b.locator('svg')).toHaveCount(1);
    }
    await noSentencesIn(page);
  });

  test('sign in, then a handle before anything syncs', async ({ page }) => {
    await useFake(page, {});
    await page.goto('/');
    await seedTwoRuns(page);
    await page.goto('/account');
    await account(page).getByRole('button', { name: 'sign in with Discord', exact: true }).click();
    await expect(account(page).getByRole('textbox', { name: 'handle', exact: true })).toBeVisible();
    await expect(account(page).getByRole('button', { name: 'claim', exact: true })).toBeVisible();
    await expect(account(page).getByRole('heading')).toHaveText('choose a handle');
    await expect(account(page).getByRole('button', { name: 'claim', exact: true })).toHaveClass(/\bbtn\b.*\bprimary\b/);
    // opened with no `from`: the callback would go home
    expect(await page.evaluate((key) => sessionStorage.getItem(key), RETURN_KEY)).toBe('/');
    await expect(nav(page).getByRole('link', { name: 'account', exact: true })).toHaveAttribute('href', '/account');
    const s = await fakeState(page);
    expect(s.session).not.toBeNull();
    expect(s.runs).toHaveLength(0);
    expect(s.docs).toHaveLength(0);
    await noSentencesIn(page);
  });

  test('claim', async ({ page }) => {
    await useFake(page, fixture());
    await page.goto('/account');
    await account(page).getByRole('button', { name: 'sign in with Discord', exact: true }).click();
    const input = account(page).getByRole('textbox', { name: 'handle', exact: true });
    const claim = account(page).getByRole('button', { name: 'claim', exact: true });
    const error = page.getByTestId('claim-error');
    await expect(input).toHaveAttribute('maxlength', '16');

    await input.fill('demo');
    await claim.click();
    await expect(error).toHaveText('taken');
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(input).toHaveAttribute('aria-describedby', (await error.getAttribute('id'))!);
    await noSentencesIn(page);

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
    await noSentencesIn(page);

    await page.reload();
    await expect(nav(page).getByRole('link', { name: 'a_name' })).toHaveAttribute('href', '/u/a_name');
  });

  test('sign out keeps local data', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/');
    await seedTwoRuns(page);
    await page.reload();
    await expect(nav(page).getByRole('link', { name: 'player' })).toHaveAttribute('href', '/u/player');
    await expect(nav(page).getByRole('link', { name: 'sign in', exact: true })).toHaveCount(0);

    await nav(page).getByRole('button', { name: 'menu', exact: true }).click();
    await expect(nav(page).getByRole('link', { name: 'account', exact: true })).toHaveAttribute('href', '/account');
    await nav(page).getByRole('button', { name: 'sign out', exact: true }).click();
    await expect(nav(page).getByRole('link', { name: 'sign in', exact: true })).toBeVisible();
    await expect(nav(page).getByRole('link', { name: 'player' })).toHaveCount(0);
    expect((await fakeState(page)).session).toBeNull();
    expect(await localRuns(page)).toBe(2);
  });

  test('the menu opens account', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/');
    await nav(page).getByRole('button', { name: 'menu', exact: true }).click();
    await nav(page).getByRole('link', { name: 'account', exact: true }).click();
    await expect(page).toHaveURL('/account');
    await expect(nav(page).getByRole('link', { name: 'account', exact: true })).toHaveCount(0);
    await expect(account(page)).toContainText('player');
    await noSentencesIn(page);
  });

  test('the menu gives focus back and closes when focus leaves it', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/');
    const button = nav(page).getByRole('button', { name: 'menu', exact: true });
    // A disclosure, not an ARIA menu: no aria-haspopup.
    await expect(button).not.toHaveAttribute('aria-haspopup');
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    const menuId = await button.getAttribute('aria-controls');
    expect(menuId).not.toBeNull();
    await expect(page.locator(`[id="${menuId}"]`)).toContainText('sign out');

    await page.keyboard.press('Escape');
    await expect(nav(page).getByRole('button', { name: 'sign out', exact: true })).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute('aria-expanded', 'false');

    // open it from the keyboard, tab through it and on past its end
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(nav(page).getByRole('link', { name: 'account', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(nav(page).getByRole('link', { name: 'supporter', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(nav(page).getByRole('button', { name: 'sign out', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(nav(page).getByRole('button', { name: 'sign out', exact: true })).toHaveCount(0);
    expect((await fakeState(page)).session).not.toBeNull();
  });

  test('sign in returns to the page it was opened from', async ({ page }) => {
    // the discord player has a handle, signed out
    await useFake(page, { ...signedIn('player'), session: null });
    await page.goto('/history');
    await nav(page).getByRole('link', { name: 'sign in', exact: true }).click();
    await expect(page).toHaveURL('/account?from=%2Fhistory');
    await account(page).getByRole('button', { name: 'sign in with Discord', exact: true }).click();
    await expect(nav(page).getByRole('link', { name: 'player' })).toBeVisible();
    expect(await page.evaluate((key) => sessionStorage.getItem(key), RETURN_KEY)).toBe('/history');
    // the provider's redirect lands on the callback, which goes back
    await page.goto('/auth/callback');
    await expect(page).toHaveURL('/history');
    expect(await page.evaluate((key) => sessionStorage.getItem(key), RETURN_KEY)).toBeNull();

    // an unsafe `from` is stored as home
    await nav(page).getByRole('button', { name: 'menu', exact: true }).click();
    await nav(page).getByRole('button', { name: 'sign out', exact: true }).click();
    await page.goto('/account?from=%2F%2Fevil.com');
    await account(page).getByRole('button', { name: 'sign in with Discord', exact: true }).click();
    await expect(nav(page).getByRole('link', { name: 'player' })).toBeVisible();
    expect(await page.evaluate((key) => sessionStorage.getItem(key), RETURN_KEY)).toBe('/');
  });

  test('offline', async ({ page }) => {
    await useFake(page, { ...signedIn('player'), offline: true });
    await page.goto('/account');
    await expect(account(page).getByRole('heading')).toHaveText('offline');
    const retry = account(page).getByRole('button', { name: 'retry', exact: true });
    await expect(retry).toBeVisible();
    await expect(account(page).getByRole('button', { name: 'sign out', exact: true })).toHaveClass(/\bbtn\b/);
    await noSentencesIn(page);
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
    await expect(account(page).getByRole('textbox', { name: 'handle', exact: true })).toBeVisible();
  });

  test('a new player who signed in from another page stays on the account page after the claim', async ({ page }) => {
    await useFake(page, { ...signedIn('player'), profiles: [] });
    await page.goto('/');
    await page.evaluate((key) => sessionStorage.setItem(key, '/history'), RETURN_KEY);
    await page.goto('/auth/callback');
    await expect(page).toHaveURL('/account');
    await account(page).getByRole('textbox', { name: 'handle', exact: true }).fill('a_name');
    await account(page).getByRole('button', { name: 'claim', exact: true }).click();
    await expect(nav(page).getByRole('link', { name: 'a_name' })).toHaveAttribute('href', '/u/a_name');
    // only a room link is followed after the claim: a second later the page is still the account page
    await page.waitForTimeout(1_000);
    await expect(page).toHaveURL('/account');
  });

  test('the callback fails at once on a provider error', async ({ page }) => {
    await useFake(page, signedIn('player'));
    for (const url of ['/auth/callback?error=access_denied', '/auth/callback#error=access_denied&error_code=403']) {
      await page.goto(url);
      await expect(page.getByTestId('callback')).toContainText('sign in failed', { timeout: 2_000 });
      await expect(page.getByRole('link', { name: 'retry', exact: true })).toHaveAttribute('href', '/account');
    }
  });

  test('the callback fails after 10 s with no session', async ({ page }) => {
    test.setTimeout(30_000);
    await useFake(page, {});
    await page.goto('/auth/callback');
    await expect(page.getByTestId('callback')).toContainText('sign in failed', { timeout: 15_000 });
    await expect(page.getByRole('link', { name: 'retry', exact: true })).toHaveAttribute('href', '/account');
    await noSentences(page, 'callback');
  });

  test('the play pages have no navbar', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/play/gridshot');
    await expect(page.locator('nav')).toHaveCount(0);
  });
});

test.describe('the editor', () => {
  test('edits save and show again after a reload', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    await field(page, 'bio').fill('flicks and tracking');
    await account(page).getByRole('combobox', { name: 'country', exact: true }).selectOption('se');
    await field(page, 'X').fill('@Jack');
    await field(page, 'Twitch').fill('Twitch.tv/Shroud');
    await field(page, 'website').fill('demo.gg');
    // each group's legend on the labels' edge (a legend has 2px of inline padding by default)
    const textLeft = (l: import('@playwright/test').Locator) =>
      l.evaluate((e) => {
        const r = document.createRange();
        r.selectNodeContents(e);
        return r.getBoundingClientRect().x;
      });
    const edge = await textLeft(account(page).locator('label.ac-l', { hasText: 'bio' }));
    for (const legend of await account(page).locator('legend').all()) expect(Math.abs((await textLeft(legend)) - edge)).toBeLessThan(1);
    expect(await account(page).locator('legend').count()).toBe(6);
    // with changes to save, save is the page's one primary: the shared button, filled blue
    await expect(save(page)).toHaveClass(/\bbtn\b.*\bprimary\b/);
    await expect(save(page)).toHaveCSS('background-color', await paletteColour(page, '--blue'));
    await expect(account(page).locator('.btn.primary')).toHaveCount(1);
    await save(page).click();
    await expect(page.getByTestId('saved')).toHaveText('saved');
    await expect(save(page)).toBeDisabled();
    // shown as stored
    await expect(field(page, 'Twitch')).toHaveValue('shroud');
    await noSentencesIn(page);

    await page.reload();
    await expect(field(page, 'bio')).toHaveValue('flicks and tracking');
    await expect(account(page).getByRole('combobox', { name: 'country', exact: true })).toHaveValue('se');
    await expect(field(page, 'X')).toHaveValue('Jack');
    await expect(field(page, 'Twitch')).toHaveValue('shroud');
    await expect(field(page, 'website')).toHaveValue('https://demo.gg/');
    const p = await stored(page);
    expect(p.bio).toBe('flicks and tracking');
    expect(p.country).toBe('se');
    expect(p.socials).toEqual({ x: 'Jack', twitch: 'shroud', website: 'https://demo.gg/' });

    // an emptied social is removed
    await field(page, 'Twitch').fill('');
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await stored(page)).socials).toEqual({ x: 'Jack', website: 'https://demo.gg/' });
  });

  test('an invalid social is refused before the account sees it', async ({ page }) => {
    await useFake(page, signedIn('player', { bio: 'kept', socials: { x: 'Jack' } }));
    await page.goto('/account');
    await field(page, 'bio').fill('changed');
    await field(page, 'website').fill('http://a.b');
    await save(page).click();
    const error = page.getByTestId('website-error');
    await expect(error).toHaveText('invalid');
    await expect(field(page, 'website')).toHaveAttribute('aria-invalid', 'true');
    await expect(field(page, 'website')).toHaveAttribute('aria-describedby', (await error.getAttribute('id'))!);
    await noSentencesIn(page);
    const p = await stored(page);
    expect(p.bio).toBe('kept');
    expect(p.socials).toEqual({ x: 'Jack' });
    // editing clears it
    await field(page, 'website').fill('https://a.bc');
    await expect(error).toHaveCount(0);
  });

  test('the bio stops at 80 code points', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    const bio = field(page, 'bio');
    const count = page.getByTestId('bio-count');
    await expect(count).toHaveText('0 / 80');
    await bio.fill('a'.repeat(12));
    await expect(count).toHaveText('12 / 80');
    await bio.fill('a'.repeat(100));
    await expect(bio).toHaveValue('a'.repeat(80));
    await expect(count).toHaveText('80 / 80');
    await bio.press('End');
    await bio.press('b');
    await expect(bio).toHaveValue('a'.repeat(80));
    // an emoji counts once
    await bio.fill('🎯'.repeat(90));
    await expect(bio).toHaveValue('🎯'.repeat(80));
    await expect(count).toHaveText('80 / 80');
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await stored(page)).bio).toBe('🎯'.repeat(80));
  });

  test('a handle change moves the navbar, then the handle waits 30 days', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    const handle = field(page, 'handle');
    await expect(handle).toBeEnabled();
    await expect(page.getByTestId('handle-until')).toHaveCount(0);

    await handle.fill('ab');
    await save(page).click();
    await expect(page.getByTestId('handle-error')).toHaveText('invalid');
    await handle.fill('admin');
    await save(page).click();
    await expect(page.getByTestId('handle-error')).toHaveText('taken');
    expect((await stored(page)).handleChangedAt).toBeNull();

    await handle.fill('');
    await handle.pressSequentially('New_Name');
    await expect(handle).toHaveValue('new_name');
    await save(page).click();
    await expect(nav(page).getByRole('link', { name: 'new_name' })).toHaveAttribute('href', '/u/new_name');
    await expect(account(page).getByRole('link', { name: 'new_name' })).toHaveAttribute('href', '/u/new_name');
    const changedAt = (await stored(page, 'new_name')).handleChangedAt;
    expect(changedAt).not.toBeNull();
    const until = easternDay(Date.parse(changedAt!) + HANDLE_COOLDOWN_MS);
    await expect(handle).toBeDisabled();
    await expect(handle).toHaveValue('new_name');
    await expect(page.getByTestId('handle-until')).toHaveText(`locked until ${until}`);
    await expect(handle).toHaveAttribute('aria-describedby', (await page.getByTestId('handle-until').getAttribute('id'))!);
    await noSentencesIn(page);

    await page.reload();
    await expect(field(page, 'handle')).toBeDisabled();
    await expect(page.getByTestId('handle-until')).toHaveText(`locked until ${until}`);
  });

  test('the labels, groups and actions read in lowercase; player text is marked', async ({ page }) => {
    await useFake(page, signedIn('player', { bio: 'GG EZ', socials: { x: 'VexAim' } }));
    await page.goto('/account');
    await expect(account(page).locator('label.ac-l')).toHaveText(['handle', 'bio', 'country', 'X', 'Twitch', 'YouTube', 'Discord', 'TikTok', "KovaaK's", 'website']);
    await expect(account(page).locator('legend')).toHaveText(['socials', 'show on profile', 'avatar', 'banner', 'featured badge', 'name colour']);
    await expect(account(page).locator('.ac-f > .ac-l:not(label)')).toHaveText(['setup']);
    // the player's own text shows as typed, in data-player
    await expect(field(page, 'bio')).toHaveValue('GG EZ');
    await expect(field(page, 'X')).toHaveValue('VexAim');
    for (const name of ['handle', 'bio', 'X', 'website']) await expect(field(page, name)).toHaveAttribute('data-player', '');
    await expect(account(page).locator('.ac-me h1')).toHaveAttribute('data-player', '');
    // real buttons: the shared look, delete and sign out with their icons
    for (const name of ['save', 'export data', 'delete account', 'sign out']) await expect(account(page).getByRole('button', { name, exact: true })).toHaveClass(/\bbtn\b/);
    await expect(account(page).getByRole('button', { name: 'delete account', exact: true }).locator('svg')).toHaveCount(1);
    await expect(account(page).getByRole('button', { name: 'sign out', exact: true }).locator('svg')).toHaveCount(1);
    await noSentencesIn(page);
  });

  test('the cards turn off and on', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    const setup = account(page).getByRole('group', { name: 'setup', exact: true });
    await expect(setup.getByRole('button', { name: 'on', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await setup.getByRole('button', { name: 'off', exact: true }).click();
    await expect(setup.getByRole('button', { name: 'off', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    const p = await stored(page);
    expect(p.showSetup).toBe(false);
    expect(p.showFinder).toBe(true);
  });

  test('badge picker: none plus the earned badges in rarity order; picking one and saving keeps it', async ({ page }) => {
    // demo holds supporter (given by fixture()) and beta tester (the fixture's award); the board row's badge is Task 10's
    const state = asPlayer(fixture(), 'demo');
    const demo = state.profiles.find((p) => p.handle === 'demo')!;
    const earned = sortBadges((state.badges ?? []).filter((b) => b.userId === demo.id).map((b) => ({ id: b.badge }))).map((b) => b.id);
    expect(earned.length).toBeGreaterThan(1);
    await useFake(page, state);
    await page.goto('/account');
    const picker = page.getByTestId('badge-picker');
    await expect(account(page).getByRole('radiogroup', { name: 'featured badge', exact: true })).toHaveAttribute('data-testid', 'badge-picker');
    const radios = picker.getByRole('radio');
    await expect(radios).toHaveCount(1 + earned.length);
    // none first, then each earned badge (its glyph and name), rarest first
    await expect(picker.locator('[data-badge-choice]')).toHaveCount(1 + earned.length);
    await expect(picker.locator('[data-badge-choice]').first()).toHaveAttribute('data-badge-choice', 'none');
    await expect(picker.locator('[data-badge-choice]:not([data-badge-choice="none"]) .ac-bdg-name')).toHaveText(earned.map((id) => badgeDef(id).name));
    await expect(picker.locator('[data-badge-choice]:not([data-badge-choice="none"]) .bdg.bdg-tile')).toHaveCount(earned.length);
    // each its badge's ring, in the profile's colours
    for (const id of earned) await expect(picker.locator(`[data-badge-choice="${id}"] .bdg`)).toHaveAttribute('data-family', badgeDef(id).family);
    await expect(radios.nth(1)).toHaveAccessibleName(badgeDef(earned[0]).name);
    await expect(radios.first()).toBeChecked();
    await noSentencesIn(page);

    await picker.getByTestId('badge-supporter').click();
    await expect(picker.getByRole('radio', { name: 'supporter', exact: true })).toBeChecked();
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await stored(page, 'demo')).badgeChoice).toBe('supporter');
    // a click on the chip already picked edits nothing (the saved notice stays)
    await picker.getByTestId('badge-supporter').click();
    await expect(page.getByTestId('saved')).toBeVisible();
    await expect(save(page)).toBeDisabled();
    await page.reload();
    await expect(page.getByTestId('badge-picker').getByRole('radio', { name: 'supporter', exact: true })).toBeChecked();

    // the arrow keys move the pick; back to none saves null
    await page.getByTestId('badge-picker').getByRole('radio', { name: 'supporter', exact: true }).focus();
    await page.keyboard.press('ArrowUp');
    await expect(page.getByTestId('badge-none').getByRole('radio')).toBeChecked();
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await stored(page, 'demo')).badgeChoice).toBeNull();
  });

  test('none is checked and shows no badge', async ({ page }) => {
    await useFake(page, asPlayer(fixture(), 'demo'));
    await page.goto('/account');
    const none = page.getByTestId('badge-none');
    await expect(none).not.toHaveAttribute('data-badge');
    await expect(none.getByRole('radio')).toHaveAccessibleName('none');
    await expect(none.getByRole('radio')).toBeChecked();
    await expect(none.locator('.bdg')).toHaveCount(0);
    await noSentencesIn(page);
  });

  test('none alone when nothing is earned', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    const picker = page.getByTestId('badge-picker');
    await expect(picker.getByTestId('badge-empty')).toHaveText('no badges yet');
    await expect(picker.getByRole('radio')).toHaveCount(1);
    await expect(page.getByTestId('badge-none').getByRole('radio')).toBeChecked();
    await expect(page.getByTestId('badge-none')).not.toHaveAttribute('data-badge');
    await noSentencesIn(page);
  });

  test('a stored pick not earned shows none checked, stays saved until none is clicked', async ({ page }) => {
    const state = asPlayer(fixture(), 'demo');
    state.profiles = state.profiles.map((p) => (p.handle === 'demo' ? { ...p, badgeChoice: 'dev' } : p));
    await useFake(page, state);
    await page.goto('/account');
    const picker = page.getByTestId('badge-picker');
    await expect(picker.getByRole('radio', { name: 'beta tester', exact: true })).toBeVisible();
    await expect(page.getByTestId('badge-none').getByRole('radio')).toBeChecked();
    await expect(picker.getByRole('radio', { name: 'dev', exact: true })).toHaveCount(0);
    // reading the list changes nothing: the form is as it was opened
    await expect(save(page)).toBeDisabled();
    // clicking none (already checked) clears the stale pick, and saving stores none
    await page.getByTestId('badge-none').click();
    await expect(save(page)).toBeEnabled();
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await stored(page, 'demo')).badgeChoice).toBeNull();
  });

  test('a failed read shows failed and retry, and save still works', async ({ page }) => {
    const state = asPlayer(fixture(), 'demo');
    state.profiles = state.profiles.map((p) => (p.handle === 'demo' ? { ...p, badgeChoice: 'beta' } : p));
    await useFake(page, { ...state, failing: ['profile'] });
    await page.goto('/account');
    const picker = page.getByTestId('badge-picker');
    const failed = page.getByTestId('badge-picker-failed');
    await expect(failed).toHaveText('failedretry');
    await expect(picker.getByRole('radio')).toHaveCount(1);
    // the list is unknown, so the stored pick may be held: none is not claimed
    await expect(page.getByTestId('badge-none').getByRole('radio')).not.toBeChecked();
    await noSentencesIn(page);

    // the stored pick is not cleared by a read that failed
    await field(page, 'bio').fill('flicks');
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    const p = await stored(page, 'demo');
    expect(p.bio).toBe('flicks');
    expect(p.badgeChoice).toBe('beta');

    await page.evaluate(() => window.__aimverFake!.set({ failing: [] }));
    await failed.getByRole('button', { name: 'retry', exact: true }).click();
    await expect(failed).toHaveCount(0);
    await expect(picker.getByRole('radio', { name: 'beta tester', exact: true })).toBeChecked();
  });

  test('a save that cannot reach the account offers retry', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    await expect(field(page, 'bio')).toBeVisible();
    // the pickers' reads (badges) answered first, so going offline fails none of them
    await expect(page.getByTestId('badge-empty')).toBeVisible();
    await page.evaluate(() => window.__aimverFake!.set({ offline: true }));
    await field(page, 'bio').fill('later');
    await save(page).click();
    await expect(page.getByTestId('save-error')).toHaveText('offline');
    const retry = account(page).getByRole('button', { name: 'retry', exact: true });
    await expect(retry).toBeVisible();
    await noSentencesIn(page);
    await page.evaluate(() => window.__aimverFake!.set({ offline: false }));
    await retry.click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await stored(page)).bio).toBe('later');
  });

  test('export downloads everything the account holds, without an email', async ({ page }) => {
    await useFake(page, signedIn('player', { bio: 'mine', socials: { x: 'Jack' } }));
    await page.goto('/account');
    const downloading = page.waitForEvent('download');
    await account(page).getByRole('button', { name: 'export data', exact: true }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe(`aimVer-player-${easternDay(Date.now())}.json`);
    const text = await readFile((await download.path())!, 'utf8');
    const data = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(data).sort()).toEqual(['docs', 'profile', 'runs', 'submissions']);
    expect((data.profile as { handle: string; bio: string }).handle).toBe('player');
    expect((data.profile as { handle: string; bio: string }).bio).toBe('mine');
    expect(text).not.toMatch(/email/i);
    // pretty-printed, two spaces
    expect(text).toContain('\n  "profile"');
  });

  test('export holds only the caller\'s rows, and no provider id', async ({ page }) => {
    const me = signedIn('player');
    const OTHER = '00000000-0000-4000-8000-0000000000ff';
    const other = { ...me.profiles![0], id: OTHER, handle: 'other', banned: false };
    const run = (userId: string, id: string) => ({
      summary: summary({ id, at: '2026-12-01T10:00:00.000Z' }),
      verified: false,
      held: false,
      logPath: null,
      userId,
      hidden: false,
      updatedAt: '2026-12-01T10:00:01.000Z',
    });
    const doc = (userId: string, id: string) => ({ kind: 'preset' as const, id, data: { name: id }, changedAt: '2026-12-01T10:00:00.000Z', deleted: false, userId, updatedAt: '2026-12-01T10:00:01.000Z' });
    const sub = (userId: string, runId: string) => ({ ticketId: `t-${runId}`, userId, runId, at: 1, claimedAt: 1, outcome: null, detail: null });
    const state: Partial<FakeState> = {
      ...me,
      users: [...me.users!, { id: OTHER, avatarUrl: null }],
      profiles: [...me.profiles!, other],
      runs: [run(me.session!, 'mine-1'), run(OTHER, 'theirs-1'), run(me.session!, 'mine-2'), run(OTHER, 'theirs-2')],
      docs: [doc(me.session!, 'my-preset'), doc(OTHER, 'their-preset')],
      submissions: [sub(me.session!, 'mine-1'), sub(OTHER, 'theirs-1')],
    };
    await useFake(page, state);
    await page.goto('/account');
    const downloading = page.waitForEvent('download');
    await account(page).getByRole('button', { name: 'export data', exact: true }).click();
    const text = await readFile((await (await downloading).path())!, 'utf8');
    const data = JSON.parse(text) as { profile: { id: string; handle: string }; runs: { summary: { id: string } }[]; docs: { id: string }[]; submissions: { runId: string }[] };
    expect(data.profile.handle).toBe('player');
    expect(data.runs.map((r) => r.summary.id).sort()).toEqual(['mine-1', 'mine-2']);
    // The sync engine may already have put this device's settings on the account: they are the caller's too.
    expect(data.docs.map((d) => d.id).filter((id) => id !== 'settings')).toEqual(['my-preset']);
    expect(data.submissions.map((x) => x.runId)).toEqual(['mine-1']);
    expect(text).not.toContain('theirs');
    expect(text).not.toContain('their-preset');
    expect(text).not.toContain(OTHER);
    expect(text).not.toContain('"other"');
    // no email, and nothing from the sign-in provider
    expect(text).not.toMatch(/email|provider|identit|discord|google|\bx\b/i);
  });

  test('delete asks to confirm; cancel keeps everything', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/');
    await seedTwoRuns(page);
    await page.goto('/account');
    const del = account(page).getByRole('button', { name: 'delete account', exact: true });
    await del.click();
    await expect(del).toHaveCount(0);
    const cancel = account(page).getByRole('button', { name: 'cancel', exact: true });
    await expect(account(page).getByRole('button', { name: 'delete forever', exact: true })).toBeVisible();
    await expect(cancel).toBeFocused();
    await noSentencesIn(page);
    await cancel.click();
    await expect(account(page).getByRole('button', { name: 'delete forever', exact: true })).toHaveCount(0);
    await expect(del).toBeFocused();
    let s = await fakeState(page);
    expect(s.session).not.toBeNull();
    expect(s.profiles.map((p) => p.handle)).toEqual(['player']);

    // confirmed: the account goes, signed out, and the local runs stay
    await del.click();
    await account(page).getByRole('button', { name: 'delete forever', exact: true }).click();
    await expect(account(page).getByRole('heading')).toHaveText('sign in');
    await expect(nav(page).getByRole('link', { name: 'sign in', exact: true })).toBeVisible();
    s = await fakeState(page);
    expect(s.session).toBeNull();
    expect(s.profiles).toHaveLength(0);
    expect(await localRuns(page)).toBe(2);
  });

  test('the armed delete says what it does, stays readable on hover, and cancel is no wider than its word', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const group = account(page).getByRole('group', { name: 'delete account', exact: true });
      const del = group.getByRole('button', { name: 'delete account', exact: true });
      const delWidth = (await del.boundingBox())!.width;
      await del.click();
      const confirm = group.getByRole('button', { name: 'delete forever', exact: true });
      const cancel = group.getByRole('button', { name: 'cancel', exact: true });
      await expect(confirm).toBeEnabled();
      // cancel's own box fits its word: the double-click guard is the space around it, not a wide button
      expect((await cancel.boundingBox())!.width).toBeLessThan(delWidth - 20);
      await confirm.hover();
      // the label stays the page's background on the red fill
      await expect(confirm).toHaveCSS('color', await paletteColour(page, '--bg'));
      await expect(confirm).toHaveCSS('background-color', await paletteColour(page, '--red'));
      await noSentencesIn(page);
      await page.keyboard.press('Escape');
      await expect(confirm).toHaveCount(0);
    }
  });

  test('a double click on delete deletes nothing', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    const group = account(page).getByRole('group', { name: 'delete account', exact: true });
    await group.getByRole('button', { name: 'delete account', exact: true }).dblclick();
    // the second click landed on `cancel`, which took the place of `delete`
    await expect(group.getByRole('button', { name: 'delete account', exact: true })).toBeVisible();
    await expect(group.getByRole('button', { name: 'delete forever', exact: true })).toHaveCount(0);
    await page.waitForTimeout(500);
    const s = await fakeState(page);
    expect(s.session).not.toBeNull();
    expect(s.profiles.map((p) => p.handle)).toEqual(['player']);
  });

  test('confirm waits 400 ms, and the armed delete goes on escape, focus leaving, an edit or a failure', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    const group = account(page).getByRole('group', { name: 'delete account', exact: true });
    const del = group.getByRole('button', { name: 'delete account', exact: true });
    const confirm = group.getByRole('button', { name: 'delete forever', exact: true });
    const cancel = group.getByRole('button', { name: 'cancel', exact: true });

    // cancel first, in delete's place; confirm opens after a moment
    await del.click();
    await expect(group.getByRole('button')).toHaveText(['cancel', 'delete forever']);
    await expect(confirm).toBeDisabled();
    await expect(confirm).toBeEnabled();

    await page.keyboard.press('Escape');
    await expect(confirm).toHaveCount(0);
    await expect(del).toBeFocused();

    // focus leaving the group: tab past confirm to sign out
    await del.click();
    await expect(confirm).toBeEnabled();
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(confirm).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(confirm).toHaveCount(0);
    await expect(account(page).getByRole('button', { name: 'sign out', exact: true })).toBeFocused();

    // a press elsewhere
    await del.click();
    await expect(cancel).toBeVisible();
    await account(page).getByText('socials', { exact: true }).click();
    await expect(confirm).toHaveCount(0);

    // an edit of the form
    await del.click();
    await expect(cancel).toBeVisible();
    await field(page, 'bio').fill('edited');
    await expect(confirm).toHaveCount(0);

    // a failed delete: the error, and delete again
    await del.click();
    await page.evaluate(() => window.__aimverFake!.set({ offline: true }));
    await confirm.click();
    await expect(page.getByTestId('delete-error')).toHaveText('offline');
    await expect(confirm).toHaveCount(0);
    await expect(del).toBeEnabled();
    await expect(del).toBeFocused();
    await noSentencesIn(page);
    const s = await fakeState(page);
    expect(s.session).not.toBeNull();
    expect(s.profiles).toHaveLength(1);
  });

  test('sign out from the account page', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    await account(page).getByRole('button', { name: 'sign out', exact: true }).click();
    await expect(account(page).getByRole('heading')).toHaveText('sign in');
    expect((await fakeState(page)).session).toBeNull();
    expect((await fakeState(page)).profiles).toHaveLength(1);
  });
});

test.describe('without a backend', () => {
  test('no sign in, and the account page is offline', async ({ page }) => {
    await page.goto('/account');
    await expect(account(page).getByRole('heading')).toHaveText('offline');
    await expect(account(page).getByRole('button')).toHaveCount(0);
    await noSentencesIn(page);
    await expect(nav(page).getByRole('link', { name: 'sign in', exact: true })).toHaveCount(0);
    await expect(nav(page).getByRole('link', { name: 'account', exact: true })).toHaveCount(0);
    await page.goto('/');
    await expect(page.getByTestId('stage')).toBeVisible();
    await expect(page.getByTestId('drill-bar').locator('[data-testid^="bar-drill-"]')).toHaveCount(7);
    await expect(nav(page).getByRole('link', { name: 'sign in', exact: true })).toHaveCount(0);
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
    await expect(account(page).getByRole('button', { name: 'sign in with Discord', exact: true })).toBeVisible();
    await shoot(page, 'sign-in');

    await account(page).getByRole('button', { name: 'sign in with Discord', exact: true }).click();
    const input = account(page).getByRole('textbox', { name: 'handle', exact: true });
    await expect(input).toBeVisible();
    await shoot(page, 'claim');
    await input.fill('demo');
    await account(page).getByRole('button', { name: 'claim', exact: true }).click();
    await expect(page.getByTestId('claim-error')).toHaveText('taken');
    await shoot(page, 'claim-taken');

    await input.fill('a_name');
    await account(page).getByRole('button', { name: 'claim', exact: true }).click();
    await expect(nav(page).getByRole('link', { name: 'a_name' })).toBeVisible();
    await shoot(page, 'signed-in');
    await page.setViewportSize({ width: 1440, height: 900 });
    await nav(page).getByRole('button', { name: 'menu', exact: true }).click();
    await page.screenshot({ path: path.join(DIR!, 'account-menu-1440.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(DIR!, 'account-menu-390.png') });
    await page.keyboard.press('Escape');

    await page.evaluate(() => window.__aimverFake!.set({ offline: true }));
    await page.reload();
    await expect(account(page).getByRole('button', { name: 'retry', exact: true })).toBeVisible();
    await shoot(page, 'offline');
  });

  // several badges (demo) and none (a new player), in the dark and light defaults, at both widths
  for (const t of SHEET_THEMES) {
    for (const who of ['several', 'none'] as const) {
      test(`badge picker, ${who}, ${t.theme}`, async ({ page }) => {
        const state = who === 'several' ? asPlayer(fixture(), 'demo') : signedIn('player');
        await withTheme(page, t);
        await useFake(page, state);
        await page.goto('/account');
        const picker = page.getByTestId('badge-picker');
        await expect(who === 'none' ? picker.getByTestId('badge-empty') : picker.locator('[data-badge-choice]').nth(1)).toBeVisible();
        for (const [w, h] of [
          [1440, 900],
          [390, 844],
        ] as const) {
          await page.setViewportSize({ width: w, height: h });
          await page.waitForTimeout(200);
          await picker.scrollIntoViewIfNeeded();
          await page.screenshot({ path: path.join(DIR!, `badge-picker-${who}-${t.theme}-${w}.png`) });
          await picker.screenshot({ path: path.join(DIR!, `badge-picker-${who}-${t.theme}-${w}-crop.png`) });
        }
      });
    }
  }

  test('editor screens', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    await expect(field(page, 'handle')).toBeEnabled();
    await shoot(page, 'editor-empty');
  });

  test('editor screens, filled', async ({ page }) => {
    await useFake(
      page,
      signedIn('player', {
        bio: 'flicks, tracking and the odd 1v5',
        country: 'se',
        socials: { x: 'Jack', twitch: 'shroud', kovaaks: '76561198000000000', website: 'https://demo.gg/' },
        handleChangedAt: new Date(Date.now() - 10 * 86_400_000).toISOString(),
        showFinder: false,
      }),
    );
    await page.goto('/account');
    await expect(page.getByTestId('handle-until')).toBeVisible();
    await shoot(page, 'editor-filled');

    await field(page, 'website').fill('http://a.b');
    await save(page).click();
    await expect(page.getByTestId('website-error')).toBeVisible();
    await shoot(page, 'editor-invalid');

    await field(page, 'website').fill('demo.gg');
    await field(page, 'bio').fill('flicks');
    await page.evaluate(() => window.__aimverFake!.set({ offline: true }));
    await save(page).click();
    await expect(page.getByTestId('save-error')).toBeVisible();
    await shoot(page, 'editor-offline');

    await page.evaluate(() => window.__aimverFake!.set({ offline: false }));
    await account(page).getByRole('button', { name: 'retry', exact: true }).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    await shoot(page, 'editor-saved');

    await account(page).getByRole('button', { name: 'delete account', exact: true }).click();
    await expect(account(page).getByRole('button', { name: 'delete forever', exact: true })).toBeEnabled();
    await shoot(page, 'editor-delete-armed');
  });

  test('navbar signed out', async ({ page }) => {
    await useFake(page);
    await page.goto('/');
    await expect(nav(page).getByRole('link', { name: 'sign in', exact: true })).toBeVisible();
    await shoot(page, 'nav-signed-out');
  });

  test('callback failed', async ({ page }) => {
    test.setTimeout(30_000);
    await useFake(page, {});
    await page.goto('/auth/callback');
    await expect(page.getByTestId('callback')).toContainText('sign in failed', { timeout: 15_000 });
    await shoot(page, 'callback-failed');
  });
});

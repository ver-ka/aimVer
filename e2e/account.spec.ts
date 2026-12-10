import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { HANDLE_COOLDOWN_MS } from '../src/account/handle';
import { utcDay } from '../src/account/periods';
import { BANNERS, bannerAllowed, type Placement } from '../src/account/banners';
import { BOARDS } from '../src/account/boards';
import { badgeDef, sortBadges } from '../src/account/badges';
import { counted, ranked, type FakeState } from '../src/account/fake/state';
import { RETURN_KEY, bannerName } from '../src/app/account/logic';
import { asPlayer, drawnImage, fakeState, fixture, signedIn, useFake } from './account';
import { pngOf } from '../src/account/testing';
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
    expect(await account(page).locator('legend').count()).toBe(5);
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
    const until = utcDay(Date.parse(changedAt!) + HANDLE_COOLDOWN_MS);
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
    await expect(account(page).locator('legend')).toHaveText(['socials', 'show on profile', 'avatar', 'banner', 'featured badge']);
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

  test('banner: none, the built-ins, the unlockables the player holds, custom only once uploaded', async ({ page }) => {
    const state = asPlayer(fixture(), 'demo');
    const demo = state.profiles.find((p) => p.handle === 'demo')!;
    const placements: Placement[] = BOARDS.flatMap((board) => {
      const own = ranked(counted(state), board, null).find((r) => r.userId === demo.id);
      return own ? [{ board, rank: own.rank }] : [];
    });
    await useFake(page, state);
    await page.goto('/account');
    const picker = page.getByTestId('banner-picker');
    const radio = (label: string) => picker.getByRole('radio', { name: label, exact: true });
    // demo's stored podium, held: chosen.
    await expect(radio('podium')).toBeChecked();
    await expect(radio('none')).toBeEnabled();
    for (const b of BANNERS) {
      const open = bannerAllowed(b.id, placements);
      const name = open ? bannerName(b.id) : `${bannerName(b.id)} locked`;
      await expect(radio(name), b.id).toBeEnabled({ enabled: open });
    }
    // Not vacuous: some unlockable is locked for demo, and every built-in is open.
    expect(BANNERS.some((b) => !bannerAllowed(b.id, placements))).toBe(true);
    await expect(radio('custom')).toBeDisabled();
    await noSentencesIn(page);

    await picker.getByTestId('banner-dusk').click();
    await expect(radio('dusk')).toBeChecked();
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await stored(page, 'demo')).bannerChoice).toBe('dusk');
    await page.goto('/u/demo');
    await expect(page.getByTestId('profile-head').locator('[data-banner="dusk"]')).toBeVisible();
  });

  test('banner: when the placements cannot be read, the unlockables say failed once, and retry reads them', async ({ page }) => {
    await useFake(page, { ...asPlayer(fixture(), 'demo'), failing: ['bests'] });
    await page.goto('/account');
    const picker = page.getByTestId('banner-picker');
    const failed = page.getByTestId('banner-unlocks-failed');
    await expect(failed).toHaveText('failedretry');
    // One label for the group: no tile says locked, and none of them can be picked.
    await expect(picker.getByText('locked', { exact: true })).toHaveCount(0);
    for (const b of BANNERS.filter((x) => x.kind === 'unlock')) await expect(picker.getByRole('radio', { name: bannerName(b.id), exact: true })).toBeDisabled();
    await expect(picker.getByRole('radio', { name: 'dusk', exact: true })).toBeEnabled();
    await noSentencesIn(page);
    if (process.env.SCREENS) await picker.screenshot({ path: path.join(process.env.SCREENS, 'account-banner-picker-failed-1440.png') });

    await page.evaluate(() => window.__aimverFake!.set({ failing: [] }));
    await failed.getByRole('button', { name: 'retry', exact: true }).click();
    await expect(failed).toHaveCount(0);
    await expect(picker.getByRole('radio', { name: 'podium', exact: true })).toBeEnabled();
    await expect(picker.getByText('locked', { exact: true }).first()).toBeVisible();
  });

  test('banner: a player with no placement has every unlockable locked', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    const picker = page.getByTestId('banner-picker');
    const radio = (label: string) => picker.getByRole('radio', { name: label, exact: true });
    await expect(radio('none')).toBeChecked();
    for (const b of BANNERS.filter((x) => x.kind === 'unlock')) await expect(radio(`${bannerName(b.id)} locked`)).toBeDisabled();
    await picker.getByTestId('banner-grid').click();
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await stored(page)).bannerChoice).toBe('grid');
  });

  test('badge picker: auto plus the earned badges in rarity order; picking one and saving keeps it', async ({ page }) => {
    // demo holds early supporter (given by fixture()) and beta tester (the fixture's award); the board row's badge is Task 10's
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
    // auto first, then each earned badge (its glyph and name), rarest first
    await expect(picker.locator('[data-badge-choice]')).toHaveCount(1 + earned.length);
    await expect(picker.locator('[data-badge-choice]').first()).toHaveAttribute('data-badge-choice', 'auto');
    await expect(picker.locator('[data-badge-choice]:not([data-badge-choice="auto"]) .ac-bdg-name')).toHaveText(earned.map((id) => badgeDef(id).name));
    await expect(picker.locator('[data-badge-choice]:not([data-badge-choice="auto"]) .bdg.bdg-tile')).toHaveCount(earned.length);
    // each its badge's ring, in the profile's colours
    for (const id of earned) await expect(picker.locator(`[data-badge-choice="${id}"] .bdg`)).toHaveAttribute('data-family', badgeDef(id).family);
    await expect(radios.nth(1)).toHaveAccessibleName(badgeDef(earned[0]).name);
    await expect(radios.first()).toBeChecked();
    await noSentencesIn(page);

    await picker.getByTestId('badge-supporter').click();
    await expect(picker.getByRole('radio', { name: 'early supporter', exact: true })).toBeChecked();
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await stored(page, 'demo')).badgeChoice).toBe('supporter');
    // a click on the chip already picked edits nothing (the saved notice stays)
    await picker.getByTestId('badge-supporter').click();
    await expect(page.getByTestId('saved')).toBeVisible();
    await expect(save(page)).toBeDisabled();
    await page.reload();
    await expect(page.getByTestId('badge-picker').getByRole('radio', { name: 'early supporter', exact: true })).toBeChecked();

    // the arrow keys move the pick; back to auto saves null
    await page.getByTestId('badge-picker').getByRole('radio', { name: 'early supporter', exact: true }).focus();
    await page.keyboard.press('ArrowUp');
    await expect(page.getByTestId('badge-auto').getByRole('radio')).toBeChecked();
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await stored(page, 'demo')).badgeChoice).toBeNull();
  });

  test('auto shows the rarest', async ({ page }) => {
    await useFake(page, asPlayer(fixture(), 'demo'));
    await page.goto('/account');
    const auto = page.getByTestId('badge-auto');
    await expect(auto).toHaveAttribute('data-badge', 'supporter');
    await expect(auto.getByRole('radio')).toHaveAccessibleName('auto');
    await expect(auto.getByRole('radio')).toHaveAccessibleDescription('early supporter');
    await expect(auto.locator('.bdg')).toHaveCount(1);
    await noSentencesIn(page);
  });

  test('auto alone when nothing is earned', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    const picker = page.getByTestId('badge-picker');
    await expect(picker.getByTestId('badge-none')).toHaveText('no badges yet');
    await expect(picker.getByRole('radio')).toHaveCount(1);
    await expect(page.getByTestId('badge-auto').getByRole('radio')).toBeChecked();
    await expect(page.getByTestId('badge-auto')).not.toHaveAttribute('data-badge');
    await noSentencesIn(page);
  });

  test('a stored pick not earned shows auto checked, stays saved until auto is clicked', async ({ page }) => {
    const state = asPlayer(fixture(), 'demo');
    state.profiles = state.profiles.map((p) => (p.handle === 'demo' ? { ...p, badgeChoice: 'dev' } : p));
    await useFake(page, state);
    await page.goto('/account');
    const picker = page.getByTestId('badge-picker');
    await expect(picker.getByRole('radio', { name: 'beta tester', exact: true })).toBeVisible();
    await expect(page.getByTestId('badge-auto').getByRole('radio')).toBeChecked();
    await expect(picker.getByRole('radio', { name: 'dev', exact: true })).toHaveCount(0);
    // reading the list changes nothing: the form is as it was opened
    await expect(save(page)).toBeDisabled();
    // clicking auto (already checked) clears the stale pick, and saving stores auto
    await page.getByTestId('badge-auto').click();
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
    // the list is unknown, so the stored pick may be held: auto is not claimed
    await expect(page.getByTestId('badge-auto').getByRole('radio')).not.toBeChecked();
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

  test('banner: upload checks the file by its bytes and size, then shows it, chooses custom, and saves; replace; remove', async ({ page }) => {
    const webp = await drawnImage(page, 'image/webp');
    const jpeg = await drawnImage(page, 'image/jpeg', 1200, 400);
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    const picker = page.getByTestId('banner-picker');
    const radio = (label: string) => picker.getByRole('radio', { name: label, exact: true });
    const file = picker.getByTestId('banner-file');
    const error = picker.getByTestId('banner-error');
    const me = (await stored(page)).id;
    const files = async () => Object.keys((await fakeState(page)).banners).sort();
    await expect(radio('custom')).toBeDisabled();
    await expect(picker.getByLabel('upload', { exact: true })).toHaveAttribute('type', 'file');
    await expect(picker.getByRole('button', { name: 'remove', exact: true })).toHaveCount(0);

    // Refused by its bytes, whatever its name and type say; by its size; by its pixels.
    const refusals: [string, string, Buffer][] = [
      ['invalid', 'image/png', Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00!\xf9\x04\x00\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;', 'latin1')],
      ['invalid', 'image/webp', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="500"><rect width="1500" height="500"/></svg>')],
      ['invalid', 'image/png', Buffer.concat([Buffer.from(pngOf(10, 10)).subarray(0, 40)])],
      ['too large', 'image/png', Buffer.from(pngOf(40, 10, undefined, 1_048_577))],
      ['too large', 'image/png', Buffer.from(pngOf(3001, 100))],
      ['too large', 'image/png', Buffer.from(pngOf(1000, 1001))],
    ];
    for (const [label, mimeType, buffer] of refusals) {
      await file.setInputFiles({ name: 'banner.png', mimeType, buffer });
      await expect(error, label).toHaveText(label);
      await expect(radio('custom')).toBeDisabled();
    }
    expect(await files()).toEqual([]);
    await noSentencesIn(page);

    await file.setInputFiles({ name: 'whatever.gif', mimeType: 'image/gif', buffer: webp });
    await expect(error).toHaveCount(0);
    await expect(radio('custom')).toBeEnabled();
    await expect(radio('custom')).toBeChecked();
    const preview = picker.getByTestId('banner-own').locator('.ac-bn-img img');
    await expect(preview).toHaveAttribute('alt', '');
    await expect.poll(() => preview.evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0))).toBe(1500);
    expect(await preview.evaluate((el) => getComputedStyle(el).objectFit)).toBe('cover');
    expect(await files()).toEqual([`${me}/banner.webp`]);
    // Stored at once; chosen when saved.
    expect((await stored(page)).bannerChoice).toBeNull();
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await stored(page)).bannerChoice).toBe('custom');
    await page.goto('/u/player');
    await expect(page.getByTestId('profile-head').locator('[data-banner="custom"] img')).toBeVisible();

    // Again at once: too fast (one upload every 30 s).
    await page.goto('/account');
    await expect(radio('custom')).toBeChecked();
    await file.setInputFiles({ name: 'b.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await expect(error).toHaveText('too fast');

    // Replaced, after the slot: the JPEG is re-encoded to a WebP like every upload, so one file stays, and the profile shows the new one at once.
    await page.evaluate(() => window.__aimverFake!.advance(30_000));
    await file.setInputFiles({ name: 'b.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await expect(error).toHaveCount(0);
    await expect.poll(() => preview.evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0))).toBe(1200);
    expect(await files()).toEqual([`${me}/banner.webp`]);
    await page.goto('/u/player');
    await expect(page.getByTestId('profile-head').locator('[data-banner="custom"] img')).toHaveAttribute('src', /^data:image\/webp;base64,/);

    // What goes up is the re-encoding: a 3000 x 1000 JPEG with bytes after its end comes back a 1500 x 500 WebP without them.
    await page.goto('/account');
    await expect(radio('custom')).toBeChecked();
    await page.evaluate(() => window.__aimverFake!.advance(30_000));
    const marked = Buffer.concat([await drawnImage(page, 'image/jpeg', 3000, 1000), Buffer.from('<script>GPS 51.5N 0.1W</script>')]);
    expect(marked.length).toBeLessThan(1024 * 1024);
    await file.setInputFiles({ name: 'big.jpg', mimeType: 'image/jpeg', buffer: marked });
    await expect.poll(() => preview.evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0))).toBe(1500);
    const sentBytes = Buffer.from((await fakeState(page)).banners[`${me}/banner.webp`].data, 'base64');
    expect(sentBytes.subarray(0, 4).toString('latin1') + sentBytes.subarray(8, 12).toString('latin1')).toBe('RIFFWEBP');
    expect(sentBytes.includes(Buffer.from('GPS'))).toBe(false);
    expect(sentBytes.length).toBeLessThan(512 * 1024);

    // Removed: nothing stored, custom cannot be picked, and the choice goes back to none until saved.
    await page.evaluate(() => window.__aimverFake!.advance(30_000));
    await picker.getByRole('button', { name: 'remove', exact: true }).click();
    await expect.poll(files).toEqual([]);
    await expect(radio('custom')).toBeDisabled();
    await expect(radio('none')).toBeChecked();
    await expect(picker.getByRole('button', { name: 'remove', exact: true })).toHaveCount(0);
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await stored(page)).bannerChoice).toBeNull();
  });

  test('banner: an upload that cannot reach the account says offline; a hidden one says hidden; deleting the account removes it', async ({ page }) => {
    const webp = await drawnImage(page, 'image/webp');
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    const picker = page.getByTestId('banner-picker');
    const file = picker.getByTestId('banner-file');
    await expect(picker.getByRole('radio', { name: 'custom', exact: true })).toBeDisabled();
    await page.evaluate(() => window.__aimverFake!.set({ offline: true }));
    await file.setInputFiles({ name: 'b.webp', mimeType: 'image/webp', buffer: webp });
    await expect(picker.getByTestId('banner-error')).toHaveText('offline');
    await page.evaluate(() => window.__aimverFake!.set({ offline: false }));
    // Failed: and the same file again goes up.
    await file.setInputFiles({ name: 'b.webp', mimeType: 'image/webp', buffer: webp });
    await expect(picker.getByTestId('banner-error')).toHaveCount(0);
    await expect(picker.getByRole('radio', { name: 'custom', exact: true })).toBeChecked();

    // The owner hides it: the player sees it marked, and nobody sees it on the profile.
    await page.evaluate(() => {
      const s = window.__aimverFake!.get();
      window.__aimverFake!.set({ profiles: s.profiles.map((p) => ({ ...p, bannerChoice: 'custom', bannerHidden: true })) });
    });
    await page.reload();
    await expect(picker.getByRole('radio', { name: 'custom hidden', exact: true })).toBeChecked();
    await expect(picker.locator('.ac-bn-lock', { hasText: /^hidden$/ })).toBeVisible();
    // No new image goes up while it is hidden; the server would refuse it too.
    await expect(file).toBeDisabled();
    await page.goto('/u/player');
    await expect(page.getByTestId('profile-head')).toBeVisible();
    await expect(page.getByTestId('profile-head').locator('.pf-banner')).toHaveCount(0);

    await page.goto('/account');
    await account(page).getByRole('button', { name: 'delete account', exact: true }).click();
    const confirm = account(page).getByRole('button', { name: 'delete forever', exact: true });
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect.poll(async () => (await fakeState(page)).users).toEqual([]);
    expect((await fakeState(page)).banners).toEqual({});
  });

  test('a save that cannot reach the account offers retry', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    await expect(field(page, 'bio')).toBeVisible();
    // the pickers' reads (badges, banner unlocks) answered first, so going offline fails none of them
    await expect(page.getByTestId('badge-none')).toBeVisible();
    await expect(page.getByTestId('banner-unlocks')).toContainText('locked');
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
    expect(download.suggestedFilename()).toBe(`aimVer-player-${utcDay(Date.now())}.json`);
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
    await expect(page.getByTestId('drill-card')).toHaveCount(5);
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

  test('banner picker', async ({ page }) => {
    await useFake(page, asPlayer(fixture(), 'demo'));
    await page.goto('/account');
    const picker = page.getByTestId('banner-picker');
    await expect(picker.getByRole('radio', { name: 'podium', exact: true })).toBeChecked();
    await expect(picker.getByText('locked', { exact: true }).first()).toBeVisible();
    for (const [w, h] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(200);
      await picker.screenshot({ path: path.join(DIR!, `account-banner-picker-${w}.png`) });
    }
    await shoot(page, 'banner-editor');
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
        await expect(who === 'none' ? picker.getByTestId('badge-none') : picker.locator('[data-badge-choice]').nth(1)).toBeVisible();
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

  test('banner picker: custom upload states', async ({ page }) => {
    const webp = await drawnImage(page, 'image/webp');
    await useFake(page, signedIn('player'));
    await page.goto('/account');
    const picker = page.getByTestId('banner-picker');
    const file = picker.getByTestId('banner-file');
    const custom = picker.getByTestId('banner-own');
    const snap = async (name: string) => {
      for (const [w, h] of [
        [1440, 900],
        [390, 844],
      ] as const) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(200);
        await custom.scrollIntoViewIfNeeded();
        await picker.screenshot({ path: path.join(DIR!, `account-banner-custom-${name}-${w}.png`) });
      }
    };
    await expect(picker.getByRole('radio', { name: 'custom', exact: true })).toBeDisabled();
    await snap('empty');
    await file.setInputFiles({ name: 'b.png', mimeType: 'image/png', buffer: Buffer.from(pngOf(3001, 100)) });
    await expect(picker.getByTestId('banner-error')).toHaveText('too large');
    await snap('too-large');
    await file.setInputFiles({ name: 'b.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1') });
    await expect(picker.getByTestId('banner-error')).toHaveText('invalid');
    await snap('invalid');
    await file.setInputFiles({ name: 'b.webp', mimeType: 'image/webp', buffer: webp });
    await expect(picker.getByRole('radio', { name: 'custom', exact: true })).toBeChecked();
    await expect.poll(() => custom.locator('img').evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0))).toBe(1500);
    await snap('uploaded');
    await page.evaluate(() => window.__aimverFake!.set({ offline: true }));
    await file.setInputFiles({ name: 'b.webp', mimeType: 'image/webp', buffer: webp });
    await expect(picker.getByTestId('banner-error')).toHaveText('offline');
    await snap('offline');
    await page.evaluate(() => {
      const s = window.__aimverFake!.get();
      window.__aimverFake!.set({ offline: false, profiles: s.profiles.map((p) => ({ ...p, bannerChoice: 'custom', bannerHidden: true })) });
    });
    await page.reload();
    await expect(picker.getByRole('radio', { name: 'custom hidden', exact: true })).toBeChecked();
    await expect.poll(() => custom.locator('img').evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0))).toBe(1500);
    await snap('hidden');
  });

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

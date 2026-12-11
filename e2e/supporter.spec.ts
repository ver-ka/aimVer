import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { FIXTURE_NOW } from '../src/account/fake/fixtures';
import { dailyRanked } from '../src/account/fake/daily';
import { PROVIDER_USERS, emptyState, type FakeState } from '../src/account/fake/state';
import { NAME_COLOURS } from '../src/account/nameColours';
import { renderArcade } from '../src/audio/synth';
import { SETTINGS_KEY } from '../src/store';
import { DARK_THEME_KEY, LIGHT_THEME_KEY, MODE_KEY, SUPPORTER_HINT_KEY, themeLabel, type Theme } from '../src/app/mode';
import { asPlayer, fakeState, signedIn, useFake, withLoggedRun } from './account';
import { BOARD_TODAY, addDaily, dailyWorld } from './daily';
import { STRICT, contrast, noSentences, paletteColour, textContrasts, withoutDevIndicator } from './helpers';

// Supporter perk 2, the name colour (Task 4): picked in the account editor, shown on the boards, the
// profile header and the daily board while the player is a supporter; locked with a link to /supporter
// otherwise. Against the in-page fake.

/** A colour's CSS value as the browser computes it: `rgb(r, g, b)`. */
const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
const TEAL = NAME_COLOURS.find((c) => c.id === 'teal')!;

const picker = (page: Page) => page.getByTestId('name-colour-picker');
const swatch = (page: Page, id: string) => picker(page).getByTestId(`name-colour-${id}`).getByRole('radio');
const save = (page: Page) => page.getByTestId('account').getByRole('button', { name: 'save', exact: true });
const ownProfile = async (page: Page) => (await fakeState(page)).profiles.find((p) => p.id === PROVIDER_USERS.discord)!;

/** A signed-in player as `signedIn` makes them, with a verified gridshot 30 s run on the board. */
function onBoard(...args: Parameters<typeof signedIn>): FakeState {
  const base = { ...emptyState(), ...signedIn(...args) } as FakeState;
  return withLoggedRun(base, PROVIDER_USERS.discord, new Date(Date.now() - 3_600_000).toISOString(), 'none').state;
}

test.describe('name colour', () => {
  test('a supporter picks teal, saves, and sees it on their board row and profile header, in either mode', async ({ page }) => {
    await useFake(page, onBoard('fan', {}, { supporter: { days: 30, months: 1 } }));
    await page.goto('/account');
    await expect(picker(page)).toHaveAttribute('role', 'radiogroup');
    await expect(page.getByRole('radiogroup', { name: 'name colour', exact: true })).toHaveAttribute('data-testid', 'name-colour-picker');
    // none, then the 12 presets in their order, all open to a supporter; none picked
    await expect(picker(page).getByRole('radio')).toHaveCount(1 + NAME_COLOURS.length);
    await expect(picker(page).locator('[data-name-colour]')).toHaveText(['none', ...NAME_COLOURS.map((c) => c.id)]);
    for (const c of NAME_COLOURS) await expect(swatch(page, c.id)).toBeEnabled();
    await expect(swatch(page, 'none')).toBeChecked();
    await expect(picker(page).getByTestId('name-colour-perk')).toHaveCount(0);
    await expect(picker(page).getByTestId('name-colour-note')).toHaveCount(0);
    await noSentences(page, 'account', await page.getByTestId('account').locator('select option').allTextContents());

    await picker(page).getByTestId('name-colour-teal').click();
    await expect(swatch(page, 'teal')).toBeChecked();
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await ownProfile(page)).nameColour).toBe('teal');
    await page.reload();
    await expect(swatch(page, 'teal')).toBeChecked();

    // the board: their own row's handle in teal (over the own row's board colour)
    await page.goto('/leaderboards/gridshot/30');
    const row = page.getByTestId('lb-row').filter({ hasText: 'fan' });
    await expect(row).toHaveClass(/lb-me/);
    await expect(row.locator('.lb-handle')).toHaveClass(/\bis-named\b/);
    await expect(row.locator('.lb-handle')).toHaveCSS('color', rgb(TEAL.dark));
    // the profile header
    await page.goto('/u/fan');
    await expect(page.getByTestId('profile-handle')).toHaveCSS('color', rgb(TEAL.dark));
    // a light theme draws the light value
    await page.emulateMedia({ colorScheme: 'light' });
    await page.reload();
    await expect(page.getByTestId('profile-handle')).toHaveCSS('color', rgb(TEAL.light));
    await page.goto('/leaderboards/gridshot/30');
    await expect(page.getByTestId('lb-row').filter({ hasText: 'fan' }).locator('.lb-handle')).toHaveCSS('color', rgb(TEAL.light));

    // back to none clears it everywhere
    await page.goto('/account');
    await picker(page).getByTestId('name-colour-none').click();
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await ownProfile(page)).nameColour).toBeNull();
    await page.goto('/u/fan');
    await expect(page.getByTestId('profile-handle')).not.toHaveClass(/\bis-named\b/);
  });

  test('a non-supporter sees the swatches locked and the link to /supporter', async ({ page }) => {
    await useFake(page, onBoard('plain'));
    await page.goto('/account');
    await expect(picker(page).getByRole('radio')).toHaveCount(1 + NAME_COLOURS.length);
    for (const c of NAME_COLOURS) await expect(swatch(page, c.id)).toBeDisabled();
    // none stays open (clearing is never a perk), and is picked
    await expect(swatch(page, 'none')).toBeEnabled();
    await expect(swatch(page, 'none')).toBeChecked();
    const perk = picker(page).getByTestId('name-colour-perk');
    await expect(perk).toHaveText('supporter perk');
    await expect(perk).toHaveAttribute('href', '/supporter');
    await expect(picker(page).getByTestId('name-colour-note')).toHaveCount(0);
    // a click on a locked swatch picks nothing and edits nothing
    await picker(page).getByTestId('name-colour-teal').click({ force: true });
    await expect(swatch(page, 'teal')).not.toBeChecked();
    await expect(swatch(page, 'none')).toBeChecked();
    await expect(save(page)).toBeDisabled();
    await noSentences(page, 'account', await page.getByTestId('account').locator('select option').allTextContents());
    // and their name shows plain
    await page.goto('/leaderboards/gridshot/30');
    await expect(page.getByTestId('lb-row').filter({ hasText: 'plain' }).locator('.lb-handle')).not.toHaveClass(/\bis-named\b/);
  });

  test("a lapsed supporter's pick stays picked, marked as showing while a supporter, and shows nowhere; none clears it", async ({ page }) => {
    await useFake(page, onBoard('gone', { supporterUntil: '2026-01-01T00:00:00.000Z', supporterMonths: 1, nameColour: 'rose' }));
    await page.goto('/account');
    await expect(swatch(page, 'rose')).toBeChecked();
    await expect(swatch(page, 'rose')).toBeDisabled();
    await expect(picker(page).getByTestId('name-colour-rose')).toHaveClass(/\bon\b/);
    await expect(picker(page).getByTestId('name-colour-note')).toHaveText("shows while you're a supporter");
    await expect(picker(page).getByTestId('name-colour-perk')).toHaveAttribute('href', '/supporter');
    await noSentences(page, 'account', await page.getByTestId('account').locator('select option').allTextContents());
    await page.goto('/u/gone');
    await expect(page.getByTestId('profile-handle')).toBeVisible();
    await expect(page.getByTestId('profile-handle')).not.toHaveClass(/\bis-named\b/);

    await page.goto('/account');
    await picker(page).getByTestId('name-colour-none').click();
    await expect(swatch(page, 'none')).toBeChecked();
    await expect(picker(page).getByTestId('name-colour-note')).toHaveCount(0);
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await ownProfile(page)).nameColour).toBeNull();
  });

  test("the daily board shows an active supporter's colour, and not a lapsed one's or a non-supporter's pick", async ({ page }) => {
    const s = asPlayer(dailyWorld(), 'demo');
    const byColour = (id: string) => s.profiles.find((p) => p.nameColour === id)!;
    const [fan, gone, plain] = [byColour('teal'), byColour('rose'), byColour('gold')];
    for (const p of [fan, gone, plain]) if (!dailyRanked(s, BOARD_TODAY).some((r) => r.userId === p.id)) addDaily(s, p.id, BOARD_TODAY, 0.2);
    await useFake(page, s);
    await page.clock.setFixedTime(FIXTURE_NOW);
    await page.goto('/daily');
    const handle = (h: string) => page.getByTestId('lb-row').locator('.lb-handle', { hasText: new RegExp(`^${h}$`) });
    await expect(handle(fan.handle)).toHaveCSS('color', rgb(TEAL.dark));
    for (const p of [gone, plain]) await expect(handle(p.handle)).not.toHaveClass(/\bis-named\b/);
  });
});

test.describe('custom banner', () => {
  // A real 1500 x 500 PNG, which the page re-encodes as a WebP before it goes up.
  const BANNER = path.join(__dirname, 'fixtures', 'banner.png');
  const bannerPicker = (page: Page) => page.getByTestId('banner-picker');

  test('a supporter uploads a banner and sees it on their profile; remove takes it down', async ({ page }) => {
    await useFake(page, onBoard('fan', {}, { supporter: { days: 30, months: 1 } }));
    await page.goto('/account');
    await expect(bannerPicker(page).locator('legend')).toHaveText('banner');
    await expect(bannerPicker(page).getByTestId('banner-empty')).toBeVisible();
    await expect(bannerPicker(page).getByTestId('banner-perk')).toHaveCount(0);
    await expect(bannerPicker(page).getByTestId('banner-remove')).toHaveCount(0);
    await expect(bannerPicker(page).getByTestId('banner-file')).toBeEnabled();
    await bannerPicker(page).getByTestId('banner-file').setInputFiles(BANNER);
    await expect(bannerPicker(page).getByTestId('banner-remove')).toHaveText('remove');
    await expect(bannerPicker(page).getByTestId('banner-error')).toHaveCount(0);
    const preview = bannerPicker(page).getByTestId('banner-preview').locator('img');
    await expect(preview).toHaveAttribute('src', /^data:image\/webp;base64,/);
    // stored as the server wrote it: a WebP of at most 1500 x 500, stamped
    const s = await fakeState(page);
    const own = s.profiles.find((p) => p.id === PROVIDER_USERS.discord)!;
    expect(typeof own.bannerAt).toBe('number');
    // Chromium writes WebP, so no JPEG fallback here
    expect(own.bannerExt).toBe('webp');
    expect(Object.keys(s.banners)).toEqual([`${PROVIDER_USERS.discord}/banner.webp`]);
    expect(s.banners[`${PROVIDER_USERS.discord}/banner.webp`].type).toBe('image/webp');
    await noSentences(page, 'account', await page.getByTestId('account').locator('select option').allTextContents());

    // the profile's head draws it, decorative, the handle still readable over it
    await page.goto('/u/fan');
    await expect(page.getByTestId('profile-head')).toHaveClass(/\bpf-has-banner\b/);
    const img = page.getByTestId('profile-banner').locator('img');
    await expect(img).toHaveAttribute('alt', '');
    await expect(img).toHaveAttribute('src', /^data:image\/webp;base64,/);
    await expect.poll(() => img.evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBe(1500);
    await expect(page.getByTestId('profile-handle')).toBeVisible();

    // remove: gone from the account and the profile
    await page.goto('/account');
    await expect(bannerPicker(page).getByTestId('banner-remove')).toHaveText('remove');
    // past the 30 s slot the upload held (the fake is loaded once the account has read)
    await page.evaluate(() => (window as unknown as { __aimverFake: { advance(ms: number): void } }).__aimverFake.advance(31_000));
    await bannerPicker(page).getByTestId('banner-remove').click();
    await expect(bannerPicker(page).getByTestId('banner-empty')).toBeVisible();
    await expect(bannerPicker(page).getByTestId('banner-remove')).toHaveCount(0);
    expect((await fakeState(page)).banners).toEqual({});
    await page.goto('/u/fan');
    await expect(page.getByTestId('profile-handle')).toBeVisible();
    await expect(page.getByTestId('profile-banner')).toHaveCount(0);
    await expect(page.getByTestId('profile-head')).not.toHaveClass(/\bpf-has-banner\b/);
  });

  test('a non-supporter sees upload locked and the link to /supporter', async ({ page }) => {
    await useFake(page, onBoard('plain'));
    await page.goto('/account');
    await expect(bannerPicker(page).getByTestId('banner-file')).toBeDisabled();
    await expect(bannerPicker(page).getByTestId('banner-empty')).toBeVisible();
    const perk = bannerPicker(page).getByTestId('banner-perk');
    await expect(perk).toHaveText('supporter perk');
    await expect(perk).toHaveAttribute('href', '/supporter');
    await expect(bannerPicker(page).getByTestId('banner-note')).toHaveCount(0);
    await expect(bannerPicker(page).getByTestId('banner-remove')).toHaveCount(0);
    await noSentences(page, 'account', await page.getByTestId('account').locator('select option').allTextContents());
    await page.goto('/u/plain');
    await expect(page.getByTestId('profile-handle')).toBeVisible();
    await expect(page.getByTestId('profile-banner')).toHaveCount(0);
  });
});

test.describe('supporter badge', () => {
  test('a 7 month supporter picks their badge: tier 2 on the picker, their board row and profile, its tip naming 6+ months', async ({ page }) => {
    await useFake(page, onBoard('fan', {}, { supporter: { days: 30, months: 7 } }));
    await page.goto('/account');
    const choice = page.getByTestId('badge-picker').getByTestId('badge-supporter');
    await expect(choice.locator('.bdg')).toHaveAttribute('data-tier', '2');
    await expect(choice.locator('.bdg-ring')).toHaveCount(2);
    await choice.click();
    await save(page).click();
    await expect(page.getByTestId('saved')).toBeVisible();
    expect((await ownProfile(page)).badgeChoice).toBe('supporter');

    // the board row: the small ring at tier 2, its tip naming the months
    await page.goto('/leaderboards/gridshot/30');
    const badge = page.getByTestId('lb-row').filter({ hasText: 'fan' }).getByTestId('lb-badge');
    await expect(badge).toHaveAttribute('data-badge', 'supporter');
    await expect(badge.locator('.bdg')).toHaveAttribute('data-tier', '2');
    await expect(badge.locator('.bdg-ring')).toHaveCount(2);
    await expect(badge.locator('.lb-tip-name')).toHaveText('supporter · 6+ months');
    // the profile strip
    await page.goto('/u/fan');
    const held = page.locator('[data-testid=profile-badge][data-badge=supporter]');
    await expect(held.locator('.bdg')).toHaveAttribute('data-tier', '2');
    await expect(held.locator('.bdg-ring')).toHaveCount(2);
    await expect(held).toHaveAttribute('data-badge-tip', /^supporter · 6\+ months · helped keep aimVer running · earned \d{4}-\d{2}-\d{2}$/);
  });
});

// Supporter perk 3, the sound packs (Task 6): glass, arcade and soft hit sounds, tagged `supporter` on
// the sound tab. Anyone can hear them; only a supporter can pick them.
test.describe('sound packs', () => {
  const HINT_KEY = 'aimver.supporter.v1';
  /** The supporter hint as useSupporter stores it once the account has settled: '1' or '0'. */
  const hint = (page: Page) => page.evaluate((key) => localStorage.getItem(key), HINT_KEY);
  const stored = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}').sound, SETTINGS_KEY);
  /** The length of every sound started, to tell sounds apart without listening. */
  async function recordStarts(page: Page): Promise<() => Promise<number[]>> {
    await page.addInitScript(() => {
      const w = window as unknown as { __starts: number[] };
      w.__starts = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args: Parameters<typeof start>) {
        w.__starts.push(this.buffer?.duration ?? -1);
        return start.apply(this, args);
      };
    });
    return () => page.evaluate(() => (window as unknown as { __starts: number[] }).__starts);
  }
  const RATE = 48000; // headless Chromium's AudioContext rate
  const seconds = (d: Float32Array) => d.length / RATE;

  test('a supporter picks arcade as their hit sound; a reload keeps it', async ({ page }) => {
    const starts = await recordStarts(page);
    await useFake(page, signedIn('fan', {}, { supporter: { days: 30, months: 1 } }));
    await page.goto('/settings?tab=sound');
    await expect.poll(() => hint(page)).toBe('1');
    const hit = page.getByTestId('hit');
    await expect(hit.getByRole('button')).toHaveText(['thock', 'tone', 'click', 'off', 'glass supporter', 'arcade supporter', 'soft supporter']);
    await expect(page.getByTestId('menu')).toHaveCount(0);
    await expect(page.getByTestId('hit-perk')).toHaveCount(0);

    await page.getByTestId('hit-arcade').click();
    await expect(page.getByTestId('hit-arcade')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('hit-thock')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(starts).toHaveLength(1);
    expect((await starts())[0]).toBeCloseTo(seconds(renderArcade(RATE)), 3);
    // the preview row plays what is picked
    await page.getByTestId('sound-hit').click();
    await expect.poll(starts).toHaveLength(2);
    expect((await starts())[1]).toBeCloseTo(seconds(renderArcade(RATE)), 3);
    await expect(page.getByTestId('hit-perk')).toHaveCount(0);
    expect(await stored(page)).toMatchObject({ hit: 'arcade' });
    await noSentences(page, 'sound-panel', [], STRICT);

    await page.reload();
    await page.getByRole('tab', { name: 'sound' }).click();
    await expect(page.getByTestId('hit-arcade')).toHaveAttribute('aria-pressed', 'true');
    expect(await stored(page)).toMatchObject({ hit: 'arcade' });
  });

  test("a non-supporter's click on arcade plays it but leaves thock picked, with the link to /supporter", async ({ page }) => {
    const starts = await recordStarts(page);
    await useFake(page, signedIn('plain'));
    await page.goto('/settings?tab=sound');
    await expect.poll(() => hint(page)).toBe('0');
    await expect(page.getByTestId('hit-thock')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('hit-perk')).toHaveCount(0);

    await page.getByTestId('hit-arcade').click();
    await expect.poll(starts).toHaveLength(1);
    expect((await starts())[0]).toBeCloseTo(seconds(renderArcade(RATE)), 3);
    await expect(page.getByTestId('hit-thock')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('hit-arcade')).toHaveAttribute('aria-pressed', 'false');
    const perk = page.getByTestId('hit-perk');
    await expect(perk).toHaveText('supporter perk');
    await expect(perk).toHaveAttribute('href', '/supporter');
    await expect(page.getByTestId('hit-note')).toHaveCount(0);
    expect((await stored(page))?.hit ?? 'thock').toBe('thock');
    // and the preview row still plays the thock
    await page.getByTestId('sound-hit').click();
    await expect.poll(starts).toHaveLength(2);
    expect((await starts())[1]).toBeCloseTo(0.11, 2);
    await noSentences(page, 'sound-panel', [], STRICT);
    await page.reload();
    await page.getByRole('tab', { name: 'sound' }).click();
    await expect(page.getByTestId('hit-thock')).toHaveAttribute('aria-pressed', 'true');
  });

  test("a lapsed supporter's pick stays stored and marked, but the thock plays", async ({ page }) => {
    const starts = await recordStarts(page);
    await useFake(page, signedIn('gone', { supporterUntil: '2026-01-01T00:00:00.000Z', supporterMonths: 1 }));
    await page.addInitScript((key) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ sound: { volume: 0.6, muted: false, hit: 'glass' } }));
    }, SETTINGS_KEY);
    await page.goto('/settings?tab=sound');
    await expect.poll(() => hint(page)).toBe('0');
    await expect(page.getByTestId('hit-glass')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('hit-note')).toHaveText("plays while you're a supporter");
    await expect(page.getByTestId('hit-perk')).toHaveAttribute('href', '/supporter');
    await page.getByTestId('sound-hit').click();
    await expect.poll(starts).toHaveLength(1);
    expect((await starts())[0]).toBeCloseTo(0.11, 2);
    expect(await stored(page)).toMatchObject({ hit: 'glass' });
  });
});

// Supporter perk 5, the themes (Task 7): nebula (dark) and sand (light), tagged `supporter` in settings
// and the footer's palette. Anyone sees their swatches; only a supporter's page wears them. A lapsed
// supporter's pick is kept and shows the side's default until a new grant.
test.describe('supporter themes', () => {
  const html = (page: Page) => page.locator('html');
  const hint = (page: Page) => page.evaluate((key) => localStorage.getItem(key), SUPPORTER_HINT_KEY);
  const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);
  const option = (page: Page, side: 'dark' | 'light', t: Theme) => page.getByTestId(`display-${side}-theme-${t}`);
  const nav = (page: Page) => page.locator('nav');

  test.beforeEach(({ page }) => withoutDevIndicator(page));

  test('a supporter picks nebula; a reload keeps it; signing out shows the default, the pick kept', async ({ page }) => {
    await useFake(page, signedIn('fan', {}, { supporter: { days: 30, months: 1 } }));
    await page.goto('/settings?tab=display');
    await expect.poll(() => hint(page)).toBe('1');
    await expect(option(page, 'dark', 'nebula')).toHaveText('nebula supporter');
    await expect(option(page, 'light', 'sand')).toHaveText('sand supporter');
    await expect(page.getByTestId('display-dark-theme-perk')).toHaveCount(0);

    await option(page, 'dark', 'nebula').click();
    await expect(html(page)).toHaveAttribute('data-theme', 'nebula');
    await expect(option(page, 'dark', 'nebula').getByRole('radio')).toBeChecked();
    expect(await stored(page, DARK_THEME_KEY)).toBe('nebula');
    await expect(page.getByTestId('footer-theme')).toHaveText('nebula');
    await expect(page.getByTestId('display-dark-theme-perk')).toHaveCount(0);
    await expect(page.getByTestId('display-dark-theme-note')).toHaveCount(0);
    await noSentences(page, 'display-panel', [], STRICT);

    // the reload: the pre-paint script marks it from the hint, before the account answers
    await page.reload();
    await expect(html(page)).toHaveAttribute('data-theme', 'nebula');
    await expect(page.getByTestId('footer-theme')).toHaveText('nebula');
    await expect(option(page, 'dark', 'nebula').getByRole('radio')).toBeChecked();

    // sand from the footer's palette: the page goes light with it
    await page.getByTestId('footer-theme').click();
    await expect(page.getByTestId('theme-pop-sand')).toHaveText('sand supporter');
    await page.getByTestId('theme-pop-sand').click();
    await expect(html(page)).toHaveAttribute('data-mode', 'light');
    await expect(html(page)).toHaveAttribute('data-theme', 'sand');
    expect(await stored(page, LIGHT_THEME_KEY)).toBe('sand');
    await expect(page.getByTestId('theme-pop-perk')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // signing out: the default of the side shows, and both picks stay stored
    await nav(page).getByRole('button', { name: 'menu', exact: true }).click();
    await nav(page).getByRole('button', { name: 'sign out', exact: true }).click();
    await expect.poll(() => hint(page)).toBe('0');
    await expect(html(page)).toHaveAttribute('data-mode', 'light');
    await expect(html(page)).not.toHaveAttribute('data-theme');
    await expect(page.getByTestId('footer-theme')).toHaveText(themeLabel('frost'));
    expect(await stored(page, LIGHT_THEME_KEY)).toBe('sand');
    expect(await stored(page, DARK_THEME_KEY)).toBe('nebula');
    await page.reload();
    await expect(html(page)).not.toHaveAttribute('data-theme');
    await expect(page.getByTestId('footer-theme')).toHaveText(themeLabel('frost'));
  });

  test("a non-supporter's click on nebula or sand keeps the theme, with the link to /supporter", async ({ page }) => {
    await useFake(page, signedIn('plain'));
    await page.goto('/settings?tab=display');
    await expect.poll(() => hint(page)).toBe('0');
    // their swatches show anyway: the preview
    await expect(option(page, 'dark', 'nebula').locator('.theme-strip > i')).toHaveCount(6);
    await expect(page.getByTestId('display-dark-theme-perk')).toHaveCount(0);

    await option(page, 'dark', 'nebula').click();
    await expect(option(page, 'dark', 'ice').getByRole('radio')).toBeChecked();
    await expect(option(page, 'dark', 'nebula').getByRole('radio')).not.toBeChecked();
    await expect(html(page)).not.toHaveAttribute('data-theme');
    expect(await stored(page, DARK_THEME_KEY)).toBeNull();
    const perk = page.getByTestId('display-dark-theme-perk');
    await expect(perk).toHaveText('supporter perk');
    await expect(perk).toHaveAttribute('href', '/supporter');
    await expect(page.getByTestId('display-dark-theme-note')).toHaveCount(0);
    // the light side's row says nothing until its own tagged option is clicked
    await expect(page.getByTestId('display-light-theme-perk')).toHaveCount(0);
    await option(page, 'light', 'sand').click();
    await expect(option(page, 'light', 'frost').getByRole('radio')).toBeChecked();
    expect(await stored(page, LIGHT_THEME_KEY)).toBeNull();
    await expect(page.getByTestId('display-light-theme-perk')).toHaveAttribute('href', '/supporter');
    // an open theme still picks, and clears the link
    await option(page, 'dark', 'moss').click();
    await expect(html(page)).toHaveAttribute('data-theme', 'moss');
    await expect(page.getByTestId('display-dark-theme-perk')).toHaveCount(0);
    await noSentences(page, 'display-panel', [], STRICT);

    // the footer's palette: sand neither picks nor turns the page light
    await page.getByTestId('footer-theme').click();
    await page.getByTestId('theme-pop-sand').click();
    await expect(html(page)).not.toHaveAttribute('data-mode');
    await expect(html(page)).toHaveAttribute('data-theme', 'moss');
    expect(await stored(page, MODE_KEY)).toBeNull();
    expect(await stored(page, LIGHT_THEME_KEY)).toBeNull();
    await expect(page.getByTestId('theme-pop-moss')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('theme-pop-sand')).toHaveAttribute('aria-pressed', 'false');
    const popPerk = page.getByTestId('theme-pop-perk');
    await expect(popPerk).toHaveText('supporter perk');
    await expect(popPerk).toHaveAttribute('href', '/supporter');
    await noSentences(page, 'theme-pop', [], STRICT);
  });

  test("a lapsed supporter's nebula stays picked and noted, but ice shows", async ({ page }) => {
    await useFake(page, signedIn('gone', { supporterUntil: '2026-01-01T00:00:00.000Z', supporterMonths: 1 }));
    // picked while a supporter, the hint still from then
    await page.addInitScript(
      ([themeKey, hintKey]) => {
        if (localStorage.getItem(themeKey) === null) {
          localStorage.setItem(themeKey, 'nebula');
          localStorage.setItem(hintKey, '1');
        }
      },
      [DARK_THEME_KEY, SUPPORTER_HINT_KEY] as const,
    );
    await page.goto('/settings?tab=display');
    await expect.poll(() => hint(page)).toBe('0');
    await expect(html(page)).not.toHaveAttribute('data-theme');
    await expect(page.getByTestId('footer-theme')).toHaveText(themeLabel('ice'));
    await expect(option(page, 'dark', 'nebula').getByRole('radio')).toBeChecked();
    await expect(page.getByTestId('display-dark-theme-note')).toHaveText("shows while you're a supporter");
    await expect(page.getByTestId('display-dark-theme-perk')).toHaveAttribute('href', '/supporter');
    expect(await stored(page, DARK_THEME_KEY)).toBe('nebula');
    await noSentences(page, 'display-panel', [], STRICT);
    // a reload, the hint now '0': ice from the first paint
    await page.reload();
    await expect(html(page)).not.toHaveAttribute('data-theme');
    // an open theme replaces the kept pick
    await option(page, 'dark', 'dusk').click();
    await expect(html(page)).toHaveAttribute('data-theme', 'dusk');
    await expect(page.getByTestId('display-dark-theme-note')).toHaveCount(0);
    await expect(page.getByTestId('display-dark-theme-perk')).toHaveCount(0);
  });

  // e2e/helpers.ts THEMES (the contrast suites) leaves these two out: a supporter theme shows only on a
  // supporter's page. Here, as one: every text token on every ground, and the text on screen.
  for (const t of [
    { theme: 'nebula', mode: 'dark' },
    { theme: 'sand', mode: 'light' },
  ] as const) {
    test(`${t.theme}, on a supporter's page, reads at 4.5:1 on home, settings and the boards`, async ({ page }) => {
      await useFake(page, onBoard('fan', {}, { supporter: { days: 30, months: 1 } }));
      await page.addInitScript(
        ([entries]) => {
          for (const [k, v] of entries) localStorage.setItem(k, v);
        },
        [
          [
            [MODE_KEY, t.mode],
            [t.mode === 'dark' ? DARK_THEME_KEY : LIGHT_THEME_KEY, t.theme],
            [SUPPORTER_HINT_KEY, '1'],
          ],
        ] as const,
      );
      const low: string[] = [];
      for (const url of ['/', '/settings', '/leaderboards/gridshot/30']) {
        await page.goto(url);
        await expect.poll(() => hint(page)).toBe('1');
        await expect(html(page)).toHaveAttribute('data-theme', t.theme);
        const grounds = await Promise.all((['--bg', '--bg2', '--bg3'] as const).map((g) => paletteColour(page, g)));
        for (const ink of ['--fg', '--dim', '--hi', '--silver', '--red', '--green', '--yellow', '--blue', '--purple', '--cyan', '--orange'] as const) {
          const c = await paletteColour(page, ink);
          for (const g of grounds) if (contrast(c, g) < 4.5) low.push(`${url} ${ink}: ${contrast(c, g).toFixed(2)}`);
        }
        for (const r of await textContrasts(page, 'main.page')) if (r.ratio < 4.5) low.push(`${url} "${r.text}": ${r.ratio.toFixed(2)}`);
      }
      expect(low).toEqual([]);
    });
  }
});

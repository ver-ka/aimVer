import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { FIXTURE_NOW } from '../src/account/fake/fixtures';
import { dailyRanked } from '../src/account/fake/daily';
import { PROVIDER_USERS, emptyState, type FakeState } from '../src/account/fake/state';
import { NAME_COLOURS } from '../src/account/nameColours';
import { renderArcade, renderGlass, renderSoft } from '../src/audio/synth';
import { SETTINGS_KEY } from '../src/store';
import { statusLine } from '../src/app/supporter/logic';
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

/**
 * The supporter hint stored as '1' before the test's first page load only (not on its reloads), as a
 * supporter's earlier visit left it: useSupporter removes it once the account settles as no supporter,
 * so its going is the sign that the read has answered.
 */
async function staleHint(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    if (sessionStorage.getItem('e2e.staleHint') !== null) return;
    sessionStorage.setItem('e2e.staleHint', '1');
    localStorage.setItem(key, '1');
  }, SUPPORTER_HINT_KEY);
}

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

// The supporter hint is kept for supporters only: a visitor who is none gets no key at all (pages such as
// /check promise to save nothing).
test.describe('supporter hint', () => {
  const hint = (page: Page) => page.evaluate((key) => localStorage.getItem(key), SUPPORTER_HINT_KEY);

  test("a signed-out visitor's storage holds no hint after the page loads; a stale one is removed", async ({ page }) => {
    await useFake(page); // a backend, nobody signed in
    await page.goto('/');
    // the navbar's sign in link: the account has answered, signed out
    await expect(page.locator('nav').getByRole('link', { name: 'sign in', exact: true })).toBeVisible();
    expect(await hint(page)).toBeNull();
    expect(await page.evaluate(() => Object.keys(localStorage))).not.toContain(SUPPORTER_HINT_KEY);

    // one left by a supporter who signed out elsewhere goes at the next load, and nothing takes its place
    await page.evaluate((key) => localStorage.setItem(key, '1'), SUPPORTER_HINT_KEY);
    await page.reload();
    await expect.poll(() => hint(page)).toBeNull();
    await expect(page.locator('nav').getByRole('link', { name: 'sign in', exact: true })).toBeVisible();
    expect(await hint(page)).toBeNull();
  });
});

// Supporter perk 3, the supporter sounds (Task 6): glass, arcade and soft, a group labelled `supporter`
// in every slot's select on the sound tab (hit, kill, miss, tracking). Anyone can hear them; only a
// supporter can pick them.
test.describe('supporter sounds', () => {
  /** The supporter hint as useSupporter keeps it once the account has settled: '1' for a supporter, absent otherwise. */
  const hint = (page: Page) => page.evaluate((key) => localStorage.getItem(key), SUPPORTER_HINT_KEY);
  const stored = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}').sound, SETTINGS_KEY);
  /** This machine may have a real local manifest: these tests want none. */
  const noLocal = (page: Page) => page.route('**/sfx/local/manifest.json', (r) => r.fulfill({ status: 404 }));
  const THOCK = 0.11;

  test('every slot lists the supporter group; a supporter picks arcade for hits and glass for kills; a reload keeps them', async ({ page }) => {
    await noLocal(page);
    const starts = await recordStarts(page);
    await useFake(page, signedIn('fan', {}, { supporter: { days: 30, months: 1 } }));
    await page.goto('/settings?tab=sound');
    await expect.poll(() => hint(page)).toBe('1');
    for (const slot of ['hit', 'kill', 'miss', 'track']) {
      const group = page.getByTestId(`supporter-${slot}`);
      await expect(group).toHaveAttribute('label', 'supporter');
      await expect(group.locator('option')).toHaveText(['glass', 'arcade', 'soft']);
      await expect(page.getByTestId(`${slot}-perk`)).toHaveCount(0);
    }

    await page.getByTestId('choice-hit').selectOption('arcade');
    await expect.poll(starts).toHaveLength(1);
    expect((await starts())[0]).toBeCloseTo(seconds(renderArcade(RATE)), 3);
    await expect(page.getByTestId('choice-hit')).toHaveValue('arcade');
    await page.getByTestId('choice-kill').selectOption('glass');
    await expect.poll(starts).toHaveLength(2);
    expect((await starts())[1]).toBeCloseTo(seconds(renderGlass(RATE)), 3);
    // the preview row plays what is picked: the hit and the kill together
    await page.getByTestId('sound-hit').click();
    await expect.poll(starts).toHaveLength(4);
    expect((await starts())[2]).toBeCloseTo(seconds(renderArcade(RATE)), 3);
    expect((await starts())[3]).toBeCloseTo(seconds(renderGlass(RATE)), 3);
    await expect(page.getByTestId('hit-perk')).toHaveCount(0);
    expect(await stored(page)).toMatchObject({ hit: 'arcade', kill: 'glass' });
    await noSentences(page, 'sound-panel', [], STRICT);

    await page.reload();
    await expect(page.getByTestId('choice-hit')).toHaveValue('arcade');
    await expect(page.getByTestId('choice-kill')).toHaveValue('glass');
    expect(await stored(page)).toMatchObject({ hit: 'arcade', kill: 'glass' });
  });

  test("a non-supporter's choice of a supporter sound plays it but leaves the slot as it was, with the link to /supporter", async ({ page }) => {
    await noLocal(page);
    const starts = await recordStarts(page);
    await useFake(page, signedIn('plain'));
    await staleHint(page);
    await page.goto('/settings?tab=sound');
    await expect.poll(() => hint(page)).toBeNull();
    await expect(page.getByTestId('choice-hit')).toHaveValue('thock');
    await expect(page.getByTestId('supporter-hit').locator('option')).toHaveText(['glass', 'arcade', 'soft']);
    await expect(page.getByTestId('hit-perk')).toHaveCount(0);

    await page.getByTestId('choice-hit').selectOption('arcade');
    await expect.poll(starts).toHaveLength(1);
    expect((await starts())[0]).toBeCloseTo(seconds(renderArcade(RATE)), 3);
    await expect(page.getByTestId('choice-hit')).toHaveValue('thock');
    const perk = page.getByTestId('hit-perk');
    await expect(perk).toHaveText('supporter perk');
    await expect(perk).toHaveAttribute('href', '/supporter');
    await expect(page.getByTestId('hit-note')).toHaveCount(0);
    expect((await stored(page))?.hit ?? 'thock').toBe('thock');

    // a slot other than hit: the same
    await page.getByTestId('choice-miss').selectOption('soft');
    await expect.poll(starts).toHaveLength(2);
    expect((await starts())[1]).toBeCloseTo(seconds(renderSoft(RATE)), 3);
    await expect(page.getByTestId('choice-miss')).toHaveValue('off');
    await expect(page.getByTestId('miss-perk')).toHaveAttribute('href', '/supporter');
    await expect(page.getByTestId('kill-perk')).toHaveCount(0);
    expect((await stored(page))?.miss ?? 'off').toBe('off');

    // and the preview row still plays the thock alone
    await page.getByTestId('sound-hit').click();
    await expect.poll(starts).toHaveLength(3);
    expect((await starts())[2]).toBeCloseTo(THOCK, 2);
    await noSentences(page, 'sound-panel', [], STRICT);
    await page.reload();
    await expect(page.getByTestId('choice-hit')).toHaveValue('thock');
    await expect(page.getByTestId('choice-miss')).toHaveValue('off');
  });

  test("a lapsed supporter's picks stay stored and marked in each slot, but the slots' defaults play", async ({ page }) => {
    await noLocal(page);
    const starts = await recordStarts(page);
    await useFake(page, signedIn('gone', { supporterUntil: '2026-01-01T00:00:00.000Z', supporterMonths: 1 }));
    await page.addInitScript((key) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ sound: { volume: 0.6, muted: false, hit: 'glass', kill: 'arcade' } }));
    }, SETTINGS_KEY);
    await staleHint(page);
    await page.goto('/settings?tab=sound');
    await expect.poll(() => hint(page)).toBeNull();
    await expect(page.getByTestId('choice-hit')).toHaveValue('glass');
    await expect(page.getByTestId('choice-kill')).toHaveValue('arcade');
    for (const slot of ['hit', 'kill']) {
      await expect(page.getByTestId(`${slot}-note`)).toHaveText("plays while you're a supporter");
      await expect(page.getByTestId(`${slot}-perk`)).toHaveAttribute('href', '/supporter');
    }
    await expect(page.getByTestId('miss-perk')).toHaveCount(0);
    // the hit plays the thock and the kill its default, nothing
    await page.getByTestId('sound-hit').click();
    await page.getByTestId('play-kill').click();
    await page.getByTestId('sound-move').click(); // a sound that does play, so the silence above was waited out
    await expect.poll(starts).toHaveLength(2);
    expect((await starts())[0]).toBeCloseTo(THOCK, 2);
    expect(await stored(page)).toMatchObject({ hit: 'glass', kill: 'arcade' });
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
    await expect.poll(() => hint(page)).toBeNull();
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
    await staleHint(page);
    await page.goto('/settings?tab=display');
    await expect.poll(() => hint(page)).toBeNull();
    // their swatches show anyway: the preview
    await expect(option(page, 'dark', 'nebula').locator('.theme-strip > i')).toHaveCount(6);
    await expect(page.getByTestId('display-dark-theme-perk')).toHaveCount(0);

    await option(page, 'dark', 'nebula').click();
    await expect(option(page, 'dark', 'ice').getByRole('radio')).toBeChecked();
    await expect(option(page, 'dark', 'nebula').getByRole('radio')).not.toBeChecked();
    // the mouse resting on nebula previews it; off the list, the page is ice again
    await expect(html(page)).toHaveAttribute('data-theme', 'nebula');
    await page.mouse.move(5, 5);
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
    await option(page, 'dark', 'nord').click();
    await expect(html(page)).toHaveAttribute('data-theme', 'nord');
    await expect(page.getByTestId('display-dark-theme-perk')).toHaveCount(0);
    await noSentences(page, 'display-panel', [], STRICT);

    // the footer's palette: sand neither picks nor turns the page light
    await page.getByTestId('footer-theme').click();
    await page.getByTestId('theme-pop-sand').click();
    // off the menu: no preview, and the page as it was
    await page.mouse.move(700, 120);
    await expect(html(page)).not.toHaveAttribute('data-mode');
    await expect(html(page)).toHaveAttribute('data-theme', 'nord');
    expect(await stored(page, MODE_KEY)).toBeNull();
    expect(await stored(page, LIGHT_THEME_KEY)).toBeNull();
    await expect(page.getByTestId('theme-pop-nord')).toHaveAttribute('aria-pressed', 'true');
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
    await expect.poll(() => hint(page)).toBeNull();
    await expect(html(page)).not.toHaveAttribute('data-theme');
    await expect(page.getByTestId('footer-theme')).toHaveText(themeLabel('ice'));
    await expect(option(page, 'dark', 'nebula').getByRole('radio')).toBeChecked();
    await expect(page.getByTestId('display-dark-theme-note')).toHaveText("shows while you're a supporter");
    await expect(page.getByTestId('display-dark-theme-perk')).toHaveAttribute('href', '/supporter');
    expect(await stored(page, DARK_THEME_KEY)).toBe('nebula');
    await noSentences(page, 'display-panel', [], STRICT);
    // a reload, the hint now gone: ice from the first paint
    await page.reload();
    await expect(html(page)).not.toHaveAttribute('data-theme');
    // an open theme replaces the kept pick
    await option(page, 'dark', 'gruvbox').click();
    await expect(html(page)).toHaveAttribute('data-theme', 'gruvbox');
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

// The /supporter page (Task 9): what supporter is, the five perks with their previews, the three packs
// with buying not open yet (`coming soon`, disabled), the terms of sale, and the viewer's own status when
// signed in. The account page shows the same status above the editor.
test.describe('the supporter page', () => {
  const view = (page: Page) => page.getByTestId('supporter');
  const DAY = 86_400_000;
  /** A supporter whose time ends `ms` from now (negative: ended), with `months` ever. */
  const until = (ms: number) => new Date(Date.now() + ms).toISOString();

  test('signed out: the perks, the packs with buy disabled, the terms, no status, all in the server HTML', async ({ page }) => {
    await useFake(page);
    await page.goto('/supporter');
    await expect(page).toHaveTitle('supporter · aimVer');
    await expect(view(page).getByRole('heading', { level: 1 })).toHaveText('supporter');
    await expect(view(page).getByRole('heading', { level: 2 })).toHaveText(['perks', 'packs', 'terms of sale']);
    await expect(view(page)).toContainText('aimVer is made by one person — supporter keeps it running');
    await expect(view(page)).toContainText('cosmetic only — supporters get no gameplay or ranking advantage');

    // the five perks, each with its preview
    const perks = view(page).getByTestId('supporter-perks').getByRole('heading', { level: 3 });
    await expect(perks).toHaveText(['supporter badge', 'name colour', 'sounds', 'themes', 'profile banner']);
    const badges = view(page).locator('.bdg[data-family="supporter"]');
    await expect(badges).toHaveCount(3);
    expect(await badges.evaluateAll((els) => els.map((e) => e.getAttribute('data-tier')))).toEqual(['1', '2', '3']);
    await expect(view(page).getByTestId('supporter-colours').locator('i')).toHaveCount(NAME_COLOURS.length);
    await expect(view(page).getByTestId('supporter-sounds').getByRole('button')).toHaveText(['glass', 'arcade', 'soft']);
    await expect(view(page).getByTestId('supporter-themes').locator('.theme-strip')).toHaveCount(2);
    await expect(view(page).getByTestId('supporter-themes').locator('[data-theme="nebula"]')).toHaveCount(1);
    await expect(view(page).getByTestId('supporter-themes').locator('[data-theme="sand"]')).toHaveCount(1);
    await expect(view(page).getByTestId('supporter-banner')).toBeVisible();

    // the packs: name, price, days; buying is not open
    const packs = view(page).getByTestId('supporter-pack');
    await expect(packs).toHaveCount(3);
    await expect(packs.locator('.sp-pack-name')).toHaveText(['1 month', '3 months', '12 months']);
    await expect(packs.locator('.sp-pack-price')).toHaveText(['$2.99', '$7.99', '$24.99']);
    await expect(packs.locator('.sp-pack-days')).toHaveText(['30 days', '90 days', '360 days']);
    const buys = packs.getByRole('button');
    await expect(buys).toHaveText(['coming soon', 'coming soon', 'coming soon']);
    for (const b of await buys.all()) await expect(b).toBeDisabled();

    // the terms: no renewal, the refund policy
    const terms = view(page).locator('#terms');
    await expect(terms).toContainText('no subscription: you buy time, it never renews');
    await expect(terms).toContainText('refunds on request within 14 days if the time is mostly unused — chargebacks remove the time');

    await expect(page.getByTestId('supporter-status')).toHaveCount(0);
    await noSentences(page, 'supporter');

    const served = await (await page.request.get('/supporter')).text();
    for (const t of ['$2.99', '$7.99', '$24.99', 'coming soon', 'never renews']) expect(served).toContain(t);
  });

  test('a preview button plays that supporter sound, signed out', async ({ page }) => {
    const starts = await recordStarts(page);
    await useFake(page);
    await page.goto('/supporter');
    await view(page).getByTestId('supporter-sounds').getByRole('button', { name: 'arcade' }).click();
    await expect.poll(starts).toHaveLength(1);
    expect((await starts())[0]).toBeCloseTo(seconds(renderArcade(RATE)), 3);
  });

  test('a signed-in supporter sees their status', async ({ page }) => {
    const end = until(40 * DAY);
    await useFake(page, signedIn('fan', { supporterUntil: end, supporterMonths: 3 }));
    await page.goto('/supporter');
    await expect(page.getByTestId('supporter-status')).toHaveText(statusLine(end, 3, new Date()).text);
    await noSentences(page, 'supporter');
  });

  test('a signed-in player who never was a supporter sees not a supporter yet', async ({ page }) => {
    await useFake(page, signedIn('plain'));
    await page.goto('/supporter');
    await expect(page.getByTestId('supporter-status')).toHaveText('not a supporter yet');
  });

  test('the page reads at 4.5:1 in either default theme', async ({ page }) => {
    for (const mode of ['dark', 'light'] as const) {
      await page.addInitScript(([key, m]) => localStorage.setItem(key, m), [MODE_KEY, mode] as const);
      await page.goto('/supporter');
      await expect(view(page).getByTestId('supporter-pack')).toHaveCount(3);
      const low = (await textContrasts(page, 'main.page')).filter((r) => r.ratio < 4.5).map((r) => `${mode} "${r.text}": ${r.ratio.toFixed(2)}`);
      expect(low).toEqual([]);
    }
  });
});

test.describe('account status', () => {
  const DAY = 86_400_000;
  const until = (ms: number) => new Date(Date.now() + ms).toISOString();
  const card = (page: Page) => page.getByTestId('supporter-card');

  test('an active supporter sees the end date and days left, with links to their sounds and themes', async ({ page }) => {
    const end = until(10 * DAY + 3_600_000);
    await useFake(page, signedIn('fan', { supporterUntil: end, supporterMonths: 1 }));
    await page.goto('/account');
    const want = statusLine(end, 1, new Date());
    expect(want.kind).toBe('active');
    await expect(card(page).getByTestId('supporter-line')).toHaveText(want.text);
    await expect(card(page).getByRole('link')).toHaveText(['sounds', 'themes']);
    await expect(card(page).getByRole('link', { name: 'sounds', exact: true })).toHaveAttribute('href', '/settings?tab=sound');
    await expect(card(page).getByRole('link', { name: 'themes' })).toHaveAttribute('href', '/settings?tab=display');
    // between the profile link and the editor
    const order = await page.getByTestId('account').evaluate((el) => [...el.children].map((c) => c.getAttribute('data-testid') ?? c.className));
    expect(order.indexOf('supporter-card')).toBe(1);
    const countries = await page.getByTestId('account').locator('select option').allTextContents();
    await noSentences(page, 'account', countries);
  });

  test('in the last 5 days it says when it ends', async ({ page }) => {
    await useFake(page, signedIn('fan', { supporterUntil: until(3 * DAY - 3_600_000), supporterMonths: 1 }));
    await page.goto('/account');
    await expect(card(page).getByTestId('supporter-line')).toHaveText('supporter ends in 3 days');
    await expect(card(page)).toHaveAttribute('data-kind', 'ending');
  });

  test('a lapsed supporter sees when it ended and that their choices are kept, with the link to /supporter', async ({ page }) => {
    const end = until(-20 * DAY);
    await useFake(page, signedIn('gone', { supporterUntil: end, supporterMonths: 1 }));
    await page.goto('/account');
    await expect(card(page).getByTestId('supporter-line')).toHaveText(statusLine(end, 1, new Date()).text);
    await expect(card(page).getByTestId('supporter-line')).toContainText('your choices are kept');
    await expect(card(page).getByRole('link')).toHaveText(['supporter']);
    await expect(card(page).getByRole('link')).toHaveAttribute('href', '/supporter');
  });

  test('a player who never was a supporter sees no card', async ({ page }) => {
    await useFake(page, signedIn('plain'));
    await page.goto('/account');
    await expect(page.getByTestId('account').getByRole('heading', { name: 'plain' })).toBeVisible();
    await expect(card(page)).toHaveCount(0);
  });
});

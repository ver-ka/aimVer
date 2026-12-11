import { expect, test, type Page } from '@playwright/test';
import { FIXTURE_NOW } from '../src/account/fake/fixtures';
import { dailyRanked } from '../src/account/fake/daily';
import { PROVIDER_USERS, emptyState, type FakeState } from '../src/account/fake/state';
import { NAME_COLOURS } from '../src/account/nameColours';
import { renderArcade, renderMenu } from '../src/audio/synth';
import { SETTINGS_KEY } from '../src/store';
import { asPlayer, fakeState, signedIn, useFake, withLoggedRun } from './account';
import { BOARD_TODAY, addDaily, dailyWorld } from './daily';
import { STRICT, noSentences } from './helpers';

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

// Supporter perk 3, the sound packs (Task 6): glass, arcade and soft, as hit sounds and as menu sounds,
// tagged `supporter` on the sound tab. Anyone can hear them; only a supporter can pick them.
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
  const perks = (page: Page) => page.locator('[data-testid$="-perk"]');
  const RATE = 48000; // headless Chromium's AudioContext rate
  const seconds = (d: Float32Array) => d.length / RATE;

  test('a supporter picks arcade as their hit sound and a menu pack; a reload keeps both', async ({ page }) => {
    const starts = await recordStarts(page);
    await useFake(page, signedIn('fan', {}, { supporter: { days: 30, months: 1 } }));
    await page.goto('/settings?tab=sound');
    await expect.poll(() => hint(page)).toBe('1');
    const hit = page.getByTestId('hit');
    await expect(hit.getByRole('button')).toHaveText(['thock', 'tone', 'click', 'off', 'glass supporter', 'arcade supporter', 'soft supporter']);
    await expect(page.getByTestId('menu').getByRole('button')).toHaveText(['default', 'glass supporter', 'arcade supporter', 'soft supporter']);
    await expect(perks(page)).toHaveCount(0);

    await page.getByTestId('hit-arcade').click();
    await expect(page.getByTestId('hit-arcade')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('hit-thock')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(starts).toHaveLength(1);
    expect((await starts())[0]).toBeCloseTo(seconds(renderArcade(RATE)), 3);
    await page.getByTestId('menu-glass').click();
    await expect(page.getByTestId('menu-glass')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(starts).toHaveLength(2);
    expect((await starts())[1]).toBeCloseTo(seconds(renderMenu('glass', 'confirm', RATE)), 3);
    // the preview row plays what is picked
    await page.getByTestId('sound-hit').click();
    await page.getByTestId('sound-back').click();
    await expect.poll(starts).toHaveLength(4);
    expect((await starts())[2]).toBeCloseTo(seconds(renderArcade(RATE)), 3);
    expect((await starts())[3]).toBeCloseTo(seconds(renderMenu('glass', 'back', RATE)), 3);
    await expect(perks(page)).toHaveCount(0);
    expect(await stored(page)).toMatchObject({ hit: 'arcade', menu: 'glass' });
    await noSentences(page, 'sound-panel', [], STRICT);

    await page.reload();
    await page.getByRole('tab', { name: 'sound' }).click();
    await expect(page.getByTestId('hit-arcade')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('menu-glass')).toHaveAttribute('aria-pressed', 'true');
    expect(await stored(page)).toMatchObject({ hit: 'arcade', menu: 'glass' });
  });

  test("a non-supporter's click on arcade plays it but leaves thock picked, with the link to /supporter", async ({ page }) => {
    const starts = await recordStarts(page);
    await useFake(page, signedIn('plain'));
    await page.goto('/settings?tab=sound');
    await expect.poll(() => hint(page)).toBe('0');
    await expect(page.getByTestId('hit-thock')).toHaveAttribute('aria-pressed', 'true');
    await expect(perks(page)).toHaveCount(0);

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
    // the same for a menu pack: heard, not picked
    await page.getByTestId('menu-soft').click();
    await expect.poll(starts).toHaveLength(2);
    expect((await starts())[1]).toBeCloseTo(seconds(renderMenu('soft', 'confirm', RATE)), 3);
    await expect(page.getByTestId('menu-default')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('menu-perk')).toHaveAttribute('href', '/supporter');
    await expect(page.getByTestId('hit-perk')).toHaveCount(0);
    // and the preview row still plays the thock
    await page.getByTestId('sound-hit').click();
    await expect.poll(starts).toHaveLength(3);
    expect((await starts())[2]).toBeCloseTo(0.11, 2);
    await noSentences(page, 'sound-panel', [], STRICT);
    await page.reload();
    await page.getByRole('tab', { name: 'sound' }).click();
    await expect(page.getByTestId('hit-thock')).toHaveAttribute('aria-pressed', 'true');
  });

  test("a lapsed supporter's pick stays stored and marked, but the thock plays", async ({ page }) => {
    const starts = await recordStarts(page);
    await useFake(page, signedIn('gone', { supporterUntil: '2026-01-01T00:00:00.000Z', supporterMonths: 1 }));
    await page.addInitScript((key) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ sound: { volume: 0.6, muted: false, hit: 'glass', menu: 'arcade' } }));
    }, SETTINGS_KEY);
    await page.goto('/settings?tab=sound');
    await expect.poll(() => hint(page)).toBe('0');
    await expect(page.getByTestId('hit-glass')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('menu-arcade')).toHaveAttribute('aria-pressed', 'true');
    for (const row of ['hit', 'menu']) {
      await expect(page.getByTestId(`${row}-note`)).toHaveText("plays while you're a supporter");
      await expect(page.getByTestId(`${row}-perk`)).toHaveAttribute('href', '/supporter');
    }
    await page.getByTestId('sound-hit').click();
    await expect.poll(starts).toHaveLength(1);
    expect((await starts())[0]).toBeCloseTo(0.11, 2);
    // the menu sounds are today's again: the move file, not arcade's 40 ms blip
    await page.getByTestId('sound-move').click();
    await expect.poll(starts).toHaveLength(2);
    expect((await starts())[1]).not.toBeCloseTo(seconds(renderMenu('arcade', 'move', RATE)), 3);
    expect(await stored(page)).toMatchObject({ hit: 'glass', menu: 'arcade' });
  });
});

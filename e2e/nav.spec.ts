import { expect, test, type Page } from '@playwright/test';
import { FIXTURE_NOW, fixtureState } from '../src/account/fake/fixtures';
import { seasonStandings } from '../src/account/fake/state';
import { DARK_THEME_KEY, LIGHT_THEME_KEY, MODE_KEY, themeAttr, type Theme } from '../src/app/mode';
import { profileSeasons } from '../src/app/u/logic';
import { SEASONS_NOW, asPlayer, fixture, signedIn, useFake, withJanuaryRuns } from './account';
import { THEMES, contrast, declaredToken, noSentences, paletteColour, textContrasts, withTheme, withoutDevIndicator } from './helpers';

/** <html> marked for a theme: data-mode on the light side, data-theme for any but the defaults. */
async function expectMarked(page: Page, t: { theme: Theme; mode: 'dark' | 'light' }): Promise<void> {
  const html = page.locator('html');
  if (t.mode === 'light') await expect(html).toHaveAttribute('data-mode', 'light');
  else await expect(html).not.toHaveAttribute('data-mode');
  const attr = themeAttr(t.theme);
  if (attr === null) await expect(html).not.toHaveAttribute('data-theme');
  else await expect(html).toHaveAttribute('data-theme', attr);
}

test('the navbar: mark home, history, routines, leaderboard, settings, then the account end', async ({ page }) => {
  await page.goto('/');
  // the tab spells the brand as the wordmark does
  await expect(page).toHaveTitle('aimVer');
  const nav = page.locator('nav.nav');
  // signed out with no backend there is no account end; the links start with these five
  await expect(nav.getByRole('link').filter({ hasNotText: /^sign in$/ })).toHaveText(['aimVer', 'history', 'routines', 'leaderboard', 'settings']);
  for (const name of ['home', 'finder', 'custom', 'privacy', 'boards']) await expect(nav.getByRole('link', { name, exact: true })).toHaveCount(0);
  const mark = nav.getByRole('link', { name: 'aimver' });
  await expect(mark).toHaveAttribute('aria-current', 'page');
  await expect(mark.locator('svg')).toHaveCount(1);
});

test('the navbar with five links: one row, inside the view and no sideways scroll at 390 and 1440', async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    const nav = page.locator('nav.nav');
    const links = nav.getByRole('link');
    await expect(links.filter({ hasNotText: /^sign in$/ })).toHaveText(['aimVer', 'history', 'routines', 'leaderboard', 'settings']);
    const boxes = await links.evaluateAll((els) => els.map((e) => ({ text: e.textContent, ...e.getBoundingClientRect().toJSON() })));
    // one row: every link's centre on the first link's line
    for (const b of boxes) {
      expect(Math.abs(b.y + b.height / 2 - (boxes[0].y + boxes[0].height / 2)), `${width}: "${b.text}" wraps to another line`).toBeLessThanOrEqual(boxes[0].height / 2);
      expect(b.x, `${width}: "${b.text}" starts inside`).toBeGreaterThanOrEqual(0);
      expect(b.right, `${width}: "${b.text}" ends inside`).toBeLessThanOrEqual(width);
    }
    for (const [i, b] of boxes.entries()) {
      const o = boxes[i + 1];
      if (o) expect(b.right, `${width}: "${b.text}" overlaps "${o.text}"`).toBeLessThanOrEqual(o.x + 0.5);
    }
    expect(await nav.evaluate((e) => e.scrollWidth - e.clientWidth), `${width}: the navbar scrolls sideways`).toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${width}: the page scrolls sideways`).toBeLessThanOrEqual(0);
  }
});

test('the footer links privacy in the server HTML of home, and not on play pages', async ({ page }) => {
  const html = await (await page.request.get('/')).text();
  expect(html).toContain('data-testid="footer"');
  expect(html).toContain('href="/convert"');
  expect(html).toContain('href="/privacy"');
  expect(html).toContain('href="/supporter"');
  for (const path of ['/play/gridshot', '/check']) {
    await page.goto(path);
    await expect(page.getByTestId('footer')).toHaveCount(0);
  }
  for (const path of ['/finder', '/settings', '/account']) {
    await page.goto(path);
    await expect(page.getByTestId('footer')).toBeVisible();
  }
});

test('on a page shorter than the screen the footer sits at its foot; on a longer one it follows the content', async ({ page }) => {
  for (const [w, h] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    for (const path of ['/settings', '/no-such-page', '/account']) {
      await page.goto(path);
      const foot = page.getByTestId('footer');
      await expect(foot).toBeVisible();
      // the page does not scroll, and the footer's bottom is the screen's
      expect(await page.evaluate(() => document.documentElement.scrollHeight), `${path} at ${w}`).toBe(h);
      const box = (await foot.boundingBox())!;
      expect(Math.round(box.y + box.height), `${path} at ${w}`).toBe(h);
    }
  }
  // the privacy page is longer than the screen: the footer comes after its text
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/privacy');
  const text = (await page.getByTestId('privacy').boundingBox())!;
  const foot = (await page.getByTestId('footer').boundingBox())!;
  expect(text.y + text.height).toBeGreaterThan(900);
  expect(foot.y).toBeGreaterThanOrEqual(text.y + text.height);
});

test('the footer links convert, privacy, then supporter, each current on its own page', async ({ page }) => {
  const link = (name: string) => page.getByTestId('footer').getByRole('link', { name, exact: true });
  await page.goto('/privacy');
  await expect(page.getByTestId('footer').getByRole('link')).toHaveText(['convert', 'privacy', 'supporter']);
  await expect(link('privacy')).toHaveAttribute('aria-current', 'page');
  await expect(link('convert')).not.toHaveAttribute('aria-current');
  await expect(link('supporter')).not.toHaveAttribute('aria-current');
  await page.goto('/supporter');
  await expect(link('supporter')).toHaveAttribute('aria-current', 'page');
  await expect(link('supporter')).toHaveAttribute('href', '/supporter');
  await expect(link('privacy')).not.toHaveAttribute('aria-current');
  await page.goto('/convert');
  await expect(link('convert')).toHaveAttribute('aria-current', 'page');
  await expect(link('privacy')).not.toHaveAttribute('aria-current');
  await page.goto('/');
  await expect(link('convert')).not.toHaveAttribute('aria-current');
  await expect(link('privacy')).not.toHaveAttribute('aria-current');
});

test('the account menu: account, supporter and sign out with its icon, no privacy', async ({ page }) => {
  await useFake(page, asPlayer(fixture(), 'demo'));
  await page.goto('/');
  await page.locator('nav.nav').getByRole('button', { name: 'menu' }).click();
  const menu = page.locator('nav.nav .ac-menu');
  await expect(menu.getByRole('link', { name: 'account', exact: true })).toBeVisible();
  await expect(menu.getByRole('link')).toHaveText(['account', 'supporter']);
  await expect(menu.getByRole('link', { name: 'supporter', exact: true })).toHaveAttribute('href', '/supporter');
  const out = menu.getByRole('button', { name: 'sign out', exact: true });
  await expect(out.locator('svg')).toHaveCount(1);
  await expect(menu.getByText('privacy')).toHaveCount(0);
});

test('at 390 the navbar takes at most two rows', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  // a row is its items' vertical centre (the row centres its items, so their tops differ within it)
  const rows = await page.locator('nav.nav > *').evaluateAll((els) => [...new Set(els.filter((e) => e.getBoundingClientRect().width > 0).map((e) => Math.round((e.getBoundingClientRect().top + e.getBoundingClientRect().bottom) / 2 / 10)))]);
  expect(rows.length).toBeLessThanOrEqual(2);
});

test('at 390 a signed-in player with a 16-character handle takes at most two rows', async ({ page }) => {
  await useFake(page, signedIn('abcdefghijklmnop'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('nav.nav')).toContainText('abcdefghijklmnop');
  const items = await page.locator('nav.nav > *').evaluateAll((els) => els.map((e) => ({ cls: e.className, top: e.getBoundingClientRect().top, bottom: e.getBoundingClientRect().bottom, left: e.getBoundingClientRect().left, w: e.getBoundingClientRect().width })));
  const rows = [...new Set(items.filter((i) => i.w > 0).map((i) => Math.round((i.top + i.bottom) / 2 / 10)))];
  expect(rows.length).toBeLessThanOrEqual(2);
  // the second row starts at the left edge, as the spacer does not wrap onto it
  const last = Math.max(...rows);
  const second = items.filter((i) => i.w > 0 && Math.round((i.top + i.bottom) / 2 / 10) === last);
  if (rows.length === 2) expect(Math.min(...second.map((i) => i.left))).toBeLessThanOrEqual(20);
});

test('the footer is labels only', async ({ page }) => {
  await page.goto('/');
  await noSentences(page, 'footer');
});

test('the sun and moon toggle flips the mode, persists, and syncs with the display setting', async ({ page }) => {
  await page.goto('/');
  const html = page.locator('html');
  const nav = page.locator('nav.nav');
  // one fixed name, `light mode`, pressed while the page is light: dark now, so not pressed
  await expect(html).not.toHaveAttribute('data-mode', 'light');
  const toggle = nav.getByRole('button', { name: 'light mode', exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(toggle).not.toHaveAttribute('title');
  await toggle.click();
  await expect(html).toHaveAttribute('data-mode', 'light');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(nav.getByRole('button', { name: 'dark mode' })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('aimver.mode'))).toBe('light');
  await page.reload();
  await expect(html).toHaveAttribute('data-mode', 'light');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  // the display setting shows it, and changing it moves the toggle
  await page.goto('/settings');
  await page.getByRole('tab', { name: 'display' }).click();
  await expect(page.getByTestId('display-mode-light')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('display-mode-dark').click();
  await expect(html).not.toHaveAttribute('data-mode', 'light');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(page.getByTestId('display-mode-light')).toHaveAttribute('aria-pressed', 'true');
});

test('from the system choice the first press sets the opposite explicit mode', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
  const toggle = page.locator('nav.nav').getByRole('button', { name: 'light mode', exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(page.locator('html')).not.toHaveAttribute('data-mode', 'light');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => localStorage.getItem('aimver.mode'))).toBe('dark');
});

test('the play stage wears the theme in light and dark mode, and has no toggle', async ({ page }) => {
  // frost (the light mode), then a dark theme and another light one
  for (const t of [
    { theme: 'frost', mode: 'light' },
    { theme: 'catppuccin', mode: 'dark' },
    { theme: 'paper', mode: 'light' },
  ] as const) {
    await withTheme(page, t);
    await page.goto('/play/gridshot?e2e=1');
    await expectMarked(page, t);
    await expect(page.locator('nav.nav')).toHaveCount(0);
    const stage = page.locator('[data-sky]').first();
    await expect(stage).toBeAttached();
    // the stage inherits the page's palette
    expect(await stage.evaluate((e) => getComputedStyle(e).getPropertyValue('--bg').trim()), t.theme).toBe(declaredToken(t.theme, '--bg'));
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()), t.theme).toBe(declaredToken(t.theme, '--bg'));
  }
});

test('the pre-paint theme does not flash', async ({ context, request }) => {
  for (const [mode, key, theme] of [
    ['dark', DARK_THEME_KEY, 'catppuccin'],
    ['light', LIGHT_THEME_KEY, 'mint'],
  ] as const) {
    const page = await context.newPage();
    // <html>'s marks as they stand when the body arrives, before anything is painted
    await page.addInitScript(
      ([entries]) => {
        for (const [k, v] of entries) localStorage.setItem(k, v);
        const seen = window as unknown as { __firstTheme?: string | null; __firstMode?: string | null };
        new MutationObserver((_, obs) => {
          if (document.body === null) return;
          seen.__firstTheme = document.documentElement.getAttribute('data-theme');
          seen.__firstMode = document.documentElement.getAttribute('data-mode');
          obs.disconnect();
        }).observe(document, { childList: true, subtree: true });
      },
      [
        [
          [MODE_KEY, mode],
          [key, theme],
        ],
      ] as const,
    );
    await page.goto('/');
    const first = await page.evaluate(() => {
      const seen = window as unknown as { __firstTheme?: string | null; __firstMode?: string | null };
      return { theme: seen.__firstTheme, mode: seen.__firstMode };
    });
    expect(first).toEqual({ theme, mode: mode === 'light' ? 'light' : null });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await page.close();
  }
  // the server's HTML marks no theme: only the inline script does
  expect(await (await request.get('/')).text()).not.toContain('data-theme=');
});

test("another tab's theme pick shows here", async ({ page, context }) => {
  const other = await context.newPage();
  await other.goto('/');
  // subscribed once hydrated: the toggle replaces its blank
  await expect(other.locator('nav.nav .modebtn')).toBeVisible();
  await page.goto('/settings?tab=display');
  await page.getByTestId('display-dark-theme-tokyo night').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'tokyo night');
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'tokyo night');
  await other.close();
});

test('at 390 the mode toggle fits on the navbar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const box = await page.locator('nav.nav .modebtn').boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
});

test('on the system choice the page and the toggle follow a live colour-scheme change', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  const html = page.locator('html');
  const toggle = page.locator('nav.nav').getByRole('button', { name: 'light mode', exact: true });
  await expect(html).toHaveAttribute('data-mode', 'light');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).not.toHaveAttribute('data-mode', 'light');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveAttribute('data-mode', 'light');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  // an explicit mode does not follow
  await toggle.click();
  await page.emulateMedia({ colorScheme: 'light' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).not.toHaveAttribute('data-mode', 'light');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).not.toHaveAttribute('data-mode', 'light');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
});

test('the toggle shows a keyboard focus ring in both modes', async ({ page }) => {
  for (const mode of ['dark', 'light']) {
    await page.addInitScript((m) => localStorage.setItem('aimver.mode', m), mode);
    await page.goto('/');
    const btn = page.locator('nav.nav .modebtn');
    await btn.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(btn).toBeFocused();
    const ring = await btn.evaluate((e) => ({ style: getComputedStyle(e).outlineStyle, width: getComputedStyle(e).outlineWidth }));
    expect(ring).toEqual({ style: 'solid', width: '1px' });
    await page.locator('nav.nav').screenshot({ path: `.superpowers/sdd/2026-12-05-ui-pass/t8b-shots/focus-${mode}.png` });
  }
});

// The labels, the ink and the accents (figures, sens, links, a selected tab, a warning, an error) as the
// browser computes them, on --bg, --bg2 and --bg3; and a control's edge.
const INKS = ['--fg', '--dim', '--hi', '--silver', '--red', '--green', '--yellow', '--blue', '--purple', '--cyan', '--orange'] as const;

for (const t of THEMES) {
  test(`every theme (${t.theme}): each text token reads at 4.5:1 and --edge at 3:1 on --bg, --bg2 and --bg3, on home, settings, leaderboards and the finder`, async ({ page }) => {
    await withTheme(page, t);
    const low: string[] = [];
    for (const url of ['/', '/settings', '/leaderboards', '/finder']) {
      await page.goto(url);
      await expectMarked(page, t);
      const grounds = [await paletteColour(page, '--bg'), await paletteColour(page, '--bg2'), await paletteColour(page, '--bg3')];
      const name = (i: number) => `bg${i ? i + 1 : ''}`;
      for (const ink of INKS) {
        const c = await paletteColour(page, ink);
        for (const [i, g] of grounds.entries()) if (contrast(c, g) < 4.5) low.push(`${t.theme} ${url} ${ink} on ${name(i)}: ${contrast(c, g).toFixed(2)}`);
      }
      const edge = await paletteColour(page, '--edge');
      for (const [i, g] of grounds.entries()) if (contrast(edge, g) < 3) low.push(`${t.theme} ${url} --edge on ${name(i)}: ${contrast(edge, g).toFixed(2)}`);
    }
    expect(low).toEqual([]);
  });

  // What this plan added, each text read on what is drawn behind it: the footer's palette button and its
  // open panel, home's convert card, the converter, the boards' controls row and own row (its top n%), past seasons in the podium
  // colours, and a profile's percentiles and season lines.
  test(`every theme (${t.theme}): the palette, the converter, the boards' controls, past seasons and a profile's percentiles and seasons read at 4.5:1`, async ({ page }) => {
    await withTheme(page, t);
    await withoutDevIndicator(page);
    const state = withJanuaryRuns(fixtureState(FIXTURE_NOW));
    await useFake(page, asPlayer(state, 'demo'));
    await page.clock.setFixedTime(SEASONS_NOW);
    const low: string[] = [];
    const read = async (where: string, selector: string, atLeast: number) => {
      const all = await textContrasts(page, selector);
      expect(all.length, `${where}: texts read`).toBeGreaterThanOrEqual(atLeast);
      for (const p of all) if (p.ratio < 4.5) low.push(`${t.theme} ${where} ${p.text}: ${p.ratio.toFixed(2)}`);
    };

    await page.goto('/');
    await expectMarked(page, t);
    await page.getByTestId('footer-theme').click();
    await expect(page.getByTestId('theme-pop')).toBeVisible();
    await read('footer', '[data-testid="footer"]', 13);
    await read('home bottom', '[data-testid="home-bottom"]', 2);

    await page.goto('/convert?game=valorant&sens=0.4&dpi=800');
    await expect(page.getByTestId('convert-cm360')).not.toHaveText('-');
    await read('convert', '[data-testid="convert"]', 20);

    await page.goto('/leaderboards/gridshot/30');
    await expect(page.getByTestId('lb-row').first()).toBeVisible();
    await read('controls', '.lb-controls', 10);
    // demo's own row, on its drill's tint, with its top n%
    await expect(page.locator('tr.lb-me .lb-top')).toBeVisible();
    await read('own row', 'tr.lb-me', 6);

    await page.goto('/leaderboards/seasons');
    await expect(page.getByTestId('season')).toHaveCount(2);
    for (const rank of [1, 2, 3]) expect(await page.locator(`.ss-place.rk-${rank}`).count(), `seasons rk-${rank}`).toBeGreaterThan(0);
    await read('seasons', '[data-testid="seasons"]', 20);

    // a player with season lines in more than one podium colour; demo's best cells carry top n%
    const standing = seasonStandings(state, Date.parse(SEASONS_NOW)).map((r) => ({ ...r, handle: state.profiles.find((p) => p.id === r.userId)!.handle, avatarUrl: null }));
    const who = state.profiles.find((p) => new Set(profileSeasons(standing, p.id).map((l) => l.rank)).size >= 2)!;
    await page.goto(`/u/${who.handle}`);
    await expect(page.getByTestId('profile-season').first()).toBeVisible();
    await read('profile seasons', '[data-testid="profile-seasons"]', 3);
    await page.goto('/u/demo');
    await expect(page.getByTestId('profile-bests').locator('.pf-pct').first()).toBeVisible();
    await read('profile bests', '[data-testid="profile-bests"]', 10);

    expect(low).toEqual([]);
  });
}

test('the navbar is labels only, and its account end is lowercase', async ({ page }) => {
  await page.goto('/');
  const nav = page.locator('nav.nav');
  await noSentences(page, nav);
  // the chip: the dpi and cm/360, no mouse name
  await expect(nav.locator('.chip')).toHaveText('800 dpi · 34.0 cm/360');
  await expect(nav.locator('.chip [data-player]')).toHaveCount(0);
  await useFake(page, asPlayer(fixture(), 'demo'));
  await page.goto('/');
  await expect(nav.locator('.ac-me [data-player]')).toHaveCount(1);
  await nav.getByRole('button', { name: 'menu' }).click();
  await noSentences(page, nav);
});

test('page titles are lowercase', async ({ page }) => {
  for (const [path, title] of [
    ['/privacy', 'privacy · aimVer'],
    ['/supporter', 'supporter · aimVer'],
    ['/funbox', 'funbox · aimVer'],
    ['/no-such-page', 'not found · aimVer'],
    ['/leaderboards', 'leaderboard · aimVer'],
    ['/leaderboards/seasons', 'past seasons · aimVer'],
  ] as const) {
    await page.goto(path);
    await expect(page, path).toHaveTitle(title);
  }
});

test('the not found page is labels', async ({ page }) => {
  await page.goto('/no-such-page');
  const view = page.getByTestId('not-found');
  await expect(view.getByRole('heading', { level: 1 })).toHaveText('not found');
  await expect(view.getByRole('link')).toHaveText(['home', 'leaderboard']);
  await noSentences(page, view);
});

test('the page for an address no page answers is in lowercase', async ({ page }) => {
  await page.goto('/no-such-page');
  await expect(page.getByTestId('not-found')).toBeVisible();
  await noSentences(page, 'not-found');
});

test('the navbar is 60 px with a rule under it; the active link is --hi with no underline; the footer has no rule', async ({ page }) => {
  await page.goto('/settings');
  const nav = page.locator('nav.nav');
  expect((await nav.boundingBox())!.height).toBe(60);
  expect(await nav.evaluate((el) => getComputedStyle(el).borderBottomStyle)).toBe('solid');
  const on = nav.getByRole('link', { name: 'settings' });
  const s = await on.evaluate((el) => { const c = getComputedStyle(el); return { w: c.borderBottomWidth, ink: c.color }; });
  expect(s.w).toBe('0px');
  expect(s.ink).toBe(await paletteColour(page, '--hi'));
  expect(await page.getByTestId('footer').evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe('none');
});

test('the stage is 10 px, the settings panel is open at 12 px, the duration track has no edge', async ({ page }) => {
  await page.goto('/');
  expect(await page.getByTestId('stage').evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe('10px');
  expect(await page.getByRole('group', { name: 'duration' }).evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe('none');
  await page.goto('/settings');
  const panel = page.getByTestId('general-panel');
  const s = await panel.evaluate((el) => { const c = getComputedStyle(el); return { edge: c.borderTopStyle, r: c.borderTopLeftRadius, pad: c.paddingTop }; });
  expect(s).toEqual({ edge: 'none', r: '12px', pad: '20px' });
});

test('the ui font is JetBrains Mono', async ({ page }) => {
  await page.goto('/');
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toMatch(/JetBrains Mono/);
});

test('tools menu: opens, lists the five tools, follows a link', async ({ page }) => {
  await page.goto('/');
  const button = page.getByTestId('tools-menu-button');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  const menu = page.getByTestId('tools-menu');
  await expect(menu.getByRole('link')).toHaveText(['finder', 'custom', 'funbox', 'rooms', 'convert']);
  await menu.getByRole('link', { name: 'rooms', exact: true }).click();
  await expect(page).toHaveURL(/\/rooms$/);
  await expect(page.getByTestId('tools-menu')).toHaveCount(0);
});

test('tools menu: stays inside a 390px screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByTestId('tools-menu-button').click();
  const menu = page.getByTestId('tools-menu');
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('tools menu: escape closes and returns focus', async ({ page }) => {
  await page.goto('/');
  const button = page.getByTestId('tools-menu-button');
  await button.click();
  await expect(page.getByTestId('tools-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('tools-menu')).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
});

test('tools menu: outside click closes', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tools-menu-button').click();
  await expect(page.getByTestId('tools-menu')).toBeVisible();
  await page.mouse.click(5, 400);
  await expect(page.getByTestId('tools-menu')).toHaveCount(0);
});

test('tools menu: on a tool page the button is on', async ({ page }) => {
  await page.goto('/finder');
  await expect(page.getByTestId('tools-menu-button')).toHaveClass(/\bon\b/);
  await page.goto('/history');
  await expect(page.getByTestId('tools-menu-button')).not.toHaveClass(/\bon\b/);
});

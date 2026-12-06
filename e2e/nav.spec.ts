import { expect, test } from '@playwright/test';
import { DARK_THEME_KEY, LIGHT_THEME_KEY, MODE_KEY } from '../src/app/mode';
import { asPlayer, fixture, useFake } from './account';
import { contrast, noSentences, paletteColour } from './helpers';

test('the navbar: mark home, history, leaderboard, settings, then the account end', async ({ page }) => {
  await page.goto('/');
  // the tab spells the brand as the wordmark does
  await expect(page).toHaveTitle('aimVer');
  const nav = page.locator('nav.nav');
  // signed out with no backend there is no account end; the links start with these four
  await expect(nav.getByRole('link').filter({ hasNotText: /^sign in$/ })).toHaveText(['aimVer', 'history', 'leaderboard', 'settings']);
  for (const name of ['home', 'finder', 'custom', 'privacy', 'boards']) await expect(nav.getByRole('link', { name, exact: true })).toHaveCount(0);
  const mark = nav.getByRole('link', { name: 'aimver' });
  await expect(mark).toHaveAttribute('aria-current', 'page');
  await expect(mark.locator('svg')).toHaveCount(1);
});

test('the footer links privacy in the server HTML of home, and not on play pages', async ({ page }) => {
  const html = await (await page.request.get('/')).text();
  expect(html).toContain('data-testid="footer"');
  expect(html).toContain('href="/convert"');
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

test('the footer links convert then privacy, each current on its own page', async ({ page }) => {
  const link = (name: string) => page.getByTestId('footer').getByRole('link', { name, exact: true });
  await page.goto('/privacy');
  await expect(page.getByTestId('footer').getByRole('link')).toHaveText(['convert', 'privacy']);
  await expect(link('privacy')).toHaveAttribute('aria-current', 'page');
  await expect(link('convert')).not.toHaveAttribute('aria-current');
  await page.goto('/convert');
  await expect(link('convert')).toHaveAttribute('aria-current', 'page');
  await expect(link('privacy')).not.toHaveAttribute('aria-current');
  await page.goto('/');
  await expect(link('convert')).not.toHaveAttribute('aria-current');
  await expect(link('privacy')).not.toHaveAttribute('aria-current');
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

test('the play stage stays dark in light mode, and has no toggle', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aimver.mode', 'light'));
  await page.goto('/play/gridshot?e2e=1');
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
  await expect(page.locator('nav.nav')).toHaveCount(0);
  const stage = page.locator('[data-sky]').first();
  await expect(stage).toBeAttached();
  // the stage keeps ice's palette while the page's is frost's
  expect(await stage.evaluate((e) => getComputedStyle(e).getPropertyValue('--bg').trim())).toBe('#1b2230');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim())).toBe('#eef3f8');
});

test('the pre-paint theme does not flash', async ({ context, request }) => {
  for (const [mode, key, theme] of [
    ['dark', DARK_THEME_KEY, 'ember'],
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
  await page.getByTestId('display-dark-theme-moss').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'moss');
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'moss');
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

test('every text token reads at 4.5:1 or more on each page background, in both modes', async ({ page }) => {
  // The labels, the ink and the accents (figures, sens, links, a selected tab, a warning, an error) as
  // the browser computes them, on --bg, --bg2 and --bg3.
  const inks = ['--fg', '--dim', '--hi', '--silver', '--red', '--green', '--yellow', '--blue', '--purple', '--cyan', '--orange'] as const;
  for (const mode of ['dark', 'light']) {
    await page.addInitScript((m) => localStorage.setItem('aimver.mode', m), mode);
    await page.goto('/');
    const grounds = [await paletteColour(page, '--bg'), await paletteColour(page, '--bg2'), await paletteColour(page, '--bg3')];
    const low: string[] = [];
    for (const ink of inks) {
      const c = await paletteColour(page, ink);
      for (const [i, g] of grounds.entries()) if (contrast(c, g) < 4.5) low.push(`${mode} ${ink} on bg${i ? i + 1 : ''}: ${contrast(c, g).toFixed(2)}`);
    }
    expect(low).toEqual([]);
  }
});

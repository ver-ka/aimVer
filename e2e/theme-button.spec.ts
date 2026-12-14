import { expect, test, type Page } from '@playwright/test';
import { DARK_THEME_KEY, DARK_THEMES, LIGHT_THEMES, MODE_KEY, isSupporterTheme, themeLabel, type Theme } from '../src/app/mode';
import { noSentences, withoutDevIndicator } from './helpers';

// The footer's palette button (ThemeButton.tsx): the theme on screen by name, and a panel of every theme
// that switches the page at once, the mode with it.

const ALL = [...DARK_THEMES, ...LIGHT_THEMES];
/** An option's text: its name, and the supporter themes' tag. */
const optionText = (t: Theme) => (isSupporterTheme(t) ? `${themeLabel(t)} supporter` : themeLabel(t));

const button = (page: Page) => page.getByTestId('footer-theme');
const panel = (page: Page) => page.getByTestId('theme-pop');
const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);

test.beforeEach(({ page }) => withoutDevIndicator(page));

test('the footer palette button shows the theme and picks one', async ({ page }) => {
  await page.goto('/');
  const html = page.locator('html');
  const btn = button(page);
  await expect(btn).toHaveText('aimVer dark');
  await expect(btn.locator('svg')).toHaveCount(1);
  // in the footer's left half
  const foot = (await page.getByTestId('footer').boundingBox())!;
  const box = (await btn.boundingBox())!;
  expect(box.x + box.width).toBeLessThan(foot.x + foot.width / 2);
  expect(box.y).toBeGreaterThanOrEqual(foot.y);
  await expect(btn).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(btn).toHaveAttribute('aria-expanded', 'false');

  await btn.click();
  await expect(panel(page)).toBeVisible();
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
  const options = panel(page).locator('.theme-opt');
  await expect(options).toHaveCount(ALL.length);
  expect(await options.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))).toEqual(ALL.map((t) => `theme-pop-${t}`));
  await expect(options).toHaveText(ALL.map(optionText));
  await expect(panel(page).getByRole('group', { name: 'dark', exact: true }).locator('.theme-opt')).toHaveCount(DARK_THEMES.length);
  await expect(panel(page).getByRole('group', { name: 'light', exact: true }).locator('.theme-opt')).toHaveCount(LIGHT_THEMES.length);
  for (const t of ALL) await expect(page.getByTestId(`theme-pop-${t}`).locator('.theme-strip > i')).toHaveCount(6);
  // the theme on screen, and only it, checked
  await expect(panel(page).locator('[aria-pressed="true"]')).toHaveCount(1);
  await expect(page.getByTestId('theme-pop-ice')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('theme-pop-ice').locator('.opt-check')).toBeVisible();
  await expect(page.getByTestId('theme-pop-catppuccin').locator('.opt-check')).toBeHidden();

  // a dark theme: shown at once, the mode dark, the panel still open
  await page.getByTestId('theme-pop-catppuccin').click();
  await expect(html).toHaveAttribute('data-theme', 'catppuccin');
  await expect(html).not.toHaveAttribute('data-mode');
  expect(await stored(page, MODE_KEY)).toBe('dark');
  expect(await stored(page, DARK_THEME_KEY)).toBe('catppuccin');
  await expect(btn).toHaveText('catppuccin');
  await expect(panel(page)).toBeVisible();
  await expect(page.getByTestId('theme-pop-catppuccin')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('theme-pop-ice')).toHaveAttribute('aria-pressed', 'false');

  // a light theme from a dark page: the mode goes light with it
  await page.getByTestId('theme-pop-paper').click();
  await expect(html).toHaveAttribute('data-mode', 'light');
  await expect(html).toHaveAttribute('data-theme', 'paper');
  await expect(btn).toHaveText('paper');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'paper');
  await expect(btn).toHaveText('paper');
  await expect(panel(page)).toHaveCount(0);

  // escape closes it and hands the focus back to the button
  await btn.click();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(btn).toBeFocused();
  await expect(btn).toHaveAttribute('aria-expanded', 'false');
  // a second press on the button closes it, and so does a press outside it
  await btn.click();
  await expect(panel(page)).toBeVisible();
  await btn.click();
  await expect(panel(page)).toHaveCount(0);
  await btn.click();
  await expect(panel(page)).toBeVisible();
  // the footer's empty right end: outside the panel, and no link
  await page.mouse.click(foot.x + foot.width - 8, foot.y + foot.height / 2);
  await expect(panel(page)).toHaveCount(0);
});

test('on a system-light browser the button names aimVer light', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
  await expect(button(page)).toHaveText('aimVer light');
  await button(page).click();
  await expect(page.getByTestId('theme-pop-frost')).toHaveAttribute('aria-pressed', 'true');
});

test('the palette button works by keyboard', async ({ page }) => {
  await page.goto('/');
  const btn = button(page);
  await expect(btn).toBeVisible();
  await btn.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(btn).toBeFocused();
  const ring = await btn.evaluate((e) => ({ style: getComputedStyle(e).outlineStyle, width: getComputedStyle(e).outlineWidth }));
  expect(ring).toEqual({ style: 'solid', width: '1px' });
  await page.keyboard.press('Enter');
  await expect(panel(page)).toBeVisible();
  // into the panel: the first option, then the next
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('theme-pop-ice')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('theme-pop-catppuccin')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'catppuccin');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'tokyo night');
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(btn).toBeFocused();
});

test('the palette button is not on pages without the footer', async ({ page }) => {
  for (const path of ['/play/gridshot', '/check']) {
    await page.goto(path);
    await expect(page.getByTestId('footer')).toHaveCount(0);
    await expect(button(page)).toHaveCount(0);
  }
  // nor in the server's HTML, where the mode is not known: its blank holds the place
  const html = await (await page.request.get('/')).text();
  expect(html).not.toContain('data-testid="footer-theme"');
  expect(html).toContain('class="theme-ph"');
});

test('the footer and the open panel are labels only', async ({ page }) => {
  await page.goto('/');
  await button(page).click();
  await expect(panel(page)).toBeVisible();
  await noSentences(page, 'theme-pop');
  await noSentences(page, 'footer');
});

test('at 360 the button and the links do not overlap, and the open panel stays on the screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const t of ['ice', 'frost', 'nord'] as const) {
    await page.goto('/');
    await button(page).click();
    await page.getByTestId(`theme-pop-${t}`).click();
    await expect(button(page)).toHaveText(themeLabel(t));
    const btn = (await button(page).boundingBox())!;
    const links = (await page.locator('.foot-links').boundingBox())!;
    const apart = btn.y + btn.height <= links.y || links.y + links.height <= btn.y || btn.x + btn.width <= links.x || links.x + links.width <= btn.x;
    expect(apart, `${t}: ${JSON.stringify({ btn, links })}`).toBe(true);
    for (const b of [btn, links]) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(360);
    }
    const pop = (await panel(page).boundingBox())!;
    expect(pop.x).toBeGreaterThanOrEqual(0);
    expect(pop.x + pop.width).toBeLessThanOrEqual(360);
    expect(pop.y).toBeGreaterThanOrEqual(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  }
});

import { expect, test, type Page } from '@playwright/test';
import { withoutDevIndicator } from './helpers';

const opacity = (page: Page, sel: string): Promise<number> => page.locator(sel).first().evaluate((el) => Number(getComputedStyle(el).opacity));

/** Loads `path` and waits until the page is settled, then moves the mouse so the 3 s start from here. */
async function ready(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  // the fake clock runs while the page loads; a move restarts the 3 s from here
  await page.mouse.move(10, 200);
}

async function open(page: Page, path = '/'): Promise<void> {
  await withoutDevIndicator(page);
  await page.clock.install();
  await ready(page, path);
}

test.describe('idle fade', () => {
  test('fades after 3 s idle, returns on a mouse move', async ({ page }) => {
    await open(page);
    await page.clock.runFor(2900);
    await expect(page.locator('html')).not.toHaveAttribute('data-idle');
    await page.clock.runFor(200);
    await expect(page.locator('html')).toHaveAttribute('data-idle', '1');
    await expect.poll(() => opacity(page, 'nav.nav')).toBeLessThan(0.5);
    await expect.poll(() => opacity(page, 'footer.foot')).toBeLessThan(0.5);
    expect(await opacity(page, 'main')).toBe(1);
    await page.mouse.move(50, 300);
    await expect(page.locator('html')).not.toHaveAttribute('data-idle');
  });

  test('a key press wakes it', async ({ page }) => {
    await open(page);
    await page.clock.runFor(3100);
    await expect(page.locator('html')).toHaveAttribute('data-idle', '1');
    await page.keyboard.press('Shift');
    await expect(page.locator('html')).not.toHaveAttribute('data-idle');
  });

  test('not while the tools menu is open', async ({ page }) => {
    await open(page);
    await page.getByTestId('tools-menu-button').click();
    await expect(page.getByTestId('tools-menu-button')).toHaveAttribute('aria-expanded', 'true');
    // focus off the button, so this tests the open menu and not focus inside the navbar
    await page.getByTestId('tools-menu-button').evaluate((e) => (e as HTMLElement).blur());
    await expect(page.getByTestId('tools-menu-button')).toHaveAttribute('aria-expanded', 'true');
    await page.clock.runFor(5000);
    await expect(page.locator('html')).not.toHaveAttribute('data-idle');
  });

  test('not while focus is inside the navbar', async ({ page }) => {
    await open(page);
    await page.locator('nav.nav').getByRole('link', { name: 'history' }).focus();
    await page.clock.runFor(5000);
    await expect(page.locator('html')).not.toHaveAttribute('data-idle');
    expect(await opacity(page, 'nav.nav')).toBe(1);
  });

  test('the bottom area fades too', async ({ page }) => {
    await open(page);
    await expect(page.getByTestId('home-bottom')).toBeVisible();
    expect(await opacity(page, '[data-testid=home-bottom]')).toBe(1);
    await page.clock.runFor(3100);
    await expect(page.locator('html')).toHaveAttribute('data-idle', '1');
    await expect.poll(() => opacity(page, '[data-testid=home-bottom]')).toBeLessThan(0.5);
  });

  test.describe('reduced motion', () => {
    test.use({ reducedMotion: 'reduce' });
    test('fades instantly', async ({ page }) => {
      await open(page);
      await page.clock.runFor(3100);
      await expect(page.locator('html')).toHaveAttribute('data-idle', '1');
      // no transition: the opacity is already the faded one when read, without polling
      expect(await page.locator('nav.nav').evaluate((el) => getComputedStyle(el).transitionDuration)).toBe('0s');
      expect(await opacity(page, 'nav.nav')).toBeCloseTo(0.15, 2);
    });
  });

  test('not on a touch screen', async ({ browser }) => {
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      const mm = window.matchMedia.bind(window);
      window.matchMedia = (q: string) => {
        if (q.replace(/\s/g, '') === '(hover:hover)') {
          const r = mm('not all');
          return Object.defineProperty(r, 'media', { value: q }) as MediaQueryList;
        }
        return mm(q);
      };
    });
    await open(page);
    expect(await page.evaluate(() => window.matchMedia('(hover: hover)').matches)).toBe(false);
    await page.clock.runFor(5000);
    await expect(page.locator('html')).not.toHaveAttribute('data-idle');
    await ctx.close();
  });

  test('other pages never fade, and leaving home clears it', async ({ page }) => {
    await open(page, '/history');
    await page.clock.runFor(5000);
    await expect(page.locator('html')).not.toHaveAttribute('data-idle');
    await ready(page, '/');
    await page.clock.runFor(3100);
    await expect(page.locator('html')).toHaveAttribute('data-idle', '1');
    await page.locator('nav.nav').getByRole('link', { name: 'history' }).evaluate((a) => (a as HTMLElement).click());
    await expect(page).toHaveURL(/\/history/);
    await expect(page.locator('html')).not.toHaveAttribute('data-idle');
  });
});

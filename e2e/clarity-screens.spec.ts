import fs from 'node:fs';
import path from 'node:path';
import { test, type Page } from '@playwright/test';
import { SHEET_THEMES, withTheme, withoutDevIndicator } from './helpers';

// The owner sheet: a screenshot of every screen of the clarity pass in ice (dark) and frost (light), as
// `<SCREENS>/<theme>/<name>.png`. Not assertions: skipped unless SCREENS names a directory. Each screen
// task adds its screens to the list.

const DIR = process.env.SCREENS;
test.skip(!DIR, 'set SCREENS to a directory to write the clarity sheet');
test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });

const CLARITY_SCREENS: { name: string; path: string; ready: (page: Page) => Promise<void>; selector: string }[] = [
  {
    name: 'navbar',
    path: '/settings',
    ready: async (page) => {
      await page.locator('nav.nav .chip').waitFor();
    },
    selector: 'nav.nav',
  },
  {
    name: 'footer-themes',
    path: '/settings',
    ready: async (page) => {
      await page.getByTestId('footer-theme').click();
      await page.getByTestId('theme-pop').waitFor();
    },
    // the panel opens above the footer, outside its box: the whole page, so the sheet shows it
    selector: 'body',
  },
  {
    name: 'privacy',
    path: '/privacy',
    ready: async (page) => {
      await page.getByTestId('privacy').waitFor();
    },
    selector: '[data-testid=privacy]',
  },
  {
    name: 'not-found',
    path: '/no-such-page',
    ready: async (page) => {
      await page.getByTestId('not-found').waitFor();
    },
    selector: '[data-testid=not-found]',
  },
];

for (const t of SHEET_THEMES) {
  test(`sheet in ${t.theme}`, async ({ page }) => {
    await withoutDevIndicator(page);
    await withTheme(page, t);
    fs.mkdirSync(path.join(DIR!, t.theme), { recursive: true });
    for (const s of CLARITY_SCREENS) {
      await page.goto(s.path);
      await s.ready(page);
      await page.locator(s.selector).first().screenshot({ path: path.join(DIR!, t.theme, `${s.name}.png`) });
    }
  });
}

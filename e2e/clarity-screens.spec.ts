import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { readyPlaylistResult, readyResult, readyRunPage } from './clarity-play';
import { SHEET_THEMES, withStart, withTheme, withoutDevIndicator } from './helpers';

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
  {
    name: 'home',
    path: '/',
    ready: async (page) => {
      await expect(page.getByTestId('drill-card')).toHaveCount(5);
      await expect(page.getByTestId('convert-card')).toBeVisible();
    },
    selector: 'html',
  },
  {
    name: 'start-first-shot',
    path: '/play/gridshot?e2e=1&seed=1',
    ready: async (page) => {
      await expect(page.getByText('Click a circle to start', { exact: true })).toBeVisible();
    },
    selector: 'html',
  },
  {
    name: 'keys',
    path: '/play/gridshot?e2e=1&seed=1',
    ready: async (page) => {
      await expect(page.locator('.keys')).toContainText('Fullscreen');
    },
    selector: 'html',
  },
  {
    name: 'start-countdown',
    path: '/play/gridshot?e2e=1&seed=1',
    ready: async (page) => {
      // the countdown start, from here on (the stored setting stays for the later screens)
      await withStart(page, 'countdown');
      await page.reload();
      await expect(page.getByText('Click to start', { exact: true })).toBeVisible();
    },
    selector: 'html',
  },
  {
    name: 'result',
    path: '/',
    ready: readyResult,
    selector: 'html',
  },
  {
    name: 'run-page',
    path: '/',
    ready: (page) => readyRunPage(page),
    selector: 'html',
  },
  {
    name: 'share-menu',
    path: '/',
    ready: (page) => readyRunPage(page, { menu: true }),
    selector: 'html',
  },
  {
    name: 'settings-general',
    path: '/settings?tab=general',
    ready: async (page) => {
      await page.getByTestId('general-panel').waitFor();
      await page.getByTestId('general-panel').locator('[data-hint]').first().waitFor();
    },
    selector: 'html',
  },
  {
    name: 'settings-sens',
    path: '/settings?tab=sens',
    ready: async (page) => {
      await page.getByTestId('sens-panel').waitFor();
      await page.getByTestId('sens-panel').locator('[data-hint]').first().waitFor();
    },
    selector: 'html',
  },
  {
    name: 'settings-mouse',
    path: '/settings?tab=mouse',
    ready: async (page) => {
      await page.getByTestId('mouse-panel').waitFor();
      await page.getByTestId('mouse-panel').locator('[data-hint]').first().waitFor();
    },
    selector: 'html',
  },
  {
    name: 'settings-crosshair',
    path: '/settings?tab=crosshair',
    ready: async (page) => {
      await page.getByTestId('crosshair-panel').waitFor();
      await page.getByTestId('crosshair-panel').locator('[data-hint]').first().waitFor();
    },
    selector: 'html',
  },
  {
    name: 'settings-display',
    path: '/settings?tab=display',
    ready: async (page) => {
      await page.getByTestId('display-panel').waitFor();
      await page.getByTestId('display-panel').locator('[data-hint]').first().waitFor();
    },
    selector: 'html',
  },
  {
    name: 'settings-sound',
    path: '/settings?tab=sound',
    ready: async (page) => {
      await page.getByTestId('sound-panel').waitFor();
      await page.getByTestId('sound-panel').locator('[data-hint]').first().waitFor();
    },
    selector: 'html',
  },
  {
    // last: it plays under the first shot start
    name: 'playlist-result',
    path: '/',
    ready: readyPlaylistResult,
    selector: 'html',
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

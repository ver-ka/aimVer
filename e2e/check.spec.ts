import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_SETTINGS } from '../src/store';
import { CLICK_TO_START, noSentences } from './helpers';

/** Whole counts nearest one cm/360 of travel at the default settings. */
const TURN = Math.round((DEFAULT_SETTINGS.cm360 / 2.54) * DEFAULT_SETTINGS.mice[0].dpi);

async function lock(page: Page): Promise<void> {
  // The prompt is rendered only once the engine is ready, so seeing it means a click will start.
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
}

/** Sends `total` horizontal counts in 100-count moves; `prime` first sends the sample dropped after the lock. */
function emitTurn(page: Page, total: number, prime = false): Promise<void> {
  return page.evaluate(
    ({ total, prime }) => {
      const input = window.__aimverInput!;
      if (prime) input.emitMove(performance.now(), 0, 0);
      const step = Math.sign(total) * 100;
      let left = total;
      while (Math.abs(left) > 100) {
        input.emitMove(performance.now(), step, 0);
        left -= step;
      }
      input.emitMove(performance.now(), left, 0);
    },
    { total, prime },
  );
}

async function expectTurn(page: Page, turned: string, counts: number, cm: string): Promise<void> {
  await expect(page.getByTestId('check-turned')).toHaveText(turned);
  await expect(page.getByTestId('check-counts')).toHaveText(String(counts));
  await expect(page.getByTestId('check-cm')).toHaveText(cm);
}

test('one cm/360 of counts turns 360 degrees; R and space reset; the lock restarts', async ({ page }) => {
  await page.goto('/settings?tab=sens');
  await page.getByTestId('check-link').click();
  await expect(page).toHaveURL(/\/check$/);

  await page.goto('/check?e2e=1');
  await expect(page.getByTestId('check-cm360')).toHaveText(DEFAULT_SETTINGS.cm360.toFixed(1));
  await expect(page.getByTestId('check-dpi')).toHaveText(String(DEFAULT_SETTINGS.mice[0].dpi));
  await lock(page);
  await expectTurn(page, '0.0', 0, '0.00');

  const cm360 = DEFAULT_SETTINGS.cm360.toFixed(2);
  await emitTurn(page, TURN, true);
  await expectTurn(page, '360.0', TURN, cm360);
  await emitTurn(page, TURN);
  await expectTurn(page, '720.0', 2 * TURN, (2 * DEFAULT_SETTINGS.cm360).toFixed(2));
  await expect(page.getByTestId('check-pitch')).toHaveText('0.0');

  await page.keyboard.press('r');
  await expectTurn(page, '0.0', 0, '0.00');
  await emitTurn(page, -TURN);
  await expectTurn(page, '-360.0', -TURN, `-${cm360}`);
  await page.keyboard.press('Space');
  await expectTurn(page, '0.0', 0, '0.00');
  await noSentences(page, 'check-hud', [], { strict: true });

  // Losing the lock (Esc) shows the start overlay again, and a new lock starts from zero.
  await page.evaluate(() => window.__aimverInput!.loseLock());
  await expect(page.getByTestId('overlay')).toBeVisible();
  await noSentences(page, 'overlay', [], { strict: true });
  await lock(page);
  await emitTurn(page, TURN, true);
  await expectTurn(page, '360.0', TURN, cm360);

  // Nothing is saved.
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
  expect(await page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === 'aimver'))).toBe(false);
});

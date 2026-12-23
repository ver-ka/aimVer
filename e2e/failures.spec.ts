import { expect, test, type Page } from '@playwright/test';
import { CLICK_TO_START, noSentences } from './helpers';

// What a player sees when the browser says no: no WebGL, or the mouse not captured. The lock cases use the
// real pointer lock input (no `e2e=1`), with only the browser's answer replaced.

/** The browser gives no WebGL context until `window.__glOn` is set. */
const noWebgl = (page: Page) =>
  page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      if (kind.startsWith('webgl') && !(window as { __glOn?: boolean }).__glOn) return null;
      return (get as (...a: unknown[]) => unknown).call(this, kind, ...rest);
    } as typeof get;
  });

/** requestPointerLock refuses the first `times` asks, then grants (the headless shell grants no real lock). */
const refuseLock = (page: Page, times: number) =>
  page.addInitScript((n) => {
    let left = n;
    let held: Element | null = null;
    const set = (el: Element | null) => {
      held = el;
      document.dispatchEvent(new Event('pointerlockchange'));
    };
    Object.defineProperty(document, 'pointerLockElement', { get: () => held });
    document.exitPointerLock = () => set(null);
    Element.prototype.requestPointerLock = async function (this: Element) {
      if (left-- > 0) throw new DOMException('refused', 'SecurityError');
      set(this);
    };
    (window as { __loseLock?: (again: number) => void }).__loseLock = (again) => {
      left = again;
      set(null);
    };
  }, times);

for (const path of ['/play/gridshot', '/finder', '/check']) {
  test(`${path} without WebGL says so and offers a way on`, async ({ page }) => {
    await noWebgl(page);
    await page.goto(path);
    const view = page.getByTestId('error-page');
    await expect(view.getByRole('heading')).toHaveText('3d graphics unavailable');
    await noSentences(page, 'error-page');
    await expect(view.getByRole('link', { name: 'settings' })).toBeVisible();
    await view.getByRole('link', { name: 'home' }).click();
    await expect(page.getByTestId('stage')).toBeVisible();
  });
}

test('retry starts the page again once WebGL is back', async ({ page }) => {
  await noWebgl(page);
  await page.goto('/play/gridshot');
  await expect(page.getByTestId('error-page')).toBeVisible();
  await page.evaluate(() => {
    (window as { __glOn?: boolean }).__glOn = true;
  });
  await page.getByRole('button', { name: 'retry' }).click();
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
});

test('a refused mouse lock says so, and the next click starts', async ({ page }) => {
  await refuseLock(page, 1);
  await page.goto('/play/gridshot');
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('lock-note')).toHaveText('mouse not captured · click again');
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await expect(page.getByTestId('lock-note')).toHaveCount(0);
});

test('a start click right after Escape waits for the browser and then starts, on that one click', async ({ page }) => {
  await refuseLock(page, 0);
  await page.goto('/play/gridshot');
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  // Escape takes the lock, and the browser refuses the next ask, as Chromium does for about 1.25 s
  await page.evaluate(() => (window as unknown as { __loseLock: (n: number) => void }).__loseLock(1));
  await expect(page.getByTestId('overlay')).toBeVisible();
  await page.getByTestId('overlay').click({ position: { x: 300, y: 300 } });
  await expect(page.getByTestId('lock-note')).toHaveText('starting…');
  await expect(page.getByTestId('overlay')).toBeHidden();
  await expect(page.getByTestId('lock-note')).toHaveCount(0);
});

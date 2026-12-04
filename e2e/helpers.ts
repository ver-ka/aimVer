import { expect, type Page } from '@playwright/test';
import { stepConfig, type Preset } from '../src/preset';
import { degPerCount } from '../src/sens';
import { anglesTo, Run } from '../src/sim';
import { DEFAULT_SETTINGS, SETTINGS_KEY } from '../src/store';
import { FIRST_SHOT_GUARD_MS } from '../src/game/session';

/**
 * Mouse counts that hit the first listed target of a preset's first step `n` times, from a local
 * mirror of that step under the default settings. The step must be gridshot.
 */
export function firstStepHits(preset: Preset, seed: number, n: number): [number, number][] {
  const k = degPerCount(DEFAULT_SETTINGS.cm360, DEFAULT_SETTINGS.mice[0].dpi);
  const mirror = new Run(stepConfig(preset, 0, seed, k));
  expect(mirror.cfg.drill).toBe('gridshot');
  const script: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = mirror.targets()[0];
    const want = anglesTo(t.x, t.y, t.z);
    const dx = Math.round(-(want.yaw - mirror.aim.yaw) / k);
    const dy = Math.round(-(want.pitch - mirror.aim.pitch) / k);
    mirror.move(0, dx, dy);
    mirror.down(0);
    script.push([dx, dy]);
  }
  expect(mirror.result().hits).toBe(n);
  return script;
}

/** A view's text (the result view by default) is labels and numbers: no sentence punctuation, titles or wordy labels. */
export async function noSentences(page: Page, testId = 'result'): Promise<void> {
  const view = page.getByTestId(testId);
  const text = await view.innerText();
  // a full stop may only sit inside a number
  expect(text).not.toMatch(/\.(?!\d)|!|\?|;/);
  await expect(view.locator('[title]')).toHaveCount(0);
  await expect(view.locator('title')).toHaveCount(0);
  const labels = await view
    .locator('[placeholder], [aria-label]')
    .evaluateAll((els) => els.flatMap((e) => [e.getAttribute('placeholder'), e.getAttribute('aria-label')]).filter((v): v is string => v !== null));
  // a colour swatch is named by its hex
  for (const label of labels) expect(label).toMatch(/^([a-z0-9 -]{1,24}|#[0-9a-f]{6})$/);
}

/**
 * Waits out the first-shot guard: under first shot, clicks this soon after the overlay's lock are
 * ignored (a double click). Call it once the overlay is hidden, so the session has opened.
 */
export function pastLockGuard(page: Page): Promise<void> {
  return page.waitForTimeout(FIRST_SHOT_GUARD_MS + 20);
}

/**
 * A left click, once past the first-shot guard. Under the default start (first shot) a run waits after
 * the overlay click, its clock at 0, until this: it starts the clock and is the run's first shot.
 */
export async function firstShot(page: Page): Promise<void> {
  await pastLockGuard(page);
  await page.evaluate(() => window.__aimverInput!.emitDown(performance.now()));
}

/**
 * Waits until a run or playlist step is waiting for its first shot, fires it, then waits until a frame
 * has seen the clock start (the cue empties), so a call straight after cannot take this step's stale
 * `shoot` for the next step's and fire into the running step.
 */
export async function firstShotWhenWaiting(page: Page, timeout = 10000): Promise<void> {
  await expect(page.getByTestId('start-cue')).toHaveText('shoot', { timeout });
  await firstShot(page);
  await expect(page.getByTestId('start-cue')).not.toHaveText('shoot');
}

/** Stores the default settings with this start before every page load of the test. */
export async function withStart(page: Page, start: 'first shot' | 'countdown'): Promise<void> {
  const value = JSON.stringify({ ...DEFAULT_SETTINGS, start });
  await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [SETTINGS_KEY, value] as const);
}

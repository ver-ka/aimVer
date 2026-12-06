import fs from 'node:fs';
import path from 'node:path';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { stepConfig, type Preset } from '../src/preset';
import { labelCaseOk } from '../src/app/copy';
import { degPerCount } from '../src/sens';
import { anglesTo, Run } from '../src/sim';
import { DEFAULT_SETTINGS, SETTINGS_KEY } from '../src/store';
import { FIRST_SHOT_GUARD_MS, START_COUNTDOWN_MS } from '../src/game/session';
import type { Ev } from './scripts';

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

/**
 * A view's text (the result view by default) is labels and numbers: no sentence punctuation, titles or
 * wordy labels, and capitals only on proper nouns (`src/app/copy.ts`, plus `extra`, e.g. country names).
 */
export async function noSentences(page: Page, testId = 'result', extra: readonly string[] = []): Promise<void> {
  const view = page.getByTestId(testId);
  const text = await view.innerText();
  // a full stop may only sit inside a number
  expect(text).not.toMatch(/\.(?!\d)|!|\?|;/);
  expect(labelCaseOk(text, extra), text).toBe(true);
  await expect(view.locator('[title]')).toHaveCount(0);
  await expect(view.locator('title')).toHaveCount(0);
  const labels = await view
    .locator('[placeholder], [aria-label]')
    .evaluateAll((els) => els.flatMap((e) => [e.getAttribute('placeholder'), e.getAttribute('aria-label')]).filter((v): v is string => v !== null));
  // a colour swatch is named by its hex; a score link by its number and board (`4.48 flicks 15 s`,
  // `81.9% tracking 30 s`): a full stop only inside a number
  for (const label of labels) {
    expect(label).toMatch(/^((?:[A-Za-z0-9 %'-]|(?<=\d)\.(?=\d)){1,32}|#[0-9a-f]{6})$/);
    expect(labelCaseOk(label, extra), label).toBe(true);
  }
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

/**
 * Starts the run from inside the page and sends the whole script stamped from the start, then one
 * move past the end (`ms`), and waits for the result view. The page must be loaded with the countdown
 * start (withStart), so the clock starts `countdownMs` after the session opens, whatever the script's
 * first event; the opening is taken as the moment the session attaches to the input, a few ms at most
 * after it opens. Answers the page's clock (performance.now) at the overlay click and when the last
 * event was sent.
 */
export async function playScript(page: Page, evs: readonly Ev[], ms: number, countdownMs = START_COUNTDOWN_MS): Promise<{ clicked: number; sent: number }> {
  await expect(page.getByText('click to start')).toBeVisible();
  const sent = await page.evaluate(
    async ({ evs, ms, cd }) => {
      const input = window.__aimverInput!;
      const setSink = input.setSink.bind(input);
      let t0 = -1;
      input.setSink = (sink) => {
        if (sink && t0 < 0) t0 = performance.now();
        setSink(sink);
      };
      const clicked = performance.now();
      (document.querySelector('[data-testid="overlay"]') as HTMLElement).click();
      while (t0 < 0) await new Promise((r) => setTimeout(r, 0));
      input.emitMove(t0, 0, 0); // the sample dropped after the lock
      t0 += cd; // the clock starts when the countdown reaches 0
      for (const [t, kind, dx, dy] of evs) {
        if (kind === 0) input.emitMove(t0 + t, dx, dy);
        else input.emitDown(t0 + t);
      }
      input.emitMove(t0 + ms + 5, 0, 0);
      return { clicked, sent: performance.now() };
    },
    { evs, ms, cd: countdownMs },
  );
  await expect(page.getByTestId('result')).toBeVisible({ timeout: 10000 + countdownMs });
  return sent;
}

/** A palette variable's colour as the browser computes it (`rgb(...)`), in the page's current mode, or inside the element `within` matches (the play stage is always dark). */
export function paletteColour(page: Page, name: `--${string}`, within = 'body'): Promise<string> {
  return page.evaluate(([v, sel]) => {
    const probe = document.createElement('i');
    probe.style.color = `var(${v})`;
    document.querySelector(sel)!.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  }, [name, within] as const);
}

/** WCAG contrast of two computed `rgb(...)` colours. */
export function contrast(a: string, b: string): number {
  const lum = (c: string) => {
    const [r, g, bl] = c.match(/\d+(\.\d+)?/g)!.slice(0, 3).map((v) => Number(v) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/**
 * The PNG at an image tag's URL, its path asked of this server (pre-flight B3): status 200, `image/png`,
 * the given cache header, the PNG magic, 1200 x 630 and more than 10000 bytes; written to $SCREENS as
 * `og-<name>.png` when that is set.
 */
export async function expectPng(request: APIRequestContext, url: string, name: string, cache: string): Promise<void> {
  const { pathname, search } = new URL(url, 'http://localhost');
  const res = await request.get(pathname + search);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toBe('image/png');
  expect(res.headers()['cache-control']).toBe(cache);
  const body = await res.body();
  expect([...body.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect([body.readUInt32BE(16), body.readUInt32BE(20)]).toEqual([1200, 630]);
  expect(body.length).toBeGreaterThan(10_000);
  if (process.env.SCREENS) fs.writeFileSync(path.join(process.env.SCREENS, `og-${name}.png`), body);
}

/**
 * Hides the dev server's indicator (Next's dev tools badge, at the screen's bottom left) on every load of
 * the test: it is not the page, and it sits over the footer's palette button, taking its clicks.
 */
export async function withoutDevIndicator(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const hide = () => {
      const style = document.createElement('style');
      style.textContent = 'nextjs-portal { display: none !important; }';
      document.head.append(style);
    };
    if (document.head) hide();
    else document.addEventListener('DOMContentLoaded', hide);
  });
}

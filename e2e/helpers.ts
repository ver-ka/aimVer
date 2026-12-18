import fs from 'node:fs';
import path from 'node:path';
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { stepConfig, type Preset } from '../src/preset';
import { labelCaseOk } from '../src/app/copy';
import { cssBlocks } from '../src/app/cssBlocks';
import { DARK_THEME_KEY, DARK_THEMES, LIGHT_THEME_KEY, LIGHT_THEMES, MODE_KEY, isSupporterTheme, type Theme } from '../src/app/mode';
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
 * A view's text is lowercase labels and numbers, capitals only on proper nouns (`src/app/copy.ts`, plus
 * `extra`, e.g. country names). Walks the view's visible text nodes, skipping `[data-player]` subtrees
 * (a player's own text); each trimmed node holds no sentence punctuation (a full stop only inside a
 * number; no `!`, `?`, `;`) and passes `labelCaseOk`; a node that is one capital letter alone is a key cap
 * and passes. `aria-label`s and placeholders follow the same case
 * rule and a short plain pattern. No `[title]`. Without `hints` the view holds no `[data-hint]`; with it,
 * each hint is at most 64 characters with no ending full stop and passes `labelCaseOk`.
 */
export async function noSentences(
  page: Page,
  view: string | Locator = 'result',
  extra: readonly string[] = [],
  opts: { hints?: boolean } = {},
): Promise<void> {
  const root = typeof view === 'string' ? page.getByTestId(view) : view;
  const found = await root.evaluate((el) => {
    const shown = (e: Element) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    const player = (e: Element) => e.closest('[data-player]') !== null;
    const texts: string[] = [];
    // the navbar's wordmark draws `aimVer` in three text nodes (its V coloured): read it whole
    const words = new Set<Element>();
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) {
      const p = n.parentElement;
      const t = n.textContent!.trim();
      if (p === null || t === '' || player(p) || !shown(p)) continue;
      const word = p.closest('.logo-word');
      if (word !== null) {
        if (!words.has(word)) texts.push(word.textContent!.trim());
        words.add(word);
        continue;
      }
      texts.push(t);
    }
    const labels = [...el.querySelectorAll('[placeholder], [aria-label]')]
      .filter((e) => !player(e))
      .flatMap((e) => [e.getAttribute('placeholder'), e.getAttribute('aria-label')])
      .filter((v): v is string => v !== null);
    const hints = [...el.querySelectorAll('[data-hint]')].map((e) => e.getAttribute('data-hint')!);
    return { texts, labels, hints, titles: el.querySelectorAll('[title], title').length };
  });
  for (const t of found.texts) {
    // a key cap is one capital letter on its own (`R restart`, `N it does not`)
    if (/^[A-Z]$/.test(t)) continue;
    // a full stop may only sit inside a number
    expect(t, t).not.toMatch(/\.(?!\d)|!|\?|;/);
    expect(labelCaseOk(t, extra), t).toBe(true);
  }
  expect(found.titles, 'no [title] or <title> in the view').toBe(0);
  // a colour swatch is named by its hex; a score link by its number and board (`4.48 flicks 15 s`,
  // `81.9% tracking 30 s`): a full stop only inside a number; a badge by its name (`#1`, `10,000 runs`):
  // `#` only before a digit, a comma only between digits
  for (const label of found.labels) {
    expect(label).toMatch(/^((?:[A-Za-z0-9 %'/-]|(?<=\d)[.,](?=\d)|#(?=\d)){1,32}|#[0-9a-f]{6})$/);
    expect(labelCaseOk(label, extra), label).toBe(true);
  }
  if (opts.hints) {
    for (const h of found.hints) {
      expect(h.length, h).toBeLessThanOrEqual(64);
      expect(h, h).not.toMatch(/\.$/);
      expect(labelCaseOk(h, extra), h).toBe(true);
    }
  } else {
    expect(found.hints, 'no [data-hint] without the hints option').toEqual([]);
  }
}

/** The copy guard as the finder and settings have it: with their one-line hints. */
export const STRICT = { hints: true } as const;

/**
 * How long to wait for what the dev server may first have to compile, or for the settings preview: it
 * loads three.js on demand and starts WebGL twice under React's development strict mode, which on this
 * 8 GB machine takes 2-4 s when quiet and over 5 s when busy, past the default wait.
 */
export const COLD = 20000;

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
 * waiting for the next step's and fire into the running step.
 */
export async function firstShotWhenWaiting(page: Page, timeout = 10000): Promise<void> {
  // The cue is empty under first shot (an empty inline element counts as hidden), so it is attached, not visible.
  const cue = page.getByTestId('start-cue');
  await page.locator('[data-testid="start-cue"][data-waiting="first shot"]').waitFor({ state: 'attached', timeout });
  await firstShot(page);
  await expect(cue).not.toHaveAttribute('data-waiting', 'first shot');
}

/** The start overlay's prompt under either start method: `click a circle to start` or `click to start`. */
export const CLICK_TO_START = /^click (a circle )?to start$/;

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
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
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
        else if (kind === 5) input.emitUp(t0 + t);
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

/** A palette variable's colour as the browser computes it (`rgb(...)`), in the page's current mode, or inside the element `within` matches (the play stage wears the page's palette; only the ink over the arena is fixed, by the map's sky). */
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

/**
 * Every theme open to anyone with its side, the dark then the light. The supporter themes (nebula, sand)
 * show only on a supporter's page, which these suites' screens (signed out, claiming, other players) are
 * not: supporter.spec.ts reads them as a supporter.
 */
export const THEMES: readonly { theme: Theme; mode: 'dark' | 'light' }[] = [
  ...DARK_THEMES.filter((t) => !isSupporterTheme(t)).map((theme) => ({ theme, mode: 'dark' as const })),
  ...LIGHT_THEMES.filter((t) => !isSupporterTheme(t)).map((theme) => ({ theme, mode: 'light' as const })),
];

/** The two themes the owner sheet is shot in: the dark default and the light default. */
export const SHEET_THEMES: readonly { theme: Theme; mode: 'dark' | 'light' }[] = [
  { theme: 'ice', mode: 'dark' },
  { theme: 'frost', mode: 'light' },
];

/** A theme's token as globals.css declares it (`#rrggbb`): ice's block holds :root, frost's [data-mode='light'], every other's its [data-theme]. */
export function declaredToken(theme: Theme, token: `--${string}`): string {
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'app', 'globals.css'), 'utf8');
  const selector = theme === 'ice' ? ':root' : theme === 'frost' ? "[data-mode='light']" : `[data-theme='${theme}']`;
  return cssBlocks(css).find((b) => b.selectors.includes(selector))!.props[token];
}

/**
 * The token each theme's accent is (globals.css --accent), the colour the theme is known by; no two
 * themes of a side share one.
 */
export const ACCENT_TOKEN: Record<Theme, `--${string}`> = {
  ice: '--blue',
  catppuccin: '--orange',
  'tokyo night': '--blue',
  dracula: '--purple',
  nord: '--cyan',
  gruvbox: '--yellow',
  'pink noir': '--blue',
  'noir rose': '--blue',
  nebula: '--cyan',
  frost: '--blue',
  paper: '--red',
  mint: '--green',
  'pink latte': '--blue',
  'white dragon': '--blue',
  sand: '--orange',
};

/** The token each theme's second colour is (globals.css --tool), the tools cards'. */
export const TOOL_TOKEN: Record<Theme, `--${string}`> = {
  ice: '--purple',
  catppuccin: '--purple',
  'tokyo night': '--purple',
  dracula: '--green',
  nord: '--yellow',
  gruvbox: '--green',
  'pink noir': '--cyan',
  'noir rose': '--silver',
  nebula: '--purple',
  frost: '--purple',
  paper: '--blue',
  mint: '--purple',
  'pink latte': '--purple',
  'white dragon': '--silver',
  sand: '--blue',
};

/** Stores a theme as its side's pick, and that side as the mode, before every page load of the test (as the footer's palette button does). */
export async function withTheme(page: Page, t: { theme: Theme; mode: 'dark' | 'light' }): Promise<void> {
  const entries = [
    [MODE_KEY, t.mode],
    [t.mode === 'dark' ? DARK_THEME_KEY : LIGHT_THEME_KEY, t.theme],
  ] as const;
  await page.addInitScript((es) => {
    for (const [k, v] of es) localStorage.setItem(k, v);
  }, entries);
}

/**
 * Each text on screen inside what `selector` matches, with the contrast of its ink on the colour drawn
 * behind it: the fills of its element and that element's ancestors, composited up to the first opaque
 * one and read back as pixels (so a color-mix or a translucent fill resolves), the ink drawn over them
 * likewise. Fills only: a background image (a home card's still) is not seen. An
 * avatar's initial is left out: it sits on its own disc beside the handle, which carries the name.
 */
export async function textContrasts(page: Page, selector: string): Promise<{ text: string; ratio: number }[]> {
  const pairs = await page.locator(selector).evaluateAll((roots) => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 1;
    const g = cv.getContext('2d', { willReadFrequently: true })!;
    /** The layers painted in order on a clear pixel: its colour and its alpha (0 to 255). */
    const paint = (layers: readonly string[]) => {
      g.clearRect(0, 0, 1, 1);
      for (const c of layers) {
        g.fillStyle = c;
        g.fillRect(0, 0, 1, 1);
      }
      const [r, gr, b, a] = g.getImageData(0, 0, 1, 1).data;
      return { rgb: `rgb(${r}, ${gr}, ${b})`, a };
    };
    /** The fills under an element, bottom first. */
    const fills = (el: Element) => {
      const out: string[] = [];
      for (let e: Element | null = el; e !== null; e = e.parentElement) {
        const c = getComputedStyle(e).backgroundColor;
        const { a } = paint([c]);
        if (a === 0) continue;
        out.unshift(c);
        if (a === 255) break;
      }
      return out;
    };
    const out: { text: string; ink: string; fill: string }[] = [];
    for (const root of roots) {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) {
        const el = n.parentElement!;
        const text = n.textContent!.trim();
        const box = el.getBoundingClientRect();
        if (text === '' || el.closest('.av') !== null || box.width <= 1 || box.height <= 1 || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
        const under = fills(el);
        out.push({ text, ink: paint([...under, getComputedStyle(el).color]).rgb, fill: paint(under).rgb });
      }
    }
    return out;
  });
  return pairs.map((p) => ({ text: p.text, ratio: contrast(p.ink, p.fill) }));
}

/**
 * Each icon (an `svg`) inside a button, a link, a `[data-tip]` holder or a badge (`.bdg`, its ring) within what `selector` matches, with the contrast of its
 * computed `color` (the ink the stroke takes) on the colour behind it: composited as `textContrasts`
 * does. The label is the control's aria-label, else its text, else its test id; a badge's is `badge <family>`.
 */
export async function iconContrasts(page: Page, selector: string): Promise<{ label: string; ratio: number }[]> {
  const pairs = await page.locator(selector).evaluateAll((roots) => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 1;
    const g = cv.getContext('2d', { willReadFrequently: true })!;
    const paint = (layers: readonly string[]) => {
      g.clearRect(0, 0, 1, 1);
      for (const c of layers) {
        g.fillStyle = c;
        g.fillRect(0, 0, 1, 1);
      }
      const [r, gr, b, a] = g.getImageData(0, 0, 1, 1).data;
      return { rgb: `rgb(${r}, ${gr}, ${b})`, a };
    };
    const fills = (el: Element) => {
      const out: string[] = [];
      for (let e: Element | null = el; e !== null; e = e.parentElement) {
        const c = getComputedStyle(e).backgroundColor;
        const { a } = paint([c]);
        if (a === 0) continue;
        out.unshift(c);
        if (a === 255) break;
      }
      return out;
    };
    const out: { label: string; ink: string; fill: string }[] = [];
    for (const root of roots) {
      for (const svg of root.querySelectorAll('svg')) {
        // an icon in a control, in a [data-tip] holder, or a badge's ring
        const badge = svg.closest('.bdg');
        const control = badge ?? svg.closest('button, a, [data-tip]');
        if (control === null || !svg.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
        const box = svg.getBoundingClientRect();
        if (box.width <= 1 || box.height <= 1) continue;
        const under = fills(svg);
        const label = badge !== null ? `badge ${badge.getAttribute('data-family')}` : (control.getAttribute('aria-label') ?? (control.textContent?.trim() || control.getAttribute('data-testid') || 'icon'));
        out.push({ label, ink: paint([...under, getComputedStyle(svg).color]).rgb, fill: paint(under).rgb });
      }
    }
    return out;
  });
  return pairs.map((p) => ({ label: p.label, ratio: contrast(p.ink, p.fill) }));
}

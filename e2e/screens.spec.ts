import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { degPerCount } from '../src/sens';
import { BUILTIN_PRESETS, repairPreset, stepConfig, type Preset } from '../src/preset';
import { EYE, RULES_VERSION, Run, anglesTo, angularRadiusDeg, mulberry32, trackingAim, type DrillId, type RunConfig } from '../src/sim';
import { DEFAULT_SETTINGS } from '../src/store';

// Screenshots of the result view for review, not assertions: skipped unless SCREENS names the
// directory to write them to. Each run is scripted in full ahead of time from a local mirror of
// the run (same seed and sens) and sent at once with run-time stamps, then finished by one event
// past the planned end, so a long run takes no longer than a short one.

const DIR = process.env.SCREENS;
test.skip(!DIR, 'set SCREENS to a directory to write result screenshots');
test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });

const SEED = 3;
const K = degPerCount(DEFAULT_SETTINGS.cm360, DEFAULT_SETTINGS.mice[0].dpi);

type Ev = [t: number, kind: 0 | 1, dx: number, dy: number];

function gauss(rand: () => number): number {
  return (rand() + rand() + rand() + rand() - 2) / 0.58;
}

/** Counts that bring the mirror's aim to (yaw, pitch), applied to the mirror at t. */
function moveTo(run: Run, evs: Ev[], t: number, yaw: number, pitch: number): void {
  const dx = Math.round(-(yaw - run.aim.yaw) / K);
  const dy = Math.round(-(pitch - run.aim.pitch) / K);
  run.move(t, dx, dy);
  evs.push([t, 0, dx, dy]);
}

/** A clicking run: a target every so often, hit a little low-left of centre, sometimes overshot first. */
function clickScript(cfg: RunConfig, salt = 0, pause: [at: number, ms: number] | null = null): { evs: Ev[]; score: number } {
  const { drill, durationMs: ms } = cfg;
  const rand = mulberry32(99 + salt);
  const run = new Run(cfg);
  const evs: Ev[] = [];
  const gap = drill === 'gridshot' ? [170, 170] : drill === 'precision' ? [380, 320] : [480, 360];
  const missP = drill === 'precision' ? 0.18 : 0.12;
  let t = 300 + rand() * 200;
  // Slower in the middle of the run, faster near the end.
  let paused = false;
  while (t < ms - 120) {
    if (pause && !paused && t >= pause[0]) {
      // An idle stretch: no input at all.
      paused = true;
      t += pause[1];
      run.advance(t);
      continue;
    }
    const list = run.targets();
    if (list.length === 0) break;
    const tg = list[Math.floor(rand() * list.length)];
    const c = anglesTo(tg.x, tg.y, tg.z);
    const rad = angularRadiusDeg(tg.r, Math.hypot(tg.x - EYE.x, tg.y - EYE.y, tg.z - EYE.z));
    if (rand() < missP) {
      // Overshoot along the flick, then correct.
      const fy = c.yaw - run.aim.yaw;
      const fp = c.pitch - run.aim.pitch;
      const len = Math.hypot(fy, fp) || 1;
      const over = rad * (1.25 + rand() * 1.4);
      moveTo(run, evs, t, c.yaw + (fy / len) * over, c.pitch + (fp / len) * over);
      run.down(t + 8);
      evs.push([t + 8, 1, 0, 0]);
      t += 110 + rand() * 120;
    }
    let ox = gauss(rand) * 0.4 - 0.12;
    let oy = gauss(rand) * 0.36 - 0.18;
    const m = Math.hypot(ox, oy);
    if (m > 0.85) {
      ox *= 0.85 / m;
      oy *= 0.85 / m;
    }
    // x right is yaw decreasing.
    moveTo(run, evs, t, c.yaw - ox * rad, c.pitch + oy * rad);
    run.down(t + 8);
    evs.push([t + 8, 1, 0, 0]);
    const phase = t / ms;
    const slow = phase > 0.4 && phase < 0.6 ? 1.35 : phase > 0.8 ? 0.85 : 1;
    t += (gap[0] + rand() * gap[1]) * slow;
  }
  return { evs, score: run.result().score };
}

/** Tracking: follow the target with a short lag and a slow wandering drift that sometimes slips off. */
function trackScript(cfg: RunConfig): { evs: Ev[]; score: number } {
  const ms = cfg.durationMs;
  const run = new Run(cfg);
  const evs: Ev[] = [];
  for (let t = 4; t < ms - 20; t += 8) {
    const a = trackingAim(cfg.seed, Math.max(0, t - 30), cfg.params);
    const dy = 1.15 * Math.sin(t / 610) + 0.95 * Math.sin(t / 1730 + 1.3) + 0.35 * Math.sin(t / 233);
    const dp = 0.6 * Math.sin(t / 940 + 0.4) + 0.25 * Math.sin(t / 310);
    moveTo(run, evs, t, a.yaw + dy, a.pitch + dp);
  }
  return { evs, score: run.result().score };
}

/** A single-drill run's config as the play page builds it in test mode. */
function cfgOf(drill: DrillId, ms: number): RunConfig {
  return { drill, seed: SEED, durationMs: ms, degPerCount: K };
}

/** A realistic script for any step. */
function scriptFor(cfg: RunConfig, salt = 0, pause: [number, number] | null = null): { evs: Ev[]; score: number } {
  return cfg.drill === 'tracking' ? trackScript(cfg) : clickScript(cfg, salt, pause);
}

/** Puts a previous best into the store, as a saved single-drill run of this length. */
async function seedBest(page: Page, drill: DrillId, ms: number, score: number): Promise<void> {
  await expect.poll(() => page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === 'aimver'))).toBe(true);
  await page.evaluate(
    ({ drill, ms, score, rules }) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('aimver');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('runs', 'readwrite');
          tx.objectStore('runs').put({
            id: 'seeded-best',
            at: '2026-12-01T12:00:00.000Z',
            drill,
            durationMs: ms,
            seed: 1,
            score,
            hits: 0,
            shots: 0,
            accuracy: 0,
            mouseId: 'm',
            mouseName: 'mouse',
            dpi: 800,
            cm360: 30,
            gameId: null,
            raw: true,
            rules,
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { drill, ms, score, rules: RULES_VERSION },
  );
}

/**
 * Starts the run from inside the page and sends the whole script stamped from the start, then one
 * move past the end. The start is taken as the moment the session attaches to the input, a few ms
 * at most after its own clock starts.
 */
async function play(page: Page, evs: Ev[], ms: number): Promise<void> {
  await expect(page.getByText('click to start')).toBeVisible();
  await page.evaluate(
    async ({ evs, ms }) => {
      const input = window.__aimverInput!;
      const setSink = input.setSink.bind(input);
      let t0 = -1;
      input.setSink = (sink) => {
        if (sink && t0 < 0) t0 = performance.now();
        setSink(sink);
      };
      (document.querySelector('[data-testid="overlay"]') as HTMLElement).click();
      while (t0 < 0) await new Promise((r) => setTimeout(r, 0));
      input.emitMove(t0, 0, 0); // the sample dropped after the lock
      for (const [t, kind, dx, dy] of evs) {
        if (kind === 0) input.emitMove(t0 + t, dx, dy);
        else input.emitDown(t0 + t);
      }
      input.emitMove(t0 + ms + 5, 0, 0);
    },
    { evs, ms },
  );
  await expect(page.getByTestId('result')).toBeVisible({ timeout: 10000 });
  await expect(page.getByTestId('result-best')).not.toHaveText('-');
  await page.waitForTimeout(200);
}

async function shoot(page: Page, name: string, mobile = true, small = false): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(DIR!, `${name}-1440.png`), fullPage: true });
  await expectNoScroll(page);
  if (small) {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(DIR!, `${name}-1280.png`), fullPage: true });
    await expectNoScroll(page);
  }
  if (!mobile) return;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(DIR!, `${name}-390.png`), fullPage: true });
  // The whole scrolled view at phone width, by making the viewport as tall as its content.
  const tall = await page.getByTestId('result').evaluate((el) => el.scrollHeight);
  await page.setViewportSize({ width: 390, height: Math.max(844, tall) });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(DIR!, `${name}-390-full.png`), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
}

/** The result view fits the viewport: nothing to scroll. */
async function expectNoScroll(page: Page): Promise<void> {
  const over = await page.getByTestId('result').evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(over).toBeLessThanOrEqual(0);
}

const RUN_MS = 10000;

for (const drill of ['gridshot', 'flicks', 'precision', 'tracking'] as const) {
  test(`${drill} result`, async ({ page }) => {
    const { evs, score } = scriptFor(cfgOf(drill, RUN_MS));
    await page.goto(`/play/${drill}?e2e=1&seed=${SEED}&ms=${RUN_MS}`);
    const previous = drill === 'gridshot' || drill === 'precision' ? Math.round(score * 1.08) : drill === 'tracking' ? Math.min(100, score + 4.6) : score * 1.08;
    await seedBest(page, drill, RUN_MS, previous);
    await play(page, evs, RUN_MS);
    await expect(page.getByTestId('result-diff')).toBeVisible();
    await shoot(page, drill, true, drill === 'gridshot' || drill === 'tracking');
  });
}

test('gridshot new best', async ({ page }) => {
  const { evs, score } = scriptFor(cfgOf('gridshot', RUN_MS));
  await page.goto(`/play/gridshot?e2e=1&seed=${SEED}&ms=${RUN_MS}`);
  await seedBest(page, 'gridshot', RUN_MS, Math.round(score * 0.91));
  await play(page, evs, RUN_MS);
  await expect(page.getByTestId('result-best')).toHaveText(String(score));
  await expect(page.getByTestId('result')).toContainText('new best');
  await shoot(page, 'gridshot-new-best');
});

for (const [drill, s] of [
  ['gridshot', 1],
  ['gridshot', 15],
  ['gridshot', 30],
  ['gridshot', 60],
  ['gridshot', 120],
  ['tracking', 1],
  ['tracking', 120],
  ['flicks', 60],
] as const) {
  test(`${drill} ${s} s`, async ({ page }) => {
    const ms = s * 1000;
    const { evs } = scriptFor(cfgOf(drill, ms));
    await page.goto(`/play/${drill}?e2e=1&seed=${SEED}&ms=${ms}`);
    await play(page, evs, ms);
    await shoot(page, `${drill}-${s}s`, false);
  });
}

// Playlists: every step's script is sent the moment that step's session attaches to the input.

const PL_SEED = 5;
const CD = 300;

/** Plays a whole preset from inside the page: each step's script as its session starts, then waits for the result. */
async function playPreset(page: Page, preset: Preset, custom: (Ev[] | null)[] = []): Promise<void> {
  const scripts = preset.steps.map((_, i) => custom[i] ?? scriptFor(stepConfig(preset, i, PL_SEED, K), i).evs);
  const lens = preset.steps.map((s) => s.durationMs);
  await expect(page.getByText('click to start')).toBeVisible();
  await page.evaluate(
    ({ scripts, lens }) => {
      const input = window.__aimverInput!;
      const setSink = input.setSink.bind(input);
      let step = 0;
      input.setSink = (sink) => {
        setSink(sink);
        if (!sink || step >= scripts.length) return;
        const i = step++;
        const t0 = performance.now();
        if (i === 0) input.emitMove(t0, 0, 0); // the sample dropped after the lock
        for (const [t, kind, dx, dy] of scripts[i]) {
          if (kind === 0) input.emitMove(t0 + t, dx, dy);
          else input.emitDown(t0 + t);
        }
        input.emitMove(t0 + lens[i] + 5, 0, 0);
      };
      (document.querySelector('[data-testid="overlay"]') as HTMLElement).click();
    },
    { scripts, lens },
  );
  await expect(page.getByTestId('result')).toBeVisible({ timeout: 10000 + preset.steps.length * (CD + 1500) });
  await expect(page.getByTestId('result-best')).not.toHaveText('-');
  await page.waitForTimeout(200);
}

test('playlist result: warmup', async ({ page }) => {
  const warmup = BUILTIN_PRESETS.find((p) => p.id === 'builtin-warmup')!;
  await page.goto(`/play/custom/builtin-warmup?e2e=1&seed=${PL_SEED}&cd=${CD}`);
  await playPreset(page, warmup);
  await page.screenshot({ path: path.join(DIR!, 'playlist-warmup-1440.png'), fullPage: true });
  await expectNoScroll(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(DIR!, 'playlist-warmup-1280.png'), fullPage: true });
  await expectNoScroll(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId('result-row').nth(1).click();
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(DIR!, 'playlist-warmup-row2-1440.png'), fullPage: true });
  await page.getByTestId('result-row').nth(2).click();
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(DIR!, 'playlist-warmup-row3-1440.png'), fullPage: true });
  await page.getByTestId('result-row').nth(0).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(DIR!, 'playlist-warmup-390.png'), fullPage: true });
  const tall = await page.getByTestId('result').evaluate((el) => el.scrollHeight);
  await page.setViewportSize({ width: 390, height: Math.max(844, tall) });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(DIR!, 'playlist-warmup-390-full.png'), fullPage: true });
});

test('playlist result: twelve steps', async ({ page }) => {
  const drills: DrillId[] = ['gridshot', 'flicks', 'precision', 'tracking'];
  const entry = {
    id: 'twelve',
    name: 'long haul',
    steps: Array.from({ length: 12 }, (_, i) => ({ drill: drills[i % 4], durationMs: 10000 + (i % 3) * 5000 })),
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  const preset = repairPreset(entry, 'twelve', entry.createdAt)!;
  await page.addInitScript((list) => localStorage.setItem('aimver.presets.v1', JSON.stringify(list)), [entry]);
  await page.goto(`/play/custom/twelve?e2e=1&seed=${PL_SEED}&cd=${CD}`);
  await playPreset(page, preset);
  await page.screenshot({ path: path.join(DIR!, 'playlist-twelve-1440.png'), fullPage: true });
  const tall = await page.getByTestId('result').evaluate((el) => el.scrollHeight);
  if (tall > 900) {
    await page.setViewportSize({ width: 1440, height: tall });
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(DIR!, 'playlist-twelve-1440-full.png'), fullPage: true });
  }
});

test('playlist result: edge cases', async ({ page }) => {
  const mods = (m: Partial<{ lifetimeMs: number; suddenDeath: boolean }>) => ({ lifetimeMs: null, shrinkTo: null, moveDegPerSec: null, suddenDeath: false, ...m });
  const entry = {
    id: 'edges',
    name: 'edges',
    steps: [
      // dies on a miss at once
      { drill: 'gridshot', durationMs: 10000, modifiers: mods({ suddenDeath: true }) },
      // a 6 s idle stretch: one long flick
      { drill: 'flicks', durationMs: 20000 },
      // the same with 1 s lifetimes: the expiries are not counted in the next flick
      { drill: 'flicks', durationMs: 20000, modifiers: mods({ lifetimeMs: 1000 }) },
      // only the opening hit
      { drill: 'flicks', durationMs: 10000 },
    ],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  const preset = repairPreset(entry, 'edges', entry.createdAt)!;
  const cfg = (i: number) => stepConfig(preset, i, PL_SEED, K);
  const custom: (Ev[] | null)[] = [
    [[0, 0, 400, 300], [0, 1, 0, 0]],
    scriptFor(cfg(1), 1, [8000, 6000]).evs,
    scriptFor(cfg(2), 2, [8000, 4000]).evs,
    [[300, 1, 0, 0]],
  ];
  await page.addInitScript((list) => localStorage.setItem('aimver.presets.v1', JSON.stringify(list)), [entry]);
  await page.goto(`/play/custom/edges?e2e=1&seed=${PL_SEED}&cd=${CD}`);
  await playPreset(page, preset, custom);
  const rows = page.getByTestId('result-row');
  for (let i = 0; i < 4; i++) {
    await rows.nth(i).click();
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(DIR!, `playlist-edges-${i + 1}-1440.png`), fullPage: true });
  }
});

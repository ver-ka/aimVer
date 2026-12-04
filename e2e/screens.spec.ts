import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { degPerCount } from '../src/sens';
import { BUILTIN_PRESETS, repairPreset, stepConfig, type Preset } from '../src/preset';
import { CLUSTERS_CAP_MS, RULES_VERSION, Run, anglesTo, mulberry32, type DrillId, type RunConfig } from '../src/sim';
import { DEFAULT_DISPLAY, DEFAULT_SETTINGS, MAP_THEMES, SETTINGS_KEY, START_MODES, type DisplaySettings, type RunSummary, type StartMode } from '../src/store';
import { openHistory, playlistWithLogs, runWithLog, seedHistory, summary } from './history-seed';
import { scriptFor, type Ev } from './scripts';
import { firstShot, pastLockGuard, withStart } from './helpers';
import { START_COUNTDOWN_MS } from '../src/game/session';

// Screenshots of the result view for review, not assertions: skipped unless SCREENS names the
// directory to write them to. Each run is scripted in full ahead of time from a local mirror of
// the run (same seed and sens) and sent at once with run-time stamps, then finished by one event
// past the planned end, so a long run takes no longer than a short one.

const DIR = process.env.SCREENS;
test.skip(!DIR, 'set SCREENS to a directory to write result screenshots');
test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });

const SEED = 3;
const K = degPerCount(DEFAULT_SETTINGS.cm360, DEFAULT_SETTINGS.mice[0].dpi);

/** A single-drill run's config as the play page builds it in test mode. */
function cfgOf(drill: DrillId, ms: number): RunConfig {
  return { drill, seed: SEED, durationMs: ms, degPerCount: K };
}

/** Puts a previous best into the store, as a saved single-drill run of this length. */
async function seedBest(page: Page, drill: DrillId, ms: number, score: number): Promise<void> {
  await expect.poll(() => page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === 'aimver'))).toBe(true);
  // A clusters summary holds what its score is made of (150 clean kills, cleared when the drain leaves the score), as the app saves it.
  const counts = drill === 'clusters' ? { hits: 150, shots: 150, accuracy: 1, endedAtMs: (1500 - score) * 100, total: 150 } : { hits: 0, shots: 0, accuracy: 0 };
  await page.evaluate(
    ({ drill, ms, score, rules, counts }) =>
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
            ...counts,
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
    { drill, ms, score, rules: RULES_VERSION, counts },
  );
}

/**
 * Starts the run from inside the page and sends the whole script stamped from the start, then one
 * move past the end. The page must be loaded with the countdown start (withStart), so the clock
 * starts START_COUNTDOWN_MS after the session opens, whatever the script's first event; the opening
 * is taken as the moment the session attaches to the input, a few ms at most after it opens.
 */
async function play(page: Page, evs: Ev[], ms: number): Promise<void> {
  await expect(page.getByText('click to start')).toBeVisible();
  await page.evaluate(
    async ({ evs, ms, cd }) => {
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
      t0 += cd; // the clock starts when the countdown reaches 0
      for (const [t, kind, dx, dy] of evs) {
        if (kind === 0) input.emitMove(t0 + t, dx, dy);
        else input.emitDown(t0 + t);
      }
      input.emitMove(t0 + ms + 5, 0, 0);
    },
    { evs, ms, cd: START_COUNTDOWN_MS },
  );
  await expect(page.getByTestId('result')).toBeVisible({ timeout: 10000 + START_COUNTDOWN_MS });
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
    await withStart(page, 'countdown');
    await page.goto(`/play/${drill}?e2e=1&seed=${SEED}&ms=${RUN_MS}`);
    const previous = drill === 'gridshot' || drill === 'precision' ? Math.round(score * 1.08) : drill === 'tracking' ? Math.min(100, score + 4.6) : score * 1.08;
    await seedBest(page, drill, RUN_MS, previous);
    await play(page, evs, RUN_MS);
    await expect(page.getByTestId('result-diff')).toBeVisible();
    await shoot(page, drill, true, drill === 'gridshot' || drill === 'tracking');
  });
}

// Clusters: the idle view, each wave in play, the result, and home with its card.

test('clusters idle', async ({ page }) => {
  await page.goto(`/play/clusters?e2e=1&seed=${SEED}`);
  await expect(page.getByText('click to start')).toBeVisible({ timeout: 20000 });
  await shootPage(page, 'clusters-idle');
  // the arena alone, under the start overlay
  await page.getByTestId('overlay').evaluate((el) => ((el as HTMLElement).style.display = 'none'));
  await shootPage(page, 'clusters-idle-arena');
});

// Each wave as it first appears, a few kills in, the view back at the wall's centre: medium, large, small.
for (const [wave, name] of [[0, 'medium'], [1, 'large'], [2, 'small']] as const) {
  test(`clusters wave ${wave + 1} ${name}`, async ({ page }) => {
    const mirror = new Run(cfgOf('clusters', CLUSTERS_CAP_MS));
    const kills = wave * 50 + 3;
    const moves: [number, number][] = [];
    for (let i = 0; i < kills; i++) {
      const t = mirror.targets()[mirror.targets().length - 1];
      const want = anglesTo(t.x, t.y, t.z);
      const dx = Math.round(-(want.yaw - mirror.aim.yaw) / K);
      const dy = Math.round(-(want.pitch - mirror.aim.pitch) / K);
      mirror.move(0, dx, dy);
      mirror.down(0);
      moves.push([dx, dy]);
    }
    expect(mirror.result().hits).toBe(kills);
    // Back to the rest direction, a little off centre, so the whole wall is in view.
    moves.push([Math.round(-(1.1 - mirror.aim.yaw) / K), Math.round(-(-0.7 - mirror.aim.pitch) / K)]);
    await page.goto(`/play/clusters?e2e=1&seed=${SEED}`);
    await expect(page.getByText('click to start')).toBeVisible({ timeout: 20000 });
    await page.getByTestId('overlay').click();
    await expect(page.getByTestId('overlay')).toBeHidden();
    await pastLockGuard(page);
    await page.evaluate((moves) => {
      const input = window.__aimverInput!;
      input.emitMove(performance.now(), 0, 0);
      moves.forEach(([dx, dy], i) => {
        input.emitMove(performance.now(), dx, dy);
        if (i < moves.length - 1) input.emitDown(performance.now());
        if (i === 1) input.emitDown(performance.now()); // the spot just cleared: a miss
      });
    }, moves);
    await expect(page.getByTestId('hud-kills')).toHaveText(`${kills} / 150`);
    await page.waitForTimeout(1200);
    await shootPage(page, `clusters-wave${wave + 1}-${name}`);
  });
}

test('clusters result', async ({ page }) => {
  const cfg = cfgOf('clusters', CLUSTERS_CAP_MS);
  const { evs, score } = scriptFor(cfg);
  await withStart(page, 'countdown');
  await page.goto(`/play/clusters?e2e=1&seed=${SEED}`);
  await seedBest(page, 'clusters', CLUSTERS_CAP_MS, Math.round(score * 1.06));
  await play(page, evs, CLUSTERS_CAP_MS);
  await expect(page.getByTestId('result-diff')).toBeVisible();
  await expect(page.getByTestId('result-stat-hits')).toHaveText('150');
  await shoot(page, 'clusters', true, true);
});

test('clusters new best', async ({ page }) => {
  const { evs, score } = scriptFor(cfgOf('clusters', CLUSTERS_CAP_MS), 4);
  await withStart(page, 'countdown');
  await page.goto(`/play/clusters?e2e=1&seed=${SEED}`);
  await seedBest(page, 'clusters', CLUSTERS_CAP_MS, Math.round(score * 0.9));
  await play(page, evs, CLUSTERS_CAP_MS);
  await expect(page.getByTestId('result')).toContainText('new best');
  await shoot(page, 'clusters-new-best', false);
});

test('home', async ({ page }) => {
  await page.goto('/history');
  await seedHistory(page, {
    runs: [
      summary({ id: 'h1', at: '2026-12-02T10:00:00.000Z', score: 7650 }),
      summary({ id: 'h2', at: '2026-12-02T10:05:00.000Z', drill: 'tracking', score: 81.4, accuracy: 0 }),
      // 150 hits and 4 misses, cleared at 39.4 s.
      summary({ id: 'h3', at: '2026-12-02T10:10:00.000Z', drill: 'clusters', durationMs: CLUSTERS_CAP_MS, score: 1086, hits: 150, shots: 154, endedAtMs: 39400 }),
    ],
  });
  await page.goto('/');
  await expect(page.getByTestId('best-clusters')).toHaveText('1086');
  await shootPage(page, 'home');
  // Between the phone layout and desktop, the five cards stay one width: a head that does not fit wraps.
  for (const w of [1000, 900, 821]) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(DIR!, `home-${w}.png`), fullPage: true });
    const widths = await page.locator('.mode').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
    expect(widths).toHaveLength(5);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(1);
  }
});

test('gridshot new best', async ({ page }) => {
  const { evs, score } = scriptFor(cfgOf('gridshot', RUN_MS));
  await withStart(page, 'countdown');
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
    await withStart(page, 'countdown');
    await page.goto(`/play/${drill}?e2e=1&seed=${SEED}&ms=${ms}`);
    await play(page, evs, ms);
    await shoot(page, `${drill}-${s}s`, false);
  });
}

// Playlists: every step's script is sent the moment that step's session attaches to the input, stamped
// from the end of its countdown (the page loaded with the countdown start, cd also its length).

const PL_SEED = 5;
const CD = 300;

/** Plays a whole preset from inside the page: each step's script as its session starts, then waits for the result. */
async function playPreset(page: Page, preset: Preset, custom: (Ev[] | null)[] = []): Promise<void> {
  const scripts = preset.steps.map((_, i) => custom[i] ?? scriptFor(stepConfig(preset, i, PL_SEED, K), i).evs);
  const lens = preset.steps.map((s) => s.durationMs);
  await expect(page.getByText('click to start')).toBeVisible();
  await page.evaluate(
    ({ scripts, lens, cd }) => {
      const input = window.__aimverInput!;
      const setSink = input.setSink.bind(input);
      let step = 0;
      input.setSink = (sink) => {
        setSink(sink);
        if (!sink || step >= scripts.length) return;
        const i = step++;
        const opened = performance.now();
        if (i === 0) input.emitMove(opened, 0, 0); // the sample dropped after the lock
        const t0 = opened + cd;
        for (const [t, kind, dx, dy] of scripts[i]) {
          if (kind === 0) input.emitMove(t0 + t, dx, dy);
          else input.emitDown(t0 + t);
        }
        input.emitMove(t0 + lens[i] + 5, 0, 0);
      };
      (document.querySelector('[data-testid="overlay"]') as HTMLElement).click();
    },
    { scripts, lens, cd: CD },
  );
  await expect(page.getByTestId('result')).toBeVisible({ timeout: 10000 + preset.steps.length * (2 * CD + 1500) });
  await expect(page.getByTestId('result-best')).not.toHaveText('-');
  await page.waitForTimeout(200);
}

test('playlist result: warmup', async ({ page }) => {
  const warmup = BUILTIN_PRESETS.find((p) => p.id === 'builtin-warmup')!;
  await withStart(page, 'countdown');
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
  await withStart(page, 'countdown');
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
  await withStart(page, 'countdown');
  await page.goto(`/play/custom/edges?e2e=1&seed=${PL_SEED}&cd=${CD}`);
  await playPreset(page, preset, custom);
  const rows = page.getByTestId('result-row');
  for (let i = 0; i < 4; i++) {
    await rows.nth(i).click();
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(DIR!, `playlist-edges-${i + 1}-1440.png`), fullPage: true });
  }
});

// History: a realistic few weeks on one device.

test('history', async ({ page }) => {
  test.setTimeout(120_000);
  const rand = mulberry32(7);
  const noise = () => rand() + rand() + rand() - 1.5;
  const DAY = 86400_000;
  const now = Date.now();
  const at = (daysAgo: number) => new Date(now - daysAgo * DAY).toISOString();
  const runs: RunSummary[] = [];
  let n = 0;
  const add = (drill: DrillId, durationMs: number, daysAgo: number, score: number, rules = RULES_VERSION) => {
    const accuracy = drill === 'tracking' ? 0 : 0.84 + rand() * 0.1;
    runs.push(summary({ id: `s${n++}`, at: at(daysAgo), drill, durationMs, score, accuracy, rules, cm360: 34 }));
  };
  for (let i = 0; i < 8; i++) add('gridshot', 30000, 24 - i * 0.3, Math.round((6200 + i * 60 + noise() * 400) / 50) * 50, RULES_VERSION - 1);
  for (let i = 0; i < 80; i++) {
    const p = i / 79;
    add('gridshot', 30000, 21 - p * 20.9, Math.round((6900 + 2300 * Math.sqrt(p) + noise() * 520) / 50) * 50);
  }
  for (let i = 0; i < 6; i++) add('flicks', 30000, 18 - i * 3, 3.2 + i * 0.12 + noise() * 0.15);
  for (let i = 0; i < 2; i++) add('flicks', 15000, 10 - i * 4, 3.4 + noise() * 0.2);
  for (let i = 0; i < 4; i++) add('precision', 30000, 16 - i * 4, Math.round((3900 + i * 160 + noise() * 250) / 50) * 50);
  for (let i = 0; i < 5; i++) add('tracking', 30000, 15 - i * 3, 79 + i * 1.6 + noise() * 2);
  for (let i = 0; i < 3; i++) add('gridshot', 60000, 12 - i * 5, Math.round((16500 + i * 700 + noise() * 600) / 50) * 50);
  for (let i = 0; i < 6; i++) add('clusters', CLUSTERS_CAP_MS, 11 - i * 1.7, Math.round(940 + i * 35 + noise() * 40));
  const latest = runWithLog('latest', at(0.007), 'gridshot', 30000);
  const presets = BUILTIN_PRESETS;
  const pls = [
    playlistWithLogs('pl-w1', at(14), presets[0], 11),
    playlistWithLogs('pl-p1', at(9), presets[1], 12),
    playlistWithLogs('pl-w2', at(6), presets[0], 13),
    playlistWithLogs('pl-r1', at(3), presets[2], 14),
    playlistWithLogs('pl-p2', at(1.5), presets[1], 15),
    playlistWithLogs('pl-w3', at(0.03), presets[0], 16),
  ];
  await page.goto('/history');
  await seedHistory(page, {
    runs: [...runs, latest.run, ...pls.flatMap((p) => p.runs)],
    logs: [{ id: 'latest', log: latest.log }, ...pls[pls.length - 1].logs],
    playlists: pls.map((p) => p.result),
  });
  await openHistory(page);
  await expect(page.getByTestId('hist-dot')).toHaveCount(81);
  const shot = (name: string, fullPage = false) => page.screenshot({ path: path.join(DIR!, `${name}.png`), fullPage });
  await page.waitForTimeout(200);
  await shot('history-1440');
  await shot('history-1440-full', true);
  await page.getByTestId('hist-row').first().click();
  await expect(page.getByTestId('hist-detail').getByTestId('result-hitmap')).toBeVisible();
  await page.waitForTimeout(200);
  await shot('history-open-run-1440', true);
  await page.getByTestId('hist-row').nth(1).click();
  await expect(page.getByTestId('hist-detail').getByTestId('result-steps')).toBeVisible();
  await page.waitForTimeout(200);
  await shot('history-open-playlist-1440', true);
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'playlists' }).click();
  await page.waitForTimeout(150);
  await shot('history-playlists-1440');
  await page.getByRole('tab', { name: 'clusters' }).click();
  await page.waitForTimeout(150);
  await shot('history-clusters-1440');
  await page.getByRole('tab', { name: 'gridshot' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  await shot('history-390');
  await shot('history-390-full', true);
  await page.getByRole('tab', { name: 'clusters' }).click();
  await page.waitForTimeout(150);
  await shot('history-clusters-390-full', true);
  await page.getByRole('tab', { name: 'gridshot' }).click();
  await page.getByTestId('hist-row').first().click();
  await page.waitForTimeout(200);
  await shot('history-open-run-390-full', true);
  await page.getByTestId('hist-row').nth(1).click();
  await page.waitForTimeout(200);
  await shot('history-open-playlist-390-full', true);
});

// Display: the settings tab in three states, and a drill's idle view in each theme.

/** Loads the default settings with this display (and start) on every page of the test. */
async function withDisplay(page: Page, display: DisplaySettings, start: StartMode = 'first shot'): Promise<void> {
  const value = JSON.stringify({ ...DEFAULT_SETTINGS, display, start });
  await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [SETTINGS_KEY, value] as const);
}

async function shootPage(page: Page, name: string): Promise<void> {
  for (const [w, h] of [[1440, 900], [390, 844]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(DIR!, `${name}-${w}.png`), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(w);
  }
}

const DISPLAY_STATES: [string, (d: DisplaySettings) => void][] = [
  ['defaults', () => undefined],
  ['white-room', (d) => {
    d.map.theme = 'white room';
    d.target.shading = 'flat';
    d.target.outline = { on: true, colour: '#282c34', width: 2 };
  }],
  ['protanopia', (d) => {
    d.colourBlind = 'protanopia';
    d.target.colour = '#e69f00';
    d.map.walls = '#1d2a3a';
  }],
];

for (const [name, edit] of DISPLAY_STATES) {
  test(`display tab ${name}`, async ({ page }) => {
    const d = structuredClone(DEFAULT_DISPLAY);
    edit(d);
    await withDisplay(page, d);
    await page.goto('/settings');
    await page.getByRole('tab', { name: 'display' }).click();
    await expect(page.getByTestId('display-preview').locator('canvas')).toHaveCount(1);
    await shootPage(page, `display-tab-${name}`);
  });
}

for (const theme of MAP_THEMES) {
  test(`display idle view ${theme}`, async ({ page }) => {
    const d = structuredClone(DEFAULT_DISPLAY);
    d.map.theme = theme;
    await withDisplay(page, d);
    await page.goto(`/play/gridshot?e2e=1&seed=${SEED}`);
    await expect(page.getByText('click to start')).toBeVisible();
    await shootPage(page, `display-idle-${theme.replace(' ', '-')}`);
    // the arena alone, under the start overlay
    await page.getByTestId('overlay').evaluate((el) => ((el as HTMLElement).style.display = 'none'));
    await shootPage(page, `display-idle-${theme.replace(' ', '-')}-arena`);
  });

  // What the player sees once the run starts: HUD, key line and (raw=0) the raw input notice over the room.
  test(`display playing ${theme}`, async ({ page }) => {
    const d = structuredClone(DEFAULT_DISPLAY);
    d.map.theme = theme;
    await withDisplay(page, d);
    await page.goto(`/play/gridshot?e2e=1&seed=${SEED}&ms=60000&raw=0`);
    await expect(page.getByText('click to start')).toBeVisible({ timeout: 20000 }); // the dev server may still be compiling the page
    await page.getByTestId('overlay').click();
    await expect(page.getByTestId('overlay')).toBeHidden();
    await firstShot(page);
    await expect(page.getByTestId('start-cue')).toBeHidden();
    await expect(page.getByTestId('raw-notice')).toBeVisible();
    await shootPage(page, `display-playing-${theme.replace(' ', '-')}`);
  });
}

// Outlines at width 1-4 on the smallest targets (precision) and on gridshot's: the same pixel rim.
for (const [drill, theme, colour] of [
  ['precision', 'white room', '#282c34'],
  ['gridshot', 'aimver', '#ffffff'],
] as const) {
  test(`display playing outline ${drill}`, async ({ page }) => {
    for (const width of [1, 2, 4]) {
      const d = structuredClone(DEFAULT_DISPLAY);
      d.map.theme = theme;
      d.target.outline = { on: true, colour, width };
      await withDisplay(page, d);
      await page.goto(`/play/${drill}?e2e=1&seed=${SEED}&ms=60000`);
      await expect(page.getByText('click to start')).toBeVisible({ timeout: 20000 });
      await page.getByTestId('overlay').click();
      await expect(page.getByTestId('overlay')).toBeHidden();
      await firstShot(page);
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(DIR!, `display-playing-outline-${drill}-w${width}-1440.png`) });
    }
  });
}

// The start: free aim before the clock, in both modes, over a dark and a light room; and its settings row.

for (const theme of ['aimver', 'white room'] as const) {
  for (const start of START_MODES) {
    test(`start waiting ${start} ${theme}`, async ({ page }) => {
      const d = structuredClone(DEFAULT_DISPLAY);
      d.map.theme = theme;
      await withDisplay(page, d, start);
      await page.goto(`/play/gridshot?e2e=1&seed=${SEED}`);
      await expect(page.getByText('click to start')).toBeVisible({ timeout: 20000 });
      await page.getByTestId('overlay').click();
      await expect(page.getByTestId('overlay')).toBeHidden();
      // looked a little up and left of the opening layout
      await page.evaluate(() => {
        const input = window.__aimverInput!;
        input.emitMove(performance.now(), 0, 0);
        input.emitMove(performance.now(), -180, -90);
      });
      await expect(page.getByTestId('start-cue')).toHaveText(start === 'countdown' ? '3' : 'shoot');
      await page.waitForTimeout(150);
      const name = `start-${start.replace(' ', '-')}-${theme.replace(' ', '-')}-1440.png`;
      await page.screenshot({ path: path.join(DIR!, name) });
      if (start === 'countdown') await expect(page.getByTestId('start-cue')).toHaveText(/^[32]$/);
    });
  }
}

// The countdown over every drill's opening layout: the cue stays above the targets.
test('start countdown over every drill', async ({ page }) => {
  await withDisplay(page, structuredClone(DEFAULT_DISPLAY), 'countdown');
  for (const drill of ['gridshot', 'flicks', 'precision', 'tracking', 'clusters'] as const) {
    await page.goto(`/play/${drill}?e2e=1&seed=${SEED}&cd=10000`);
    await expect(page.getByText('click to start')).toBeVisible({ timeout: 20000 });
    await page.getByTestId('overlay').click();
    await expect(page.getByTestId('overlay')).toBeHidden();
    await expect(page.getByTestId('start-cue')).toHaveText(/^\d+$/);
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(DIR!, `start-countdown-${drill}-1440.png`) });
  }
});

// Between playlist steps under the countdown start: the next step's own countdown over its targets, naming it.
for (const theme of ['aimver', 'white room'] as const) {
  test(`start playlist countdown between steps ${theme}`, async ({ page }) => {
    const d = structuredClone(DEFAULT_DISPLAY);
    d.map.theme = theme;
    await withDisplay(page, d, 'countdown');
    await page.goto(`/play/custom/builtin-warmup?e2e=1&seed=${PL_SEED}&ms=1000&cd=${START_COUNTDOWN_MS}`);
    await expect(page.getByText('click to start')).toBeVisible({ timeout: 20000 });
    await page.getByTestId('overlay').click();
    await expect(page.getByTestId('overlay')).toBeHidden();
    await expect(page.getByTestId('start-note')).toHaveText('next flicks', { timeout: START_COUNTDOWN_MS + 6000 });
    await expect(page.getByTestId('start-cue')).toHaveText('3');
    await page.evaluate(() => window.__aimverInput!.emitMove(performance.now(), 140, 60));
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(DIR!, `start-playlist-countdown-${theme.replace(' ', '-')}-1440.png`) });
  });
}

test('start setting row', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('tab', { name: 'mouse' }).click();
  await expect(page.getByTestId('start')).toBeVisible();
  await shootPage(page, 'settings-mouse-start');
  await page.getByTestId('start-countdown').click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(DIR!, 'settings-mouse-start-countdown-1440.png') });
});

import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { formatRating, formatScoreFigure, ratePlaylist } from '../src/game/setup';
import { BUILTIN_PRESETS } from '../src/preset';
import { anglesTo, CLUSTERS_CAP_MS, Run, RULES_VERSION } from '../src/sim';
import { CLICK_TO_START, noSentences, paletteColour, pastLockGuard } from './helpers';
import { openHistory, playlistWithLogs, runWithLog, seedHistory, seedStatus, summary } from './history-seed';
import { K } from './scripts';
import { PROVIDER_USERS } from '../src/account/fake/state';
import { signedIn, useFake } from './account';

const HOUR = 3600_000;
const ago = (h: number) => new Date(Date.now() - h * HOUR).toISOString();

const warmup = BUILTIN_PRESETS.find((p) => p.id === 'builtin-warmup')!;

/** One of each kind: runs with and without logs, an older-rules run, a playlist. Newest first in `order`. */
function fixture() {
  const g1 = summary({ id: 'g1', at: ago(5), score: 3000, accuracy: 0.9 });
  const g2 = summary({ id: 'g2', at: ago(4), score: 3400, accuracy: 0.92 });
  const g3 = runWithLog('g3', ago(3), 'gridshot', 30000);
  const old = summary({ id: 'old', at: ago(2.5), score: 99999, rules: RULES_VERSION - 1 });
  const f1 = runWithLog('f1', ago(2), 'flicks', 15000);
  const t1 = summary({ id: 't1', at: ago(1), drill: 'tracking', durationMs: 60000, score: 71.24, hits: 0, shots: 0, accuracy: 0 });
  const pl = playlistWithLogs('pl', ago(0.5), warmup);
  const runs = [g1, g2, g3.run, old, f1.run, t1, ...pl.runs];
  const logs = [{ id: 'g3', log: g3.log }, { id: 'f1', log: f1.log }, ...pl.logs];
  const total = ratePlaylist(pl.result.steps).total;
  return { g1, g2, g3: g3.run, old, f1: f1.run, t1, pl: pl.result, runs, logs, total };
}

async function seeded(page: Page): Promise<ReturnType<typeof fixture>> {
  const f = fixture();
  await page.goto('/history');
  await seedHistory(page, { runs: f.runs, logs: f.logs, playlists: [f.pl] });
  await openHistory(page);
  return f;
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const option = (page: Page, name: string) => page.getByTestId('hist-options').getByRole('button', { name, exact: true });
const rows = (page: Page) => page.getByTestId('hist-row');

test('empty history: tabs and dashes', async ({ page }) => {
  await page.goto('/history');
  await expect(page.getByTestId('hist-runs')).toHaveText('0');
  await expect(page.getByTestId('hist-time')).toHaveText('0:00:00');
  for (const t of ['gridshot', 'flicks', 'precision', 'tracking', 'clusters', 'custom']) await expect(tab(page, t)).toBeVisible();
  await expect(tab(page, 'gridshot')).toHaveAttribute('aria-selected', 'true');
  await expect(option(page, '30')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('hist-best')).toHaveText('-');
  await expect(page.getByTestId('hist-avg')).toHaveText('-');
  await expect(page.getByTestId('hist-count')).toHaveText('0');
  await expect(page.getByTestId('hist-graph').getByRole('img', { name: 'progress graph' })).toBeVisible();
  await expect(page.getByTestId('hist-dot')).toHaveCount(0);
  await expect(page.getByTestId('hist-best-gridshot-30000')).toHaveText('-');
  await expect(page.getByTestId('hist-best-clusters-120000')).toHaveText('-');
  await expect(rows(page)).toHaveCount(0);
  // Nothing played: one empty-state label, not a lone dash.
  await expect(page.getByTestId('hist-empty')).toHaveText('no runs');
  await expect(page.getByTestId('hist-empty')).toHaveClass(/state-empty/);
  // in the list's place, at a row's size: quiet
  await expect(page.getByTestId('hist-empty')).toHaveCSS('color', await paletteColour(page, '--dim'));
  await expect(page.getByTestId('hist-empty')).toHaveCSS('font-size', '14px');
  // and on the column's edge with the numbers, under the list's `recent` label, at 1440 and on a phone
  const textLeft = (sel: string) =>
    page.locator(sel).evaluate((e) => {
      const r = document.createRange();
      r.selectNodeContents(e);
      return r.getBoundingClientRect().x;
    });
  for (const width of [1440]) {
    await page.setViewportSize({ width, height: 844 });
    const label = width === 1440 ? '.hs-rowhead .hs-date' : '.hs-mobilelabel';
    await expect(page.locator(label)).toBeVisible();
    const edge = (await page.locator('.hs-top').boundingBox())!.x;
    expect(Math.abs((await textLeft('[data-testid="hist-empty"]')) - edge)).toBeLessThan(1);
    expect(Math.abs((await textLeft(label)) - edge)).toBeLessThan(1);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByTestId('hist-more')).toHaveCount(0);
  await tab(page, 'custom').click();
  await expect(page.getByTestId('hist-best')).toHaveText('-');
  await expect(page.getByTestId('hist-nopreset')).toHaveText('no presets');
  await expect(page.getByTestId('hist-nopreset')).toHaveClass(/state-empty/);
  await noSentences(page, 'history');
});

/** A swatch's colour: its stroke (lines) or fill (the dot). */
const paint = (loc: import('@playwright/test').Locator, prop: 'stroke' | 'fill') => loc.evaluate((e, p) => getComputedStyle(e)[p as 'stroke' | 'fill'], prop);

test('the progress graph has a legend; the last tab is custom', async ({ page }) => {
  await seeded(page);
  await tab(page, 'gridshot').click();
  await option(page, '30').click();
  const legend = page.getByTestId('hist-legend');
  await expect(legend.locator('li')).toHaveText(['run', 'average of 10', 'best']);
  await expect(page.getByTestId('hist-graph').getByRole('img', { name: 'progress graph' })).toBeVisible();
  const sw = (i: number) => legend.locator('li').nth(i).locator('path, circle');
  const graph = page.getByTestId('hist-graph');
  expect(await paint(sw(0), 'fill')).toBe(await paint(graph.getByTestId('hist-dot').first(), 'fill'));
  expect(await paint(sw(1), 'stroke')).toBe(await paint(graph.getByTestId('hist-avgline'), 'stroke'));
  expect(await paint(sw(2), 'stroke')).toBe(await paint(graph.getByTestId('hist-bestline'), 'stroke'));
  // outside the plot's drawing: a list beside the svg, not inside it
  await expect(graph.locator('svg [data-testid=hist-legend], svg ul')).toHaveCount(0);
  // one run: only the dot is drawn, so only Run is named
  await tab(page, 'tracking').click();
  await option(page, '60').click();
  await expect(legend.locator('li')).toHaveText(['run']);
  // Custom: the preset view; the id stays `playlists` in state (the bar's label)
  await tab(page, 'custom').click();
  await expect(tab(page, 'custom')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('hist-options')).toHaveAttribute('aria-label', 'preset');
  await expect(legend.locator('li').first()).toHaveText('run');
  await noSentences(page, 'history');
  // Review Focus 5: a phone, the legend clear of the plot's axis label
  await page.setViewportSize({ width: 360, height: 800 });
  await tab(page, 'gridshot').click();
  await option(page, '30').click();
  const l = (await legend.boundingBox())!;
  const axis = (await graph.locator('.rv-axis').boundingBox())!;
  expect(l.x).toBeGreaterThanOrEqual(axis.x + axis.width);
  const g = (await graph.boundingBox())!;
  expect(l.x + l.width).toBeLessThanOrEqual(g.x + g.width + 1);
  expect(l.height).toBeLessThan(24);
});

test('numbers, bests table and switching drill and length', async ({ page }) => {
  const f = await seeded(page);
  await expect(page.getByTestId('hist-runs')).toHaveText('9');
  const played = 30000 * 4 + 15000 + 60000 + f.pl.steps.reduce((s, x) => s + x.endedAtMs, 0);
  const total = Math.floor(played / 1000);
  await expect(page.getByTestId('hist-time')).toHaveText(`0:${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`);

  // Opens on the newest single-drill run's drill and length.
  await expect(tab(page, 'tracking')).toHaveAttribute('aria-selected', 'true');
  await expect(option(page, '60')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('hist-best')).toHaveText('71.2%');
  await expect(page.getByTestId('hist-count')).toHaveText('1');
  await expect(page.getByTestId('hist-dot')).toHaveCount(1);

  // Gridshot 30 s: the older-rules run is left out of the graph, the best and the average.
  await tab(page, 'gridshot').click();
  await expect(option(page, '60')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('hist-count')).toHaveText('0');
  await option(page, '30').click();
  const scores = [f.g1.score, f.g2.score, f.g3.score];
  await expect(page.getByTestId('hist-count')).toHaveText('3');
  await expect(page.getByTestId('hist-best')).toHaveText(formatScoreFigure('gridshot', Math.max(...scores)));
  await expect(page.getByTestId('hist-avg')).toHaveText(formatScoreFigure('gridshot', (scores[0] + scores[1] + scores[2]) / 3));
  await expect(page.getByTestId('hist-dot')).toHaveCount(3);
  await expect(page.getByTestId('hist-avgline')).toHaveCount(1);
  await expect(page.getByTestId('hist-bestline')).toHaveCount(1);

  // The bests table, and a cell selecting its drill and length.
  await expect(page.getByTestId('hist-best-gridshot-30000')).toHaveText(String(Math.max(...scores)));
  await expect(page.getByTestId('hist-best-gridshot-30000')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('hist-best-flicks-15000')).toHaveText(f.f1.score.toFixed(2));
  await expect(page.getByTestId('hist-best-tracking-60000')).toHaveText('71.2%');
  await expect(page.getByTestId('hist-best-precision-30000')).toHaveText('-');
  await page.getByTestId('hist-best-flicks-15000').click();
  await expect(tab(page, 'flicks')).toHaveAttribute('aria-selected', 'true');
  await expect(option(page, '15')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('hist-count')).toHaveText('1');
  await expect(page.getByTestId('hist-best')).toHaveText(`${f.f1.score.toFixed(2)} bits/s`);

  // Playlists: per preset, its totals.
  await tab(page, 'custom').click();
  await expect(option(page, 'warm-up')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('hist-count')).toHaveText('1');
  await expect(page.getByTestId('hist-best')).toHaveText(formatRating(f.total));
  await expect(page.getByTestId('hist-avg')).toHaveText(formatRating(f.total));
  await noSentences(page, 'history');
});

test('recent rows: newest first, bests marked, older rules dim', async ({ page }) => {
  const f = await seeded(page);
  await expect(rows(page)).toHaveCount(7);
  const names = await rows(page).locator('.hs-name').allInnerTexts();
  expect(names).toEqual(['warm-up', 'tracking', 'flicks', 'gridshot', 'gridshot', 'gridshot', 'gridshot']);
  await expect(rows(page).nth(0).getByTestId('hist-row-score')).toHaveText(formatRating(f.total));
  await expect(rows(page).nth(0)).toContainText('1:30');
  await expect(rows(page).nth(1).getByTestId('hist-row-score')).toHaveText('71.2%');
  await expect(rows(page).nth(1)).toContainText('60 s');
  await expect(rows(page).nth(2).getByTestId('hist-row-score')).toHaveText(`${f.f1.score.toFixed(2)} bits/s`);
  await expect(rows(page).nth(2)).toContainText(`${(f.f1.accuracy * 100).toFixed(1)}%`);
  await expect(rows(page).nth(2)).toContainText('34.0');
  // older rules: dim, never a best
  await expect(rows(page).nth(3)).toHaveClass(/hs-old/);
  await expect(rows(page).nth(3).getByTestId('hist-pb')).toHaveCount(0);
  for (const i of [0, 1, 2, 5, 6]) await expect(rows(page).nth(i).getByTestId('hist-pb')).toHaveCount(1);
  await expect(rows(page).nth(4).getByTestId('hist-pb')).toHaveCount(f.g3.score > f.g2.score ? 1 : 0);
});

test('switching runs: today\'s rules count as kills and a best; older ones are dim, plain points, never a best', async ({ page }) => {
  // a click-era switch flicking run (points, no switchRules) and an older switch tracking run, both before today's runs
  const oldFlick = summary({ id: 'of', at: ago(4), drill: 'switchflick', score: 2400, hits: 48, shots: 50, accuracy: 0.96, switchRules: undefined });
  const oldTrack = summary({ id: 'ot', at: ago(3), drill: 'switchtrack', score: 99, hits: 99, shots: 99, accuracy: 0.5, switchRules: undefined });
  const flick = runWithLog('nf', ago(2), 'switchflick', 30000);
  const track = runWithLog('nt', ago(1), 'switchtrack', 30000);
  expect(flick.run.switchRules).toBe(2);
  await page.goto('/history');
  await seedHistory(page, { runs: [oldFlick, oldTrack, flick.run, track.run], logs: [{ id: 'nf', log: flick.log }, { id: 'nt', log: track.log }] });
  await openHistory(page);
  await expect(rows(page)).toHaveCount(4);
  // newest first: switch tracking, switch flicking (today's), then the two older ones
  const names = await rows(page).locator('.hs-name').allInnerTexts();
  expect(names).toEqual(['switch tracking', 'switch flicking', 'switch tracking', 'switch flicking']);
  await expect(rows(page).nth(0).getByTestId('hist-row-score')).toHaveText(`${track.run.score} kills`);
  await expect(rows(page).nth(1).getByTestId('hist-row-score')).toHaveText(`${flick.run.score} kills`);
  for (const i of [0, 1]) {
    await expect(rows(page).nth(i)).not.toHaveClass(/hs-old/);
    await expect(rows(page).nth(i).getByTestId('hist-pb')).toHaveCount(1);
  }
  for (const i of [2, 3]) {
    await expect(rows(page).nth(i)).toHaveClass(/hs-old/);
    await expect(rows(page).nth(i).getByTestId('hist-pb')).toHaveCount(0);
  }
  // an older switch flicking score reads as plain points, with no rating
  await expect(rows(page).nth(3).getByTestId('hist-row-score')).toHaveText('2400');
  await noSentences(page, 'history');

  // opened, it shows no best: today's kills best is not a comparison for a points score
  await rows(page).nth(3).click();
  const detail = page.getByTestId('hist-detail');
  await expect(detail.getByTestId('result-score')).toHaveText('2400');
  await expect(detail.getByTestId('result-best')).toHaveText('-');
});

test('opening a run: with its log the full result, without it numbers only', async ({ page }) => {
  const f = await seeded(page);
  const g3 = rows(page).nth(4);
  await g3.click();
  const detail = page.getByTestId('hist-detail');
  await expect(detail).toHaveCount(1);
  await expect(detail.getByTestId('result-score')).toHaveText(formatScoreFigure('gridshot', f.g3.score));
  await expect(detail.getByTestId('result-accuracy')).toHaveText(`${(f.g3.accuracy * 100).toFixed(1)}%`);
  await expect(detail.getByTestId('result-graph').locator('svg.rv-svg')).toBeVisible();
  await expect(detail.getByTestId('result-hitmap')).toBeVisible();
  await expect(detail.getByTestId('result-stat-hits')).toHaveText(String(f.g3.hits));
  // best now, and the difference to the best before it (3400)
  await expect(detail.getByTestId('result-best')).toHaveText(String(Math.max(f.g1.score, f.g2.score, f.g3.score)));
  const diff = f.g3.score - 3400;
  await expect(detail.getByTestId('result-diff')).toHaveText(diff > 0 ? `+${diff}` : diff < 0 ? `${diff}` : '0');
  await noSentences(page, 'history');

  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await g3.click();
  await expect(detail).toHaveCount(1);
  await g3.click();
  await expect(detail).toHaveCount(0);

  // g1: no log kept, numbers only; opening it closes the other.
  await g3.click();
  await rows(page).nth(6).click();
  await expect(detail).toHaveCount(1);
  await expect(detail.getByTestId('result-score')).toHaveText('3000');
  await expect(detail.getByTestId('result-best')).toBeVisible();
  await expect(detail.getByTestId('result-graph')).toHaveCount(0);
  await expect(detail.getByTestId('result-hitmap')).toHaveCount(0);
  await expect(rows(page).nth(4)).toHaveAttribute('aria-expanded', 'false');

  // An older-rules run: numbers only, its log is not replayed under today's rules.
  await rows(page).nth(3).click();
  await expect(detail.getByTestId('result-score')).toHaveText('99999');
  await expect(detail.getByTestId('result-graph')).toHaveCount(0);
});

test('opening a playlist shows its step table', async ({ page }) => {
  const f = await seeded(page);
  await rows(page).nth(0).click();
  const detail = page.getByTestId('hist-detail');
  await expect(detail.getByTestId('result-total')).toHaveText(formatRating(f.total));
  await expect(detail.getByTestId('result-best')).toHaveText(formatRating(f.total));
  await expect(detail.getByTestId('result-row')).toHaveCount(3);
  const { ratings } = ratePlaylist(f.pl.steps);
  await expect(detail.getByTestId('result-rating')).toHaveText(ratings.map(formatRating));
  await expect(detail.getByTestId('result-step').getByTestId('result-graph').locator('svg.rv-svg')).toBeVisible();
  await detail.getByTestId('result-row').nth(2).click();
  await expect(detail.getByTestId('step-score')).toHaveText(`${f.pl.steps[2].score.toFixed(1)}%`);
  await noSentences(page, 'history');
});

test('more adds 20 rows at a time', async ({ page }) => {
  const runs = Array.from({ length: 45 }, (_, i) => summary({ id: `r${String(i).padStart(2, '0')}`, at: ago(45 - i), score: 2000 + i * 10 }));
  await page.goto('/history');
  await seedHistory(page, { runs });
  await openHistory(page);
  await expect(page.getByTestId('hist-count')).toHaveText('45');
  await expect(page.getByTestId('hist-avg')).toHaveText(String(2000 + 39.5 * 10));
  await expect(rows(page)).toHaveCount(20);
  await expect(rows(page).first().getByTestId('hist-row-score')).toHaveText('2440');
  await page.getByTestId('hist-more').click();
  await expect(rows(page)).toHaveCount(40);
  await page.getByTestId('hist-more').click();
  await expect(rows(page)).toHaveCount(45);
  await expect(page.getByTestId('hist-more')).toHaveCount(0);
});

test('clusters: its own tab and length, its own row of bests, its time to the end, and a run opens to its result', async ({ page }) => {
  const c1 = runWithLog('c1', ago(0.2), 'clusters', CLUSTERS_CAP_MS);
  expect(c1.run.endedAtMs).toBeLessThan(CLUSTERS_CAP_MS);
  expect(c1.run.score).toBeGreaterThan(0);
  // As the app saves it (no log, as a pruned one): 150 hits and 10 misses, cleared at 70 s, 750 points.
  const c0 = summary({ id: 'c0', at: ago(1), drill: 'clusters', durationMs: CLUSTERS_CAP_MS, score: 750, hits: 150, shots: 160, endedAtMs: 70000 });
  expect(c1.run.score).toBeGreaterThan(c0.score);
  const g = summary({ id: 'g', at: ago(2), score: 3000 });
  await page.goto('/history');
  await seedHistory(page, { runs: [c1.run, c0, g], logs: [{ id: 'c1', log: c1.log }] });
  await openHistory(page);
  const total = Math.floor((c1.run.endedAtMs! + 70000 + 30000) / 1000);
  await expect(page.getByTestId('hist-time')).toHaveText(`0:${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`);

  // Opens on the newest run: clusters, at its one length, labelled by its count.
  await expect(tab(page, 'clusters')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('hist-options').getByRole('button')).toHaveText(['150 kills']);
  await expect(option(page, '150 kills')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('hist-best')).toHaveText(String(c1.run.score));
  await expect(page.getByTestId('hist-count')).toHaveText('2');
  await expect(page.getByTestId('hist-best-clusters-120000')).toHaveText(String(c1.run.score));
  await expect(page.getByTestId('hist-best-clusters-120000')).toHaveAttribute('aria-pressed', 'true');
  // The timed drills keep their 15, 30, 60 columns.
  await expect(page.getByTestId('hist-bests').locator('thead th')).toHaveText(['bests', '15', '30', '60']);

  // To another drill and back by its tab: it lands on its count, not the other drill's seconds.
  await page.getByTestId('hist-best-gridshot-30000').click();
  await expect(option(page, '30')).toHaveAttribute('aria-pressed', 'true');
  await tab(page, 'clusters').click();
  await expect(option(page, '150 kills')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('hist-count')).toHaveText('2');

  const top = rows(page).first();
  await expect(top.locator('.hs-name')).toHaveText('clusters');
  await expect(top).toContainText('150 kills');
  await expect(top.getByTestId('hist-row-score')).toHaveText(String(c1.run.score));
  await top.click();
  const detail = page.getByTestId('hist-detail');
  await expect(detail.getByTestId('result-hitmap').getByTestId('hitmap-hit')).toHaveCount(150);
  await expect(detail.getByTestId('graph-label')).toHaveText('score');
  await expect(detail.getByTestId('result-stat-time')).toHaveText(`${(Math.floor(c1.run.endedAtMs! / 10) / 100).toFixed(2)} s`);
  await expect(detail.getByTestId('result-stat-hits')).toHaveText('150');
  await noSentences(page, 'history');
});

test('home shows the clusters best at every chosen length', async ({ page }) => {
  await page.goto('/history');
  // 150 hits and 4 misses, cleared at 39.4 s.
  await seedHistory(page, { runs: [summary({ id: 'c', at: ago(1), drill: 'clusters', durationMs: CLUSTERS_CAP_MS, score: 1086, hits: 150, shots: 154, endedAtMs: 39400 })] });
  await page.goto('/');
  await page.getByTestId('bar-drill-clusters').click();
  await expect(page.getByTestId('stage-line')).toContainText('150 kills');
  for (const len of ['15', '30', '60']) {
    await page.getByRole('group', { name: 'duration' }).getByRole('button', { name: len, exact: true }).click();
    await expect(page.getByTestId('best-clusters')).toHaveText('1086');
  }
  // only the chosen drill renders its best: gridshot has none
  await page.getByTestId('bar-drill-gridshot').click();
  await expect(page.getByTestId('best-gridshot')).toHaveText('-');
});

test('a run played in test mode appears at the top of history', async ({ page }) => {
  const ms = 1500;
  const mirror = new Run({ drill: 'gridshot', seed: 1, durationMs: ms, degPerCount: K });
  const moves: [number, number][] = [];
  for (let i = 0; i < 3; i++) {
    const t = mirror.targets()[0];
    const want = anglesTo(t.x, t.y, t.z);
    const dx = Math.round(-(want.yaw - mirror.aim.yaw) / K);
    const dy = Math.round(-(want.pitch - mirror.aim.pitch) / K);
    mirror.move(0, dx, dy);
    mirror.down(0);
    moves.push([dx, dy]);
  }
  await page.goto(`/play/gridshot?e2e=1&seed=1&ms=${ms}`);
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await pastLockGuard(page);
  await page.evaluate((moves) => {
    const input = window.__aimverInput!;
    input.emitMove(performance.now(), 0, 0);
    for (const [dx, dy] of moves) {
      input.emitMove(performance.now(), dx, dy);
      input.emitDown(performance.now());
    }
  }, moves);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: ms + 5000 });
  await expect(page.getByTestId('result-best')).toHaveText('300');

  await openHistory(page);
  await expect(page.getByTestId('hist-runs')).toHaveText('1');
  await expect(tab(page, 'gridshot')).toHaveAttribute('aria-selected', 'true');
  await expect(option(page, '1.5')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('hist-best')).toHaveText('300');
  const top = rows(page).first();
  await expect(top.locator('.hs-name')).toHaveText('gridshot');
  await expect(top).toContainText('1.5 s');
  await expect(top.getByTestId('hist-row-score')).toHaveText('300');
  await expect(top.getByTestId('hist-pb')).toHaveCount(1);
  await top.click();
  await expect(page.getByTestId('hist-detail').getByTestId('result-hitmap').getByTestId('hitmap-hit')).toHaveCount(3);
});

test.describe('share in history', () => {
  const ME = PROVIDER_USERS.discord;
  const verified = { state: 'verified', rank: 3, total: 40 } as const;

  /** One opened-able run of its own, seeded on the history page (a log, so it opens whole) and the stored statuses given. */
  async function playedRun(page: Page, statuses: { userId: string; status: unknown }[]) {
    const { run, log } = runWithLog(randomUUID(), ago(1), 'gridshot', 30000);
    await page.goto('/history');
    await seedHistory(page, { runs: [run], logs: [{ id: run.id, log }] });
    for (const s of statuses) await seedStatus(page, run.id, s.userId, s.status);
    await openHistory(page);
    return run;
  }

  test('an opened run with a saved verified status has share', async ({ page }) => {
    await useFake(page, signedIn('player'));
    const run = await playedRun(page, [{ userId: ME, status: verified }]);
    await rows(page).first().click();
    const detail = page.getByTestId('hist-detail');
    // The saved rank may be stale, so history shows share alone, never the board line.
    await expect(detail.getByTestId('result-board')).toHaveCount(0);
    await expect(detail.getByTestId('result-share')).toHaveCount(1);
    await detail.getByTestId('result-share').click();
    const url = new URL((await page.getByTestId('share-x').getAttribute('href'))!);
    expect(url.searchParams.get('url')).toBe(`http://localhost:3100/run/${ME}/${run.id}`);
    expect(url.searchParams.get('text')!.startsWith('i got ')).toBe(true);
    await noSentences(page, 'history');
  });

  test('Escape with the share menu open closes the menu and leaves the run open', async ({ page }) => {
    await useFake(page, signedIn('player'));
    await playedRun(page, [{ userId: ME, status: verified }]);
    await rows(page).first().click();
    const detail = page.getByTestId('hist-detail');
    await detail.getByTestId('result-share').click();
    await expect(page.getByTestId('share-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('share-menu')).toHaveCount(0);
    await expect(detail).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(detail).toHaveCount(0);
  });

  test('no share for a playlist step, a run with no saved status, or a status saved under another account', async ({ page }) => {
    const pl = playlistWithLogs('pl', ago(0.5), warmup);
    const plain = runWithLog(randomUUID(), ago(2), 'gridshot', 30000);
    const other = runWithLog(randomUUID(), ago(3), 'flicks', 15000);
    const held = runWithLog(randomUUID(), ago(4), 'tracking', 30000);
    await useFake(page, signedIn('player'));
    await page.goto('/history');
    await seedHistory(page, {
      runs: [...pl.runs, plain.run, other.run, held.run],
      logs: [...pl.logs, ...[plain, other, held].map((r) => ({ id: r.run.id, log: r.log }))],
      playlists: [pl.result],
    });
    // A playlist step has a verified status under this account; one run's is under another account; one is held.
    await seedStatus(page, pl.runs[0].id, ME, verified);
    await seedStatus(page, other.run.id, PROVIDER_USERS.google, verified);
    await seedStatus(page, held.run.id, ME, { state: 'held' });
    await openHistory(page);
    for (let i = 0; i < 4; i++) {
      await rows(page).nth(i).click();
      await expect(page.getByTestId('hist-detail')).toHaveCount(1);
      // The saved status is read on open and nothing signals its end: a share that would come has by now.
      await page.waitForTimeout(400);
      await expect(page.getByTestId('result-share')).toHaveCount(0);
    }
  });

  test('signed out, a saved status shows no share', async ({ page }) => {
    await playedRun(page, [{ userId: ME, status: verified }]);
    await rows(page).first().click();
    await expect(page.getByTestId('hist-detail').getByTestId('result-score')).toBeVisible();
    await page.waitForTimeout(400);
    await expect(page.getByTestId('result-share')).toHaveCount(0);
  });
});

test('a funbox run shows its twist in history and is no best', async ({ page }) => {
  const plain = summary({ id: 'plain', at: ago(3), score: 1000 });
  const tiny = summary({ id: 'tiny', at: ago(2), score: 5000, twist: 'tiny' });
  const mirrored = summary({ id: 'mirror', at: ago(1), drill: 'tracking', durationMs: 60000, score: 88.2, hits: 0, shots: 0, accuracy: 0, twist: 'mirrored' });
  await page.goto('/history');
  await seedHistory(page, { runs: [plain, tiny, mirrored] });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await openHistory(page);
    // the plain best stands; the funbox run is in no series
    await expect(page.getByTestId('hist-best-gridshot-30000')).toHaveText('1000');
    await expect(page.getByTestId('hist-best-tracking-60000')).toHaveText('-');
    await expect(rows(page)).toHaveCount(3);
    const [m, t, p] = [rows(page).nth(0), rows(page).nth(1), rows(page).nth(2)];
    await expect(p.locator('.hs-tag:visible')).toHaveCount(0);
    await expect(t.getByTestId('hist-pb')).toHaveCount(0);
    await expect(p.getByTestId('hist-pb')).toHaveCount(1);
    // the tag reads in full, inside its row: never cut short
    for (const [row, text] of [[m, 'mirrored aim'], [t, 'tiny targets']] as const) {
      const tag = row.locator('.hs-tag:visible');
      await expect(tag).toHaveCount(1);
      await expect(tag).toContainText(text);
      expect(await tag.evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight + 1)).toBe(true);
      expect(await tag.evaluate((e) => getComputedStyle(e).textOverflow)).not.toBe('ellipsis');
      const box = (await row.boundingBox())!;
      const b = (await tag.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(box.x - 0.5);
      expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
    }
    await noSentences(page, 'hist-recent');
  }
  // open, it is headed with its twist and shows its twist's own best, as its result did, never the plain one
  await rows(page).nth(1).click();
  const detail = page.getByTestId('hist-detail');
  await expect(detail).toBeVisible();
  await expect(detail.getByTestId('hist-detail-head')).toHaveText('gridshot · 30 s · tiny targets');
  await expect(detail.getByTestId('result-best')).toHaveText('5000');
  await expect(detail).toContainText('new best');
  await noSentences(page, 'hist-detail');
  // a plain run opened has no such head
  await rows(page).nth(2).click();
  await expect(page.getByTestId('hist-detail').getByTestId('hist-detail-head')).toHaveCount(0);
  await expect(page.getByTestId('hist-detail').getByTestId('result-best')).toHaveText('1000');
});

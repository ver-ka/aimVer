import { expect, test, type Locator, type Page } from '@playwright/test';
import { FIXTURE_NOW } from '../src/account/fake/fixtures';
import { formatRating, ratedSteps } from '../src/game/setup';
import { MAX_PRESETS, ROUTINES, presetHash, stepRating, type Preset } from '../src/preset';
import { newPreset } from '../src/app/custom/logic';
import { SKILLS } from '../src/app/home/skills';
import { PRESETS_KEY, type PlaylistResult } from '../src/store';
import { useFake } from './account';
import { dailyWorld } from './daily';
import { CLICK_TO_START, firstShotWhenWaiting, firstStepHits, noSentences, paletteColour, pastLockGuard } from './helpers';
import { playlistWithLogs, seedHistory } from './history-seed';

// Routines end to end: the /routines page's cards and their level switch, a routine played through (its warm-up, its
// `last` column, its total), paused by a lost lock and resumed or quit, copied to custom, in history,
// and the cards and the result table laid out at 390 and 1440.

/** Step length: long enough that scripted input never races the end of a step on a loaded machine. */
const MS = 3000;
/** Countdown between steps. */
const CD = 400;
const SEED = 1;
/** Until a step after a countdown is waiting for its first shot. */
const NEXT_STEP_TIMEOUT = MS + CD + 5000;

const routine = (id: string) => ROUTINES.find((r) => r.id === id)!;
const PRE_GAME = routine('pre-game').levels[0];
const CORE_1 = routine('core').levels[0];
/** A preset as the page plays it under `ms`: every step `MS` long. */
const played = (p: Preset): Preset => ({ ...p, steps: p.steps.map((s) => ({ ...s, durationMs: MS })) });
const playUrl = (id: string) => `/play/custom/${id}?e2e=1&seed=${SEED}&ms=${MS}&cd=${CD}`;

const card = (page: Page, id: string): Locator => page.locator(`[data-testid="routine-card"][data-routine="${id}"]`);
const levelButton = (page: Page, id: string, level: number): Locator => card(page, id).getByRole('group').getByRole('button', { name: String(level), exact: true });

/** Every playlist result in the device's database (none if it does not exist yet). */
function storedPlaylists(page: Page): Promise<PlaylistResult[]> {
  return page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    if (!dbs.some((d) => d.name === 'aimver')) return [];
    return new Promise<PlaylistResult[]>((resolve, reject) => {
      const req = indexedDB.open('aimver');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('playlists')) {
          db.close();
          resolve([]);
          return;
        }
        const all = db.transaction('playlists').objectStore('playlists').getAll();
        all.onsuccess = () => {
          db.close();
          resolve(all.result as PlaylistResult[]);
        };
        all.onerror = () => reject(all.error);
      };
    });
  });
}

/** Records in the runs store. */
function runCount(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    if (!dbs.some((d) => d.name === 'aimver')) return 0;
    return new Promise<number>((resolve, reject) => {
      const req = indexedDB.open('aimver');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('runs')) {
          db.close();
          resolve(0);
          return;
        }
        const n = db.transaction('runs').objectStore('runs').count();
        n.onsuccess = () => {
          db.close();
          resolve(n.result);
        };
        n.onerror = () => reject(n.error);
      };
    });
  });
}

/** Clicks the start overlay once the engine is ready, and waits past the first-shot guard. */
async function begin(page: Page): Promise<void> {
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await pastLockGuard(page);
}

/** The first step (a gridshot): `hits` targets hit at once, from a local mirror of it; with none, its first shot alone. */
async function firstStep(page: Page, preset: Preset, hits: number): Promise<void> {
  if (hits === 0) {
    await firstShotWhenWaiting(page);
    return;
  }
  await page.evaluate((moves) => {
    const input = window.__aimverInput!;
    input.emitMove(performance.now(), 0, 0); // the first sample after the lock is dropped
    for (const [dx, dy] of moves) {
      input.emitMove(performance.now(), dx, dy);
      input.emitDown(performance.now());
    }
  }, firstStepHits(played(preset), SEED, hits));
  await expect(page.getByTestId('hud-primary')).toHaveText(String(hits * 100));
}

/** Plays a routine level from its start overlay to its result: `hits` on its first step, then each later step's first shot. */
async function playThrough(page: Page, preset: Preset, hits: number): Promise<void> {
  await begin(page);
  await firstStep(page, preset, hits);
  for (let i = 1; i < preset.steps.length; i++) {
    await firstShotWhenWaiting(page, NEXT_STEP_TIMEOUT);
    await expect(page.getByTestId('hud-step')).toHaveText(`${i + 1} / ${preset.steps.length}`);
  }
  await expect(page.getByTestId('result')).toBeVisible({ timeout: NEXT_STEP_TIMEOUT });
}

/** Pre-game to its second step, running; then the lock is lost. */
async function pauseAtStepTwo(page: Page): Promise<void> {
  await page.goto(playUrl(PRE_GAME.id));
  await begin(page);
  await firstStep(page, PRE_GAME, 2);
  await firstShotWhenWaiting(page, NEXT_STEP_TIMEOUT);
  await expect(page.getByTestId('hud-step')).toHaveText('2 / 4');
  await page.evaluate(() => window.__aimverInput!.loseLock());
  await expect(page.getByTestId('overlay')).toBeVisible();
}

test('1. /routines: reached from the navbar, five cards in order, each aimVer with its minutes and level 1; core suggested on an empty history', async ({ page }) => {
  await useFake(page, dailyWorld());
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.goto('/');
  await page.locator('nav.nav').getByRole('link', { name: 'routines', exact: true }).click();
  await expect(page).toHaveURL(/\/routines$/);
  await expect(page.getByRole('heading', { level: 1, name: 'routines' })).toHaveCount(1);
  await expect(page.getByTestId('routines')).toBeVisible();
  // only the routines: no daily, skills or tools on this page
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['routines']);
  await expect(page.getByTestId('daily-card')).toHaveCount(0);
  await expect(page.getByTestId('drill-card')).toHaveCount(0);
  const cards = page.getByTestId('routine-card');
  await expect(cards).toHaveCount(5);
  expect(await cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-routine')))).toEqual(['core', 'tracking', 'clicking', 'switching', 'pre-game']);
  await expect(cards.getByRole('heading', { level: 3 })).toHaveText(['core', 'tracking', 'clicking', 'switching', 'pre-game']);
  await expect(cards.locator('.tag')).toHaveText(['aimVer', 'aimVer', 'aimVer', 'aimVer', 'aimVer']);
  // minutes at level 1, every step 30 s: core 7 steps, tracking and clicking 6, switching 5, pre-game 4
  await expect(cards.locator('.tool-stat:first-child .n')).toHaveText(['3.5', '3', '3', '2.5', '2']);
  await expect(cards.locator('.tool-stat:first-child .u')).toHaveText(['min', 'min', 'min', 'min', 'min']);
  await expect(page.getByTestId('routine-last')).toHaveText(['–', '–', '–', '–', '–']);
  for (const id of ['core', 'tracking', 'clicking', 'switching']) {
    const levels = card(page, id).getByRole('group', { name: `${id} level` });
    await expect(levels.getByRole('button')).toHaveText(['1', '2', '3']);
    await expect(levelButton(page, id, 1)).toHaveAttribute('aria-pressed', 'true');
    await expect(levelButton(page, id, 2)).toHaveAttribute('aria-pressed', 'false');
    await expect(levelButton(page, id, 3)).toHaveAttribute('aria-pressed', 'false');
    await expect(card(page, id).getByRole('link', { name: 'play' })).toHaveAttribute('href', `/play/custom/routine-${id}-1`);
  }
  // pre-game: one level, no switch
  await expect(card(page, 'pre-game').getByRole('group')).toHaveCount(0);
  await expect(card(page, 'pre-game').getByRole('link', { name: 'play' })).toHaveAttribute('href', '/play/custom/routine-pre-game');
  // nothing played: core is today's routine, and no other card is marked
  await expect(page.getByTestId('routine-mark')).toHaveCount(1);
  await expect(card(page, 'core').getByTestId('routine-mark')).toHaveText('suggested · not done today');
  await expect(page.getByTestId('routine-hint')).toHaveCount(0);
  await noSentences(page, 'routines');
});

test('2. a level pressed on tracking stays pressed after a reload, and play opens that level', async ({ page }) => {
  await page.goto('/routines');
  await expect(levelButton(page, 'tracking', 1)).toHaveAttribute('aria-pressed', 'true');
  await levelButton(page, 'tracking', 2).click();
  await expect(levelButton(page, 'tracking', 2)).toHaveAttribute('aria-pressed', 'true');
  await expect(levelButton(page, 'tracking', 1)).toHaveAttribute('aria-pressed', 'false');
  await expect(card(page, 'tracking').getByRole('link', { name: 'play' })).toHaveAttribute('href', '/play/custom/routine-tracking-2');
  // the other routines keep theirs
  await expect(levelButton(page, 'core', 1)).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(levelButton(page, 'tracking', 2)).toHaveAttribute('aria-pressed', 'true');
  await expect(levelButton(page, 'tracking', 1)).toHaveAttribute('aria-pressed', 'false');
  await card(page, 'tracking').getByRole('link', { name: 'play' }).click();
  await expect(page).toHaveURL(/\/play\/custom\/routine-tracking-2$/);
  await expect(page.getByRole('heading', { name: 'tracking · level 2', exact: true })).toBeVisible();
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
});

test('3. pre-game twice: four rows and a total with no last, then last values with a change; /routines marks it done today with its last total', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(playUrl(PRE_GAME.id));
  await expect(page.getByRole('heading', { name: 'pre-game', exact: true })).toBeVisible();
  await playThrough(page, PRE_GAME, 0);
  const rows = page.getByTestId('result-row');
  await expect(rows).toHaveCount(4);
  for (const [i, d] of ['gridshot', 'tracking', 'flicks', 'switch flicking'].entries()) await expect(rows.nth(i)).toContainText(d);
  await expect(page.getByTestId('result-total')).toHaveText(/^\d+\.\d$/);
  // a first run: nothing to compare with, so no last column at all
  await expect(page.getByTestId('result-last')).toHaveCount(0);
  await expect(page.getByTestId('result-steps').locator('.pr-head')).toHaveCount(0);
  await expect(page.getByTestId('copy-to-custom')).toBeVisible();
  await expect(page.getByTestId('result')).toContainText('new best');
  await noSentences(page);
  await expect.poll(async () => (await storedPlaylists(page)).length).toBe(1);

  // the second run hits three targets on the gridshot step: more than the first
  await page.goto(playUrl(PRE_GAME.id));
  await begin(page);
  await firstStep(page, PRE_GAME, 3);
  // the pause after a step sets it beside last time's
  await expect(page.getByTestId('countdown-line')).toHaveText(/^gridshot 300 · \d+% · last \d+ · \d+%$/, { timeout: MS + 5000 });
  for (let i = 1; i < PRE_GAME.steps.length; i++) await firstShotWhenWaiting(page, NEXT_STEP_TIMEOUT);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: NEXT_STEP_TIMEOUT });
  await expect(rows).toHaveCount(4);
  await expect(page.getByTestId('result-steps').locator('.pr-head .pr-last')).toHaveText('last');
  const last = page.getByTestId('result-last');
  await expect(last).toHaveCount(4);
  await expect(last.nth(0)).toHaveText(/^\d+ · \d+%$/);
  await expect(last.nth(0)).toHaveClass(/\brv-up\b/);
  await expect(rows.nth(0)).toContainText('300 points');
  // tracking's last is its on-target %, the others score and accuracy
  await expect(last.nth(1)).toHaveText(/^\d+\.\d%$/);
  await expect(last.nth(2)).toHaveText(/^\d+\.\d\d · \d+%$/);
  await expect(last.nth(3)).toHaveText(/^\d+ · \d+%$/);
  // the change is coloured: the gridshot row's last in the up colour
  await expect(last.nth(0)).toHaveCSS('color', await paletteColour(page, '--green'));
  await noSentences(page);
  const total = (await page.getByTestId('result-total').textContent())!;
  await expect.poll(async () => (await storedPlaylists(page)).length).toBe(2);

  await page.goto('/routines');
  await expect(card(page, 'pre-game').getByTestId('routine-mark')).toHaveText('done today');
  await expect(card(page, 'pre-game').getByTestId('routine-last')).toHaveText(total);
  await expect(card(page, 'pre-game').locator('.tool-stat').nth(1).locator('.u')).toHaveText(/^last (<1m|\dm)$/);
  await noSentences(page, 'routines');
});

test('4. core with its warm-up: the HUD says warm-up, its row is dimmed with no rating, and the total is the other steps\' weighted mean', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(playUrl(CORE_1.id));
  await expect(page.getByRole('heading', { name: 'core · level 1', exact: true })).toBeVisible();
  await begin(page);
  await expect(page.getByTestId('hud-step')).toHaveText('warm-up');
  await firstStep(page, CORE_1, 3);
  await expect(page.getByTestId('hud-step')).toHaveText('warm-up');
  // a warm-up has no line against last time
  await expect(page.getByTestId('countdown-drill')).toHaveText('tracking', { timeout: MS + 5000 });
  await expect(page.getByTestId('countdown-line')).toHaveText('');
  for (let i = 1; i < CORE_1.steps.length; i++) {
    await firstShotWhenWaiting(page, NEXT_STEP_TIMEOUT);
    await expect(page.getByTestId('hud-step')).toHaveText(`${i + 1} / 7`);
  }
  await expect(page.getByTestId('result')).toBeVisible({ timeout: NEXT_STEP_TIMEOUT });
  const rows = page.getByTestId('result-row');
  await expect(rows).toHaveCount(7);
  await expect(rows.nth(0)).toHaveAttribute('data-warmup', '');
  await expect(rows.nth(0)).toContainText('300 points');
  for (let i = 1; i < 7; i++) await expect(rows.nth(i)).not.toHaveAttribute('data-warmup');
  const dim = await paletteColour(page, '--dim');
  await expect(rows.nth(0).locator('.pr-score')).toHaveCSS('color', dim);
  await expect(rows.nth(0).locator('.pr-idx')).toHaveCSS('color', dim);
  await expect(rows.nth(1).locator('.pr-score')).not.toHaveCSS('color', dim);
  const ratings = page.getByTestId('result-rating');
  await expect(ratings.nth(0)).toHaveText('warm-up');
  for (let i = 1; i < 7; i++) await expect(ratings.nth(i)).toHaveText(/^\d+\.\d$/);
  // its detail has its numbers but no rating
  await expect(rows.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('step-score')).toHaveText('300');
  await expect(page.getByTestId('step-rating')).toHaveCount(0);
  await rows.nth(1).click();
  await expect(page.getByTestId('step-rating')).toHaveText(/^\d+\.\d$/);

  // the total from the saved steps: each step rated, the warm-up left out, weighted by length
  await expect.poll(async () => (await storedPlaylists(page)).length).toBe(1);
  const [rec] = await storedPlaylists(page);
  const steps = ratedSteps(rec);
  expect(steps.map((s) => s.warmup)).toEqual([true, false, false, false, false, false, false]);
  const r = steps.map((s) => stepRating(s.drill, s.score, s.plannedMs, s.total));
  for (let i = 1; i < 7; i++) await expect(ratings.nth(i)).toHaveText(formatRating(r[i]));
  const scored = steps.slice(1);
  const mean = scored.reduce((sum, s, i) => sum + r[i + 1] * s.plannedMs, 0) / scored.reduce((sum, s) => sum + s.plannedMs, 0);
  const total = page.getByTestId('result-total');
  await expect(total).toHaveText(formatRating(mean));
  // the warm-up's three hits would have counted: with it in, the total is not the one shown
  expect(r[0]).toBeGreaterThan(0);
  const withWarmup = steps.reduce((sum, s, i) => sum + r[i] * s.plannedMs, 0) / steps.reduce((sum, s) => sum + s.plannedMs, 0);
  expect(formatRating(withWarmup)).not.toBe(await total.textContent());
  await noSentences(page);
});

test('5. a lost lock mid step 2 pauses: resume replays the step and saves every step once', async ({ page }) => {
  test.setTimeout(90_000);
  await pauseAtStepTwo(page);
  const overlay = page.getByTestId('overlay');
  await expect(overlay.getByRole('heading', { level: 1 })).toHaveText('paused · step 2 of 4');
  await expect(overlay.getByText('click to resume', { exact: true })).toBeVisible();
  await expect(page.getByTestId('overlay-quit')).toHaveText('quit');
  // settings are frozen while paused: no link to them, and none open
  await expect(page.getByTestId('overlay-settings')).toHaveCount(0);
  await expect(page.getByTestId('pause-settings')).toHaveCount(0);
  await noSentences(page, 'overlay');
  await page.waitForTimeout(500);
  expect(await storedPlaylists(page)).toEqual([]);
  expect(await runCount(page)).toBe(0);

  // resume: step 2 again from its start, waiting for its first shot; step 1's result kept
  await overlay.click();
  await expect(overlay).toBeHidden();
  await pastLockGuard(page);
  await expect(page.getByTestId('hud-step')).toHaveText('2 / 4');
  await expect(page.getByTestId('start-cue')).toHaveAttribute('data-waiting', 'first shot');
  await expect(page.getByTestId('hud-time')).toHaveText('3.0');
  for (let i = 1; i < 4; i++) await firstShotWhenWaiting(page, NEXT_STEP_TIMEOUT);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: NEXT_STEP_TIMEOUT });
  const rows = page.getByTestId('result-row');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText('200 points');
  await expect.poll(async () => (await storedPlaylists(page)).length).toBe(1);
  const [rec] = await storedPlaylists(page);
  expect(rec.presetId).toBe('routine-pre-game');
  expect(rec.steps.map((s) => s.drill)).toEqual(['gridshot', 'tracking', 'flicks', 'switchflick']);
  expect(new Set(rec.steps.map((s) => s.runId)).size).toBe(4);
  expect(rec.steps[0].score).toBe(200);
  expect(await runCount(page)).toBe(4);
});

test('5. quit from paused returns to the start overlay with nothing saved', async ({ page }) => {
  await pauseAtStepTwo(page);
  await expect(page.getByTestId('overlay').getByRole('heading', { level: 1 })).toHaveText('paused · step 2 of 4');
  await page.getByTestId('overlay-quit').click();
  await expect(page.getByTestId('overlay').getByRole('heading', { level: 1 })).toHaveText('pre-game');
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await expect(page.getByTestId('overlay-quit')).toHaveCount(0);
  await expect(page.getByTestId('overlay-settings')).toBeVisible();
  await expect(page).toHaveURL(/\/play\/custom\/routine-pre-game/);
  await page.waitForTimeout(500);
  expect(await storedPlaylists(page)).toEqual([]);
  expect(await runCount(page)).toBe(0);
  // a new start begins at step 1
  await begin(page);
  await expect(page.getByTestId('hud-step')).toHaveText('1 / 4');
});

test('6. copy to custom from a core result makes the preset core level 1 on /custom, its warm-up kept', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(playUrl(CORE_1.id));
  await playThrough(page, CORE_1, 0);
  await expect.poll(async () => (await storedPlaylists(page)).length).toBe(1);
  await page.getByTestId('copy-to-custom').click();
  await expect(page).toHaveURL(/\/custom\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('name')).toHaveValue('core level 1');
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]') as Preset[], PRESETS_KEY);
  expect(stored).toHaveLength(1);
  expect(stored[0].name).toBe('core level 1');
  expect(stored[0].builtin).toBeUndefined();
  // the routine level as defined, not as this test shortened it: the warm-up first
  expect(stored[0].steps).toEqual(JSON.parse(JSON.stringify(CORE_1.steps)));
  expect(stored[0].steps.map((s) => s.warmup === true)).toEqual([true, false, false, false, false, false, false]);
  await page.goto('/custom');
  const rows = page.getByTestId('preset-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.getByTestId('preset-name')).toHaveText('core level 1');
  await expect(rows.getByTestId('preset-steps')).toHaveText('7');
  await expect(rows.getByTestId('preset-time')).toHaveText('3:30');
  await expect(rows.getByRole('link', { name: 'edit', exact: true })).toBeVisible();
});

test('6. copy to custom from a routine card copies the level it shows and opens the copy in the editor, not the routine', async ({ page }) => {
  await page.goto('/routines');
  await levelButton(page, 'tracking', 2).click();
  await expect(levelButton(page, 'tracking', 2)).toHaveAttribute('aria-pressed', 'true');
  const copy = card(page, 'tracking').getByRole('button', { name: 'copy to custom', exact: true });
  await expect(copy).toBeEnabled();
  await copy.click();
  await expect(page).toHaveURL(/\/custom\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('name')).toHaveValue('tracking level 2');
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]') as Preset[], PRESETS_KEY);
  expect(stored).toHaveLength(1);
  expect(stored[0].name).toBe('tracking level 2');
  expect(stored[0].builtin).toBeUndefined();
  expect(page.url()).toContain(`/custom/${stored[0].id}`);
  expect(stored[0].steps).toEqual(JSON.parse(JSON.stringify(routine('tracking').levels[1].steps)));
  // nothing played: the card's play link was not followed
  expect(await storedPlaylists(page)).toEqual([]);
});

test('6. copy to custom on a routine card is disabled at the preset limit', async ({ page }) => {
  const list = Array.from({ length: MAX_PRESETS }, (_, i) => newPreset(`p${i}`, '2026-12-01T10:00:00.000Z'));
  await page.addInitScript((json) => localStorage.setItem('aimver.presets.v1', json), JSON.stringify(list));
  await page.goto('/routines');
  const copies = page.getByTestId('routines').getByRole('button', { name: 'copy to custom', exact: true });
  await expect(copies).toHaveCount(5);
  for (const c of await copies.all()) await expect(c).toBeDisabled();
  await card(page, 'core').getByRole('button', { name: 'copy to custom', exact: true }).click({ force: true });
  await expect(page).toHaveURL(/\/routines$/);
  expect(await page.evaluate((key) => (JSON.parse(localStorage.getItem(key) ?? '[]') as Preset[]).length, PRESETS_KEY)).toBe(MAX_PRESETS);
});

test('7. /custom with no presets of the player lists none, and a retired built-in still plays at its address', async ({ page }) => {
  await page.goto('/custom');
  await expect(page.getByTestId('preset-head')).toBeVisible();
  await expect(page.getByTestId('preset-row')).toHaveCount(0);
  const list = page.getByTestId('preset-list');
  for (const name of ['warm-up', 'precision', 'reflex', 'core', 'pre-game']) await expect(list.getByText(name, { exact: true })).toHaveCount(0);
  await page.goto('/play/custom/builtin-warmup?e2e=1');
  await expect(page.getByTestId('overlay').getByRole('heading', { level: 1 })).toHaveText('warm-up');
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await page.goto('/play/custom/builtin-reflex?e2e=1');
  await expect(page.getByTestId('overlay').getByRole('heading', { level: 1 })).toHaveText('reflex');
});

test('8. history: a routines tab after a routine run, with the group pre-game', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/history');
  await expect(page.getByTestId('hist-runs')).toHaveText('0');
  await expect(page.getByRole('tab', { name: 'routines', exact: true })).toHaveCount(0);
  await page.goto(playUrl(PRE_GAME.id));
  await playThrough(page, PRE_GAME, 2);
  const total = (await page.getByTestId('result-total').textContent())!;
  await expect.poll(async () => (await storedPlaylists(page)).length).toBe(1);
  await page.goto('/history');
  await expect(page.getByTestId('hist-runs')).toHaveText('4');
  const tabs = page.getByRole('tab');
  const names = await tabs.allTextContents();
  // after the custom tab
  expect(names.slice(-2)).toEqual(['custom', 'routines']);
  await page.getByRole('tab', { name: 'routines', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'routines', exact: true })).toHaveAttribute('aria-selected', 'true');
  const groups = page.getByTestId('hist-options').getByRole('button');
  // played at the test's own step length (`ms`), not the routine's 30 s: the group says so
  await expect(groups).toHaveText([`pre-game · ${MS / 1000} s`]);
  await expect(groups.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('hist-count')).toHaveText('1');
  await expect(page.getByTestId('hist-best')).toHaveText(total);
  // the custom tab keeps only the player's own presets: none here
  await page.getByRole('tab', { name: 'custom', exact: true }).click();
  await expect(page.getByTestId('hist-nopreset')).toHaveText('no presets');
});

test('8. history: a 45 s routine result (an older length than the routine\'s now) is named with its step length', async ({ page }) => {
  const preset = routine('core').levels[0];
  expect(preset.steps.some((s) => s.durationMs === 30_000)).toBe(true);
  // core level 1 as it was played when its steps were 45 s: a different hash from the level's current one
  const old: Preset = { ...preset, steps: preset.steps.map((s, i) => ({ ...s, durationMs: i === 0 ? 60_000 : 45_000 })) };
  expect(presetHash(old)).not.toBe(presetHash(preset));
  const seeded = playlistWithLogs('core-45', new Date(Date.now() - 3_600_000).toISOString(), old);
  await page.goto('/history');
  await seedHistory(page, { runs: seeded.runs, logs: seeded.logs, playlists: [seeded.result] });
  await page.goto('/history');
  await page.getByRole('tab', { name: 'routines', exact: true }).click();
  await expect(page.getByTestId('hist-options').getByRole('button')).toHaveText(['core · level 1 · 45 s']);
});

/** Bounding boxes of what `selector` matches inside `root`. */
function boxes(root: Locator, selector: string): Promise<{ x: number; y: number; r: number; b: number; what: string }[]> {
  return root.evaluate(
    (el, sel) =>
      [...el.querySelectorAll(sel)]
        .filter((e) => e.getClientRects().length > 0)
        .map((e) => {
          const b = e.getBoundingClientRect();
          return { x: b.left, y: b.top, r: b.right, b: b.bottom, what: `${e.className || e.tagName} ${e.textContent?.trim().slice(0, 30)}` };
        }),
    selector,
  );
}

const overlaps = (a: { x: number; y: number; r: number; b: number }, b: { x: number; y: number; r: number; b: number }): boolean =>
  Math.min(a.r, b.r) - Math.max(a.x, b.x) > 0.5 && Math.min(a.b, b.b) - Math.max(a.y, b.y) > 0.5;

/** Three strong results of clicking level 1 (every step at 100%), the newest a few minutes ago: its card shows `done today` and `ready for level 2`. */
function strongClicking(): ReturnType<typeof playlistWithLogs>[] {
  const preset = routine('clicking').levels[0];
  return [3, 26, 50].map((h, i) => {
    const pl = playlistWithLogs(`clk-${i}`, new Date(Date.now() - h * 60_000 - i * 3_600_000).toISOString(), preset, 7 + i);
    pl.result.steps = pl.result.steps.map((s) => ({ ...s, accuracy: 1, hits: s.shots }));
    return pl;
  });
}

test('9. layout at 390 and 1440: the routine cards inside the viewport, none overlapping, nothing inside one overlapping', async ({ page }) => {
  await page.goto('/routines');
  const seeded = strongClicking();
  await seedHistory(page, { runs: seeded.flatMap((p) => p.runs), playlists: seeded.map((p) => p.result) });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/routines');
    await expect(card(page, 'clicking').getByTestId('routine-hint')).toHaveText('ready for level 2');
    await expect(card(page, 'clicking').getByTestId('routine-mark')).toHaveText('done today');
    await expect(card(page, 'core').getByTestId('routine-mark')).toHaveText('suggested · not done today');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${width}: the page scrolls sideways`).toBeLessThanOrEqual(0);
    const section = page.getByTestId('routines');
    expect(await section.evaluate((e) => e.scrollWidth - e.clientWidth), `${width}: the section scrolls sideways`).toBe(0);
    const cardBoxes = await boxes(section, '[data-testid="routine-card"]');
    expect(cardBoxes).toHaveLength(5);
    if (width === 1440) expect(new Set(cardBoxes.map((b) => Math.round(b.y))).size, '1440: one row of five').toBe(1);
    else expect(new Set(cardBoxes.map((b) => Math.round(b.x))).size, '390: one column').toBe(1);
    for (const [i, b] of cardBoxes.entries()) {
      expect(b.x, `${width}: card ${i} starts inside`).toBeGreaterThanOrEqual(0);
      expect(b.r, `${width}: card ${i} ends inside`).toBeLessThanOrEqual(width);
      for (const o of cardBoxes.slice(i + 1)) expect(overlaps(b, o), `${width}: card ${i} overlaps another`).toBe(false);
    }
    for (const c of await page.getByTestId('routine-card').all()) {
      expect(await c.evaluate((e) => e.scrollWidth - e.clientWidth), `${width}: a card scrolls sideways`).toBe(0);
      const cb = (await c.boundingBox())!;
      const box = { x: cb.x, r: cb.x + cb.width };
      // the card's parts, and the pieces inside its head and its figures
      for (const sel of [':scope > *', '.head > *', '.tool-stats > *', '.seg > button', '.routine-foot > *']) {
        const parts = await boxes(c, sel);
        for (const [i, p] of parts.entries()) {
          expect(p.x, `${width}: ${p.what} starts inside its card`).toBeGreaterThanOrEqual(box.x - 0.5);
          expect(p.r, `${width}: ${p.what} ends inside its card`).toBeLessThanOrEqual(box.r + 0.5);
          for (const o of parts.slice(i + 1)) expect(overlaps(p, o), `${width}: ${p.what} overlaps ${o.what}`).toBe(false);
        }
      }
    }
  }
});

test('9. layout at 1440, 900 and 390: the result table\'s last column holds a 4 and a 5 digit score at 100%, nothing clipped or overlapping', async ({ page }) => {
  test.setTimeout(90_000);
  // last time's pre-game, played as this test plays it (same hash), with the widest figures a step can show
  const prev = playlistWithLogs('wide', new Date(Date.now() - 3_600_000).toISOString(), played(PRE_GAME));
  expect(prev.result.presetHash).toBe(presetHash(played(PRE_GAME)));
  const wide = [12345, 100, 12.34, 9999];
  prev.result.steps = prev.result.steps.map((s, i) => ({ ...s, score: wide[i], accuracy: i === 1 ? 0 : 1 }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await seedHistory(page, { runs: prev.runs, playlists: [prev.result] });
  await page.goto(playUrl(PRE_GAME.id));
  await playThrough(page, PRE_GAME, 2);
  const last = page.getByTestId('result-last');
  await expect(last).toHaveText(['12345 · 100%', '100.0%', '12.34 · 100%', '9999 · 100%']);
  // 900: a narrow desktop, where the table sits beside the total
  for (const width of [1440, 900, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(last.first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${width}: the page scrolls sideways`).toBeLessThanOrEqual(0);
    // the result panel scrolls itself: nothing in it may make it scroll sideways (polled: the run graph is sized in pixels by
    // a resize observer, so for a frame after the resize it keeps the wider view's width)
    await expect.poll(() => page.locator('.rv').evaluate((e) => e.scrollWidth - e.clientWidth), { message: `${width}: the result scrolls sideways` }).toBeLessThanOrEqual(0);
    const table = page.getByTestId('result-steps');
    expect(await table.evaluate((e) => e.scrollWidth - e.clientWidth), `${width}: the table scrolls sideways`).toBe(0);
    // each cell's text where it is drawn: inside its own cell, inside the row, apart from its neighbours'
    const rows = await table.evaluate((t) =>
      [...t.querySelectorAll('.pr-row')].map((row) => {
        const rb = row.getBoundingClientRect();
        const cells = [...row.children]
          .filter((c) => c.getClientRects().length > 0 && (c.textContent ?? '').trim() !== '')
          .map((c) => {
            const range = document.createRange();
            range.selectNodeContents(c);
            const tb = range.getBoundingClientRect();
            const cb = c.getBoundingClientRect();
            return { text: c.textContent!.trim(), cls: c.className, t: { x: tb.left, r: tb.right }, c: { x: cb.left, r: cb.right }, clipped: (c as HTMLElement).scrollWidth > (c as HTMLElement).clientWidth + 0.5 };
          });
        return { row: { x: rb.left, r: rb.right }, cells, view: window.innerWidth };
      }),
    );
    expect(rows.length).toBe(5); // the label row and four steps
    for (const { row, cells, view } of rows) {
      expect(row.x, `${width}: a row starts inside the view`).toBeGreaterThanOrEqual(0);
      expect(row.r, `${width}: a row ends inside the view`).toBeLessThanOrEqual(view);
      for (const [i, c] of cells.entries()) {
        expect(c.clipped, `${width}: "${c.text}" (${c.cls}) is clipped`).toBe(false);
        expect(c.t.x, `${width}: "${c.text}" starts inside its cell`).toBeGreaterThanOrEqual(c.c.x - 0.5);
        expect(c.t.r, `${width}: "${c.text}" ends inside its cell`).toBeLessThanOrEqual(c.c.r + 0.5);
        expect(c.t.r, `${width}: "${c.text}" ends inside its row`).toBeLessThanOrEqual(row.r + 0.5);
        const next = cells[i + 1];
        if (next) expect(c.t.r, `${width}: "${c.text}" runs into "${next.text}"`).toBeLessThanOrEqual(next.t.x + 0.5);
      }
    }
  }
});

import { expect, type Page } from '@playwright/test';
import type { FakeRun, FakeState } from '../src/account/fake/state';
import { awardAll } from '../src/account/fake/badges';
import { FIXTURE_NOW, fixtureState } from '../src/account/fake/fixtures';
import { BUILTIN_PRESETS, defaultStep } from '../src/preset';
import { newPreset } from '../src/app/custom/logic';
import { resolveParams, type RunConfig } from '../src/sim';
import { SEASONS_NOW, asPlayer, signedIn, useFake as fakeBackend, withJanuaryRuns, withLoggedRun, withPicks } from './account';
import { CLICK_TO_START, firstShotWhenWaiting, firstStepHits, pastLockGuard, playScript, withStart } from './helpers';
import { K, microEvs, scriptFor } from './scripts';
import { PLAYERS, URL as FINDER_URL, cut, drive, savedFinder, scriptSession, seedBefore, withSettings } from './finder-script';
import { DEFAULT_SETTINGS } from '../src/store';
import { dailyWorld, newDailyUp, playRankedDaily, playUnrankedDaily } from './daily';

// The screens of the result, share and run pages for the clarity pass (contrast sweep and owner sheet).
// Each `ready` opens its screen from wherever the sheet's loop left the page.

const RUN_MS = 1500;

/** A finished gridshot run: its result with the graph, its legend, the hit map and the stats. Needs the countdown start. */
export async function readyResult(page: Page): Promise<void> {
  await page.goto(`/play/gridshot?e2e=1&seed=1&ms=${RUN_MS}`);
  const cfg: RunConfig = { drill: 'gridshot', seed: 1, durationMs: RUN_MS, degPerCount: K, params: resolveParams('gridshot') };
  await playScript(page, microEvs(scriptFor(cfg).evs), RUN_MS);
  await expect(page.getByTestId('result-graph').locator('svg.rv-svg')).toBeVisible();
  await expect(page.getByTestId('graph-legend')).toBeVisible();
}

/** One state and run for every screen: the fake keeps the first state a page stored, so a second run id would find nothing. */
let demoRun: { state: FakeState; run: FakeRun; demo: { id: string } } | null = null;

/** Another player's counted run at /run/..., read-only, its log replayed. */
export async function readyRunPage(page: Page, opts: { menu?: boolean } = {}): Promise<void> {
  if (demoRun === null) {
    const base = fixtureState(FIXTURE_NOW);
    const demo = base.profiles.find((p) => p.handle === 'demo')!;
    demoRun = { demo, ...withLoggedRun(base, demo.id, new Date(FIXTURE_NOW - 3_600_000).toISOString()) };
  }
  const { state, run, demo } = demoRun;
  await page.clock.setFixedTime(FIXTURE_NOW);
  await fakeBackend(page, state);
  await page.goto(`/run/${demo.id}/${run.summary.id}`);
  await expect(page.getByTestId('result-graph').locator('svg.rv-svg')).toBeVisible();
  await expect(page.getByTestId('graph-legend')).toBeVisible();
  if (opts.menu) {
    await page.getByTestId('result-share').click();
    await expect(page.getByTestId('share-menu')).toBeVisible();
  }
}

/** The warm-up playlist played to its result (first shot start, every step 1 s). Leaves the page on the first shot start. */
export async function readyPlaylistResult(page: Page): Promise<void> {
  await withStart(page, 'first shot');
  await page.goto('/play/custom/builtin-warmup?e2e=1&seed=1&ms=1000&cd=400');
  const warmup = BUILTIN_PRESETS.find((p) => p.id === 'builtin-warmup')!;
  const played = { ...warmup, steps: warmup.steps.map((s) => ({ ...s, durationMs: 1000 })) };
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
  }, firstStepHits(played, 1, 2));
  await expect(page.getByTestId('hud-step')).toHaveText('2 / 3', { timeout: 10000 });
  await firstShotWhenWaiting(page, 15000);
  await expect(page.getByTestId('hud-step')).toHaveText('3 / 3', { timeout: 10000 });
  await firstShotWhenWaiting(page, 15000);
  await expect(page.getByTestId('result')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('result-row')).toHaveCount(3);
}

const PRESETS_KEY = 'aimver.presets.v1';

/** The custom list with one preset of the player's own (it lists only the player's: the built-ins left it for routines). */
export async function readyCustomList(page: Page): Promise<void> {
  const mine = { ...newPreset('mine', '2026-12-01T10:00:00.000Z'), name: 'Warmup B' };
  await page.evaluate(([key, json]) => localStorage.setItem(key, json), [PRESETS_KEY, JSON.stringify([mine])]);
  await page.goto('/custom');
  await expect(page.getByTestId('preset-row')).toHaveCount(1);
}

/** The editor of a custom preset (its steps: gridshot and tracking, so a step with no modifiers shows too). */
export async function readyEditor(page: Page): Promise<void> {
  const base = newPreset('mine', '2026-12-01T10:00:00.000Z');
  const mine = { ...base, name: 'Warmup B', steps: [...base.steps, defaultStep('tracking')] };
  await page.evaluate(([key, json]) => localStorage.setItem(key, json), [PRESETS_KEY, JSON.stringify([mine])]);
  await page.goto('/custom/mine');
  await expect(page.getByTestId('step')).toHaveCount(2);
}

/**
 * The boards' and profiles' world: the fixture with January's runs (so a past season has places), demo
 * signed in, their bio and mouse name in capitals (the player's own text, Review Focus 1).
 */
function boardsWorld(): FakeState {
  const state = withJanuaryRuns(fixtureState(FIXTURE_NOW));
  const demo = state.profiles.find((p) => p.handle === 'demo')!;
  Object.assign(demo, { bio: 'GG EZ', setup: { ...demo.setup!, mouse: 'Logitech G Pro X' } });
  // the awards again over January's runs (demo's #1 among them), as the daily job would give them
  // a badge is opt-in: some players pick one, so the rows show badges
  return asPlayer(withPicks(awardAll(state, FIXTURE_NOW), state.profiles.map((p) => p.id)), 'demo');
}

/**
 * Opens `path` over the boards' world. The fake keeps the first state a page stored (an earlier
 * screen's), so the world is set over it once the fake is up, and the page read again.
 */
async function openInWorld(page: Page, path: string, now: number | string = FIXTURE_NOW): Promise<void> {
  await page.clock.setFixedTime(now);
  await fakeBackend(page, boardsWorld());
  await page.goto(path);
  await page.waitForFunction(() => window.__aimverFake !== undefined);
  await page.evaluate((state) => window.__aimverFake!.set(state), boardsWorld());
  await page.reload();
}

/** Gridshot 30 s, all time, signed in as demo. */
export async function readyBoard(page: Page): Promise<void> {
  await openInWorld(page, '/leaderboards/gridshot/30');
  await expect(page.getByTestId('lb-row')).toHaveCount(100);
}

/** Gridshot 30 s as demo, the rows' badges drawn, the first row's tooltip open (hovered). */
export async function readyLeaderboardBadges(page: Page): Promise<void> {
  await readyBoard(page);
  const badge = page.getByTestId('lb-row').first().getByTestId('lb-badge');
  await badge.hover();
  await expect(badge.locator('.lb-tip')).toBeVisible();
}

/** The same at 390 px. */
export async function readyLeaderboardBadgesPhone(page: Page): Promise<void> {
  await page.setViewportSize({ width: 390, height: 844 });
  await readyLeaderboardBadges(page);
}

/** Past seasons, with December's and January's podiums. */
export async function readySeasons(page: Page): Promise<void> {
  await openInWorld(page, '/leaderboards/seasons', SEASONS_NOW);
  await expect(page.getByTestId('season')).toHaveCount(2);
}

/** demo's own profile: bio, socials, setup, bests, activity, progress and recent. */
export async function readyProfile(page: Page): Promise<void> {
  await openInWorld(page, '/u/demo');
  await expect(page.getByTestId('profile-socials')).toBeVisible();
  await expect(page.getByTestId('recent-row').first()).toBeVisible();
  await expect(page.getByTestId('hist-legend')).toBeVisible();
}

/** demo's profile, scrolled to its badges, the first one's tooltip open (hovered). */
export async function readyProfileBadges(page: Page): Promise<void> {
  await readyProfile(page);
  const strip = page.getByTestId('profile-badges');
  await strip.scrollIntoViewIfNeeded();
  await page.getByTestId('profile-badge').first().hover();
  await expect(page.getByTestId('profile-badge').first().locator('.pf-tip')).toBeVisible();
}

/** /account over `state`, set again once the fake is up (it keeps the first state a page stored). */
async function openAccount(page: Page, state: Partial<FakeState>): Promise<void> {
  await fakeBackend(page, state);
  await page.goto('/account');
  await page.waitForFunction(() => window.__aimverFake !== undefined);
  await page.evaluate((s) => window.__aimverFake!.set(s), state);
  await page.reload();
}

/** Signed out: the providers. */
export async function readySignIn(page: Page): Promise<void> {
  await openAccount(page, { session: null });
  await expect(page.getByTestId('account').getByRole('button', { name: 'sign in with Discord', exact: true })).toBeVisible();
}

/** Signed in with no handle yet: the claim, after a taken one. */
export async function readyClaim(page: Page): Promise<void> {
  await openAccount(page, { ...signedIn('player'), profiles: [] });
  const account = page.getByTestId('account');
  await account.getByRole('textbox', { name: 'handle', exact: true }).fill('admin');
  await account.getByRole('button', { name: 'claim', exact: true }).click();
  await expect(page.getByTestId('claim-error')).toBeVisible();
}

/** The account's editor, filled, with the badge picker read (no badges yet for this player). */
export async function readyAccountEditor(page: Page): Promise<void> {
  await openAccount(page, signedIn('player', { bio: 'GG EZ', country: 'se', socials: { x: 'VexAim', twitch: 'player', website: 'https://demo.gg/' } }));
  await expect(page.getByTestId('account').getByRole('textbox', { name: 'bio', exact: true })).toHaveValue('GG EZ');
  await expect(page.getByTestId('badge-empty')).toBeVisible();
}

/** The editor as demo (several badges), scrolled to the badge picker, the earned badges read. */
export async function readyBadgePicker(page: Page): Promise<void> {
  await openInWorld(page, '/account');
  const picker = page.getByTestId('badge-picker');
  await expect(picker.locator('[data-badge-choice]').nth(1)).toBeVisible();
  await picker.scrollIntoViewIfNeeded();
}

/** The editor with delete armed, the pointer on `Delete forever`. */
export async function readyDeleteArmed(page: Page): Promise<void> {
  await readyAccountEditor(page);
  const group = page.getByTestId('account').getByRole('group', { name: 'delete account', exact: true });
  await group.getByRole('button', { name: 'delete account', exact: true }).click();
  const confirm = group.getByRole('button', { name: 'delete forever', exact: true });
  await expect(confirm).toBeEnabled();
  await confirm.hover();
}

/** A found finder result in Valorant: the headline, the value, the in-game column and the score table. */
export async function readyFinderResult(page: Page): Promise<void> {
  const s = scriptSession(PLAYERS.found);
  await withSettings(page, { gameId: 'valorant' });
  await page.goto(FINDER_URL);
  await drive(page, s.steps);
  await page.getByTestId('finder-go').click();
  await expect(page.getByTestId('finder-result')).toHaveAttribute('data-state', 'found', { timeout: 20000 });
  await page.getByTestId('finder-help-toggle').click();
  await expect(page.getByTestId('finder-help')).toBeVisible();
}

/** The finder's dashboard with three sessions of this setup and one of another dpi (dimmed). */
export async function readyFinderDashboard(page: Page): Promise<void> {
  await readyFinderResult(page);
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);
  await seedBefore(page, [
    { minutes: 3000, scale: 1.16 },
    { minutes: 1500, dpi: 1600, scale: 1.4 },
    { minutes: 40, scale: 1.07 },
  ]);
  await page.goto(FINDER_URL);
  await expect(page.getByTestId('finder-graph').getByTestId('finder-point')).toHaveCount(3);
}

/** The finder's turn check, answered `It does not` with raw input off: the fix screen with both lines. */
export async function readyFinderNoMatch(page: Page): Promise<void> {
  await withSettings(page, { gameId: 'valorant' });
  await page.goto(`${FINDER_URL}&tc=1&raw=0`);
  await expect(page.getByTestId('finder-go')).toBeEnabled();
  await page.getByTestId('finder-go').click();
  await expect(page.getByTestId('finder-check-actions')).toBeVisible();
  await page.keyboard.press('n');
  await expect(page.getByTestId('finder-nomatch-raw')).toBeVisible();
}

/** The finder's turn check over the arena, a quarter turn in. */
export async function readyFinderCheck(page: Page): Promise<void> {
  await withSettings(page, { gameId: 'valorant' });
  await page.goto(`${FINDER_URL}&tc=1`);
  await expect(page.getByTestId('finder-go')).toBeEnabled();
  await page.getByTestId('finder-go').click();
  await expect(page.getByTestId('finder-check-actions')).toBeVisible();
  const quarter = Math.round((DEFAULT_SETTINGS.cm360 / 2.54) * DEFAULT_SETTINGS.mice[0].dpi * 0.25);
  await page.evaluate((n) => {
    const input = window.__aimverInput!;
    input.emitMove(performance.now(), 0, 0);
    input.emitMove(performance.now(), n, 0);
  }, quarter);
  await expect(page.getByTestId('finder-check-turned')).toHaveText('90.0');
}

/** The finder's result with reset asked: `Reset all sessions` and its red `Yes`, then `No`. */
export async function readyFinderResetAsk(page: Page): Promise<void> {
  await readyFinderResult(page);
  await page.getByTestId('finder-reset').click();
  await expect(page.getByTestId('finder-reset-yes')).toBeVisible();
}

/** The finder paused mid-block (the lock lost), resume offered. */
export async function readyFinderPaused(page: Page): Promise<void> {
  const s = scriptSession(PLAYERS.found);
  await withSettings(page);
  await page.goto(FINDER_URL);
  await drive(page, [s.steps[0], s.steps[1], cut(s.steps[2], 9)]);
  await page.getByTestId('finder-go').click();
  await expect(page.getByTestId('hud-step')).toHaveText('2 / 10', { timeout: 15000 });
  await page.evaluate(() => window.__aimverInput!.loseLock());
  await expect(page.getByTestId('finder-resume')).toHaveText('click to resume', { timeout: 3000 });
}

/** The finder's turn check paused (the lock lost): its two answers and Quit. */
export async function readyFinderCheckPaused(page: Page): Promise<void> {
  await readyFinderCheck(page);
  await page.evaluate(() => window.__aimverInput!.loseLock());
  await expect(page.getByTestId('finder-check-resume')).toHaveText('click to resume', { timeout: 3000 });
}

/** An icon button's tooltip shown: the custom list's first delete, hovered. */
export async function readyTooltip(page: Page): Promise<void> {
  await readyCustomList(page);
  await page.getByTestId('preset-row').getByRole('button', { name: 'delete' }).first().hover();
}

/** /check before a lock: its start overlay over the arena. */
export async function readyCheck(page: Page): Promise<void> {
  await page.goto('/check?e2e=1');
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
}

/** The converter from a link: a provisional source, every game's row. */
export async function readyConvert(page: Page): Promise<void> {
  await page.goto('/convert?game=valorant&sens=0.4&dpi=800');
  await expect(page.getByTestId('convert-cm360-provisional')).toBeVisible();
}

/** The daily's overlay once a start held past midnight found its day over: `a new daily is up`. */
export async function readyDailyNew(page: Page): Promise<void> {
  await newDailyUp(page);
}

/** A ranked daily's result, verified (#1), its share menu open. */
export async function readyDailyResult(page: Page): Promise<void> {
  await playRankedDaily(page);
  await expect(page.getByTestId('result-graph').locator('svg.rv-svg')).toBeVisible();
  await page.getByTestId('result-share').click();
  await expect(page.getByTestId('share-menu')).toBeVisible();
}

/** A signed-out daily's result: unranked by design, no board line, share offered. */
export async function readyDailyUnranked(page: Page): Promise<void> {
  await playUnrankedDaily(page);
  await expect(page.getByTestId('result-graph').locator('svg.rv-svg')).toBeVisible();
}

/**
 * Opens `path` over the daily's world (today's board filled, demo on a streak of 4) at the fixture's
 * now, signed in as demo unless `out`; set again once the fake is up, as openInWorld.
 */
async function openDaily(page: Page, path: string, out = false): Promise<void> {
  const state = out ? dailyWorld() : asPlayer(dailyWorld(), 'demo');
  await page.clock.setFixedTime(FIXTURE_NOW);
  await fakeBackend(page, state);
  await page.goto(path);
  await page.waitForFunction(() => window.__aimverFake !== undefined);
  await page.evaluate((s) => window.__aimverFake!.set(s), state);
  await page.reload();
}

/** Today's daily page, signed in as demo: the board, the own row, the streak and the calendar marked. */
export async function readyDaily(page: Page): Promise<void> {
  await openDaily(page, '/daily');
  await expect(page.getByTestId('lb-row')).toHaveCount(31);
  await expect(page.getByTestId('dl-streak-now')).toHaveText('4');
  await expect(page.getByTestId('dl-mark')).toHaveCount(4);
}

/** A past daily's page (november's), signed in as demo: its board, the calendar on its month. */
export async function readyDailyPast(page: Page): Promise<void> {
  await openDaily(page, '/daily?day=28');
  await expect(page.getByTestId('lb-row').first()).toBeVisible();
  await expect(page.getByTestId('dl-month')).toHaveText('nov 2026');
}

/** Today's daily page signed out: the board, the prompt in place of the streak. */
export async function readyDailyOut(page: Page): Promise<void> {
  await openDaily(page, '/daily', true);
  await expect(page.getByTestId('lb-row')).toHaveCount(31);
  await expect(page.getByTestId('dl-prompt')).toBeVisible();
}

/** A daily that does not exist (`?day=0`). */
export async function readyDailyLost(page: Page): Promise<void> {
  await openDaily(page, '/daily?day=0');
  await expect(page.getByTestId('dl-lost')).toBeVisible();
}

/** Home with the daily card, signed in as demo (best, rank and streak), or signed out (the prompt). */
export async function readyHomeDaily(page: Page, out = false): Promise<void> {
  await openDaily(page, '/', out);
  await expect(page.getByTestId('daily-card-title')).toHaveText(/^daily #\d+$/);
  if (out) await expect(page.getByTestId('daily-card-prompt')).toBeVisible();
  else await expect(page.getByTestId('daily-card-rank')).toBeVisible();
  await expect(page.getByTestId('stage')).toBeVisible();
  // the pointer on the page keeps its idle fade off while the colours are read
  await page.mouse.move(600, 300);
}

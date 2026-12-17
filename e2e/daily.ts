import { expect, type Page } from '@playwright/test';
import { FAKE_DAILY_SECRET } from '../src/account/fake/server';
import type { FakeState } from '../src/account/fake/state';
import { addDays, dailyConfig, dailyDate, dailyFor, dailyNumber, type DailyDef, type DailyToday } from '../src/daily/def';
import { easternDay, easternMidnight, nextEasternMidnight } from '../src/time/eastern';
import { randomUUID } from 'node:crypto';
import { FIXTURE_NOW, fixtureState } from '../src/account/fake/fixtures';
import { FIXTURE_DAILY_EPOCH, type FakeDaily, type FakeRun } from '../src/account/fake/state';
import { RULES_VERSION, type DrillId } from '../src/sim';
import { dailyKey, dailySeed } from '../src/daily/seed';
import type { TwistId } from '../src/daily/twists';
import { DEFAULT_SETTINGS, SETTINGS_KEY } from '../src/store';
import { TICKETS_KEY } from '../src/sync/tickets';
import { asPlayer, fixture, useFake as fakeBackend } from './account';
import { playScript } from './helpers';
import { K, clickScript, microEvs, type Ev } from './scripts';

// The daily play page against the fake: a day picked so its daily is gridshot 15 s with a twist a
// scripted clicking run plays as written, the fake's clock moved onto it, and the run built ahead.

export const DAY_MS = 86_400_000;
/** The fake's day 1 in these tests (set on the state, so a change of the fixture's default changes nothing). */
export const EPOCH = '2026-11-01';
export const DAILY_PLAY = '/play/daily?e2e=1';
/** Twists a scripted clicking run plays as written (mirrored flips the aim; one miss would end it). */
const CLICK_TWISTS: readonly TwistId[] = ['tiny', 'shrinking', 'short', 'moving'];

/** The first day from today on (Eastern) whose daily is gridshot 15 s with a click twist. */
function pickDay(): DailyDef {
  const today = easternDay(Date.now());
  for (let i = 0; i < 2000; i++) {
    const d = dailyFor(addDays(today, i)!, EPOCH);
    if (d && d.drill === 'gridshot' && d.durationMs === 15000 && CLICK_TWISTS.includes(d.twist)) return d;
  }
  throw new Error('no gridshot 15 s daily with a click twist');
}

export const DEF = pickDay();

/** The fake's clock at `hh:mm:ss` Eastern on the picked day (counted from its midnight; fine for times well inside the day), as a skew from now. */
export const skewTo = (hms: string) => easternMidnight(DEF.date) + Date.parse(`1970-01-01T${hms}.000Z`) - Date.now();

/** The fake's clock `ms` before the picked day ends (Eastern midnight, 23 or 25 h days included), as a skew from now. */
export const skewBeforeEnd = (ms: number) => nextEasternMidnight(easternMidnight(DEF.date)) - ms - Date.now();

/** The picked daily with the fake's seed. */
export async function dailyToday(): Promise<DailyToday> {
  return { ...DEF, seed: await dailySeed(await dailyKey(FAKE_DAILY_SECRET), DEF.date) };
}

/** The daily's run as the page builds it, on whole microseconds. */
export async function dailyScript(): Promise<{ evs: Ev[]; score: number }> {
  const s = clickScript(dailyConfig(await dailyToday(), K));
  return { evs: microEvs(s.evs), score: s.score };
}

/** The default settings under the countdown start (playScript), unless the page has its own. */
export async function countdownSettings(page: Page): Promise<void> {
  const value = JSON.stringify({ ...DEFAULT_SETTINGS, start: 'countdown' });
  await page.addInitScript(([key, v]) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, v);
  }, [SETTINGS_KEY, value] as const);
}

/** The fixture's boards, with the fake's day the picked one (at noon unless said). */
export function dailyState(over: Partial<FakeState> = {}, at = '12:00:00'): FakeState {
  return { ...fixture(), dailyEpoch: EPOCH, skewMs: skewTo(at), ...over };
}

/** Steers the fake from the page, once its backend has loaded. */
export async function steerFake(page: Page, change: { set?: Record<string, unknown>; advance?: number }): Promise<void> {
  await page.waitForFunction(() => window.__aimverFake !== undefined);
  await page.evaluate(({ set, advance }) => {
    const f = window.__aimverFake!;
    if (set) f.set(set);
    if (advance) f.advance(advance);
  }, change);
}

/** Waits until the pool holds a daily ticket. */
export async function dailyPooled(page: Page): Promise<void> {
  await page.waitForFunction(
    (key) => {
      const pool = JSON.parse(localStorage.getItem(key) ?? 'null') as { tickets: { ticket: { daily?: number } }[] } | null;
      return pool !== null && pool.tickets.some((t) => t.ticket.daily !== undefined);
    },
    TICKETS_KEY,
    { timeout: 15000 },
  );
}

/** Signed in as the fixture's player with no runs, a ranked daily played to its verdict (#1). Answers the state it started from. */
export async function playRankedDaily(page: Page): Promise<FakeState> {
  const before = asPlayer(dailyState(), 'empty');
  await countdownSettings(page);
  await fakeBackend(page, before);
  await page.goto(DAILY_PLAY);
  await expect(page.getByTestId('overlay').getByRole('heading', { level: 1 })).toHaveText(`daily #${DEF.number}`);
  await dailyPooled(page);
  // the ticket's run must outlast it on the fake's clock
  await steerFake(page, { advance: 20000 });
  await playScript(page, (await dailyScript()).evs, DEF.durationMs);
  await expect(page.getByTestId('result-board')).toHaveText('#1', { timeout: 15000 });
  return before;
}

/** Signed out, the daily played unranked to its result. */
export async function playUnrankedDaily(page: Page): Promise<void> {
  await countdownSettings(page);
  await fakeBackend(page, dailyState());
  await page.goto(DAILY_PLAY);
  await expect(page.getByTestId('overlay').getByRole('heading', { level: 1 })).toHaveText(`daily #${DEF.number}`);
  await playScript(page, (await dailyScript()).evs, DEF.durationMs);
}

/**
 * Signed in, a start held on its ticket past Eastern midnight: the overlay comes back with the next daily and
 * `a new daily is up`. Answers the state it started from.
 */
export async function newDailyUp(page: Page): Promise<FakeState> {
  await countdownSettings(page);
  // the mint held from the start: the pool never fills before the click
  const before = asPlayer(dailyState({ ticketsHeld: true, skewMs: skewBeforeEnd(60_000) }), 'empty');
  await fakeBackend(page, before);
  await page.goto(DAILY_PLAY);
  await expect(page.getByTestId('overlay').getByRole('heading', { level: 1 })).toHaveText(`daily #${DEF.number}`);
  await steerFake(page, {});
  // once the start waits for its ticket, the clock goes past midnight and the mint goes
  await page.evaluate(() => {
    const cue = document.querySelector('[data-testid="start-cue"]')!;
    new MutationObserver(() => {
      if (cue.textContent !== 'ranking…') return;
      window.__aimverFake!.advance(120_000);
      window.__aimverFake!.set({ ticketsHeld: false });
    }).observe(cue, { childList: true, characterData: true, subtree: true });
  });
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('overlay-flag')).toHaveText('a new daily is up', { timeout: 10000 });
  return before;
}

// The daily page's world: the fixture (FIXTURE_NOW, daily #34 of the fixture's epoch, its daily runs on
// the ten days before) with today's board filled.

/** Today's daily number at FIXTURE_NOW. */
export const BOARD_TODAY = dailyNumber(easternDay(FIXTURE_NOW), FIXTURE_DAILY_EPOCH);
const TODAY = BOARD_TODAY;

/** A score of `drill` at `k` of its usual range (0 to 1, more is over it). */
export function scoreAt(drill: DrillId, k: number): number {
  if (drill === 'flicks') return Math.round((1.5 + k * 3) * 100) / 100;
  if (drill === 'tracking') return Math.round((35 + k * 55) * 10) / 10;
  return Math.round(2500 + k * 5000);
}

/** A daily run of `userId` on `day` into the state at `k` of its drill's range: its unverified runs row (hidden when asked) and its verdict (held when asked). */
export function addDaily(s: FakeState, userId: string, day: number, k: number, o: { held?: boolean; hidden?: boolean; id?: string } = {}): string {
  const def = dailyFor(dailyDate(day, FIXTURE_DAILY_EPOCH)!, FIXTURE_DAILY_EPOCH)!;
  const score = scoreAt(def.drill, k);
  const id = o.id ?? randomUUID();
  const at = new Date(Date.parse(def.date) + 3_600_000 + Math.round(k * 1_000_000)).toISOString();
  const run: FakeRun = {
    userId,
    summary: {
      id, at, drill: def.drill, durationMs: def.durationMs, seed: 1, score, hits: 10, shots: 12, accuracy: 10 / 12,
      mouseId: 'm', mouseName: 'm', dpi: 800, cm360: 30, gameId: null, raw: true, rules: RULES_VERSION, twist: def.twist, daily: day,
    },
    verified: false,
    held: false,
    hidden: o.hidden ?? false,
    logPath: null,
    updatedAt: at,
  };
  const verdict: FakeDaily = { userId, runId: id, day, at, score, accuracy: run.summary.accuracy, cm360: 30, held: o.held ?? false };
  s.runs.push(run);
  s.daily = [...(s.daily ?? []), verdict];
  return id;
}

export const idOf = (s: FakeState, handle: string) => s.profiles.find((p) => p.handle === handle)!.id;

/**
 * The fixture with today's board: 30 players, a held verdict and a hidden run each over the top (both
 * absent), and demo played today (12th) and the three days before (a streak of 4, best 4), with two
 * runs today (its best counts).
 */
export function dailyWorld(): FakeState {
  const s = fixtureState(FIXTURE_NOW);
  const others = s.profiles.filter((p) => !['demo', 'empty', 'quiet'].includes(p.handle) && !p.banned).slice(20, 50);
  others.forEach((p, i) => addDaily(s, p.id, TODAY, 0.95 - i * 0.03));
  addDaily(s, others[0].id, TODAY, 3, { held: true });
  addDaily(s, others[1].id, TODAY, 2, { hidden: true });
  const demo = idOf(s, 'demo');
  addDaily(s, demo, TODAY, 0.55);
  addDaily(s, demo, TODAY, 0.61);
  for (const back of [1, 2, 3]) addDaily(s, demo, TODAY - back, 0.7 - back * 0.1);
  return s;
}


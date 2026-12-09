import { describe, expect, it } from 'vitest';
import { finderCardOf } from '../account/profile';
import { labelCaseOk } from '../app/copy';
import { dateLabel } from '../app/history/logic';
import { finderCardView } from '../app/home/finder';
import { getGame, sensFromCm360 } from '../sens';
import { DEFAULT_SETTINGS, type FinderSession, type Settings } from '../store';
import { FINDER_RULES } from './block';
import type { FinderEstimate, SensRow } from './estimate';
import { BLOCKS_PER_SESSION } from './plan';
import type { FinderBlockRecord } from './record';
import { ENOUGH_SESSIONS, HOW_IT_WORKS, SCORE_HELP, currentEstimate, dashboardView, estimateValue, fmtSens, historyWord, holdsCm360, inGameLabel, inGameSens, playerContext, rangeText, resultView, resultWords, roundCm, rowViews, sessionsLabel, turnInstruction, FIX_SETUP, NO_POOLED_SESSIONS, TURN_WHY, TURN_ANSWERS, TURN_PAUSED_HEADING, type PlayerContext } from './view';

const VALORANT = getGame('valorant')!;
const FORTNITE = getGame('fortnite')!;

function est(over: Partial<FinderEstimate>): FinderEstimate {
  return {
    state: 'found',
    edge: null,
    cm360: 33.74,
    low: 31.52,
    high: 36.98,
    lowOpen: false,
    highOpen: false,
    canContinue: true,
    refits: 1000,
    inRange: 990,
    slower: 5,
    faster: 5,
    testedMin: 22.11,
    testedMax: 52.28,
    fit: { a: -1, b: 0, d: 0, offsets: [0], xMean: 3.5, indexMean: 4.5, vertexCm: 33.74, vaa: 0, vbb: 0, vab: 0 },
    blocks: [],
    next: { state: 'found', estimate: 33.74 },
    ...over,
  };
}

const row = (cm: number, tp: number, over: Partial<SensRow> = {}): SensRow => ({
  cm360: cm,
  blocks: 2,
  throughput: tp,
  corrections: 0.4321,
  overshootShare: 0.456,
  clickSpeed: 12.6,
  settleMs: 80,
  flagged: 0,
  best: false,
  ...over,
});
const ROWS = [row(22.11, 4.1), row(27.42, 4.6), row(34, 5.2, { best: true }), row(42.16, 4.9, { flagged: 1 }), row(52.28, 4.0)];

/** Every text a view holds: labels and numbers only. */
function texts(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(texts);
  if (v && typeof v === 'object') return Object.values(v).flatMap(texts);
  return [];
}

describe('in-game label', () => {
  it("names the player's game with its sens unit, a percent game's '%'; null without a game", () => {
    expect(inGameLabel({ gameId: 'valorant', dpi: 800, cm360: 34 })).toEqual({ game: getGame('valorant')!.name, unit: '' });
    expect(inGameLabel({ gameId: 'fortnite', dpi: 800, cm360: 34 })).toEqual({ game: getGame('fortnite')!.name, unit: '%' });
    expect(inGameLabel({ gameId: null, dpi: 800, cm360: 34 })).toBeNull();
    expect(inGameLabel({ gameId: 'no-such-game', dpi: 800, cm360: 34 })).toBeNull();
  });
});

describe('result view', () => {
  it('found: the estimate to 0.1, its likely range, use and next session, the in-game value and range for the game', () => {
    const v = resultView(est({}), ROWS, { gameId: 'valorant', dpi: 800, cm360: 34 }, 1);
    expect(v.state).toBe('found');
    expect(v.value).toBe('33.7');
    expect(v.useCm360).toBe(33.7);
    expect(v.range).toEqual({ low: '31.5', high: '37.0', lowOpen: false, highOpen: false });
    expect(v.bound).toBeNull();
    expect(v.actions).toEqual({ use: true, next: true });
    expect(v.pick).toBeNull();
    const s = (cm: number) => fmtSens(sensFromCm360(VALORANT, cm, 800));
    // The value is the sens of what `use` sets; more cm/360 is less sens, so the range's ends swap.
    expect(v.inGame).toEqual({ game: 'Valorant', unit: '', value: s(33.7), range: { low: s(36.98), high: s(31.52), lowOpen: false, highOpen: false }, bound: null });
    expect(Number(v.inGame!.range!.low)).toBeLessThan(Number(v.inGame!.range!.high));
    expect(v.sessions).toBe(1);
  });

  it('flat with the current cm/360 inside the range: keep it, its in-game value, the range, use (a confirm) and next session', () => {
    const v = resultView(est({ state: 'flat', cm360: 30.2, low: 22.11, high: 41.3, lowOpen: true, highOpen: false }), ROWS, { gameId: 'fortnite', dpi: 1600, cm360: 36.25 }, 3);
    expect(v.pick).toBe('keep');
    expect(v.value).toBe('36.3');
    expect(v.useCm360).toBe(36.25);
    expect(v.range).toEqual({ low: '22.1', high: '41.3', lowOpen: true, highOpen: false });
    expect(v.actions).toEqual({ use: true, next: true });
    const s = (cm: number) => fmtSens(sensFromCm360(FORTNITE, cm, 1600));
    // An open low cm/360 end is an open high sens end.
    expect(v.inGame).toEqual({ game: 'Fortnite', unit: '%', value: s(36.25), range: { low: s(41.3), high: s(22.11), lowOpen: false, highOpen: true }, bound: null });
    expect(v.sessions).toBe(3);
  });

  it('flat: an open end reaches past the tested bound, so a current value beyond it is kept', () => {
    const v = resultView(est({ state: 'flat', low: 22.11, high: 41.3, lowOpen: true, highOpen: false }), ROWS, { gameId: null, dpi: 800, cm360: 15 }, 1);
    expect(v.pick).toBe('keep');
    expect(v.value).toBe('15.0');
  });

  it('flat with the current cm/360 outside the range: the estimate when the range is closed on both sides, else the nearer end, to 0.1, with use and next session', () => {
    // closed on both sides: the fit peaks inside the range, so the peak is bracketed and the estimate is offered
    const above = resultView(est({ state: 'flat', low: 24.36, high: 41.34, lowOpen: false, highOpen: false }), ROWS, { gameId: null, dpi: 800, cm360: 60 }, 1);
    expect(above.pick).toBe('peak');
    expect(above.value).toBe('33.7');
    expect(above.useCm360).toBe(33.7);
    expect(above.words.valueWord).toBe('try');
    expect(above.actions).toEqual({ use: true, next: true });
    // open on the far side: only the direction is known, so the nearer end
    const below = resultView(est({ state: 'flat', low: 24.36, high: 41.34, lowOpen: false, highOpen: true }), ROWS, { gameId: null, dpi: 800, cm360: 20 }, 1);
    expect(below.pick).toBe('nearest');
    expect(below.useCm360).toBe(24.4);
    const farOpen = resultView(est({ state: 'flat', low: 24.36, high: 41.34, lowOpen: true, highOpen: false }), ROWS, { gameId: null, dpi: 800, cm360: 60 }, 1);
    expect(farOpen.pick).toBe('nearest');
    expect(farOpen.useCm360).toBe(41.3);
    expect(farOpen.words.valueWord).toBe('try');
  });

  it('edge: the side, and the tested end it lies past as the value to try, with use and next session', () => {
    const slower = resultView(est({ state: 'edge', edge: 'slower', cm360: 52.28 }), ROWS, { gameId: 'valorant', dpi: 800, cm360: 34 }, 1);
    expect(slower.edge).toBe('slower');
    expect(slower.pick).toBe('edge');
    expect(slower.value).toBe('52.3');
    expect(slower.useCm360).toBe(52.3);
    expect(slower.words).toMatchObject({ headline: 'your best is slower', valueWord: 'try', progress: 'the next session tests slower sens' });
    expect(slower.range).toBeNull();
    expect(slower.bound).toEqual({ low: '', high: '52.3', lowOpen: false, highOpen: true });
    expect(slower.actions).toEqual({ use: true, next: true });
    expect(slower.inGame!.value).toBe(fmtSens(sensFromCm360(VALORANT, 52.3, 800)));
    expect(slower.inGame!.bound).toEqual({ low: fmtSens(sensFromCm360(VALORANT, 52.28, 800)), high: '', lowOpen: true, highOpen: false });
    const faster = resultView(est({ state: 'edge', edge: 'faster', cm360: 22.11 }), ROWS, { gameId: null, dpi: 800, cm360: 34 }, 1);
    expect(faster).toMatchObject({ pick: 'edge', value: '22.1', useCm360: 22.1 });
  });

  it('edge: a player already at or past the tested end keeps theirs', () => {
    const slower = est({ state: 'edge', edge: 'slower', cm360: 52.28 });
    expect(resultView(slower, ROWS, { gameId: null, dpi: 800, cm360: 60 }, 1)).toMatchObject({ pick: 'keep', value: '60.0', useCm360: 60 });
    expect(resultView(slower, ROWS, { gameId: null, dpi: 800, cm360: 52.28 }, 1)).toMatchObject({ pick: 'keep', useCm360: 52.28 });
    const faster = est({ state: 'edge', edge: 'faster', cm360: 22.11 });
    expect(resultView(faster, ROWS, { gameId: null, dpi: 800, cm360: 18 }, 1)).toMatchObject({ pick: 'keep', useCm360: 18 });
    expect(resultView(faster, ROWS, { gameId: null, dpi: 800, cm360: 18 }, 1).words.valueWord).toBe('keep');
  });

  it('edge at the slowest or fastest sens allowed: read like flat, the current value kept inside the range, else its nearer end (never the bound)', () => {
    const atBound = est({ state: 'edge', edge: 'faster', cm360: 10, testedMin: 10, low: 10, high: 14.2, lowOpen: true, highOpen: false, canContinue: false });
    const outside = resultView(atBound, ROWS, { gameId: null, dpi: 800, cm360: 34 }, 2);
    expect(outside.bound).toEqual({ low: '10.0', high: '', lowOpen: true, highOpen: false });
    expect(outside).toMatchObject({ pick: 'nearest', value: '14.2', useCm360: 14.2 });
    expect(outside.words).toMatchObject({ valueWord: 'try', progress: null });
    expect(outside.actions).toEqual({ use: true, next: true });
    expect(outside.inGame).toBeNull();
    expect(resultView(atBound, ROWS, { gameId: null, dpi: 800, cm360: 12 }, 2)).toMatchObject({ pick: 'keep', useCm360: 12 });
    // closed on both sides it is still the nearer end: at the bound the estimate is the bound itself
    const closed = est({ state: 'edge', edge: 'slower', cm360: 120, testedMax: 120, low: 88.4, high: 118, lowOpen: false, highOpen: false, canContinue: false });
    expect(resultView(closed, ROWS, { gameId: null, dpi: 800, cm360: 60 }, 2)).toMatchObject({ pick: 'nearest', useCm360: 88.4 });
  });

  it('edge with no valid current cm/360: no value, the tested end after its word', () => {
    const v = resultView(est({ state: 'edge', edge: 'slower', cm360: 120, testedMax: 120, canContinue: false }), ROWS, { gameId: null, dpi: 800, cm360: NaN }, 1);
    expect(v).toMatchObject({ pick: null, value: null, useCm360: null });
    expect(v.words.valueWord).toBe('slower than');
    expect(v.actions).toEqual({ use: false, next: true });
  });

  it('no game, no in-game value', () => {
    expect(resultView(est({}), ROWS, { gameId: null, dpi: 800, cm360: 34 }, 1).inGame).toBeNull();
    expect(resultView(est({}), ROWS, { gameId: 'nope', dpi: 800, cm360: 34 }, 1).inGame).toBeNull();
  });

  it('the diagnostics row: per tested value, in order, numbers only, the best and flagged marked, a mark sized by throughput', () => {
    const r = rowViews(ROWS);
    expect(r.map((x) => x.cm)).toEqual(['22.1', '27.4', '34.0', '42.2', '52.3']);
    expect(r[2]).toEqual({ cm: '34.0', throughput: '5.20', corrections: '0.43', overshoot: '46', clickSpeed: '13', best: true, flagged: false, mark: 1 });
    expect(r[3].flagged).toBe(true);
    expect(r[4].mark).toBe(0);
    expect(r[1].mark).toBeCloseTo(0.5, 12);
    const none = rowViews([row(30, NaN, { corrections: NaN, overshootShare: NaN, clickSpeed: NaN })]);
    expect(none[0]).toMatchObject({ throughput: '-', corrections: '-', overshoot: '-', clickSpeed: '-' });
  });

  it("marks a value flagged when the estimate halved one of the latest session's blocks there, whatever the rows say", () => {
    const b = (session: number, cm360: number, flagged: boolean) => ({ session, index: 0, cm360, throughput: 4, missShare: 0, flagged, sessionWeight: 1, weight: flagged ? 0.5 : 1 });
    const pooled = est({ blocks: [b(0, 22.11, true), b(0, 34, false), b(1, 34, true), b(1, 42.16, false), b(1, 22.11, false)] });
    const v = resultView(pooled, ROWS, { gameId: null, dpi: 800, cm360: 34 }, 2);
    expect(v.rows.map((r) => r.flagged)).toEqual([false, false, true, false, false]);
  });

  it('holds labels and numbers only', () => {
    for (const v of [
      resultView(est({}), ROWS, { gameId: 'valorant', dpi: 800, cm360: 34 }, 1),
      resultView(est({ state: 'flat', lowOpen: true }), ROWS, { gameId: 'fortnite', dpi: 800, cm360: 34 }, 1),
      resultView(est({ state: 'edge', edge: 'faster' }), ROWS, { gameId: 'cs2', dpi: 800, cm360: 34 }, 1),
    ]) {
      for (const t of texts(v)) {
        expect(t).toMatch(/^[A-Za-z0-9 .%-]*$/);
        expect(labelCaseOk(t), t).toBe(true);
      }
    }
  });

  it('rounds the value to the 0.1 settings show', () => {
    expect(roundCm(33.75)).toBe(33.8);
    expect(roundCm(33.74)).toBe(33.7);
  });
});

describe('result marks', () => {
  const ctx = { gameId: null, dpi: 800, cm360: 34 };

  it('a result is final: no days, no early, after any session', () => {
    for (const state of ['found', 'flat', 'edge'] as const) {
      const v = resultView(est({ state, edge: state === 'edge' ? 'slower' : null }), ROWS, ctx, 1, { rawOff: false });
      expect(v).not.toHaveProperty('days');
      expect(v).not.toHaveProperty('early');
      expect(v.actions.use).toBe(true);
    }
  });

  it('raw off when a pooled session was played without raw input', () => {
    expect(resultView(est({}), ROWS, ctx, 2, { rawOff: true }).rawOff).toBe(true);
    expect(resultView(est({}), ROWS, ctx, 2, { rawOff: false }).rawOff).toBe(false);
  });

  it('without marks, no raw off', () => {
    const v = resultView(est({}), ROWS, ctx, 1);
    expect(v).toMatchObject({ rawOff: false });
  });

  it('holds labels and numbers only', () => {
    const v = resultView(est({}), ROWS, ctx, 1, { rawOff: true });
    for (const t of texts(v)) {
      expect(t).toMatch(/^[A-Za-z0-9 .%/-]*$/);
      expect(labelCaseOk(t), t).toBe(true);
    }
  });
});

describe('estimate value', () => {
  const ctx = { gameId: 'valorant', dpi: 800, cm360: 34 };

  it('found: the estimate to 0.1, what use sets, and its in-game value', () => {
    expect(estimateValue(est({}), ctx)).toEqual({ pick: null, useCm360: 33.7, value: '33.7', inGame: inGameSens(ctx, 33.7) });
  });

  it('flat: the current cm/360 kept when inside the range, else the estimate (range closed on both sides) or the nearer end', () => {
    const flat = est({ state: 'flat', low: 24.36, high: 41.34 });
    expect(estimateValue(flat, ctx)).toEqual({ pick: 'keep', useCm360: 34, value: '34.0', inGame: inGameSens(ctx, 34) });
    expect(estimateValue(flat, { ...ctx, cm360: 60 })).toEqual({ pick: 'peak', useCm360: 33.7, value: '33.7', inGame: inGameSens(ctx, 33.7) });
    expect(estimateValue({ ...flat, lowOpen: true }, { ...ctx, cm360: 60 })).toEqual({ pick: 'nearest', useCm360: 41.3, value: '41.3', inGame: inGameSens(ctx, 41.3) });
  });

  it('edge: the tested end; no valid current cm/360: no value; no game: no in-game value', () => {
    const edge = est({ state: 'edge', edge: 'slower', cm360: 52.28 });
    expect(estimateValue(edge, ctx)).toEqual({ pick: 'edge', useCm360: 52.3, value: '52.3', inGame: inGameSens(ctx, 52.3) });
    expect(estimateValue(edge, { ...ctx, cm360: NaN })).toEqual({ pick: null, useCm360: null, value: null, inGame: null });
    expect(estimateValue(est({}), { ...ctx, gameId: null }).inGame).toBeNull();
  });

  it('is what the result view shows', () => {
    for (const e of [est({}), est({ state: 'flat', low: 24.36, high: 41.34 }), est({ state: 'edge', edge: 'faster' })]) {
      for (const cm360 of [34, 60]) {
        const c = { ...ctx, cm360 };
        const v = estimateValue(e, c);
        const r = resultView(e, ROWS, c, 1);
        expect([r.pick, r.useCm360, r.value, r.inGame?.value ?? null]).toEqual([v.pick, v.useCm360, v.value, v.inGame]);
      }
    }
  });
});

/** Settings whose game, active mouse's dpi and cm/360 are the context's. */
function settingsAt(ctx: PlayerContext): Settings {
  return { ...DEFAULT_SETTINGS, gameId: ctx.gameId, cm360: ctx.cm360, mice: [{ id: 'm', name: 'mouse', dpi: ctx.dpi }], activeMouseId: 'm' };
}

describe('dashboard view', () => {
  const NOW = new Date(2026, 11, 5, 12, 0);
  const CTX = { gameId: null, dpi: 800, cm360: 34 };
  const flicks = () => ({ distanceDeg: [10, 12, 14], mtMs: [300, 320, 340], errDeg: [0.1, -0.1, 0], hit: [1, 1, 1] });
  /** A block the estimate keeps (complete, two scored flicks, a return for each). */
  const block = (index: number) => ({ index, cm360: 30, unscored: 1, ...flicks(), returns: flicks(), complete: true }) as unknown as FinderBlockRecord;
  let clock = 0;
  /** A stored session, played in order: each one a minute after the last. */
  const session = (id: string, result: FinderEstimate | null, over: Partial<FinderSession> = {}): FinderSession => ({
    id,
    at: new Date(2026, 11, 4, 20, clock++).toISOString(),
    rules: FINDER_RULES,
    seed: 1,
    centre: 34,
    ratio: 1.2,
    values: [],
    order: [],
    warmupLogId: null,
    blocks: Array.from({ length: BLOCKS_PER_SESSION }, (_, i) => block(i)),
    result,
    mouseId: 'm',
    dpi: 800,
    raw: true,
    gameId: null,
    ...over,
  });

  it('your sens carries the game id and dpi for a link into the converter, null without a game', () => {
    expect(dashboardView(settingsAt({ gameId: 'valorant', dpi: 1600, cm360: 34 }), [], null, NOW).yours).toMatchObject({ gameId: 'valorant', dpi: 1600 });
    expect(dashboardView(settingsAt({ gameId: null, dpi: 800, cm360: 34 }), [], null, NOW).yours).toMatchObject({ gameId: null, dpi: 800 });
  });

  it('no sessions: no estimate, no points, no rows; your sens from settings', () => {
    const v = dashboardView(settingsAt({ gameId: 'valorant', dpi: 800, cm360: 34 }), [], null, NOW);
    expect(v.estimate).toBeNull();
    expect(v.points).toEqual([]);
    expect(v.rows).toEqual([]);
    expect(v.sessions).toBe(0);
    expect(v.yours).toEqual({ cm360: '34.0', game: 'Valorant', inGame: fmtSens(sensFromCm360(VALORANT, 34, 800)), raw: null, gameId: 'valorant', dpi: 800 });
  });

  it('three sessions of the key: a point each from its stored result, the estimate from the newest, rows newest first with dates', () => {
    const results = [est({ cm360: 30.1, low: 26, high: 35 }), est({ state: 'flat', cm360: 32, low: 24.36, high: 41.34, lowOpen: true }), est({ cm360: 33.74 })];
    const list = results.map((r, i) => session(`s${i}`, r));
    const v = dashboardView(settingsAt(CTX), list, true, NOW);
    expect(v.points.map((p) => p.n)).toEqual([1, 2, 3]);
    expect(v.points[1]).toEqual({ n: 2, cm360: 32, low: 24.36, high: 41.34, lowOpen: true, highOpen: false, state: 'flat', edge: null, testedMin: 22.11, testedMax: 52.28 });
    expect(v.points.map((p) => p.cm360)).toEqual([30.1, 32, 33.74]);
    expect(v.estimate).toEqual({
      state: 'found',
      edge: null,
      value: '33.7',
      range: { low: '31.5', high: '37.0', lowOpen: false, highOpen: false },
      inGame: null,
      rawOff: false,
      useCm360: 33.7,
      inUse: false,
      words: { headline: 'best sens found', valueWord: null, reason: 'your scores peak here across 3 sessions', progress: null },
    });
    expect(v.sessions).toBe(3);
    expect(v.rows.map((r) => r.id)).toEqual(['s2', 's1', 's0']);
    expect(v.rows.map((r) => r.n)).toEqual([3, 2, 1]);
    expect(v.rows[0]).toEqual({ id: 's2', n: 3, at: dateLabel(list[2].at, NOW), setup: 'no game · 800 dpi', state: 'found', edge: null, text: 'best found', value: '33.7', rawOff: false, pooled: true });
    // a flat row has no number: its stored cm/360 is only where the next session centres
    expect(v.rows[1]).toMatchObject({ state: 'flat', value: null });
    expect(v.rows[2].at).toMatch(/^12-04 20:\d\d$/);
    expect(v.yours.raw).toBe('raw on');
  });

  it('a row shows a cm/360 only for a found result, its own whatever the settings hold, so a use leaves the history as it was', () => {
    const list = [session('f', est({ state: 'flat', cm360: 32.04, low: 24.36, high: 41.34 })), session('g', est({ cm360: 33.74 })), session('e', est({ state: 'edge', edge: 'faster' }))];
    const rows = (cm360: number) => dashboardView(settingsAt({ ...CTX, cm360 }), list, null, NOW).rows.map((r) => r.value);
    // edge, found, flat (newest first): only the found row has a number, at every current cm/360
    expect(rows(34)).toEqual([null, '33.7', null]);
    expect(rows(60)).toEqual(rows(34));
    // after a use of the found estimate, and of the flat range's nearer end
    expect(rows(33.7)).toEqual(rows(34));
    expect(rows(41.3)).toEqual(rows(34));
    // and each value is its graph point's, to the 0.1 shown
    const v = dashboardView(settingsAt(CTX), list, null, NOW);
    expect(v.points.filter((p) => p.state === 'found').map((p) => roundCm(p.cm360).toFixed(1))).toEqual(['33.7']);
  });

  it('the in-game value and the date of an older year', () => {
    const list = [session('a', est({}), { gameId: 'valorant', at: new Date(2025, 10, 30, 9, 5).toISOString() })];
    const ctx = { gameId: 'valorant', dpi: 800, cm360: 34 };
    const v = dashboardView(settingsAt(ctx), list, false, NOW);
    expect(v.rows[0].at).toBe('2025-11-30 09:05');
    expect(v.rows[0].setup).toBe('Valorant · 800 dpi');
    expect(v.estimate!.inGame).toEqual({
      game: 'Valorant',
      unit: '',
      value: inGameSens(ctx, 33.7),
      range: { low: fmtSens(sensFromCm360(VALORANT, 36.98, 800)), high: fmtSens(sensFromCm360(VALORANT, 31.52, 800)), lowOpen: false, highOpen: false },
      bound: null,
    });
    expect(v.yours.raw).toBe('raw off');
  });

  it('the dashboard passes whether the edge can be extended', () => {
    const stuck = dashboardView(settingsAt(CTX), [session('e', est({ state: 'edge', edge: 'slower', canContinue: false }))], null, NOW);
    expect(stuck.estimate!.words.progress).toBeNull();
    const open = dashboardView(settingsAt(CTX), [session('e', est({ state: 'edge', edge: 'slower', canContinue: true }))], null, NOW);
    expect(open.estimate!.words.progress).toBe('the next session tests slower sens');
  });

  it('a session of another dpi is listed, not pooled, not plotted, not counted', () => {
    const list = [session('other', est({ cm360: 50 }), { dpi: 1600 }), session('a', est({ cm360: 30 })), session('b', est({}))];
    const v = dashboardView(settingsAt(CTX), list, null, NOW);
    expect(v.rows.map((r) => [r.id, r.pooled])).toEqual([['b', true], ['a', true], ['other', false]]);
    expect(v.rows[2].setup).toBe('no game · 1600 dpi');
    expect(v.points.map((p) => p.cm360)).toEqual([30, 33.74]);
    // numbered as in the history, so the graph and the list agree
    expect(v.points.map((p) => p.n)).toEqual([2, 3]);
    expect(v.rows.filter((r) => r.pooled).map((r) => r.n).reverse()).toEqual([2, 3]);
    expect(v.sessions).toBe(2);
    // only another key's session: listed, and nothing of the key's
    const only = dashboardView(settingsAt(CTX), [list[0]], null, NOW);
    expect(only.estimate).toBeNull();
    expect(only.points).toEqual([]);
    expect(only.sessions).toBe(0);
    expect(only.rows).toHaveLength(1);
  });

  it('a session without a result is listed with no state, and not plotted', () => {
    const list = [session('a', est({ cm360: 30 })), session('none', null)];
    const v = dashboardView(settingsAt(CTX), list, null, NOW);
    expect(v.rows[0]).toMatchObject({ id: 'none', state: null, edge: null, text: null, value: null, pooled: true });
    expect(v.points.map((p) => p.cm360)).toEqual([30]);
    // the newest pooled session holds the current estimate: it has none
    expect(v.estimate).toBeNull();
  });

  it('sessions of an older finder are not listed; the pool is the newest five', () => {
    const list = [session('old', est({}), { rules: FINDER_RULES - 1 }), ...Array.from({ length: 7 }, (_, i) => session(`s${i}`, est({ cm360: 30 + i })))];
    const v = dashboardView(settingsAt(CTX), list, null, NOW);
    expect(v.rows.map((r) => r.id)).not.toContain('old');
    expect(v.rows).toHaveLength(7);
    expect(v.points).toHaveLength(7);
    expect(v.sessions).toBe(5);
  });

  it('in use when the settings hold what use sets, to the 0.1 they show', () => {
    const list = [session('a', est({ cm360: 33.74 }))];
    expect(dashboardView(settingsAt({ ...CTX, cm360: 33.7 }), list, null, NOW).estimate).toMatchObject({ useCm360: 33.7, inUse: true });
    expect(dashboardView(settingsAt({ ...CTX, cm360: 33.71 }), list, null, NOW).estimate!.inUse).toBe(true);
    expect(dashboardView(settingsAt(CTX), list, null, NOW).estimate!.inUse).toBe(false);
    // a flat result inside the range keeps the current value: in use
    const flat = [session('f', est({ state: 'flat', low: 24.36, high: 41.34 }))];
    expect(dashboardView(settingsAt({ ...CTX, cm360: 36.25 }), flat, null, NOW).estimate).toMatchObject({ value: '36.3', useCm360: 36.25, inUse: true });
  });

  it('holdsCm360: the settings hold a value to the 0.1 they show; nothing to use, or no valid cm/360, holds nothing', () => {
    expect(holdsCm360(33.7, 33.7)).toBe(true);
    expect(holdsCm360(33.71, 33.7)).toBe(true);
    expect(holdsCm360(33.8, 33.7)).toBe(false);
    // a flat keep's value is the current cm/360 as it is: held from the start
    expect(holdsCm360(36.25, estimateValue(est({ state: 'flat', low: 24.36, high: 41.34 }), { ...CTX, cm360: 36.25 }).useCm360)).toBe(true);
    expect(holdsCm360(34, null)).toBe(false);
    expect(holdsCm360(NaN, 34)).toBe(false);
    expect(holdsCm360(0, 0)).toBe(false);
  });

  it('an edge: the state and side, the tested end it lies past as the range and as the value to try, with use', () => {
    const list = [session('e', est({ state: 'edge', edge: 'slower', cm360: 52.28 }))];
    const v = dashboardView(settingsAt(CTX), list, null, NOW);
    expect(v.estimate).toMatchObject({ state: 'edge', edge: 'slower', value: '52.3', useCm360: 52.3, inUse: false, range: { low: '', high: '52.3', lowOpen: false, highOpen: true } });
    expect(v.estimate!.words.valueWord).toBe('try');
    // once the player holds it, it reads in use
    expect(dashboardView(settingsAt({ ...CTX, cm360: 52.3 }), list, null, NOW).estimate).toMatchObject({ useCm360: 52.3, inUse: true });
    expect(v.rows[0]).toMatchObject({ state: 'edge', edge: 'slower', text: 'slower', value: null });
    expect(v.points[0]).toMatchObject({ state: 'edge', edge: 'slower' });
  });

  it('raw off when a pooled session was played without raw input, and on its row', () => {
    const list = [session('a', est({}), { raw: false }), session('b', est({}))];
    const v = dashboardView(settingsAt(CTX), list, null, NOW);
    expect(v.estimate!.rawOff).toBe(true);
    expect(v.rows.map((r) => r.rawOff)).toEqual([false, true]);
    // another key's session without raw input does not mark this key's estimate
    const other = dashboardView(settingsAt(CTX), [session('o', est({}), { raw: false, dpi: 1600 }), session('c', est({}))], null, NOW);
    expect(other.estimate!.rawOff).toBe(false);
  });

  it('holds labels and numbers only', () => {
    const list = [session('a', est({}), { gameId: 'valorant' }), session('b', est({ state: 'edge', edge: 'faster' })), session('c', null, { raw: false })];
    const v = dashboardView(settingsAt({ gameId: 'valorant', dpi: 800, cm360: 34 }), list, false, NOW);
    // ids are keys, not shown
    for (const t of texts({ ...v, rows: v.rows.map((r) => ({ ...r, id: '' })) })) {
      expect(t).toMatch(/^[A-Za-z0-9 .%:·/-]*$/);
      expect(labelCaseOk(t), t).toBe(true);
    }
  });

  it('the dashboard carries the result words of its estimate, counted over the pooled sessions', () => {
    const flat = (n: number) => Array.from({ length: n }, (_, i) => session(`f${i}`, est({ state: 'flat', low: 24.36, high: 41.34 })));
    expect(dashboardView(settingsAt(CTX), flat(1), null, NOW).estimate!.words).toEqual({
      headline: 'no clear best yet', valueWord: 'keep', reason: 'the sens values tested scored about the same so far', progress: 'session 1 of about 4',
    });
    expect(dashboardView(settingsAt({ ...CTX, cm360: 60 }), flat(3), null, NOW).estimate!.words).toMatchObject({ valueWord: 'try', progress: 'session 3 of about 4' });
    expect(dashboardView(settingsAt(CTX), flat(4), null, NOW).estimate!.words).toMatchObject({ headline: 'no clear difference', progress: null });
  });

  describe('current estimate', () => {
    const VAL800: PlayerContext = { gameId: 'valorant', dpi: 800, cm360: 34 };
    /** 34.0 found at 800 dpi Valorant, then one session at 1600 dpi (an edge), then back to 800. */
    const story = () => [session('found', est({ cm360: 34.0 }), { gameId: 'valorant' }), session('edge', est({ state: 'edge', edge: 'slower', cm360: 52.28 }), { gameId: 'valorant', dpi: 1600 })];

    it("is the newest pooled session's stored result of the settings' setup: the active mouse's dpi and the game", () => {
      const list = story();
      const at800 = currentEstimate(list, settingsAt(VAL800));
      expect(at800.key).toEqual({ dpi: 800, gameId: 'valorant' });
      expect(at800.pool.map((x) => x.id)).toEqual(['found']);
      expect(at800.result).toBe(list[0].result);
      expect(currentEstimate(list, settingsAt({ ...VAL800, dpi: 1600 })).result).toBe(list[1].result);
      // the active mouse's dpi, not the first mouse's
      const two: Settings = { ...settingsAt(VAL800), mice: [{ id: 'a', name: 'a', dpi: 800 }, { id: 'b', name: 'b', dpi: 1600 }], activeMouseId: 'b' };
      expect(currentEstimate(list, two).pool.map((x) => x.id)).toEqual(['edge']);
      // another game, or none: nothing of this setup
      expect(currentEstimate(list, settingsAt({ ...VAL800, gameId: 'cs2' }))).toEqual({ key: { dpi: 800, gameId: 'cs2' }, pool: [], result: null });
      expect(currentEstimate(list, settingsAt({ ...VAL800, gameId: null })).result).toBeNull();
      expect(currentEstimate([], settingsAt(VAL800)).result).toBeNull();
    });

    it('takes current rules and complete sessions only; the newest pooled session without a result has none', () => {
      const old = session('old', est({ cm360: 40 }), { gameId: 'valorant', rules: FINDER_RULES - 1 });
      const short = session('short', est({ cm360: 41 }), { gameId: 'valorant', blocks: [] });
      const kept = session('kept', est({ cm360: 30 }), { gameId: 'valorant' });
      expect(currentEstimate([kept, old, short], settingsAt(VAL800)).pool.map((x) => x.id)).toEqual(['kept']);
      expect(currentEstimate([kept, session('none', null, { gameId: 'valorant' })], settingsAt(VAL800)).result).toBeNull();
    });

    it("the dashboard, home's finder card and the profile's finder card all show it: 34.0 found after a 1600 dpi edge and back to 800", () => {
      const list = story();
      const s = settingsAt(VAL800);
      expect(dashboardView(s, list, null, NOW).estimate).toMatchObject({ state: 'found', value: '34.0' });
      expect(finderCardView(list, s)).toMatchObject({ state: 'found', headline: 'best sens found', value: '34.0' });
      expect(finderCardOf(list, s)).toEqual({ state: 'found', cm360: 34.0 });
      // at 1600 every one of them shows the edge
      const s1600 = settingsAt({ ...VAL800, dpi: 1600 });
      expect(dashboardView(s1600, list, null, NOW).estimate).toMatchObject({ state: 'edge', edge: 'slower' });
      expect(finderCardView(list, s1600)).toMatchObject({ state: 'edge', edge: 'slower', headline: 'your best is slower' });
      expect(finderCardOf(list, s1600)).toEqual({ state: 'edge', cm360: 52.28 });
    });

    it('playerContext reads the game, the active mouse and the cm/360', () => {
      const s: Settings = { ...DEFAULT_SETTINGS, gameId: 'valorant', cm360: 41.5, mice: [{ id: 'a', name: 'a', dpi: 400 }, { id: 'b', name: 'b', dpi: 1600 }], activeMouseId: 'b' };
      expect(playerContext(s)).toEqual({ gameId: 'valorant', dpi: 1600, cm360: 41.5 });
    });
  });
});


describe('result words', () => {
  const FLAT_KEEP_YET = { headline: 'no clear best yet', valueWord: 'keep', reason: 'the sens values tested scored about the same so far' } as const;
  const FLAT_TRY_YET = { headline: 'no clear best yet', valueWord: 'try', reason: 'your sens is outside the range that scored best so far' } as const;

  it('found: best sens found, no value word, no progress; the reason counts the sessions', () => {
    expect(resultWords('found', null, null, 1)).toEqual({ headline: 'best sens found', valueWord: null, reason: 'your scores peak here in 1 session', progress: null });
    expect(resultWords('found', null, null, 3)).toEqual({ headline: 'best sens found', valueWord: null, reason: 'your scores peak here across 3 sessions', progress: null });
    expect(resultWords('found', null, null, 6)).toEqual({ headline: 'best sens found', valueWord: null, reason: 'your scores peak here across 6 sessions', progress: null });
  });

  it('flat and keep below four sessions: no clear best yet, with the progress line', () => {
    expect(resultWords('flat', null, 'keep', 1)).toEqual({ ...FLAT_KEEP_YET, progress: 'session 1 of about 4' });
    expect(resultWords('flat', null, 'keep', 3)).toEqual({ ...FLAT_KEEP_YET, progress: 'session 3 of about 4' });
  });

  it('flat and nearest below four sessions: try the nearer end', () => {
    expect(resultWords('flat', null, 'nearest', 1)).toEqual({ ...FLAT_TRY_YET, progress: 'session 1 of about 4' });
    expect(resultWords('flat', null, 'nearest', 3)).toEqual({ ...FLAT_TRY_YET, progress: 'session 3 of about 4' });
  });

  it('flat at four sessions or more: no clear difference, and no progress line', () => {
    expect(ENOUGH_SESSIONS).toBe(4);
    for (const n of [4, 5, 6]) {
      expect(resultWords('flat', null, 'keep', n)).toEqual({ headline: 'no clear difference', valueWord: 'keep', reason: 'any sens in this range scores about the same for you', progress: null });
      expect(resultWords('flat', null, 'nearest', n)).toEqual({ headline: 'no clear difference', valueWord: 'try', reason: 'your sens is just outside the range that scores best for you', progress: null });
    }
  });

  it('edge that offers a value: try for the tested end or the nearer end, keep for a kept value; the rest as any edge', () => {
    const rest = { headline: 'your best is slower', reason: 'the slowest sens tested scored best', progress: 'the next session tests slower sens' };
    expect(resultWords('edge', 'slower', 'edge', 2)).toEqual({ ...rest, valueWord: 'try' });
    expect(resultWords('edge', 'slower', 'nearest', 2, false)).toEqual({ ...rest, valueWord: 'try', progress: null });
    expect(resultWords('edge', 'slower', 'keep', 2)).toEqual({ ...rest, valueWord: 'keep' });
    expect(resultWords('edge', 'faster', 'edge', 2).valueWord).toBe('try');
  });

  it('flat offering the estimate reads as the nearer end does', () => {
    for (const n of [1, 3, 4, 6]) expect(resultWords('flat', null, 'peak', n)).toEqual(resultWords('flat', null, 'nearest', n));
  });

  it('edge: the side, the value word, the reason and what the next session tests', () => {
    expect(resultWords('edge', 'slower', null, 2)).toEqual({ headline: 'your best is slower', valueWord: 'slower than', reason: 'the slowest sens tested scored best', progress: 'the next session tests slower sens' });
    expect(resultWords('edge', 'faster', null, 6)).toEqual({ headline: 'your best is faster', valueWord: 'faster than', reason: 'the fastest sens tested scored best', progress: 'the next session tests faster sens' });
  });

  it('edge that cannot be extended: no progress line, since the next session would not test slower or faster values', () => {
    expect(resultWords('edge', 'slower', null, 2, false).progress).toBeNull();
    expect(resultWords('edge', 'faster', null, 2, false)).toEqual({ headline: 'your best is faster', valueWord: 'faster than', reason: 'the fastest sens tested scored best', progress: null });
    expect(resultWords('edge', 'slower', null, 2, true).progress).toBe('the next session tests slower sens');
  });

  it('the result view passes whether the edge can be extended', () => {
    const ctx = { gameId: null, dpi: 800, cm360: 34 };
    expect(resultView(est({ state: 'edge', edge: 'faster', cm360: 10, testedMin: 10, canContinue: false }), ROWS, ctx, 2).words.progress).toBeNull();
    expect(resultView(est({ state: 'edge', edge: 'faster', cm360: 12, testedMin: 12, canContinue: true }), ROWS, ctx, 2).words.progress).toBe('the next session tests faster sens');
  });

  it('sessionsLabel and the history words', () => {
    expect(sessionsLabel(1)).toBe('1 session');
    expect(sessionsLabel(3)).toBe('3 sessions');
    expect(historyWord('found', null)).toBe('best found');
    expect(historyWord('flat', null)).toBe('no clear best');
    expect(historyWord('edge', 'slower')).toBe('slower');
    expect(historyWord('edge', 'faster')).toBe('faster');
  });

  it('the result view carries the words of its state and session count', () => {
    const flat = est({ state: 'flat', low: 24.36, high: 41.34 });
    expect(resultView(flat, ROWS, { gameId: null, dpi: 800, cm360: 34 }, 1).words).toEqual({ ...FLAT_KEEP_YET, progress: 'session 1 of about 4' });
    expect(resultView(flat, ROWS, { gameId: null, dpi: 800, cm360: 60 }, 4).words).toMatchObject({ headline: 'no clear difference', valueWord: 'try' });
    expect(resultView(est({}), ROWS, { gameId: null, dpi: 800, cm360: 34 }, 2).words.reason).toBe('your scores peak here across 2 sessions');
  });

  it('the score help is the four lines', () => {
    expect(SCORE_HELP.map((l) => l.key)).toEqual(['throughput', 'corrections', 'overshoot', 'click']);
    expect(SCORE_HELP[0].text).toBe('speed and accuracy together · higher is better');
    expect(SCORE_HELP[3].text).toBe('crosshair speed at the click · lower is steadier');
  });

  it('every phrase passes the copy rule: lowercase, no . ! ? ;', () => {
    const phrases: string[] = [];
    for (const n of [1, 3, 4, 6]) {
      for (const pick of ['keep', 'nearest', 'peak', null] as const) phrases.push(...texts(resultWords('flat', null, pick, n)));
      phrases.push(...texts(resultWords('found', null, null, n)), sessionsLabel(n));
    }
    phrases.push(...texts(resultWords('edge', 'slower', null, 2)), ...texts(resultWords('edge', 'faster', null, 2)), ...texts(resultWords('edge', 'slower', 'edge', 2)), ...texts(resultWords('edge', 'faster', 'keep', 2)));
    phrases.push(...texts(SCORE_HELP), ...HOW_IT_WORKS, ...(['found', 'flat'] as const).map((s) => historyWord(s, null)), historyWord('edge', 'slower'), historyWord('edge', 'faster'), historyWord('edge', null));
    for (const t of phrases) {
      expect(t, t).not.toMatch(/[.!?;]/);
      expect(labelCaseOk(t), t).toBe(true);
      // short enough for a one-line hint
      expect(t.length, t).toBeLessThanOrEqual(64);
    }
    expect(HOW_IT_WORKS).toEqual(['a 5 minute test at 5 hidden sens values', 'the sens changes between rounds on purpose', 'about 4 sessions to find your best sens']);
  });
});

describe('range text', () => {
  const r = (lowOpen: boolean, highOpen: boolean) => ({ low: '18.7', high: '62.0', lowOpen, highOpen });
  it('words an open range instead of signing it', () => {
    expect(rangeText({ low: '30.1', high: '33.5', lowOpen: false, highOpen: false })).toBe('30.1 – 33.5');
    expect(rangeText({ low: '25.2', high: '45.9', lowOpen: true, highOpen: false })).toBe('up to 45.9');
    expect(rangeText({ low: '25.2', high: '45.9', lowOpen: false, highOpen: true })).toBe('25.2 and up');
    expect(rangeText(r(true, true))).toBe('wider than 18.7 – 62.0');
  });
  it('passes the copy rule', () => {
    for (const [a, b] of [[false, false], [true, false], [false, true], [true, true]] as const) {
      const t = rangeText(r(a, b));
      expect(t).not.toMatch(/[!?;<>]/);
      expect(labelCaseOk(t)).toBe(true);
    }
  });
});

describe('turn check words', () => {
  it('the instruction line carries the cm/360 to one decimal', () => {
    expect(turnInstruction(34)).toBe('move the mouse 34.0 cm · you should turn once');
    expect(turnInstruction(51.26)).toBe('move the mouse 51.3 cm · you should turn once');
  });
  it("the answers, the paused heading and the fix screen are the spec's", () => {
    expect(TURN_ANSWERS).toEqual({ matches: 'it matches', differs: 'it does not' });
    expect(TURN_PAUSED_HEADING).toBe('turn check');
    expect(FIX_SETUP).toEqual({
      heading: 'fix your setup',
      line: 'the turn did not match so your dpi setting is off',
      rawOff: 'raw input was off here so acceleration can also change the turn',
      dpi: 'dpi settings',
    });
    expect(TURN_WHY).toBe('this checks your dpi setting');
  });
  it('passes the copy rule', () => {
    for (const t of [turnInstruction(34), turnInstruction(7.5), TURN_WHY, NO_POOLED_SESSIONS, ...Object.values(TURN_ANSWERS), TURN_PAUSED_HEADING, ...Object.values(FIX_SETUP)]) {
      expect(t.replace(/\d\.\d/g, '')).not.toMatch(/[.!?;]/);
      expect(labelCaseOk(t), t).toBe(true);
      expect(t.length, t).toBeLessThanOrEqual(64);
    }
  });
});

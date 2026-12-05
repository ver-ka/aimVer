import { describe, expect, it } from 'vitest';
import { labelCaseOk } from '../app/copy';
import { getGame, sensFromCm360 } from '../sens';
import type { FinderEstimate, SensRow } from './estimate';
import { fmtSens, resultView, roundCm, rowViews, startView } from './view';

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

describe('result view', () => {
  it('found: the estimate to 0.1, its 80% range, use and again, the in-game value and range for the game', () => {
    const v = resultView(est({}), ROWS, { gameId: 'valorant', dpi: 800, cm360: 34 }, 1);
    expect(v.state).toBe('found');
    expect(v.value).toBe('33.7');
    expect(v.useCm360).toBe(33.7);
    expect(v.range).toEqual({ low: '31.5', high: '37.0', lowOpen: false, highOpen: false });
    expect(v.bound).toBeNull();
    expect(v.actions).toEqual({ use: true, again: true, continue: false });
    expect(v.pick).toBeNull();
    const s = (cm: number) => fmtSens(sensFromCm360(VALORANT, cm, 800));
    // The value is the sens of what `use` sets; more cm/360 is less sens, so the range's ends swap.
    expect(v.inGame).toEqual({ game: 'Valorant', unit: '', value: s(33.7), range: { low: s(36.98), high: s(31.52), lowOpen: false, highOpen: false }, bound: null });
    expect(Number(v.inGame!.range!.low)).toBeLessThan(Number(v.inGame!.range!.high));
    expect(v.sessions).toBe(1);
  });

  it('flat with the current cm/360 inside the range: keep it, its in-game value, the range, use (a confirm) and continue', () => {
    const v = resultView(est({ state: 'flat', cm360: 30.2, low: 22.11, high: 41.3, lowOpen: true, highOpen: false }), ROWS, { gameId: 'fortnite', dpi: 1600, cm360: 36.25 }, 3);
    expect(v.pick).toBe('keep');
    expect(v.value).toBe('36.3');
    expect(v.useCm360).toBe(36.25);
    expect(v.range).toEqual({ low: '22.1', high: '41.3', lowOpen: true, highOpen: false });
    expect(v.actions).toEqual({ use: true, again: false, continue: true });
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

  it('flat with the current cm/360 outside the range: the nearer end, to 0.1, with use and continue', () => {
    const above = resultView(est({ state: 'flat', low: 24.36, high: 41.34, lowOpen: false, highOpen: false }), ROWS, { gameId: null, dpi: 800, cm360: 60 }, 1);
    expect(above.pick).toBe('nearest');
    expect(above.value).toBe('41.3');
    expect(above.useCm360).toBe(41.3);
    expect(above.actions).toEqual({ use: true, again: false, continue: true });
    const below = resultView(est({ state: 'flat', low: 24.36, high: 41.34, lowOpen: false, highOpen: true }), ROWS, { gameId: null, dpi: 800, cm360: 20 }, 1);
    expect(below.pick).toBe('nearest');
    expect(below.useCm360).toBe(24.4);
  });

  it('edge: the side and the tested end it lies past, continue while the set can still move', () => {
    const slower = resultView(est({ state: 'edge', edge: 'slower', cm360: 52.28 }), ROWS, { gameId: 'valorant', dpi: 800, cm360: 34 }, 1);
    expect(slower.edge).toBe('slower');
    expect(slower.value).toBeNull();
    expect(slower.range).toBeNull();
    expect(slower.bound).toEqual({ low: '', high: '52.3', lowOpen: false, highOpen: true });
    expect(slower.actions).toEqual({ use: false, again: false, continue: true });
    expect(slower.pick).toBeNull();
    expect(slower.useCm360).toBeNull();
    expect(slower.inGame!.bound).toEqual({ low: fmtSens(sensFromCm360(VALORANT, 52.28, 800)), high: '', lowOpen: true, highOpen: false });

    const atBound = resultView(est({ state: 'edge', edge: 'faster', cm360: 10, testedMin: 10, canContinue: false }), ROWS, { gameId: null, dpi: 800, cm360: 34 }, 2);
    expect(atBound.bound).toEqual({ low: '10.0', high: '', lowOpen: true, highOpen: false });
    expect(atBound.actions).toEqual({ use: false, again: true, continue: false });
    expect(atBound.inGame).toBeNull();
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
    const b = (session: number, cm360: number, flagged: boolean) => ({ session, index: 0, cm360, throughput: 4, missShare: 0, flagged, weight: flagged ? 0.5 : 1 });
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

describe('start view', () => {
  it('the current cm/360 and game, sessions, and the latest estimate', () => {
    const v = startView(34, { gameId: 'valorant', dpi: 800, cm360: 34 }, 2, est({}));
    expect(v).toEqual({ cm360: '34.0', game: 'Valorant', inGame: fmtSens(sensFromCm360(VALORANT, 34, 800)), sessions: 2, estimate: { state: 'found', edge: null, value: '33.7' }, days: null, raw: null });
    expect(startView(34, { gameId: null, dpi: 800, cm360: 34 }, 0, null)).toEqual({ cm360: '34.0', game: 'none', inGame: null, sessions: 0, estimate: null, days: null, raw: null });
    expect(startView(34, { gameId: null, dpi: 800, cm360: 34 }, 1, est({ state: 'edge', edge: 'slower' })).estimate).toEqual({ state: 'edge', edge: 'slower', value: null });
    expect(startView(34, { gameId: null, dpi: 800, cm360: 34 }, 1, est({ state: 'flat' })).estimate).toEqual({ state: 'flat', edge: null, value: null });
  });

  it('days 1 / 3 and 2 / 3 while the pooled sessions span fewer than three days; none before a session or from the third day', () => {
    const ctx = { gameId: null, dpi: 800, cm360: 34 };
    expect(startView(34, ctx, 0, null, 0).days).toBeNull();
    expect(startView(34, ctx, 1, est({}), 1).days).toBe('1 / 3');
    expect(startView(34, ctx, 4, est({}), 2).days).toBe('2 / 3');
    expect(startView(34, ctx, 3, est({}), 3).days).toBeNull();
    expect(startView(34, ctx, 5, est({}), 5).days).toBeNull();
  });

  it('raw on or raw off from the input, nothing before it is known', () => {
    const ctx = { gameId: null, dpi: 800, cm360: 34 };
    expect(startView(34, ctx, 0, null, 0, true).raw).toBe('raw on');
    expect(startView(34, ctx, 0, null, 0, false).raw).toBe('raw off');
    expect(startView(34, ctx, 0, null, 0, null).raw).toBeNull();
  });
});

describe('result marks', () => {
  const ctx = { gameId: null, dpi: 800, cm360: 34 };

  it('early and days n / 3 beside every state until the pooled sessions span three days', () => {
    for (const state of ['found', 'flat', 'edge'] as const) {
      const e = est({ state, edge: state === 'edge' ? 'slower' : null });
      for (const [days, text] of [
        [1, 'days 1 / 3'],
        [2, 'days 2 / 3'],
      ] as const) {
        const v = resultView(e, ROWS, ctx, 1, { days, rawOff: false });
        expect(v.early).toBe(true);
        expect(v.days).toBe(text);
      }
      for (const days of [3, 4]) {
        const v = resultView(e, ROWS, ctx, 5, { days, rawOff: false });
        expect(v.early).toBe(false);
        expect(v.days).toBeNull();
      }
    }
  });

  it('an early result changes nothing else: the same value, range and actions, use included', () => {
    const late = resultView(est({}), ROWS, ctx, 3, { days: 3, rawOff: false });
    const early = resultView(est({}), ROWS, ctx, 3, { days: 1, rawOff: false });
    expect({ ...early, days: null, early: false }).toEqual(late);
    expect(early.actions.use).toBe(true);
  });

  it('raw off when a pooled session was played without raw input', () => {
    expect(resultView(est({}), ROWS, ctx, 2, { days: 2, rawOff: true }).rawOff).toBe(true);
    expect(resultView(est({}), ROWS, ctx, 2, { days: 2, rawOff: false }).rawOff).toBe(false);
  });

  it('without marks, neither early nor raw off', () => {
    const v = resultView(est({}), ROWS, ctx, 1);
    expect(v).toMatchObject({ early: false, days: null, rawOff: false });
  });

  it('holds labels and numbers only', () => {
    const v = resultView(est({}), ROWS, ctx, 1, { days: 1, rawOff: true });
    for (const t of texts(v)) expect(t).toMatch(/^[a-z0-9 .%/-]*$/);
  });
});

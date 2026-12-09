import { describe, expect, it } from 'vitest';
import { FINDER_RULES } from '../../finder/block';
import type { FinderEstimate } from '../../finder/estimate';
import { BLOCKS_PER_SESSION } from '../../finder/plan';
import type { FinderBlockRecord } from '../../finder/record';
import { estimateValue, fmtCm, roundCm, type PlayerContext } from '../../finder/view';
import { DEFAULT_SETTINGS, type FinderSession, type Settings } from '../../store';
import { finderCardView } from './finder';

function est(over: Partial<FinderEstimate> = {}): FinderEstimate {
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
  mouseId: 'default',
  dpi: 800,
  raw: true,
  gameId: 'valorant',
  ...over,
});

/** Valorant at 800 dpi (the default mouse) and 34 cm/360. */
const S: Settings = { ...DEFAULT_SETTINGS, gameId: 'valorant' };
const CTX: PlayerContext = { gameId: 'valorant', dpi: 800, cm360: 34 };

describe('home finder card view', () => {
  it('no sessions: no value, no state, none played', () => {
    expect(finderCardView([], S)).toEqual({ value: null, state: null, edge: null, headline: null, inGame: null, game: null, sessions: 0 });
  });

  it('a found newest result: its value as the finder shows it, found, and the in-game value labelled with the game', () => {
    const e = est();
    const v = finderCardView([session('a', est({ cm360: 30.1 })), session('b', e)], S);
    const shown = estimateValue(e, CTX);
    expect(v.value).toBe(shown.value);
    expect(v.value).toBe(fmtCm(roundCm(e.cm360)));
    expect(v.state).toBe('found');
    expect(v.edge).toBeNull();
    expect(v.inGame).toBe(shown.inGame);
    expect(v.game).toBe('Valorant');
    expect(v.sessions).toBe(2);
  });

  it('a newer session of another dpi is not the value but counts as played; older rules count for nothing', () => {
    const mine = est();
    const list = [
      session('old', est({ cm360: 40 }), { rules: FINDER_RULES - 1 }),
      session('a', mine),
      session('b', est({ cm360: 45.5 }), { dpi: 1600 }),
    ];
    const v = finderCardView(list, S);
    expect(v.value).toBe(estimateValue(mine, CTX).value);
    expect(v.sessions).toBe(2);
  });

  it('another game: no value of this setup, its sessions still played', () => {
    const v = finderCardView([session('a', est(), { gameId: 'cs2' })], S);
    expect(v).toEqual({ value: null, state: null, edge: null, headline: null, inGame: null, game: null, sessions: 1 });
  });

  it('flat: the kept value, the estimate or the nearest end, as the finder shows it', () => {
    const inside = est({ state: 'flat', cm360: 30.2, low: 22.11, high: 41.3, lowOpen: true });
    const keep = finderCardView([session('a', inside)], S);
    expect(keep.state).toBe('flat');
    expect(keep.headline).toBe('no clear best yet');
    expect(keep.value).toBe(estimateValue(inside, CTX).value);
    expect(keep.value).toBe('34.0');
    // outside a range closed on both sides: the estimate
    const below = est({ state: 'flat', cm360: 40, low: 36.04, high: 48.2 });
    const peak = finderCardView([session('a', below)], S);
    expect(peak.value).toBe(estimateValue(below, CTX).value);
    expect(peak.value).toBe('40.0');
    expect(peak.inGame).toBe(estimateValue(below, CTX).inGame);
    // open on the far side: the nearer end
    const open = est({ state: 'flat', cm360: 40, low: 36.04, high: 48.2, highOpen: true });
    expect(finderCardView([session('a', open)], S).value).toBe('36.0');
  });

  it('edge: the state and its side, and the tested end it lies past as the value', () => {
    const edge = est({ state: 'edge', edge: 'slower', cm360: 52.28 });
    const v = finderCardView([session('a', edge)], S);
    expect(v).toEqual({ value: '52.3', state: 'edge', edge: 'slower', headline: 'your best is slower', inGame: estimateValue(edge, CTX).inGame, game: 'Valorant', sessions: 1 });
  });

  it('a percent game: the unit after the value, its name the label; no game: no in-game value', () => {
    const e = est();
    const fortnite: Settings = { ...DEFAULT_SETTINGS, gameId: 'fortnite' };
    const v = finderCardView([session('a', e, { gameId: 'fortnite' })], fortnite);
    expect(v.inGame).toBe(`${estimateValue(e, { ...CTX, gameId: 'fortnite' }).inGame}%`);
    expect(v.game).toBe('Fortnite');
    const none = finderCardView([session('a', e, { gameId: null })], DEFAULT_SETTINGS);
    expect(none.value).toBe('33.7');
    expect(none.inGame).toBeNull();
    expect(none.game).toBeNull();
  });

  it('the newest pooled session without a result: no value, as the dashboard', () => {
    const v = finderCardView([session('a', est()), session('b', null)], S);
    expect(v).toEqual({ value: null, state: null, edge: null, headline: null, inGame: null, game: null, sessions: 2 });
  });
});

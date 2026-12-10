import { describe, expect, it } from 'vitest';
import { LIVE_DOM_MS } from '../../rooms/constants';
import { LiveBatch, liveLine, sameRows, scoreEases, scoreParts } from './live';
import type { LiveRow } from './logic';

const row = (userId: string, score: number, over: Partial<LiveRow> = {}): LiveRow => ({ userId, handle: userId, avatarUrl: null, place: 1, score, me: false, disconnected: false, gap: null, ...over });

describe('LiveBatch', () => {
  it('writes the first rows at once, then at most every LIVE_DOM_MS and only when they changed', () => {
    expect(LIVE_DOM_MS).toBe(250);
    const b = new LiveBatch(sameRows);
    const a = [row('a', 0)];
    expect(b.take(a, 1000)).toBe(a);
    expect(b.take([row('a', 0)], 1300)).toBeNull(); // unchanged
    const c = [row('a', 50)];
    expect(b.take(c, 1310)).toBe(c);
    expect(b.take([row('a', 60)], 1400)).toBeNull(); // changed, 90 ms after the last write
    expect(b.take([row('a', 60)], 1559)).toBeNull();
    const d = [row('a', 70)];
    expect(b.take(d, 1560)).toBe(d);
  });

  it('a change that goes back before the next write writes nothing', () => {
    const b = new LiveBatch(sameRows);
    b.take([row('a', 10)], 0);
    expect(b.take([row('a', 20)], 100)).toBeNull();
    expect(b.take([row('a', 10)], 300)).toBeNull();
  });
});

describe('sameRows', () => {
  it('compares order, place, score, gap and the disconnected tag', () => {
    expect(sameRows([row('a', 1), row('b', 0)], [row('a', 1), row('b', 0)])).toBe(true);
    expect(sameRows([row('a', 1), row('b', 0)], [row('b', 0), row('a', 1)])).toBe(false);
    expect(sameRows([row('a', 1)], [row('a', 2)])).toBe(false);
    expect(sameRows([row('a', 1)], [row('a', 1, { place: 2 })])).toBe(false);
    expect(sameRows([row('a', 1)], [row('a', 1, { gap: '−5' })])).toBe(false);
    expect(sameRows([row('a', 1)], [row('a', 1, { disconnected: true })])).toBe(false);
    expect(sameRows([row('a', 1)], [row('a', 1), row('b', 0)])).toBe(false);
  });
});

describe('scoreParts', () => {
  it("the figure's whole and fraction as integers for the eased counter, as formatScoreFigure has it", () => {
    expect(scoreParts('gridshot', 1234.4)).toEqual({ whole: 1234, frac: null, digits: 0 });
    expect(scoreParts('flicks', 4.48)).toEqual({ whole: 4, frac: 48, digits: 2 });
    expect(scoreParts('flicks', 4.05)).toEqual({ whole: 4, frac: 5, digits: 2 });
    expect(scoreParts('tracking', 81.94)).toEqual({ whole: 81, frac: 9, digits: 1 });
    expect(scoreParts('tracking', 99.96)).toEqual({ whole: 100, frac: 0, digits: 1 });
  });
});

describe('scoreEases', () => {
  it('a whole score eases; one with decimals does not (two counters would pass through wrong values)', () => {
    expect(scoreEases(scoreParts('gridshot', 1234.4))).toBe(true);
    expect(scoreEases(scoreParts('flicks', 1.95))).toBe(false);
    expect(scoreEases(scoreParts('tracking', 81.94))).toBe(false);
  });
});

describe('liveLine', () => {
  const me = (score: number, place: number, gap: string | null = null) => row('me', score, { me: true, place, gap });
  it('place of n, and the gap to the leader when behind', () => {
    expect(liveLine([row('a', 500), row('b', 380), me(380, 2, '−120'), row('c', 0, { place: 4 })], 'gridshot')).toBe('2 / 4 · −120');
  });
  it('leading: the gap to second place, with a plus', () => {
    expect(liveLine([me(800, 1), row('a', 500, { place: 2 })], 'gridshot')).toBe('1 / 2 · +300');
    expect(liveLine([me(4.5, 1), row('a', 4.05, { place: 2 })], 'flicks')).toBe('1 / 2 · +0.45');
  });
  it('level at the top: no gap; alone: no gap; not on the rows: empty', () => {
    expect(liveLine([me(300, 1), row('a', 300)], 'gridshot')).toBe('1 / 2');
    expect(liveLine([me(300, 1)], 'gridshot')).toBe('1 / 1');
    expect(liveLine([row('a', 300)], 'gridshot')).toBe('');
  });
});

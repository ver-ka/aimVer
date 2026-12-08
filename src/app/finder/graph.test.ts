import { describe, expect, it } from 'vitest';
import type { EstimatePoint } from '../../finder';
import { DOT_R, LONE_BAND_W, X_TICK_GAP, estimateLegend, loneBand, sessionTicks } from './graph';

describe('finder graph', () => {
  it('a lone result draws its range wider than its dot, centred on it', () => {
    expect(LONE_BAND_W).toBeGreaterThanOrEqual(14);
    expect(LONE_BAND_W).toBeGreaterThan(2 * DOT_R);
    expect(loneBand(100, 40, 90)).toEqual({ x: 93, y: 40, width: LONE_BAND_W, height: 50 });
    // a range narrower than a pixel still shows as one
    expect(loneBand(100, 60, 60.2).height).toBe(1);
  });

  it('marks only the sessions with a point: another setup keeps its gap but no number', () => {
    const x = (n: number) => n * 100;
    expect(sessionTicks([1, 3, 4], x)).toEqual([1, 3, 4]);
    expect(sessionTicks([2, 5], x)).toEqual([2, 5]);
  });

  it('keeps the numbers apart, and always marks the newest', () => {
    // 10 px a session: a number every third session at most
    const x = (n: number) => n * 10;
    expect(X_TICK_GAP).toBe(24);
    expect(sessionTicks([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], x)).toEqual([1, 4, 7, 10]);
    // the newest is too close to the one kept before it: it takes its place
    expect(sessionTicks([1, 2, 3, 4, 5, 6, 7, 8], x)).toEqual([1, 4, 8]);
    // the first is always kept, even beside the newest
    expect(sessionTicks([1, 2], x)).toEqual([1, 2]);
    expect(sessionTicks([], x)).toEqual([]);
  });

  it('the legend names what the graph draws: the estimates, their likely range and your sens', () => {
    const pt = (state: EstimatePoint['state']): EstimatePoint => ({ n: 1, cm360: 30, low: 28, high: 33, lowOpen: false, highOpen: false, state, edge: state === 'edge' ? 'slower' : null, testedMin: 20, testedMax: 40 });
    expect(estimateLegend([pt('found'), pt('flat')], 32)).toEqual([
      { name: 'Estimate', mark: 'dot' },
      { name: 'Likely range', mark: 'band' },
      { name: 'Your sens', mark: 'dash' },
    ]);
    // edges alone draw chevrons, no dot and no band; no settings value, no dashed line
    expect(estimateLegend([pt('edge'), pt('edge')], 32)).toEqual([{ name: 'Your sens', mark: 'dash' }]);
    expect(estimateLegend([pt('found'), pt('edge')], 0).map((i) => i.name)).toEqual(['Estimate', 'Likely range']);
  });
});

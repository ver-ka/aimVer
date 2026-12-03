import { describe, expect, it } from 'vitest';
import type { RunAnalysis, SecondStat } from '../../../stats';
import {
  HITMAP_EDGE,
  MAX_POINTS,
  areaPath,
  clipToBox,
  curvePath,
  flickPoints,
  graphModel,
  groupSize,
  linear,
  mapDots,
  monotoneTangents,
  smooth,
  smoothHalf,
  xTicks,
  yAxis,
} from './geometry';

function sec(i: number, hits: number, misses: number, ms = 1000, onTargetPct: number | null = null): SecondStat {
  return { startMs: i * 1000, ms, hits, misses, scoreDelta: 0, onTargetPct };
}

function analysis(over: Partial<RunAnalysis>): RunAnalysis {
  return {
    result: { drill: 'gridshot', durationMs: 30000, score: 0, hits: 0, shots: 0, accuracy: 0, endedAtMs: 30000 },
    drill: 'gridshot',
    durationMs: 30000,
    endedAtMs: 30000,
    seconds: [],
    kills: [],
    clicks: [],
    killsPerSec: 0,
    meanKillMs: null,
    consistency: null,
    meanErrDeg: null,
    bias: null,
    longestStreakS: null,
    bestSecond: null,
    bestSecondIndex: null,
    ...over,
  };
}

describe('linear', () => {
  it('maps the domain onto the range, either direction', () => {
    const s = linear(0, 10, 100, 0);
    expect(s(0)).toBe(100);
    expect(s(10)).toBe(0);
    expect(s(2.5)).toBe(75);
  });
  it('maps a degenerate domain to the middle of the range', () => {
    expect(linear(3, 3, 0, 200)(3)).toBe(100);
    expect(linear(0, NaN, 0, 200)(1)).toBe(100);
  });
});

describe('yAxis', () => {
  it.each([
    [0, 1, [0, 1]],
    [-3, 1, [0, 1]],
    [NaN, 1, [0, 1]],
    [0.4, 1, [0, 1]],
    [1, 1, [0, 1]],
    [3, 3, [0, 1, 2, 3]],
    [4, 4, [0, 1, 2, 3, 4]],
    [4.2, 6, [0, 2, 4, 6]],
    [7, 8, [0, 2, 4, 6, 8]],
    [12, 15, [0, 5, 10, 15]],
    [37, 40, [0, 10, 20, 30, 40]],
  ])('covers %s with max %s', (v, max, ticks) => {
    const a = yAxis(v);
    expect(a.max).toBe(max);
    expect(a.ticks).toEqual(ticks);
    expect(a.max).toBeGreaterThanOrEqual(Number.isFinite(v) ? v : 0);
    expect(a.ticks.length).toBeLessThanOrEqual(5);
  });
});

describe('xTicks', () => {
  it.each([
    [0, [0]],
    [1, [0, 1]],
    [1.5, [0, 1]],
    [8, [0, 2, 4, 6, 8]],
    [10, [0, 2, 4, 6, 8, 10]],
    [15, [0, 5, 10, 15]],
    [30, [0, 10, 20, 30]],
    [60, [0, 15, 30, 45, 60]],
    [120, [0, 30, 60, 90, 120]],
    [29.4, [0, 5, 10, 15, 20, 25]],
  ])('%s s', (end, ticks) => {
    expect(xTicks(end)).toEqual(ticks);
  });
  it('never shows more than six', () => {
    for (let s = 0; s <= 600; s += 0.5) expect(xTicks(s).length).toBeLessThanOrEqual(6);
  });
});

describe('smooth', () => {
  it('averages a centred window, cut at the ends', () => {
    expect(smooth([0, 3, 6, 3, 0], 1)).toEqual([1.5, 3, 4, 3, 1.5]);
  });
  it('leaves a constant series and keeps the length', () => {
    expect(smooth([2, 2, 2, 2], 3)).toEqual([2, 2, 2, 2]);
    expect(smooth([], 2)).toEqual([]);
    expect(smooth([5], 2)).toEqual([5]);
  });
  it('half 0 is the identity', () => {
    expect(smooth([1, 9, 4], 0)).toEqual([1, 9, 4]);
  });
  it('the window grows with the run', () => {
    expect(smoothHalf(1)).toBe(1);
    expect(smoothHalf(15)).toBe(1);
    expect(smoothHalf(30)).toBe(2);
    expect(smoothHalf(60)).toBe(4);
    expect(smoothHalf(120)).toBe(8);
  });
});

describe('clipToBox', () => {
  it('leaves points inside alone', () => {
    expect(clipToBox(1, -2, 2.4)).toEqual({ x: 1, y: -2, clipped: false });
    expect(clipToBox(2.4, 2.4, 2.4)).toEqual({ x: 2.4, y: 2.4, clipped: false });
  });
  it('pulls points outside onto the edge along their direction', () => {
    const p = clipToBox(6, -3, 2.4);
    expect(p.clipped).toBe(true);
    expect(p.x).toBeCloseTo(2.4);
    expect(p.y).toBeCloseTo(-1.2);
    const q = clipToBox(-1, 10, 2);
    expect(q.x).toBeCloseTo(-0.2);
    expect(q.y).toBeCloseTo(2);
  });
});

describe('graphModel', () => {
  it('clicking: hits and misses per second at bucket centres, a partial last bucket as a rate', () => {
    const m = graphModel(
      analysis({ endedAtMs: 2600, seconds: [sec(0, 3, 0), sec(1, 5, 2, 1600)] }),
    );
    expect(m.kind).toBe('rate');
    expect(m.endS).toBe(2.6);
    expect(m.main).toEqual([
      { x: 0.5, y: 3 },
      { x: 1.8, y: 3.125 },
    ]);
    expect(m.misses).toEqual([{ x: 1.8, n: 2 }]);
    expect(m.smoothed).toEqual([]);
    expect(m.yMax).toBe(4);
  });
  it('clicking: a smoothed line from four buckets on', () => {
    const m = graphModel(analysis({ endedAtMs: 4000, seconds: [sec(0, 2, 0), sec(1, 4, 0), sec(2, 2, 1), sec(3, 4, 0)] }));
    expect(m.smoothed.map((p) => p.y)).toEqual([3, 8 / 3, 10 / 3, 3]);
    expect(m.smoothed.map((p) => p.x)).toEqual([0.5, 1.5, 2.5, 3.5]);
  });
  it('tracking: on-target percent, y fixed 0..100, no misses or smoothing', () => {
    const m = graphModel(
      analysis({
        drill: 'tracking',
        endedAtMs: 4000,
        seconds: [sec(0, 0, 0, 1000, 40), sec(1, 0, 0, 1000, 80), sec(2, 0, 0, 1000, 90), sec(3, 0, 0, 1000, 70)],
      }),
    );
    expect(m.main.map((p) => p.y)).toEqual([40, 80, 90, 70]);
    expect(m.yMax).toBe(100);
    expect(m.yTicks).toEqual([0, 50, 100]);
    expect(m.misses).toEqual([]);
    expect(m.smoothed).toEqual([]);
  });
  it('misses do not stretch the y axis', () => {
    const m = graphModel(analysis({ endedAtMs: 2000, seconds: [sec(0, 1, 9), sec(1, 2, 0)] }));
    expect(m.yMax).toBe(2);
    expect(m.misses).toEqual([{ x: 0.5, n: 9 }]);
  });
  it('long runs join seconds into at most MAX_POINTS points, as rates', () => {
    expect(groupSize(1)).toBe(1);
    expect(groupSize(30)).toBe(1);
    expect(groupSize(31)).toBe(2);
    expect(groupSize(60)).toBe(2);
    expect(groupSize(120)).toBe(4);
    const seconds = Array.from({ length: 60 }, (_, i) => sec(i, i % 2 === 0 ? 1 : 2, i === 3 ? 1 : 0));
    const m = graphModel(analysis({ endedAtMs: 60000, seconds }));
    expect(m.main).toHaveLength(MAX_POINTS);
    expect(m.main[0]).toEqual({ x: 1, y: 1.5 });
    expect(m.main[29]).toEqual({ x: 59, y: 1.5 });
    expect(m.misses).toEqual([{ x: 3, n: 1 }]);
    const t = graphModel(
      analysis({
        drill: 'tracking',
        endedAtMs: 120000,
        seconds: Array.from({ length: 120 }, (_, i) => sec(i, 0, 0, 1000, i % 4 === 0 ? 20 : 100)),
      }),
    );
    expect(t.main).toHaveLength(30);
    expect(t.main.every((p) => p.y === 80)).toBe(true);
  });
  it('a joined last point covers only the seconds left, weighted by time', () => {
    const seconds = [...Array.from({ length: 32 }, (_, i) => sec(i, 2, 0)), sec(32, 3, 0, 1400)];
    const m = graphModel(analysis({ endedAtMs: 33400, seconds }));
    expect(m.main).toHaveLength(17);
    expect(m.main[16].x).toBeCloseTo(32.7);
    expect(m.main[16].y).toBeCloseTo(3 / 1.4);
  });
  it('a one-bucket run and an empty run', () => {
    const one = graphModel(analysis({ endedAtMs: 1000, seconds: [sec(0, 0, 0)] }));
    expect(one.main).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ]);
    expect(one.yMax).toBe(1);
    expect(one.xTicks).toEqual([0, 1]);
    const none = graphModel(analysis({ endedAtMs: 0, seconds: [] }));
    expect(none.main).toEqual([]);
    expect(none.xTicks).toEqual([0]);
  });
});

describe('paths', () => {
  const sx = (v: number) => v * 10;
  const sy = (v: number) => 100 - v;
  it('an area closed down to the base', () => {
    expect(areaPath([{ x: 0, y: 0 }], sx, sy, 100)).toBe('');
    expect(
      areaPath(
        [
          { x: 0, y: 10 },
          { x: 1, y: 20 },
        ],
        sx,
        sy,
        100,
      ),
    ).toBe(`${curvePath(
      [
        { x: 0, y: 10 },
        { x: 1, y: 20 },
      ],
      sx,
      sy,
    )}L10 100L0 100Z`);
  });
});

describe('mapDots', () => {
  it('skips clicks without a target and clips the rest to the plot', () => {
    const dots = mapDots([
      { t: 1, hit: true, dx: 0.1, dy: 0, nx: 0.2, ny: -0.1 },
      { t: 2, hit: false, dx: 0, dy: 0, nx: null, ny: null },
      { t: 3, hit: false, dx: 9, dy: 0, nx: 12, ny: 3 },
      { t: 4, hit: false, dx: 1, dy: 1, nx: 1.3, ny: 1.1 },
    ]);
    expect(dots).toHaveLength(3);
    expect(dots[0]).toEqual({ x: 0.2, y: -0.1, hit: true, clipped: false });
    expect(dots[1].hit).toBe(false);
    expect(dots[1].clipped).toBe(true);
    expect(dots[1].x).toBeCloseTo(HITMAP_EDGE);
    expect(dots[1].y).toBeCloseTo(HITMAP_EDGE / 4);
    expect(dots[2]).toEqual({ x: 1.3, y: 1.1, hit: false, clipped: false });
  });
});

describe('flick graph', () => {
  const click = (t: number, hit: boolean) => ({ t, hit, dx: 0, dy: 0, nx: 0, ny: 0 });
  it('flick times at their hit times, the opening centre hit dropped', () => {
    const a = analysis({
      drill: 'flicks',
      endedAtMs: 3000,
      seconds: [sec(0, 2, 1), sec(1, 1, 0), sec(2, 1, 0)],
      kills: [
        { t: 150, gapMs: 150 },
        { t: 700, gapMs: 550 },
        { t: 1300, gapMs: 600 },
        { t: 2400, gapMs: 1100 },
      ],
      clicks: [click(150, true), click(400, false), click(700, true), click(1300, true), click(2400, true)],
    });
    expect(flickPoints(a)).toEqual([
      { x: 0.7, y: 550 },
      { x: 1.3, y: 600 },
      { x: 2.4, y: 1100 },
    ]);
    const m = graphModel(a);
    expect(m.kind).toBe('flick');
    expect(m.label).toBe('flick ms');
    expect(m.main).toHaveLength(3);
    expect(m.dots).toBe(true);
    expect(m.yMax).toBe(1500);
    expect(m.yTicks).toEqual([0, 500, 1000, 1500]);
    expect(m.misses).toEqual([{ x: 0.5, n: 1 }]);
  });
  it('keeps the first hit when a target expired before it', () => {
    const a = analysis({
      drill: 'flicks',
      endedAtMs: 2000,
      // two misses in the first second, only one of them a click: an expiry
      seconds: [sec(0, 1, 2), sec(1, 1, 0)],
      kills: [
        { t: 900, gapMs: 900 },
        { t: 1500, gapMs: 600 },
      ],
      clicks: [click(300, false), click(900, true), click(1500, true)],
    });
    expect(flickPoints(a).map((p) => p.y)).toEqual([900, 600]);
  });
  it('no hits, or only the opening hit, give no points', () => {
    expect(flickPoints(analysis({ drill: 'flicks', seconds: [sec(0, 0, 0)] }))).toEqual([]);
    expect(flickPoints(analysis({ drill: 'flicks', seconds: [sec(0, 1, 0)], kills: [{ t: 200, gapMs: 200 }] }))).toEqual([]);
  });
  it('the other drills label their axis', () => {
    expect(graphModel(analysis({ seconds: [sec(0, 1, 0)] })).label).toBe('kills/s');
    expect(graphModel(analysis({ drill: 'tracking', seconds: [sec(0, 0, 0, 1000, 50)] })).label).toBe('on target %');
  });
});

describe('monotone curve', () => {
  /** Points along each cubic piece of a curvePath (identity scales). */
  function sample(d: string): { x: number; y: number; lo: number; hi: number }[] {
    const nums = d.replace(/[MC]/g, ' ').trim().split(/\s+/).map(Number);
    const out: { x: number; y: number; lo: number; hi: number }[] = [];
    let px = nums[0];
    let py = nums[1];
    for (let i = 2; i + 5 < nums.length + 1; i += 6) {
      const [c1x, c1y, c2x, c2y, x, y] = nums.slice(i, i + 6);
      for (let s = 0; s <= 20; s++) {
        const u = s / 20;
        const v = 1 - u;
        out.push({
          x: v * v * v * px + 3 * v * v * u * c1x + 3 * v * u * u * c2x + u * u * u * x,
          y: v * v * v * py + 3 * v * v * u * c1y + 3 * v * u * u * c2y + u * u * u * y,
          lo: Math.min(py, y),
          hi: Math.max(py, y),
        });
      }
      px = x;
      py = y;
    }
    return out;
  }
  const id = (v: number) => v;

  it('passes through every point and never leaves the range of the two it joins', () => {
    const rand = (() => {
      let s = 7;
      return () => ((s = (s * 16807) % 2147483647) / 2147483647);
    })();
    for (let run = 0; run < 200; run++) {
      const pts = [];
      let x = 0;
      for (let i = 0; i < 2 + Math.floor(rand() * 40); i++) {
        x += 0.2 + rand() * 2;
        const u = rand();
        pts.push({ x, y: u < 0.2 ? 0 : u < 0.4 ? 100 : rand() * 100 });
      }
      const d = curvePath(pts, id, id);
      for (const p of sample(d)) {
        expect(p.y).toBeGreaterThanOrEqual(p.lo - 1e-6);
        expect(p.y).toBeLessThanOrEqual(p.hi + 1e-6);
        expect(p.y).toBeGreaterThanOrEqual(-1e-6);
        expect(p.y).toBeLessThanOrEqual(100 + 1e-6);
      }
      const nums = d.replace(/[MC]/g, ' ').trim().split(/\s+/).map(Number);
      expect(nums[0]).toBeCloseTo(pts[0].x, 1);
      expect(nums[nums.length - 1]).toBeCloseTo(pts[pts.length - 1].y, 1);
    }
  });
  it('is flat at a local extreme and along a flat step', () => {
    expect(monotoneTangents([0, 1, 2], [0, 5, 0])[1]).toBe(0);
    expect(monotoneTangents([0, 1, 2, 3], [1, 1, 1, 4]).slice(0, 2)).toEqual([0, 0]);
    expect(monotoneTangents([0, 1, 2], [0, 1, 2])).toEqual([1, 1, 1]);
  });
  it('two points make a straight piece, one point only a move', () => {
    expect(curvePath([{ x: 0, y: 0 }], id, id)).toBe('M0 0');
    expect(curvePath([], id, id)).toBe('');
    const d = curvePath(
      [
        { x: 0, y: 0 },
        { x: 3, y: 3 },
      ],
      id,
      id,
    );
    expect(d).toBe('M0 0C1 1 2 2 3 3');
  });
});

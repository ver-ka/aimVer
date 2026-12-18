import { describe, expect, it } from 'vitest';
import { DRILL_IDS, LogWriter, Run, anglesTo, mulberry32, trackingAim, type DrillId } from '../../../sim';
import { analyzeRun, type RunAnalysis, type SecondStat } from '../../../stats';
import { secondaryStats } from './stats';
import {
  HITMAP_EDGE,
  MAX_POINTS,
  areaPath,
  clipToBox,
  curvePath,
  flickPoints,
  flickTop,
  graphModel,
  groupSize,
  hasHitMap,
  linear,
  mapDots,
  runGraphLegend,
  monotoneTangents,
  sparkPath,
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
  it("clicking: the running kills/s at the end of each second over that second's rate, a short last second as a rate", () => {
    const m = graphModel(analysis({ endedAtMs: 2600, seconds: [sec(0, 3, 0), sec(1, 5, 2, 1600)] }));
    expect(m.kind).toBe('rate');
    expect(m.endS).toBe(2.6);
    expect(m.main.map((p) => p.x)).toEqual([1, 2.6]);
    expect(m.main[0].y).toBe(3);
    expect(m.main[1].y).toBeCloseTo(8 / 2.6, 12);
    expect(m.raw).toEqual([
      { x: 1, y: 3 },
      { x: 2.6, y: 3.125 },
    ]);
    expect(m.misses).toEqual([{ x: 1.8, n: 2 }]);
    expect(m.yMax).toBe(4);
  });
  it('the y axis covers both lines', () => {
    const m = graphModel(analysis({ endedAtMs: 3000, seconds: [sec(0, 1, 0), sec(1, 1, 0), sec(2, 9, 0)] }));
    expect(m.main[2].y).toBeCloseTo(11 / 3);
    expect(m.raw[2].y).toBe(9);
    expect(m.yMax).toBe(10);
  });
  it('tracking: running and per-second on-target percent, y fixed 0..100, no misses', () => {
    const m = graphModel(
      analysis({
        drill: 'tracking',
        endedAtMs: 4000,
        seconds: [sec(0, 0, 0, 1000, 40), sec(1, 0, 0, 1000, 80), sec(2, 0, 0, 1000, 90), sec(3, 0, 0, 1000, 70)],
      }),
    );
    expect(m.raw.map((p) => p.y)).toEqual([40, 80, 90, 70]);
    expect(m.main.map((p) => p.y)).toEqual([40, 60, 70, 70]);
    expect(m.yMax).toBe(100);
    expect(m.yTicks).toEqual([0, 50, 100]);
    expect(m.misses).toEqual([]);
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
    expect(m.raw).toHaveLength(MAX_POINTS);
    expect(m.raw[0]).toEqual({ x: 2, y: 1.5 });
    expect(m.raw[29]).toEqual({ x: 60, y: 1.5 });
    expect(m.main[29]).toEqual({ x: 60, y: 1.5 });
    expect(m.misses).toEqual([{ x: 3, n: 1 }]);
    const t = graphModel(
      analysis({
        drill: 'tracking',
        endedAtMs: 120000,
        seconds: Array.from({ length: 120 }, (_, i) => sec(i, 0, 0, 1000, i % 4 === 0 ? 20 : 100)),
      }),
    );
    expect(t.raw).toHaveLength(30);
    expect(t.raw.every((p) => p.y === 80)).toBe(true);
    expect(t.main.every((p) => p.y === 80)).toBe(true);
  });
  it('a joined last point covers only the seconds left, weighted by time', () => {
    const seconds = [...Array.from({ length: 32 }, (_, i) => sec(i, 2, 0)), sec(32, 3, 0, 1400)];
    const m = graphModel(analysis({ endedAtMs: 33400, seconds }));
    expect(m.raw).toHaveLength(17);
    expect(m.raw[16].x).toBeCloseTo(33.4);
    expect(m.raw[16].y).toBeCloseTo(3 / 1.4);
    expect(m.main[16].y).toBeCloseTo(67 / 33.4);
  });
  it('a one-bucket run and an empty run', () => {
    const one = graphModel(analysis({ endedAtMs: 1000, seconds: [sec(0, 0, 0)] }));
    expect(one.main).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ]);
    expect(one.raw).toEqual([]);
    expect(one.yMax).toBe(1);
    expect(one.xTicks).toEqual([0, 1]);
    const none = graphModel(analysis({ endedAtMs: 0, seconds: [] }));
    expect(none.main).toEqual([]);
    // a one-second axis (see 'empty graph')
    expect(none.xTicks).toEqual([0, 1]);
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
  it('can leave out the first hit only (flicks: the opening centre hit)', () => {
    const clicks = [
      { t: 1, hit: false, dx: 2, dy: 0, nx: 3, ny: 0 },
      { t: 2, hit: true, dx: 0, dy: 0, nx: 0, ny: 0 },
      { t: 3, hit: true, dx: 0.1, dy: 0, nx: 0.5, ny: 0 },
    ];
    const dots = mapDots(clicks, true);
    expect(dots.map((d) => [d.hit, d.clipped])).toEqual([[false, true], [true, false]]);
    expect(dots[1].x).toBe(0.5);
    expect(mapDots(clicks)).toHaveLength(3);
  });
});

describe('the switching drills', () => {
  it('switch tracking: its kills a second, no misses, no hit map', () => {
    const m = graphModel(analysis({ drill: 'switchtrack', endedAtMs: 3000, seconds: [sec(0, 1, 0), sec(1, 2, 0), sec(2, 1, 0)] }));
    expect([m.kind, m.label]).toEqual(['rate', 'kills/s']);
    expect(m.main.map((p) => p.y)).toEqual([1, 1.5, 4 / 3]);
    expect(m.raw.map((p) => p.y)).toEqual([1, 2, 1]);
    expect(m.misses).toEqual([]);
    expect(hasHitMap('switchtrack')).toBe(false);
  });

  it('switch flicking: as gridshot, kills/s with misses and a hit map', () => {
    const seconds = [sec(0, 3, 0), sec(1, 5, 2, 1600)];
    const m = graphModel(analysis({ drill: 'switchflick', endedAtMs: 2600, seconds }));
    expect(m).toEqual(graphModel(analysis({ drill: 'gridshot', endedAtMs: 2600, seconds })));
    expect(m.label).toBe('kills/s');
    expect(hasHitMap('switchflick')).toBe(true);
  });

  it('a hit map for every clicking drill, none for tracking', () => {
    expect(DRILL_IDS.filter((d) => !hasHitMap(d))).toEqual(['tracking', 'switchtrack']);
  });
});

describe('flick graph', () => {
  const click = (t: number, hit: boolean) => ({ t, hit, dx: 0, dy: 0, nx: 0, ny: 0 });
  it('flick times at their hit times, the opening centre hit left out', () => {
    const a = analysis({
      drill: 'flicks',
      endedAtMs: 3000,
      seconds: [sec(0, 2, 1), sec(1, 1, 0), sec(2, 1, 0)],
      kills: [
        { t: 150, gapMs: 150, flickMs: null },
        { t: 700, gapMs: 550, flickMs: 550 },
        { t: 1300, gapMs: 600, flickMs: 600 },
        { t: 2400, gapMs: 1100, flickMs: 1100 },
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
    expect(m.raw).toEqual(flickPoints(a));
    expect(m.main).toEqual([
      { x: 0.7, y: 550 },
      { x: 1.3, y: 575 },
      { x: 2.4, y: 750 },
    ]);
    expect(m.dots).toBe(true);
    // 1.2 x the 90th percentile (1100), up to the next tick
    expect(m.yMax).toBe(1500);
    expect(m.misses).toEqual([{ x: 0.5, n: 1 }]);
  });
  it('plots flick times, not gaps from the previous hit', () => {
    const a = analysis({
      drill: 'flicks',
      endedAtMs: 4000,
      seconds: [sec(0, 2, 0), sec(1, 0, 1), sec(2, 0, 1), sec(3, 2, 0)],
      kills: [
        { t: 201, gapMs: 201, flickMs: null },
        { t: 401, gapMs: 200, flickMs: 200 },
        { t: 3001, gapMs: 2600, flickMs: 600 },
        { t: 3151, gapMs: 150, flickMs: 150 },
      ],
    });
    expect(flickPoints(a).map((p) => p.y)).toEqual([200, 600, 150]);
  });
  it('no flicks, or only the opening hit, give no points and a default axis', () => {
    for (const kills of [[], [{ t: 200, gapMs: 200, flickMs: null }]]) {
      const a = analysis({ drill: 'flicks', seconds: [sec(0, kills.length, 0)], endedAtMs: 1000, kills });
      expect(flickPoints(a)).toEqual([]);
      const m = graphModel(a);
      expect(m.yMax).toBe(600);
      expect(m.yTicks).toEqual([0, 200, 400, 600]);
    }
    const one = graphModel(analysis({ drill: 'flicks', seconds: [sec(0, 2, 0)], endedAtMs: 1000, kills: [{ t: 100, gapMs: 100, flickMs: null }, { t: 140, gapMs: 40, flickMs: 40 }] }));
    expect(one.yMax).toBe(600);
  });
  it('one long idle gap is capped at the top edge, not stretching the axis', () => {
    const kills = Array.from({ length: 20 }, (_, i) => ({ t: (i + 1) * 400, gapMs: 400, flickMs: 400 }));
    kills[10] = { t: 4400, gapMs: 9000, flickMs: 9000 };
    const a = analysis({ drill: 'flicks', seconds: Array.from({ length: 9 }, (_, i) => sec(i, 2, 0)), endedAtMs: 9000, kills });
    const m = graphModel(a);
    // 90th percentile 400 x 1.5 = 600, but the running average after the gap is higher
    const highest = Math.max(...m.main.map((p) => p.y));
    expect(highest).toBeGreaterThan(600);
    expect(m.yMax).toBeGreaterThanOrEqual(highest);
    expect(m.yMax).toBeLessThan(2000);
    for (const p of m.raw) expect(p.y).toBeLessThanOrEqual(m.yMax);
    expect(m.raw[10].y).toBe(m.yMax);
    // the main line still ends on the true mean
    expect(m.main[m.main.length - 1].y).toBeCloseTo((19 * 400 + 9000) / 20, 9);
  });
  it('flickTop: 1.2 x the 90th percentile or the highest running average, at least 500', () => {
    expect(flickTop([], [])).toBe(500);
    expect(flickTop([100, 200], [150])).toBe(500);
    expect(flickTop([400, 600, 800, 1000], [700])).toBe(1200);
    expect(flickTop([400, 400, 400], [2000])).toBe(2000);
  });
  it('the other drills label their axis', () => {
    expect(graphModel(analysis({ seconds: [sec(0, 1, 0)] })).label).toBe('kills/s');
    expect(graphModel(analysis({ drill: 'clusters', seconds: [sec(0, 1, 0)] })).label).toBe('score');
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

describe("the main line ends on the run's own number", () => {
  const k = 0.022;
  function play(drill: DrillId, ms: number, seed: number): RunAnalysis {
    const cfg = { drill, seed, durationMs: ms, degPerCount: k };
    const run = new Run(cfg);
    const w = new LogWriter(cfg);
    const rand = mulberry32(seed);
    for (let t = 37; t < ms - 20 && !run.finished; t += 37) {
      let yaw: number;
      let pitch: number;
      if (drill === 'tracking') ({ yaw, pitch } = trackingAim(seed, t + 2));
      else {
        const tg = run.targets()[Math.floor(rand() * run.targets().length)];
        ({ yaw, pitch } = anglesTo(tg.x, tg.y, tg.z));
      }
      const jitter = rand() < 0.3 ? 3 : 0.1;
      const dx = Math.round(-(yaw + (rand() - 0.5) * jitter - run.aim.yaw) / k);
      const dy = Math.round(-(pitch + (rand() - 0.5) * jitter - run.aim.pitch) / k);
      run.move(t, dx, dy);
      w.move(t, dx, dy);
      if (drill !== 'tracking' && rand() < 0.5) {
        run.down(t + 1);
        w.down(t + 1);
      }
    }
    return analyzeRun(w.finish());
  }
  it.each([1000, 1600, 15000, 30000, 61000])('%s ms', (ms) => {
    for (const drill of DRILL_IDS) {
      const a = play(drill, ms, 5 + ms);
      const m = graphModel(a);
      const last = m.main[m.main.length - 1].y;
      if (drill === 'tracking') expect(last).toBeCloseTo(a.result.score, 9);
      else if (drill === 'flicks') {
        const flick = secondaryStats(a).find((c) => c.key === 'flick')!;
        if (m.main.length > 0) expect(last.toFixed(0)).toBe(flick.value);
        else expect(flick.value).toBe('-');
      } else if (drill === 'clusters') expect(last).toBe(a.result.score);
      else expect(last).toBeCloseTo(a.killsPerSec, 9);
    }
  });
});

describe('clusters score graph', () => {
  /** A clusters second with its change of score. */
  const pts = (i: number, hits: number, misses: number, scoreDelta: number, ms = 1000): SecondStat => ({ ...sec(i, hits, misses, ms), scoreDelta });
  const clusters = (seconds: SecondStat[]) => {
    const endedAtMs = seconds.reduce((t, s) => t + s.ms, 0);
    return analysis({ drill: 'clusters', durationMs: 120000, endedAtMs, seconds });
  };

  it('the score so far at the end of each second, from 0 at the start; no raw line', () => {
    const m = graphModel(clusters([pts(0, 2, 0, 18), pts(1, 3, 1, 15), pts(2, 0, 2, -20), pts(3, 1, 0, 0, 700)]));
    expect(m.kind).toBe('score');
    expect(m.label).toBe('score');
    expect(m.main).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 18 },
      { x: 2, y: 33 },
      { x: 3, y: 13 },
      { x: 3.7, y: 13 },
    ]);
    expect(m.raw).toEqual([]);
    expect(m.yMax).toBe(40);
    expect(m.endS).toBe(3.7);
    expect(m.misses).toEqual([{ x: 1.5, n: 1 }, { x: 2.5, n: 2 }]);
    expect(m.dots).toBe(true);
  });

  it('long runs join seconds, each point the score at its group end', () => {
    const seconds: SecondStat[] = [];
    for (let i = 0; i < 70; i++) seconds.push(pts(i, 2, 0, i < 40 ? 10 : -5));
    const m = graphModel(clusters(seconds));
    expect(groupSize(70)).toBe(3);
    expect(m.main).toHaveLength(1 + 24);
    expect(m.main[1]).toEqual({ x: 3, y: 30 });
    expect(m.main[13]).toEqual({ x: 39, y: 390 });
    expect(m.main[24]).toEqual({ x: 70, y: 400 - 150 });
    expect(m.dots).toBe(false);
  });

  it('one second, or none', () => {
    expect(graphModel(clusters([pts(0, 1, 0, 7, 600)])).main).toEqual([
      { x: 0, y: 0 },
      { x: 0.6, y: 7 },
    ]);
    const empty = graphModel(analysis({ drill: 'clusters', durationMs: 120000, endedAtMs: 0, seconds: [] }));
    expect(empty.main).toEqual([]);
    expect(empty.endS).toBe(1);
  });
});

describe('sparkPath', () => {
  it('the main line inside the box, nothing without points', () => {
    const a = analysis({ endedAtMs: 4000, seconds: [sec(0, 2, 0), sec(1, 4, 0), sec(2, 2, 0), sec(3, 4, 0)] });
    const d = sparkPath(a, 80, 20);
    expect(d.startsWith('M')).toBe(true);
    const nums = d.replace(/[MC]/g, ' ').trim().split(/\s+/).map(Number);
    for (let i = 0; i < nums.length; i += 2) {
      expect(nums[i]).toBeGreaterThanOrEqual(2);
      expect(nums[i]).toBeLessThanOrEqual(78);
      expect(nums[i + 1]).toBeGreaterThanOrEqual(2);
      expect(nums[i + 1]).toBeLessThanOrEqual(18);
    }
    expect(sparkPath(analysis({ endedAtMs: 0, seconds: [] }), 80, 20)).toBe('');
  });
});

describe('empty graph', () => {
  it('a run that ended at once has empty lines on a one-second axis', () => {
    for (const drill of ['gridshot', 'flicks', 'tracking'] as const) {
      const m = graphModel(analysis({ drill, durationMs: 30000, endedAtMs: 0, seconds: [] }));
      expect(m.main).toEqual([]);
      expect(m.raw).toEqual([]);
      expect(m.endS).toBe(1);
      expect(m.xTicks).toEqual([0, 1]);
      expect(m.yMax).toBeGreaterThan(0);
      expect(m.yTicks.every(Number.isFinite)).toBe(true);
      expect(curvePath(m.main, (x) => x, (y) => y)).toBe('');
      expect(areaPath(m.main, (x) => x, (y) => y, 0)).toBe('');
    }
  });
  it('a run that ended within a second draws its level line to its end on a one-second axis', () => {
    const m = graphModel(analysis({ durationMs: 30000, endedAtMs: 300, seconds: [sec(0, 1, 1, 300)] }));
    expect(m.endS).toBe(1);
    expect(m.xTicks).toEqual([0, 1]);
    expect(m.main).toEqual([
      { x: 0, y: m.main[0].y },
      { x: 0.3, y: m.main[0].y },
    ]);
    // a planned length under a second keeps its own axis
    expect(graphModel(analysis({ durationMs: 500, endedAtMs: 0, seconds: [] })).endS).toBe(0.5);
  });
});

describe('runGraphLegend', () => {
  const flickRun = () => {
    const click = (t: number, hit: boolean) => ({ t, hit, dx: 0, dy: 0, nx: 0, ny: 0 });
    return analysis({
      drill: 'flicks',
      endedAtMs: 3000,
      seconds: [sec(0, 2, 1), sec(1, 1, 0), sec(2, 1, 0)],
      kills: [
        { t: 150, gapMs: 150, flickMs: null },
        { t: 700, gapMs: 550, flickMs: 550 },
        { t: 1300, gapMs: 600, flickMs: 600 },
        { t: 2400, gapMs: 1100, flickMs: 1100 },
      ],
      clicks: [click(150, true), click(400, false), click(700, true), click(1300, true), click(2400, true)],
    });
  };
  it('gridshot and precision: the average, each second, and the misses when there are any', () => {
    for (const drill of ['gridshot', 'precision'] as const) {
      const withMiss = graphModel(analysis({ drill, endedAtMs: 2000, seconds: [sec(0, 3, 1), sec(1, 5, 0)] }));
      expect(runGraphLegend(withMiss, drill)).toEqual([
        { name: 'average', mark: 'line' },
        { name: 'every second', mark: 'raw' },
        { name: 'miss', mark: 'miss' },
      ]);
      const clean = graphModel(analysis({ drill, endedAtMs: 2000, seconds: [sec(0, 3, 0), sec(1, 5, 0)] }));
      expect(runGraphLegend(clean, drill).map((i) => i.name)).toEqual(['average', 'every second']);
    }
  });
  it('tracking: each second, no misses', () => {
    const m = graphModel(analysis({ drill: 'tracking', endedAtMs: 2000, seconds: [sec(0, 0, 0, 1000, 50), sec(1, 0, 0, 1000, 70)] }));
    expect(runGraphLegend(m, 'tracking').map((i) => i.name)).toEqual(['average', 'every second']);
  });
  it('flicks: each flick', () => {
    const names = runGraphLegend(graphModel(flickRun()), 'flicks').map((i) => i.name);
    expect(names).toEqual(['average', 'each flick', 'miss']);
  });
  it('clusters and a single second have no raw line: no legend', () => {
    expect(runGraphLegend(graphModel(analysis({ drill: 'clusters', endedAtMs: 2000, seconds: [sec(0, 1, 1), sec(1, 1, 0)] })), 'clusters')).toEqual([]);
    expect(runGraphLegend(graphModel(analysis({ endedAtMs: 1000, seconds: [sec(0, 3, 1)] })), 'gridshot')).toEqual([]);
  });
  it('names the grouping: every 2 s at 60 s, every 4 s at 120 s, each second up to 30', () => {
    const run = (n: number) => graphModel(analysis({ endedAtMs: n * 1000, seconds: Array.from({ length: n }, (_, i) => sec(i, 3, 0)) }));
    const raw = (n: number) => runGraphLegend(run(n), 'gridshot')[1].name;
    expect(raw(30)).toBe('every second');
    expect(raw(60)).toBe('every 2 s');
    expect(raw(120)).toBe('every 4 s');
    const t = graphModel(analysis({ drill: 'tracking', endedAtMs: 60000, seconds: Array.from({ length: 60 }, (_, i) => sec(i, 0, 0, 1000, 50)) }));
    expect(runGraphLegend(t, 'tracking')[1].name).toBe('every 2 s');
  });
});

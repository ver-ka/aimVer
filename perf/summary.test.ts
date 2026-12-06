import { describe, expect, it } from 'vitest';
import { compareTable, isDirty, LEGEND, median, mergeRuns, perFrame, percentile, results, table, worse, worseLines, type RunResult, type ScenarioResult } from './summary';

function row(name: string, over: Partial<ScenarioResult> = {}): ScenarioResult {
  return {
    name,
    frames: 360,
    scriptP50: 0.5,
    scriptP99: 2,
    scriptMax: 4,
    draws: 20,
    drawsRingLive: null,
    tris: 10000,
    bytesPerFrame: 1500,
    gcMs: 3,
    longestTaskMs: 12,
    ...over,
  };
}

const HEADER = '| scenario | frames | script p50 ms | script p99 ms | script max ms | draws | draws, ring live | tris | B/frame | GC ms | longest task ms |';

describe('summary', () => {
  it('median and nearest-rank percentile', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([7])).toBe(7);
    expect(median([])).toBeNaN();
    const xs = [50, 15, 40, 20, 35];
    expect(percentile(xs, 0)).toBe(15);
    expect(percentile(xs, 5)).toBe(15);
    expect(percentile(xs, 30)).toBe(20);
    expect(percentile(xs, 40)).toBe(20);
    expect(percentile(xs, 50)).toBe(35);
    expect(percentile(xs, 99)).toBe(50);
    expect(percentile(xs, 100)).toBe(50);
    expect(percentile([], 50)).toBeNaN();
    expect(xs).toEqual([50, 15, 40, 20, 35]); // the input is not reordered
  });

  it("mergeRuns takes each metric's median across runs", () => {
    const runs = [
      [row('gridshot', { frames: 358, scriptP50: 0.4, drawsRingLive: null, bytesPerFrame: 1000 }), row('playlist-end', { bytesPerFrame: null, longestTaskMs: 90 })],
      [row('gridshot', { frames: 362, scriptP50: 0.9, drawsRingLive: 5, bytesPerFrame: 3000 }), row('playlist-end', { bytesPerFrame: null, longestTaskMs: 30 })],
      [row('gridshot', { frames: 360, scriptP50: 0.5, drawsRingLive: 7, bytesPerFrame: 2000 }), row('playlist-end', { bytesPerFrame: null, longestTaskMs: 60 })],
    ];
    const merged = mergeRuns(runs);
    expect(merged.map((r) => r.name)).toEqual(['gridshot', 'playlist-end']);
    expect(merged[0]).toEqual(row('gridshot', { frames: 360, scriptP50: 0.5, drawsRingLive: 6, bytesPerFrame: 2000 }));
    expect(merged[1]).toEqual(row('playlist-end', { bytesPerFrame: null, longestTaskMs: 60 }));
    // a scenario a run lacks (it failed there) is merged from the runs that hold it
    expect(mergeRuns([[row('restarts', { gcMs: 9 })], [], [row('restarts', { gcMs: 5 })]])).toEqual([row('restarts', { gcMs: 7 })]);
  });

  it("table has the spec's columns in order, one row per scenario, and — for null", () => {
    const lines = table([row('gridshot', { drawsRingLive: null }), row('playlist-end', { bytesPerFrame: null, drawsRingLive: 23 })]).split('\n');
    expect(lines[0]).toBe(HEADER);
    expect(lines[1]).toBe('|---|---|---|---|---|---|---|---|---|---|---|');
    expect(lines).toHaveLength(4);
    expect(lines[2]).toBe('| gridshot | 360 | 0.50 | 2.00 | 4.00 | 20 | — | 10000 | 1500 | 3.00 | 12.00 |');
    expect(lines[3]).toBe('| playlist-end | 360 | 0.50 | 2.00 | 4.00 | 20 | 23 | 10000 | — | 3.00 | 12.00 |');
    // a count that is a median of an even number of samples keeps its half
    expect(table([row('x', { draws: 20.5, bytesPerFrame: 1234.6 })]).split('\n')[2]).toBe('| x | 360 | 0.50 | 2.00 | 4.00 | 20.5 | — | 10000 | 1235 | 3.00 | 12.00 |');
  });

  it('compareTable writes before → after', () => {
    const base = [row('gridshot', { scriptP50: 1.2, draws: 120 }), row('playlist-end', { bytesPerFrame: null })];
    const after = [row('gridshot', { scriptP50: 0.8, draws: 64, drawsRingLive: 66 }), row('playlist-end', { bytesPerFrame: null }), row('restarts')];
    const lines = compareTable(base, after).split('\n');
    expect(lines[0]).toBe(HEADER);
    expect(lines[1]).toBe('|---|---|---|---|---|---|---|---|---|---|---|');
    expect(lines).toHaveLength(5);
    expect(lines[2]).toBe('| gridshot | 360 → 360 | 1.20 → 0.80 | 2.00 → 2.00 | 4.00 → 4.00 | 120 → 64 | — → 66 | 10000 → 10000 | 1500 → 1500 | 3.00 → 3.00 | 12.00 → 12.00 |');
    expect(lines[3]).toBe('| playlist-end | 360 → 360 | 0.50 → 0.50 | 2.00 → 2.00 | 4.00 → 4.00 | 20 → 20 | — → — | 10000 → 10000 | — → — | 3.00 → 3.00 | 12.00 → 12.00 |');
    // no base for this scenario: every before is —
    expect(lines[4]).toBe('| restarts | — → 360 | — → 0.50 | — → 2.00 | — → 4.00 | — → 20 | — → — | — → 10000 | — → 1500 | — → 3.00 | — → 12.00 |');
  });

  it('table shows (min–max) beside a median where the runs differ, and = max on p99 below 100 frames', () => {
    const runs = [
      row('gridshot', { scriptP50: 0.4, gcMs: 1 }),
      row('gridshot', { scriptP50: 0.9, gcMs: 1 }),
      row('gridshot', { scriptP50: 0.5, gcMs: 1 }),
      row('clusters-w3-outlines', { frames: 28, scriptP99: 3.82, scriptMax: 3.82 }),
      row('clusters-w3-outlines', { frames: 57, scriptP99: 1.13, scriptMax: 1.13 }),
      row('clusters-w3-outlines', { frames: 101, scriptP99: 1.5, scriptMax: 2 }),
    ];
    const lines = table(runs).split('\n');
    expect(lines[0]).toBe(HEADER);
    expect(lines).toHaveLength(4);
    // equal runs show the value alone; differing runs show their range
    expect(lines[2]).toBe('| gridshot | 360 | 0.50 (0.40–0.90) | 2.00 | 4.00 | 20 | — | 10000 | 1500 | 1.00 | 12.00 |');
    // a run under 100 frames: its nearest-rank p99 is its slowest frame
    expect(lines[3]).toBe('| clusters-w3-outlines | 57 (28–101) | 0.50 | 1.50 (1.13–3.82) = max | 2.00 (1.13–3.82) | 20 | — | 10000 | 1500 | 3.00 | 12.00 |');
    // values that write the same show no range
    expect(table([row('x', { scriptP50: 0.211 }), row('x', { scriptP50: 0.214 })]).split('\n')[2]).toContain('| 0.21 |');
  });

  it('the legend names the exact columns and the ones that vary', () => {
    expect(LEGEND.split('\n')).toEqual([
      'exact, the same every run: draws · draws, ring live · tris',
      'varies run to run (timing): frames · script p50 ms · script p99 ms · script max ms · B/frame · GC ms · longest task ms',
      'each cell: the median of the runs, then (min–max) where they differ; = max: a run had under 100 frames in window A, so its p99 is its slowest frame',
    ]);
  });

  it('compareTable shows each side with its range', () => {
    const base = [row('gridshot', { gcMs: 1 }), row('gridshot', { gcMs: 2 }), row('gridshot', { gcMs: 3 })];
    const after = [row('gridshot', { gcMs: 0.5 }), row('gridshot', { gcMs: 0.5 }), row('gridshot', { gcMs: 0.7 })];
    expect(compareTable(base, after).split('\n')[2]).toBe(
      '| gridshot | 360 → 360 | 0.50 → 0.50 | 2.00 → 2.00 | 4.00 → 4.00 | 20 → 20 | — → — | 10000 → 10000 | 1500 → 1500 | 2.00 (1.00–3.00) → 0.50 (0.50–0.70) | 12.00 → 12.00 |',
    );
  });

  describe('worse: the median moved the wrong way by more than 10% and lies outside the base runs', () => {
    const base = [row('gridshot', { gcMs: 10, frames: 350 }), row('gridshot', { gcMs: 11, frames: 355 }), row('gridshot', { gcMs: 12, frames: 360 })];
    const three = (over: Partial<ScenarioResult>) => [row('gridshot', over), row('gridshot', over), row('gridshot', over)];
    const gc = (after: number) => worse(base, three({ gcMs: after, frames: 355 }));

    it('a higher time is worse only past both bars', () => {
      expect(gc(12.5)).toEqual([{ name: 'gridshot', metric: 'GC ms', before: 11, after: 12.5, baseMin: 10, baseMax: 12 }]);
      expect(gc(12.05)).toEqual([]); // above the base runs, but within 10% of 11
      expect(gc(12.1)).toEqual([]); // exactly 10% is not more than 10%
      expect(worse([...base.slice(0, 2), row('gridshot', { gcMs: 14, frames: 360 })], three({ gcMs: 13, frames: 355 }))).toEqual([]); // over 10%, inside the base runs
      expect(gc(5)).toEqual([]); // better
    });

    it('frames are worse when they fall', () => {
      expect(worse(base, three({ gcMs: 11, frames: 300 }))).toEqual([{ name: 'gridshot', metric: 'frames', before: 355, after: 300, baseMin: 350, baseMax: 360 }]);
      expect(worse(base, three({ gcMs: 11, frames: 330 }))).toEqual([]); // under the base runs, within 10%
      expect(worse(base, three({ gcMs: 11, frames: 500 }))).toEqual([]); // more frames is better
    });

    it("the after side is its runs' median; exact columns follow the same rule", () => {
      const after = [row('gridshot', { gcMs: 11, frames: 355, draws: 25 }), row('gridshot', { gcMs: 50, frames: 355, draws: 25 }), row('gridshot', { gcMs: 11.5, frames: 355, draws: 25 })];
      expect(worse(base, after)).toEqual([{ name: 'gridshot', metric: 'draws', before: 20, after: 25, baseMin: 20, baseMax: 20 }]);
    });

    it('exact columns have no tolerance: any move the wrong way is worse', () => {
      const b = [row('gridshot', { draws: 100, drawsRingLive: 110, tris: 10000 })];
      const one = (over: Partial<ScenarioResult>) => worse(b, [row('gridshot', over)]).map((w) => w.metric);
      expect(one({ draws: 101 })).toEqual(['draws']); // 1%, under any bar
      expect(one({ drawsRingLive: 111 })).toEqual(['draws, ring live']);
      expect(one({ tris: 10001 })).toEqual(['tris']);
      expect(one({ draws: 100, drawsRingLive: 110, tris: 10000 })).toEqual([]); // same
      expect(one({ draws: 90, drawsRingLive: 100, tris: 9000 })).toEqual([]); // fewer is better
    });

    it('a base of zero: any rise outside its runs is worse', () => {
      const zero = [row('x', { gcMs: 0 }), row('x', { gcMs: 0 })];
      expect(worse(zero, [row('x', { gcMs: 0.5 })]).map((w) => w.metric)).toEqual(['GC ms']);
      expect(worse(zero, [row('x', { gcMs: 0 })])).toEqual([]);
    });

    it('skips null values and scenarios without a base', () => {
      const b = [row('gridshot-hits', { drawsRingLive: null, bytesPerFrame: null })];
      expect(worse(b, [row('gridshot-hits', { drawsRingLive: 30, bytesPerFrame: 9000 })])).toEqual([]);
      expect(worse([row('gridshot-hits', { bytesPerFrame: 1000 })], [row('gridshot-hits', { bytesPerFrame: null })])).toEqual([]);
      expect(worse(base, [row('restarts', { gcMs: 99 })])).toEqual([]);
    });

    it('worseLines: one line per scenario and metric, or none', () => {
      expect(worseLines([])).toBe('worse: none');
      expect(
        worseLines([
          { name: 'gridshot', metric: 'GC ms', before: 11, after: 12.5, baseMin: 10, baseMax: 12 },
          { name: 'gridshot-hits', metric: 'draws, ring live', before: 25, after: 30, baseMin: 25, baseMax: 25 },
        ]),
      ).toBe(['worse: gridshot · GC ms · 11.00 → 12.50 · base runs 10.00–12.00', 'worse: gridshot-hits · draws, ring live · 25 → 30 · base runs 25–25'].join('\n'));
    });
  });

  it('a run records its raw windows; B/frame is derived from them', () => {
    const raw = { windowAMs: 6004.2, windowBBytes: 3_000_000, windowBFrames: 2000, windowBMs: 5950.1 };
    expect(perFrame(raw)).toBe(1500);
    expect(perFrame({ windowAMs: 6000, windowBBytes: null, windowBFrames: null, windowBMs: null })).toBeNull();
    const run: RunResult = { ...row('gridshot'), ...raw };
    const r = results('b1', '47ece6c', true, 1, [[run]]);
    expect(r).toEqual({ label: 'b1', commit: '47ece6c', dirty: true, repeat: 1, runs: [[run]], rows: [row('gridshot')] });
    expect(Object.keys(r.rows[0])).not.toContain('windowAMs'); // the rows hold the metrics only
  });

  it('isDirty: anything in git status --porcelain', () => {
    expect(isDirty('')).toBe(false);
    expect(isDirty('\n')).toBe(false);
    expect(isDirty(' M perf/summary.ts\n')).toBe(true);
    expect(isDirty('?? perf/new.ts\n')).toBe(true);
  });
});

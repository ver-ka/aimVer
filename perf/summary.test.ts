import { describe, expect, it } from 'vitest';
import { compareTable, median, mergeRuns, percentile, table, type ScenarioResult } from './summary';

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
});

import { describe, expect, it } from 'vitest';
import { FrameStats, frameReadout, type FrameReadout } from './frames';

/** Feeds `intervals` as rAF timestamps, summing them from 0. */
function feed(f: FrameStats, intervals: readonly number[]): void {
  let ts = 0;
  f.frame(ts);
  for (const dt of intervals) {
    ts += dt;
    f.frame(ts);
  }
}

const repeat = (n: number, dt: number): number[] => Array.from({ length: n }, () => dt);

function read(f: FrameStats): FrameReadout {
  const out = frameReadout();
  expect(f.read(out)).toBe(true);
  return out;
}

describe('FrameStats', () => {
  it('a steady 144 Hz run reads 144 fps, a 144 low, 144 hz and no drops', () => {
    const f = new FrameStats();
    feed(f, repeat(1000, 1000 / 144));
    const r = read(f);
    expect(r.frames).toBe(1000);
    expect(Math.abs(r.fps - 144)).toBeLessThan(0.5);
    expect(Math.abs(r.low1Fps - 144)).toBeLessThan(1);
    expect(Math.abs(r.refreshHz - 144)).toBeLessThan(0.5);
    expect(r.dropped).toBe(0);
    expect(r.worstMs).toBeCloseTo(6.94, 1);
  });

  it('one skipped refresh counts one drop and is the worst frame', () => {
    const f = new FrameStats();
    feed(f, [...repeat(999, 1000 / 144), 2000 / 144]);
    const r = read(f);
    expect(r.dropped).toBe(1);
    expect(r.worstMs).toBeCloseTo(13.89, 1);
  });

  it('a hitch of three refreshes counts two drops', () => {
    const f = new FrameStats();
    feed(f, [...repeat(500, 1000 / 144), 3000 / 144, ...repeat(500, 1000 / 144)]);
    expect(read(f).dropped).toBe(2);
  });

  it('1% low is 1000 over the 99th-percentile interval', () => {
    const f = new FrameStats();
    feed(f, [...repeat(49, 1000 / 240), 1000 / 60, ...repeat(49, 1000 / 240), 1000 / 60]);
    expect(Math.abs(read(f).low1Fps - 60)).toBeLessThan(0.5);
  });

  it('an interval over 100 ms lands in the overflow bin, and the worst frame stays exact', () => {
    const f = new FrameStats();
    feed(f, [...repeat(25, 1000 / 144), 250, ...repeat(25, 1000 / 144)]);
    const r = read(f);
    expect(r.worstMs).toBeCloseTo(250, 6);
    expect(r.frames).toBe(51);
  });

  it('script ms is the mean of work()', () => {
    const f = new FrameStats();
    feed(f, repeat(10, 10));
    f.work(1);
    f.work(2);
    f.work(6);
    expect(read(f).scriptMs).toBe(3);
  });

  it('read is false before two frames, and reset clears everything', () => {
    const f = new FrameStats();
    const out = frameReadout();
    expect(f.read(out)).toBe(false);
    f.frame(5);
    expect(f.read(out)).toBe(false);
    feed(f, repeat(20, 8));
    f.work(2);
    expect(f.read(out)).toBe(true);
    f.reset();
    expect(f.read(out)).toBe(false);
    f.frame(100);
    expect(f.read(out)).toBe(false);
    f.frame(107);
    const r = read(f);
    expect(r.frames).toBe(1);
    expect(r.worstMs).toBeCloseTo(7, 9);
    expect(r.scriptMs).toBe(0);
  });

  it('frameReadout is all zero', () => {
    expect(Object.values(frameReadout()).every((v) => v === 0)).toBe(true);
  });
});

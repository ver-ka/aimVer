import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { afterNextPaint, eachTask } from './paint';

describe('paint', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('eachTask runs one item per task, in order', () => {
    const seen: [string, number][] = [];
    eachTask(['a', 'b', 'c'], (item, i) => seen.push([item, i]), () => true);
    expect(seen).toEqual([]);
    vi.advanceTimersToNextTimer();
    expect(seen).toEqual([['a', 0]]);
    vi.advanceTimersToNextTimer();
    expect(seen).toEqual([['a', 0], ['b', 1]]);
    vi.advanceTimersToNextTimer();
    expect(seen).toEqual([['a', 0], ['b', 1], ['c', 2]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('eachTask stops once alive is false', () => {
    let alive = true;
    const seen: number[] = [];
    eachTask([1, 2, 3, 4], (n) => seen.push(n), () => alive);
    vi.advanceTimersToNextTimer();
    vi.advanceTimersToNextTimer();
    expect(seen).toEqual([1, 2]);
    alive = false;
    vi.runAllTimers();
    expect(seen).toEqual([1, 2]);
    // false before the first item: none runs
    const none: number[] = [];
    eachTask([1], (n) => none.push(n), () => false);
    vi.runAllTimers();
    expect(none).toEqual([]);
  });

  it('eachTask with no items schedules nothing that runs', () => {
    const fn = vi.fn();
    eachTask([], fn, () => true);
    vi.runAllTimers();
    expect(fn).not.toHaveBeenCalled();
  });

  it('afterNextPaint runs after a frame and a task', () => {
    let frame: (() => void) | null = null;
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      frame = cb;
      return 1;
    });
    const fn = vi.fn();
    afterNextPaint(fn);
    vi.runAllTimers();
    expect(fn).not.toHaveBeenCalled(); // no frame yet
    frame!();
    expect(fn).not.toHaveBeenCalled(); // the frame has run; the task has not
    vi.runAllTimers();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

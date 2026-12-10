import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { roomSchedule } from './schedule';

function make(clockOffset = 0) {
  const reads: number[] = [];
  const seens: number[] = [];
  const s = roomSchedule({
    now: () => Date.now() + clockOffset,
    setTimeout: (f, ms) => setTimeout(f, ms),
    clearTimeout: (t) => clearTimeout(t),
    read: () => reads.push(Date.now()),
    seen: () => seens.push(Date.now()),
  });
  return { s, reads, seens };
}

describe('roomSchedule', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => vi.useRealTimers());

  it('pings seen every 20 s', () => {
    const { s, seens, reads } = make();
    vi.advanceTimersByTime(61000);
    expect(seens).toEqual([20000, 40000, 60000]);
    expect(reads).toEqual([]);
    s.stop();
  });

  it('reads every 3 s once the bus has been down 10 s, and stops when it is up', () => {
    const { s, reads } = make();
    s.busUp(false);
    vi.advanceTimersByTime(5000);
    s.busUp(false); // a second report while down does not restart the wait
    vi.advanceTimersByTime(14500);
    expect(reads).toEqual([13000, 16000, 19000]);
    s.busUp(true);
    vi.advanceTimersByTime(30000);
    expect(reads).toEqual([13000, 16000, 19000]);
    s.stop();
  });

  it('a bus that comes back within 10 s never polls', () => {
    const { s, reads } = make();
    s.busUp(false);
    vi.advanceTimersByTime(9000);
    s.busUp(true);
    vi.advanceTimersByTime(30000);
    expect(reads).toEqual([]);
    s.stop();
  });

  it('reads once when a deadline passes on the corrected clock', () => {
    // The server clock is 2 s ahead of the local one.
    const { s, reads } = make(2000);
    s.deadline(10000);
    vi.advanceTimersByTime(7999);
    expect(reads).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(reads).toEqual([8000]);
    s.deadline(10000); // the same deadline again: already read for
    vi.advanceTimersByTime(20000);
    expect(reads).toEqual([8000]);
    s.stop();
  });

  it('reads once for a deadline already passed, and not for a cleared one', () => {
    const { s, reads } = make();
    vi.advanceTimersByTime(5000);
    s.deadline(1000);
    vi.advanceTimersByTime(0);
    expect(reads).toEqual([5000]);
    s.deadline(9000);
    s.deadline(null);
    vi.advanceTimersByTime(10000);
    expect(reads).toEqual([5000]);
    s.stop();
  });

  it('stop clears everything', () => {
    const { s, reads, seens } = make();
    s.busUp(false);
    s.deadline(15000);
    s.stop();
    vi.advanceTimersByTime(60000);
    expect(reads).toEqual([]);
    expect(seens).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('roomSchedule, the slow read', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => vi.useRealTimers());

  it('reads every 10 s while on, never while off, and gives way to the poll while the bus is down', () => {
    const { s, reads } = make();
    vi.advanceTimersByTime(60000);
    expect(reads).toEqual([]);
    s.slow(true);
    s.slow(true); // again: no second loop
    vi.advanceTimersByTime(25000);
    expect(reads).toEqual([70000, 80000]);
    s.slow(false);
    vi.advanceTimersByTime(30000);
    expect(reads).toEqual([70000, 80000]);
    s.slow(true);
    s.busUp(false);
    vi.advanceTimersByTime(14000);
    // Only the poll's reads (13 s after down), no slow read.
    expect(reads).toEqual([70000, 80000, 128000]);
    s.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stop clears it', () => {
    const { s, reads } = make();
    s.slow(true);
    s.stop();
    vi.advanceTimersByTime(60000);
    expect(reads).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

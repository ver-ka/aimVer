// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { easternDay } from '../../time/eastern';
import { useDayClock } from './useDayClock';

// Home's routines clock: the time home read its history, moved on when the Eastern day turns with the page
// open, so done today, the suggestion and the last time are read for the new day without a reload.
describe('useDayClock', () => {
  /** 23:58 in New York on 17 December. */
  const READ = Date.parse('2026-12-18T04:58:00.000Z');
  let latest = 0;
  let root: Root;

  function Probe({ now }: { now: number }) {
    latest = useDayClock(now);
    return null;
  }
  const render = (now: number) => act(() => root.render(createElement(Probe, { now })));
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    vi.setSystemTime(READ);
    root = createRoot(document.createElement('div'));
    render(READ);
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });

  it('is the read time while the day lasts', () => {
    expect(latest).toBe(READ);
    wait(60_000);
    expect(latest).toBe(READ);
  });

  it('moves on to the new day once midnight in New York passes', () => {
    expect(easternDay(latest)).toBe('2026-12-17');
    wait(3 * 60_000);
    expect(latest).toBeGreaterThan(READ);
    expect(easternDay(latest)).toBe('2026-12-18');
  });

  it('a newer read time wins', () => {
    const later = READ + 30_000;
    render(later);
    expect(latest).toBe(later);
  });
});

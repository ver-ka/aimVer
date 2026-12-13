// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DrillId } from '../../sim';
import { useShowDelay } from './useShowDelay';

// The home's one preview: a card asks to show after a short rest (150 ms), leaving shows nothing at once,
// and a newer ask replaces a pending one, so sweeping across the cards never flashes a clip.
describe('useShowDelay', () => {
  let latest: ReturnType<typeof useShowDelay<DrillId>>;
  let seen: (DrillId | null)[] = [];
  let root: Root;

  function Probe() {
    latest = useShowDelay();
    seen.push(latest.shown);
    return null;
  }

  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    seen = [];
    root = createRoot(document.createElement('div'));
    act(() => root.render(createElement(Probe)));
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });

  it('shows a card after the delay, not before', () => {
    act(() => latest.show('flicks'));
    wait(149);
    expect(latest.shown).toBeNull();
    wait(1);
    expect(latest.shown).toBe('flicks');
  });

  it('a newer ask cancels the pending one', () => {
    act(() => latest.show('flicks'));
    wait(100);
    act(() => latest.show('precision'));
    wait(150);
    expect(latest.shown).toBe('precision');
    expect(seen).not.toContain('flicks');
  });

  it('nothing shows at once', () => {
    act(() => latest.show('flicks'));
    wait(150);
    expect(latest.shown).toBe('flicks');
    act(() => latest.show(null));
    expect(latest.shown).toBeNull();
  });

  it('nothing also cancels a pending ask', () => {
    act(() => latest.show('flicks'));
    wait(100);
    act(() => latest.show(null));
    wait(500);
    expect(seen).not.toContain('flicks');
  });

  it('takes its delay', () => {
    act(() => root.unmount());
    let mine: ReturnType<typeof useShowDelay> | null = null;
    root = createRoot(document.createElement('div'));
    act(() =>
      root.render(
        createElement(function Slow() {
          mine = useShowDelay(400);
          return null;
        }),
      ),
    );
    act(() => mine!.show('tracking'));
    wait(399);
    expect(mine!.shown).toBeNull();
    wait(1);
    expect(mine!.shown).toBe('tracking');
  });

  it('keeps one show across renders, and leaves no timer behind when unmounted', () => {
    const first = latest.show;
    act(() => latest.show('gridshot'));
    wait(150);
    expect(latest.show).toBe(first);
    act(() => latest.show('clusters'));
    act(() => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
    root = createRoot(document.createElement('div'));
  });
});

import { describe, expect, it } from 'vitest';
import { createTrackTicks, TRACK_REENTRY_MS, TRACK_TICK_MS } from './trackTicks';

/** Frame times for a refresh rate over [0, ms). */
const framesAt = (hz: number, ms: number): number[] => {
  const out: number[] = [];
  for (let k = 0; (k * 1000) / hz < ms; k++) out.push((k * 1000) / hz);
  return out;
};

describe('createTrackTicks', () => {
  it('landing on the target ticks at once, then every 100 ms while it stays on', () => {
    const s = createTrackTicks();
    expect(s.step(30, true)).toBe(true);
    expect(s.step(60, true)).toBe(false);
    expect(s.step(129, true)).toBe(false);
    expect(s.step(130, true)).toBe(true);
    expect(s.step(200, true)).toBe(false);
    expect(s.step(230, true)).toBe(true);
    expect(TRACK_TICK_MS).toBe(100);
  });

  it('off the target never ticks', () => {
    const s = createTrackTicks();
    for (let t = 0; t < 1000; t += 16) expect(s.step(t, false)).toBe(false);
  });

  it('a re-entry within 50 ms of the last tick waits for the next due time; after 50 ms it ticks at once', () => {
    const s = createTrackTicks();
    expect(s.step(0, true)).toBe(true);
    expect(s.step(20, false)).toBe(false);
    expect(s.step(30, true)).toBe(false); // 30 ms after the tick: wait
    expect(s.step(99, true)).toBe(false);
    expect(s.step(100, true)).toBe(true); // due at 100
    expect(s.step(110, false)).toBe(false);
    expect(s.step(160, true)).toBe(true); // 60 ms after the tick: at once
    expect(s.step(259, true)).toBe(false);
    expect(s.step(260, true)).toBe(true); // next due is 100 after the re-entry tick
    expect(TRACK_REENTRY_MS).toBe(50);
  });

  it('one frame never plays more than one tick, and a long frame gap does not queue ticks', () => {
    const s = createTrackTicks();
    expect(s.step(0, true)).toBe(true);
    expect(s.step(750, true)).toBe(true); // one tick for a 750 ms gap
    expect(s.step(760, true)).toBe(false); // none owed
    expect(s.step(849, true)).toBe(false);
    expect(s.step(850, true)).toBe(true);
  });

  it('over 1 s on target, frames at 60, 144 and 240 Hz each give exactly 10 ticks in [0, 1000)', () => {
    for (const hz of [60, 144, 240]) {
      const s = createTrackTicks();
      let n = 0;
      for (const t of framesAt(hz, 1000)) if (s.step(t, true)) n++;
      expect(n, `${hz} Hz`).toBe(10);
    }
  });
});

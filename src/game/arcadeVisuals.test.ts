import { describe, expect, it, vi } from 'vitest';
import type { Arcade } from '../sim/arcade/layer';
import { ATTACK_KINDS } from '../sim/arcade/types';
import { arcadeVisuals, visualsWatcher } from './arcadeVisuals';

const FOG = ATTACK_KINDS.indexOf('fog');
const BLACKOUT = ATTACK_KINDS.indexOf('blackout');
const fake = (ends: Record<number, number>, flags: { over?: boolean; stopped?: boolean } = {}): Arcade => {
  const activeUntil = new Float64Array(ATTACK_KINDS.length);
  for (const [k, v] of Object.entries(ends)) activeUntil[Number(k)] = v;
  return { activeUntil, over: flags.over ?? false, stopped: flags.stopped ?? false } as unknown as Arcade;
};

describe('arcadeVisuals', () => {
  it('is on only while activeUntil is above now', () => {
    const s = fake({ [FOG]: 5000, [BLACKOUT]: 3000 });
    expect(arcadeVisuals(s, 2000)).toEqual({ fog: true, blackout: true });
    expect(arcadeVisuals(s, 3000)).toEqual({ fog: true, blackout: false });
    expect(arcadeVisuals(s, 5000)).toEqual({ fog: false, blackout: false });
  });
  it('treats an expired (stale, nonzero) activeUntil as inactive', () => {
    expect(arcadeVisuals(fake({ [FOG]: 1000 }), 9000)).toEqual({ fog: false, blackout: false });
  });
  it('is off once the run is over or stopped, whatever activeUntil says', () => {
    expect(arcadeVisuals(fake({ [FOG]: 9e9, [BLACKOUT]: 9e9 }, { over: true }), 10)).toEqual({ fog: false, blackout: false });
    expect(arcadeVisuals(fake({ [FOG]: 9e9 }, { stopped: true }), 10).fog).toBe(false);
  });
  it('is off before the clock starts', () => {
    expect(arcadeVisuals(fake({ [FOG]: 9e9 }), -1).fog).toBe(false);
  });
  it('writes into the object it is given and returns it, so the per-frame watcher allocates nothing', () => {
    const out = { fog: false, blackout: true };
    expect(arcadeVisuals(fake({ [FOG]: 5000 }), 2000, out)).toBe(out);
    expect(out).toEqual({ fog: true, blackout: false });
    expect(arcadeVisuals(fake({}, { over: true }), 2000, out)).toBe(out);
    expect(out).toEqual({ fog: false, blackout: false });
  });
});

describe('visualsWatcher', () => {
  it('calls each change once, not every frame', () => {
    const on = { fog: vi.fn(), blackout: vi.fn() };
    const w = visualsWatcher(on);
    const s = fake({ [FOG]: 5000 });
    w.see(s, -1);
    expect(on.fog).not.toHaveBeenCalled();
    for (const t of [0, 100, 200, 300]) w.see(s, t);
    expect(on.fog.mock.calls).toEqual([[true]]);
    w.see(s, 5000);
    w.see(s, 5100);
    expect(on.fog.mock.calls).toEqual([[true], [false]]);
    expect(on.blackout).not.toHaveBeenCalled();
  });
  it('clear ends what is on, once, and says nothing for what is off', () => {
    const on = { fog: vi.fn(), blackout: vi.fn() };
    const w = visualsWatcher(on);
    w.see(fake({ [BLACKOUT]: 5000 }), 10);
    w.clear();
    w.clear();
    expect(on.blackout.mock.calls).toEqual([[true], [false]]);
    expect(on.fog).not.toHaveBeenCalled();
  });
});

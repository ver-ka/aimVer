import { describe, expect, it } from 'vitest';
import { FrameStats } from '../../game/frames';
import type { Arena } from '../../render/arena';
import type { InputSource } from '../../input';
import { debugReadout, debugStats } from './debug';
import type { Engine } from './engine';

function engine(): Engine {
  const arena = { desynchronized: () => true, gpuMs: (now: number) => (now >= 0 ? 1.5 : null), drawInfo: (out: { calls: number; triangles: number }) => ((out.calls = 12), (out.triangles = 3456), out) } as unknown as Arena;
  const input = { measuredHz: () => 1000 } as unknown as InputSource;
  return { arena, input, frames: new FrameStats() } as unknown as Engine;
}

describe('debugStats', () => {
  it('is false before the page\'s first run', () => {
    const out = debugReadout();
    expect(debugStats(null, out)).toBe(false);
    const e = engine();
    expect(debugStats(e, out)).toBe(false);
    e.frames.frame(0); // one frame is no interval yet
    expect(debugStats(e, out)).toBe(false);
  });

  it('after a run: the frame readout, the arena\'s draw info and the input rate', () => {
    const e = engine();
    for (let i = 0; i < 100; i++) {
      e.frames.frame(i * 8);
      e.frames.work(2);
    }
    const out = debugReadout();
    expect(debugStats(e, out)).toBe(true);
    expect(out.frames).toBe(99);
    expect(Math.abs(out.fps - 125)).toBeLessThan(0.5);
    expect(out.scriptMs).toBe(2);
    expect(out.calls).toBe(12);
    expect(out.triangles).toBe(3456);
    expect(out.inputHz).toBe(1000);
  });

  it('gpu ms comes from arena.gpuMs', () => {
    const e = engine();
    for (let i = 0; i < 100; i++) e.frames.frame(i * 8);
    const out = debugReadout();
    expect(debugStats(e, out)).toBe(true);
    expect(out.gpuMs).toBe(1.5);
    (e.arena as unknown as { gpuMs: () => null }).gpuMs = () => null;
    debugStats(e, out);
    expect(out.gpuMs).toBeNull();
  });

  it('desync comes from the arena', () => {
    const e = engine();
    for (let i = 0; i < 100; i++) e.frames.frame(i * 8);
    const out = debugReadout();
    expect(out.desync).toBe(false);
    expect(debugStats(e, out)).toBe(true);
    expect(out.desync).toBe(true);
    (e.arena as unknown as { desynchronized: () => boolean }).desynchronized = () => false;
    debugStats(e, out);
    expect(out.desync).toBe(false);
  });
});

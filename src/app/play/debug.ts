import { frameReadout, type FrameReadout } from '../../game/frames';
import type { DrawInfo } from '../../render/arena';
import type { Engine } from './engine';

/** What the debug overlay shows: the frame stats, the last render's draw info and the input rate. */
export interface DebugReadout extends FrameReadout, DrawInfo {
  inputHz: number;
  /** Mean GPU time per frame, ms; null where it is not measured. */
  gpuMs: number | null;
  /** Whether the browser granted a desynchronized context (spec D). */
  desync: boolean;
}

/** A readout of zeros, to pass to `debugStats`. */
export function debugReadout(): DebugReadout {
  return { ...frameReadout(), calls: 0, triangles: 0, inputHz: 0, gpuMs: null, desync: false };
}

/**
 * Fills `out` from the engine: the last session's frames (kept after it ends), the arena's draw info
 * and the input rate. False before the page's first run, with `out` untouched. Allocation-free.
 */
export function debugStats(e: Engine | null, out: DebugReadout): boolean {
  if (!e || !e.frames.read(out)) return false;
  e.arena.drawInfo(out);
  out.inputHz = e.input.measuredHz();
  out.gpuMs = e.arena.gpuMs(performance.now());
  out.desync = e.arena.desynchronized();
  return true;
}

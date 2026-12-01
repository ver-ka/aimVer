import type { RunConfig } from '../sim';
import type { Preset } from './types';

/** A uint32 from the playlist seed and step index; a bijection of the seed for each index. */
export function stepSeed(playlistSeed: number, index: number): number {
  let h = ((playlistSeed >>> 0) ^ Math.imul((index >>> 0) + 1, 0x9e3779b9)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export function stepConfig(p: Preset, index: number, playlistSeed: number, degPerCount: number): RunConfig {
  const step = p.steps[index];
  if (!step) throw new RangeError(`no step ${index}`);
  return {
    drill: step.drill,
    seed: stepSeed(playlistSeed, index),
    durationMs: step.durationMs,
    degPerCount,
    params: { ...step.params },
    modifiers: { ...step.modifiers },
  };
}

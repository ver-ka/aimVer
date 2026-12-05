// The finder's setup marks, outside the fit: whether a turn check is due, which sessions pool together
// (the same dpi and game), and whether any of them was played without raw input. Pure.

import type { PoolMarks } from './view';

/** What a passed turn check was done at: the active mouse's dpi, the cm/360 and the game in settings. */
export interface SetupKey {
  dpi: number;
  cm360: number;
  gameId: string | null;
}

/**
 * A turn check is due before the first session (nothing passed yet) and whenever the dpi, cm/360 or
 * game in settings differs from those of the last passed check.
 */
export function checkDue(passed: SetupKey | null, now: SetupKey): boolean {
  if (passed === null) return true;
  return passed.dpi !== now.dpi || passed.cm360 !== now.cm360 || passed.gameId !== now.gameId;
}

/** A stored passed check, or null when `v` is not one (a missing or hand-edited value). */
export function parseSetupKey(v: unknown): SetupKey | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;
  if (!num(r.dpi) || !num(r.cm360)) return null;
  if (r.gameId !== null && typeof r.gameId !== 'string') return null;
  return { dpi: r.dpi, cm360: r.cm360, gameId: r.gameId };
}

/** What sessions pool by: the mouse's dpi and the game they were played for. */
export interface PoolKey {
  dpi: number;
  gameId: string | null;
}

export function poolKeyOf(s: { dpi: number; gameId: string | null }): PoolKey {
  return { dpi: s.dpi, gameId: s.gameId };
}

/** Sessions pool together only at the same dpi and game. */
export function samePool(a: PoolKey, b: PoolKey): boolean {
  return a.dpi === b.dpi && a.gameId === b.gameId;
}

/** The pooled sessions' setup marks: whether any was played without raw input. */
export function poolMarks(pooled: readonly { raw: boolean }[]): PoolMarks {
  return { rawOff: pooled.some((s) => s.raw === false) };
}

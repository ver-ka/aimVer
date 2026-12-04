import { DEFAULT_LENGTHS, type FinderLengths } from '../../finder';
import { parseMode, type Mode } from '../play/mode';

export interface FinderMode extends Mode {
  /** The warm-up and block lengths: the spec's, or shorter in browser tests. */
  lengths: FinderLengths;
}

/**
 * The finder's test mode: the play pages' (`e2e`, `seed`, `cd` for the countdowns, `raw=0`), plus
 * shorter steps for browser tests, honoured only with `e2e=1` and never in production: `wu` the
 * warm-up's ms, `flicks` per block (at least 3), `unscored` of them (leaving at least 2 scored).
 */
export function parseFinderMode(search: string, production: boolean): FinderMode {
  const base = parseMode(search, production);
  const q = new URLSearchParams(search);
  const int = (key: string, min: number): number | null => {
    const raw = q.get(key);
    const v = Number(raw);
    return base.e2e && raw !== null && Number.isInteger(v) && v >= min ? v : null;
  };
  const warmupMs = int('wu', 1) ?? DEFAULT_LENGTHS.warmupMs;
  const flicks = int('flicks', 3) ?? DEFAULT_LENGTHS.flicks;
  const unscored = int('unscored', 0) ?? Math.min(DEFAULT_LENGTHS.unscored, flicks - 2);
  return { ...base, lengths: { warmupMs, flicks, unscored: Math.min(unscored, flicks - 2) } };
}

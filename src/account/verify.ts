import { CM360_MAX, CM360_MIN, DPI_MAX, DPI_MIN } from '../app/settings/bounds';
import { degPerCount } from '../sens';
import { DEFAULT_PARAMS, NO_MODIFIERS, RULES_VERSION, replay, resolveModifiers, resolveParams, type ClustersParams, type Modifiers, type RunConfig, type RunLog, type RunResult } from '../sim';
import type { RunSummary } from '../store';
import { isBoard } from './boards';

// Whether a submitted run can rank: its summary and config are a board's unmodified default drill
// (ineligible), its log is one a mouse could have made inside the run (badShape), and the log replays
// to exactly the submitted numbers (verifyRun).

/** The most input events per second of the run, on average over the whole run. */
export const EVENTS_PER_SEC_AVG = 8000;
/** The most input events in any one second, [t, t + 1000). */
export const EVENTS_PER_SEC_PEAK = 16000;
/** How far past the run's end the one event that ends it may be. */
export const LATE_EVENT_MS = 1000;

export type Ineligible = 'drill' | 'length' | 'params' | 'modifiers' | 'rules' | 'playlist' | 'sens';
export type BadShape = 'arrays' | 'kind' | 'times' | 'late' | 'rate' | 'peak';
export interface Numbers { score: number; hits: number; shots: number; accuracy: number; endedAtMs: number }
export type VerifyFailure = { kind: 'ineligible'; why: Ineligible } | { kind: 'shape'; why: BadShape } | { kind: 'mismatch'; submitted: Numbers; replayed: Numbers };

/** Relative slack for float rounding between the config's degPerCount and one recomputed from the summary's cm360 and dpi. */
const SENS_REL_TOL = 1e-9;

/** Every params key is the drill's own and holds exactly its default. */
function defaultParams(cfg: RunConfig): boolean {
  const p = cfg.params as unknown;
  if (typeof p !== 'object' || p === null || Array.isArray(p)) return false;
  const given = p as Record<string, unknown>;
  const def = resolveParams(cfg.drill) as unknown as Record<string, number>;
  const keys = Object.keys(DEFAULT_PARAMS[cfg.drill]);
  return Object.keys(given).every((k) => keys.includes(k)) && keys.every((k) => given[k] === def[k]);
}

function noModifiers(cfg: RunConfig): boolean {
  const m = resolveModifiers(cfg.drill, cfg.modifiers);
  return (Object.keys(NO_MODIFIERS) as (keyof Modifiers)[]).every((k) => m[k] === NO_MODIFIERS[k]);
}

const within = (v: number, min: number, max: number): boolean => v >= min && v <= max;

/**
 * Why the run cannot rank, in this order, or null:
 * - drill: the summary's drill or seed is not the config's;
 * - length: not a board's drill and length, or the summary's length is not the config's;
 * - params: params missing, holding a key the drill does not have, or a value not identical to its default;
 * - modifiers: any that resolve to something other than none;
 * - rules: not the current RULES_VERSION;
 * - playlist: a playlist step;
 * - sens: degPerCount not finite and positive, dpi or cm360 outside the settings' bounds, or
 *   degPerCount not that of the summary's cm360 and dpi.
 */
export function ineligible(summary: RunSummary, cfg: RunConfig): Ineligible | null {
  if (summary.drill !== cfg.drill || summary.seed !== cfg.seed) return 'drill';
  if (!isBoard(cfg) || summary.durationMs !== cfg.durationMs) return 'length';
  if (!defaultParams(cfg)) return 'params';
  if (!noModifiers(cfg)) return 'modifiers';
  if (summary.rules !== RULES_VERSION) return 'rules';
  if (summary.playlistId !== undefined) return 'playlist';
  const k = cfg.degPerCount;
  if (typeof k !== 'number' || !Number.isFinite(k) || k <= 0) return 'sens';
  if (!within(summary.dpi, DPI_MIN, DPI_MAX) || !within(summary.cm360, CM360_MIN, CM360_MAX)) return 'sens';
  if (Math.abs(degPerCount(summary.cm360, summary.dpi) - k) > SENS_REL_TOL * k) return 'sens';
  return null;
}

/**
 * What is wrong with the log's shape, in this order, or null:
 * - arrays: n not a whole number, or a typed array shorter than n;
 * - kind: a kind other than 0 (move) or 1 (click), or a click with dx or dy not 0;
 * - times: one not finite, negative, or before the one before it;
 * - late: one past the end + LATE_EVENT_MS, or more than one at or after the end;
 * - rate: more than EVENTS_PER_SEC_AVG per second of the run;
 * - peak: more than EVENTS_PER_SEC_PEAK in any [t, t + 1000).
 */
export function badShape(log: RunLog): BadShape | null {
  const { n, t, dx, dy, kind } = log;
  const end = log.cfg.durationMs;
  if (!Number.isInteger(n) || n < 0 || t.length < n || dx.length < n || dy.length < n || kind.length < n) return 'arrays';
  for (let i = 0; i < n; i++) {
    const k = kind[i];
    if (k !== 0 && k !== 1) return 'kind';
    if (k === 1 && (dx[i] !== 0 || dy[i] !== 0)) return 'kind';
  }
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const ti = t[i];
    if (!Number.isFinite(ti) || ti < prev) return 'times';
    prev = ti;
  }
  let atEnd = 0;
  for (let i = 0; i < n; i++) {
    if (t[i] > end + LATE_EVENT_MS) return 'late';
    if (t[i] >= end && ++atEnd > 1) return 'late';
  }
  if (n > (EVENTS_PER_SEC_AVG * end) / 1000) return 'rate';
  // Times are non-decreasing: for each start i, j runs to the first event at or past t[i] + 1000.
  for (let i = 0, j = 0; i < n; i++) {
    while (j < n && t[j] < t[i] + 1000) j++;
    if (j - i > EVENTS_PER_SEC_PEAK) return 'peak';
  }
  return null;
}

const numbersOf = (r: Pick<RunResult, 'score' | 'hits' | 'shots' | 'accuracy' | 'endedAtMs'>): Numbers => ({
  score: r.score,
  hits: r.hits,
  shots: r.shots,
  accuracy: r.accuracy,
  endedAtMs: r.endedAtMs,
});

/**
 * Ineligible, then a bad shape, then the replay: score, hits, shots and accuracy must be identical to
 * replay(log)'s, and the summary's end (endedAtMs, else durationMs) to the replay's. On success
 * `summary` is the submitted one with drill, durationMs and seed from the log's cfg, the numbers from
 * the replay, endedAtMs present exactly when the replay ended early, total (clusters only) from the
 * cfg's params, and no firstClusters.
 */
export function verifyRun(
  summary: RunSummary,
  log: RunLog,
): { ok: true; summary: RunSummary; result: RunResult } | { ok: false; failure: VerifyFailure } {
  const cfg = log.cfg;
  const why = ineligible(summary, cfg);
  if (why) return { ok: false, failure: { kind: 'ineligible', why } };
  const shape = badShape(log);
  if (shape) return { ok: false, failure: { kind: 'shape', why: shape } };

  const result = replay(log);
  const submitted = numbersOf({ ...summary, endedAtMs: summary.endedAtMs ?? summary.durationMs });
  const replayed = numbersOf(result);
  if ((Object.keys(replayed) as (keyof Numbers)[]).some((k) => submitted[k] !== replayed[k])) {
    return { ok: false, failure: { kind: 'mismatch', submitted, replayed } };
  }

  const verified: RunSummary = {
    ...summary,
    drill: cfg.drill,
    durationMs: cfg.durationMs,
    seed: cfg.seed,
    score: result.score,
    hits: result.hits,
    shots: result.shots,
    accuracy: result.accuracy,
  };
  delete verified.endedAtMs;
  delete verified.total;
  delete verified.firstClusters;
  if (result.endedAtMs < cfg.durationMs) verified.endedAtMs = result.endedAtMs;
  if (cfg.drill === 'clusters') verified.total = resolveParams('clusters', cfg.params as Partial<ClustersParams>).total;
  return { ok: true, summary: verified, result };
}

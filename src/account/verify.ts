import { CM360_MAX, CM360_MIN, DPI_MAX, DPI_MIN } from '../app/settings/bounds';
import { degPerCount } from '../sens';
import { DEFAULT_PARAMS, NO_MODIFIERS, NO_VARIANT, RULES_VERSION, TICK_MS, resolveModifiers, resolveParams, resolveVariant, type ClustersParams, type Modifiers, type RunConfig, type RunLog, type RunResult } from '../sim';
import { analyzeRun, type RunAnalysis } from '../stats';
import type { RunSummary } from '../store';
import { isBoard } from './boards';

// Whether a submitted run can rank: its summary and config are a board's unmodified default drill
// (ineligible), its log is one a mouse and a hand could have made inside the run (badShape), and the
// log replays to exactly the submitted numbers (verifyRun).

/** The most input events per second of the run, on average over the whole run. */
export const EVENTS_PER_SEC_AVG = 8000;
/** The most input events in any one second, [t, t + 1000). */
export const EVENTS_PER_SEC_PEAK = 16000;
/** How far past the run's end the one event that ends it may be. */
export const LATE_EVENT_MS = 1000;
/** The most clicks per second of the run, on average over the whole run. No hand clicks faster for long. */
export const CLICKS_PER_SEC_AVG = 20;
/** The most clicks in any one second, [t, t + 1000). */
export const CLICKS_PER_SEC_PEAK = 30;

export type Ineligible = 'drill' | 'length' | 'params' | 'modifiers' | 'rules' | 'playlist' | 'sens';
export type BadShape = 'cfg' | 'arrays' | 'kind' | 'times' | 'late' | 'rate' | 'peak' | 'clicks';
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

/** No modifier and no variant resolves to anything but off. */
function noModifiers(cfg: RunConfig): boolean {
  const m = resolveModifiers(cfg.drill, cfg.modifiers);
  const v = resolveVariant(cfg.variant);
  return (Object.keys(NO_MODIFIERS) as (keyof Modifiers)[]).every((k) => m[k] === NO_MODIFIERS[k]) && v.sizeMul === NO_VARIANT.sizeMul && v.mirror === NO_VARIANT.mirror;
}

const within = (v: number, min: number, max: number): boolean => v >= min && v <= max;

/** Every key of RunConfig, and nothing else: a key added to RunConfig fails to compile here until it is listed. */
const CFG_KEY_SET: Record<keyof RunConfig, true> = { drill: true, seed: true, durationMs: true, degPerCount: true, params: true, modifiers: true, variant: true };
const CFG_KEYS: readonly string[] = Object.keys(CFG_KEY_SET);

/** Whether more than `max` of the first `n` times fall in any [t, t + 1000); times non-decreasing. */
function crowded(t: ArrayLike<number>, n: number, max: number): boolean {
  for (let i = 0, j = 0; i < n; i++) {
    while (j < n && t[j] < t[i] + 1000) j++;
    if (j - i > max) return true;
  }
  return false;
}

/**
 * Why the run cannot rank, in this order, or null:
 * - drill: the summary's drill or seed is not the config's;
 * - length: not a board's drill and length, or the summary's length is not the config's;
 * - params: params missing, holding a key the drill does not have, or a value not identical to its default;
 * - modifiers: any modifier or variant that resolves to something other than off, or a summary
 *   labelled with a twist or a daily;
 * - rules: not the current RULES_VERSION;
 * - playlist: a playlist step;
 * - sens: degPerCount not finite and positive, dpi or cm360 outside the settings' bounds, or
 *   degPerCount not that of the summary's cm360 and dpi.
 */
export function ineligible(summary: RunSummary, cfg: RunConfig): Ineligible | null {
  if (summary.drill !== cfg.drill || summary.seed !== cfg.seed) return 'drill';
  if (!isBoard(cfg) || summary.durationMs !== cfg.durationMs) return 'length';
  if (!defaultParams(cfg)) return 'params';
  if (!noModifiers(cfg) || summary.twist !== undefined || summary.daily !== undefined) return 'modifiers';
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
 * - cfg: a cfg key that is not a RunConfig's;
 * - arrays: n not a whole number, or a typed array shorter than n;
 * - kind: a kind other than 0 (move) or 1 (click), or a click with dx or dy not 0;
 * - times: one not finite, negative, or before the one before it;
 * - late: one past the end + LATE_EVENT_MS, or more than one at or after the end;
 * - rate: more than EVENTS_PER_SEC_AVG per second of the run;
 * - peak: more than EVENTS_PER_SEC_PEAK in any [t, t + 1000);
 * - clicks: more than CLICKS_PER_SEC_AVG clicks per second of the run, or more than
 *   CLICKS_PER_SEC_PEAK in any [t, t + 1000).
 * Events after a drill's early end need the replay: verifyRun refuses them as `late`.
 */
export function badShape(log: RunLog): BadShape | null {
  const { n, t, dx, dy, kind } = log;
  const end = log.cfg.durationMs;
  if (!Object.keys(log.cfg).every((k) => CFG_KEYS.includes(k))) return 'cfg';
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
  if (crowded(t, n, EVENTS_PER_SEC_PEAK)) return 'peak';
  const clicks: number[] = [];
  for (let i = 0; i < n; i++) if (kind[i] === 1) clicks.push(t[i]);
  if (clicks.length > (CLICKS_PER_SEC_AVG * end) / 1000) return 'clicks';
  if (crowded(clicks, clicks.length, CLICKS_PER_SEC_PEAK)) return 'clicks';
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
 * Ineligible, then a bad shape, then the replay (analyzeRun, whose result is replay(log)'s; its
 * analysis is returned for the plausibility checks, so the log is simulated once). A drill that ended
 * early must have no event after the one that ended it: one at or past the end's tick + TICK_MS is
 * `late` (the session logs nothing after the ending event, which falls inside that tick). Then score,
 * hits, shots and accuracy must be identical to the replay's, and the summary's end (endedAtMs, else
 * durationMs) to the replay's. On success `summary` is the submitted one with drill, durationMs and
 * seed from the log's cfg, the numbers from the replay, endedAtMs present exactly when the replay
 * ended early, total (clusters only) from the cfg's params, and no firstClusters.
 */
export function verifyRun(
  summary: RunSummary,
  log: RunLog,
): { ok: true; summary: RunSummary; result: RunResult; analysis: RunAnalysis } | { ok: false; failure: VerifyFailure } {
  const cfg = log.cfg;
  const why = ineligible(summary, cfg);
  if (why) return { ok: false, failure: { kind: 'ineligible', why } };
  const shape = badShape(log);
  if (shape) return { ok: false, failure: { kind: 'shape', why: shape } };

  const analysis = analyzeRun(log);
  const result = analysis.result;
  const early = result.endedAtMs < cfg.durationMs;
  if (early && log.n > 0 && log.t[log.n - 1] >= result.endedAtMs + TICK_MS) return { ok: false, failure: { kind: 'shape', why: 'late' } };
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
  if (early) verified.endedAtMs = result.endedAtMs;
  if (cfg.drill === 'clusters') verified.total = resolveParams('clusters', cfg.params as Partial<ClustersParams>).total;
  return { ok: true, summary: verified, result, analysis };
}

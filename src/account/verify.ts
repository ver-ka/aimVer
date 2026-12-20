import { CM360_MAX, CM360_MIN, DPI_MAX, DPI_MIN } from '../app/settings/bounds';
import { degPerCount } from '../sens';
import {
  DEFAULT_PARAMS,
  EV_DOWN,
  EV_INCOMING,
  EV_MOVE,
  EV_STOP,
  EV_TARGET,
  EV_UP,
  isSwitchDrill,
  NO_MODIFIERS,
  NO_VARIANT,
  RULES_VERSION,
  SWITCH_RULES,
  TICK_MS,
  resolveModifiers,
  resolveParams,
  resolveVariant,
  unpackIncoming,
  type ArcadeConfig,
  type ClustersParams,
  type Modifiers,
  type RunConfig,
  type RunLog,
  type RunResult,
} from '../sim';
import { twistRules, twistsFor, DAILY_TWISTS } from '../daily/twists';
import type { DailyToday } from '../daily/def';
import { analyzeRun, type RunAnalysis } from '../stats';
import type { RunSummary } from '../store';
import type { RoundConfig } from '../rooms/settings';
import { ARCADE_SENDS_MAX, ROOM_MAX } from '../rooms/constants';
import { ARCADE_TARGETS_MAX } from '../sim/log';
import { isBoard } from './boards';
import { TICKET_EARLY_MS } from './ticket';

// Whether a submitted run can rank: its summary and config are a board's unmodified default drill
// (ineligible), its log is one a mouse and a hand could have made inside the run (badShape), and the
// log replays to exactly the submitted numbers (verifyRun). A daily run instead must be exactly its
// day's drill, length, seed and twist (verifyDailyRun), and a room run exactly its round's config and
// labels, with no inhuman-log check (verifyRoomRun; roomTiming says when it may be submitted).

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

export type Ineligible = 'drill' | 'length' | 'params' | 'modifiers' | 'rules' | 'playlist' | 'sens' | 'daily' | 'room';
export type BadShape = 'cfg' | 'arrays' | 'kind' | 'arcade' | 'times' | 'late' | 'rate' | 'peak' | 'clicks';
export interface Numbers { score: number; hits: number; shots: number; accuracy: number; endedAtMs: number; standing?: number }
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
  if (cfg.arcade !== undefined) return false;
  const m = resolveModifiers(cfg.drill, cfg.modifiers);
  const v = resolveVariant(cfg.variant);
  return (Object.keys(NO_MODIFIERS) as (keyof Modifiers)[]).every((k) => m[k] === NO_MODIFIERS[k]) && v.sizeMul === NO_VARIANT.sizeMul && v.mirror === NO_VARIANT.mirror;
}

/** The config's modifiers and variant resolve to exactly the twist's, field by field. */
function twistOnly(cfg: RunConfig, d: DailyToday): boolean {
  const rules = twistRules(d.twist);
  const m = resolveModifiers(cfg.drill, cfg.modifiers);
  const want = resolveModifiers(d.drill, rules.modifiers);
  const v = resolveVariant(cfg.variant);
  const wantV = resolveVariant(rules.variant);
  return (Object.keys(NO_MODIFIERS) as (keyof Modifiers)[]).every((k) => m[k] === want[k]) && v.sizeMul === wantV.sizeMul && v.mirror === wantV.mirror;
}

const within = (v: number, min: number, max: number): boolean => v >= min && v <= max;

/** Every key of RunConfig, and nothing else: a key added to RunConfig fails to compile here until it is listed. */
const CFG_KEY_SET: Record<keyof RunConfig, true> = { drill: true, seed: true, durationMs: true, degPerCount: true, params: true, modifiers: true, variant: true, arcade: true };
const CFG_KEYS: readonly string[] = Object.keys(CFG_KEY_SET);

/** Every key of ArcadeConfig, and nothing else, as CFG_KEY_SET is RunConfig's. */
const ARCADE_KEY_SET: Record<keyof ArcadeConfig, true> = { v: true, win: true, slot: true, roster: true };
const ARCADE_KEYS: readonly string[] = Object.keys(ARCADE_KEY_SET);

/** `a` is an arcade config: exactly its keys, v 1, win score or knockout, roster a whole 2 to ROOM_MAX, slot a whole 0 to roster − 1. */
function arcadeConfig(a: unknown): a is ArcadeConfig {
  if (typeof a !== 'object' || a === null || Array.isArray(a)) return false;
  const o = a as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length !== ARCADE_KEYS.length || !keys.every((k) => ARCADE_KEYS.includes(k))) return false;
  const { v, win, slot, roster } = o;
  if (v !== 1 || (win !== 'score' && win !== 'knockout')) return false;
  if (typeof roster !== 'number' || !Number.isInteger(roster) || roster < 2 || roster > ROOM_MAX) return false;
  return typeof slot === 'number' && Number.isInteger(slot) && slot >= 0 && slot < roster;
}

/** Whether the log breaks badShape's `arcade` rules; its kinds are all 0 to 4 and, on a plain log, no down moves. */
function badArcade(log: RunLog): boolean {
  const { n, dx, dy, kind } = log;
  const cfg = log.cfg as RunConfig & { arcade?: unknown };
  if (cfg.arcade === undefined) {
    // A plain log holds moves and clicks; a switching drill's log may hold releases too.
    const up = isSwitchDrill(cfg.drill);
    for (let i = 0; i < n; i++) if (kind[i] > EV_DOWN && !(up && kind[i] === EV_UP)) return true;
    return false;
  }
  if (isSwitchDrill(cfg.drill) || cfg.modifiers !== undefined || cfg.variant !== undefined || !arcadeConfig(cfg.arcade)) return true;
  const { win, slot, roster } = cfg.arcade;
  // The latest seq from each slot (unpackIncoming's from is 0..7); seqs start at 1.
  const lastSeq = new Int32Array(8);
  let incoming = 0;
  let targets = 0;
  for (let i = 0; i < n; i++) {
    switch (kind[i]) {
      case EV_MOVE:
        break;
      case EV_DOWN:
        if (dx[i] !== 0 || dy[i] !== 0) return true;
        break;
      case EV_TARGET:
        if (dy[i] !== 0 || dx[i] < 0 || dx[i] >= roster || dx[i] === slot || ++targets > ARCADE_TARGETS_MAX) return true;
        break;
      case EV_INCOMING: {
        const a = unpackIncoming(dx[i], dy[i]);
        if (a === null || a.from >= roster || a.from === slot || a.seq <= lastSeq[a.from]) return true;
        if (++incoming > (roster - 1) * ARCADE_SENDS_MAX) return true;
        lastSeq[a.from] = a.seq;
        break;
      }
      case EV_UP:
        return true;
      case EV_STOP:
        // The last event, so there is one at most.
        if (win !== 'knockout' || dx[i] !== 0 || dy[i] !== 0 || i !== n - 1) return true;
        break;
    }
  }
  return false;
}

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
 * - rules: not the current RULES_VERSION, or a switching drill's summary without switchRules: SWITCH_RULES
 *   (an older switching run, whose log is no longer replayed under today's rules);
 * - playlist: a playlist step;
 * - sens: degPerCount not finite and positive, dpi or cm360 outside the settings' bounds, or
 *   degPerCount not that of the summary's cm360 and dpi.
 */
export function ineligible(summary: RunSummary, cfg: RunConfig): Ineligible | null {
  return sameRun(summary, cfg) ?? boardRun(summary, cfg) ?? houseRules(summary, cfg);
}

/** drill and length: the summary's drill, seed and length are the config's. */
function sameRun(summary: RunSummary, cfg: RunConfig): Ineligible | null {
  if (summary.drill !== cfg.drill || summary.seed !== cfg.seed) return 'drill';
  if (summary.durationMs !== cfg.durationMs) return 'length';
  return null;
}

/** A board's length, default params, and no modifier, variant, twist, daily or room. */
function boardRun(summary: RunSummary, cfg: RunConfig): Ineligible | null {
  if (!isBoard(cfg)) return 'length';
  if (!defaultParams(cfg)) return 'params';
  if (!noModifiers(cfg) || summary.twist !== undefined || summary.daily !== undefined || summary.room !== undefined) return 'modifiers';
  return null;
}

/**
 * Not exactly the daily `d` (the day the server fixed from its signed ticket): the config's drill,
 * length and seed are d's, its params the drill's exact defaults, its modifiers and variant resolve to
 * exactly the twist's, and the summary is labelled with d's number and twist. `d` itself must be a
 * daily: a daily twist the drill takes. The config is the log's, so what was played is what is judged.
 */
function notTheDaily(summary: RunSummary, cfg: RunConfig, d: DailyToday): boolean {
  if (!DAILY_TWISTS.includes(d.twist) || !twistsFor(d.drill).includes(d.twist)) return true;
  if (cfg.drill !== d.drill || cfg.durationMs !== d.durationMs || cfg.seed !== d.seed || !isBoard(cfg)) return true;
  if (cfg.arcade !== undefined || !defaultParams(cfg) || !twistOnly(cfg, d)) return true;
  return summary.daily !== d.number || summary.twist !== d.twist;
}

/** rules, playlist and sens, the same for a board run and a daily's. */
function houseRules(summary: RunSummary, cfg: RunConfig): Ineligible | null {
  if (summary.rules !== RULES_VERSION) return 'rules';
  if (isSwitchDrill(cfg.drill) && summary.switchRules !== SWITCH_RULES) return 'rules';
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
 * - kind: a kind above 5 (src/sim/log.ts EV_*), a release (5) on any drill but a switching one, or on a
 *   plain log a click or release with dx or dy not 0;
 * - arcade: on a plain log, a target, incoming or stop (2 to 4). A switching drill's log has no arcade at
 *   all (cfg.arcade is refused, a release in an arcade log too). On an arcade log (cfg.arcade):
 *   - modifiers or a variant beside it (arcade has no twists), or cfg.arcade not exactly
 *     { v: 1, win: 'score' | 'knockout', slot, roster } with roster a whole 2 to ROOM_MAX and slot a
 *     whole 0 to roster − 1;
 *   - a click or a stop with dx or dy not 0, a target with dy not 0;
 *   - a target slot outside the roster or the player's own, or more than ARCADE_TARGETS_MAX targets;
 *   - an incoming that does not unpack (kind, level, seq 1..1023, sentMs a whole 0..2_000_000), from
 *     outside the roster or the player's own slot, with a seq not above the one before from that
 *     slot, or more than (roster − 1) × ARCADE_SENDS_MAX of them;
 *   - a stop in a score race, or one that is not the last event (so two stops);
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
  const plain = log.cfg.arcade === undefined;
  for (let i = 0; i < n; i++) {
    const k = kind[i];
    if (k > EV_UP || (k === EV_UP && !isSwitchDrill(log.cfg.drill))) return 'kind';
    if (plain && (k === EV_DOWN || k === EV_UP) && (dx[i] !== 0 || dy[i] !== 0)) return 'kind';
  }
  if (badArcade(log)) return 'arcade';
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

const numbersOf = (r: Pick<RunResult, 'score' | 'hits' | 'shots' | 'accuracy' | 'endedAtMs' | 'standing'>): Numbers => ({
  score: r.score,
  hits: r.hits,
  shots: r.shots,
  accuracy: r.accuracy,
  endedAtMs: r.endedAtMs,
  ...(r.standing !== undefined && { standing: r.standing }),
});

/**
 * Ineligible, then a bad shape, then the replay (analyzeRun, whose result is replay(log)'s; its
 * analysis is returned for the plausibility checks, so the log is simulated once). A drill that ended
 * early must have no event after the one that ended it: one at or past the end's tick + TICK_MS is
 * `late` (the session logs nothing after the ending event, which falls inside that tick). Then score,
 * hits, shots and accuracy must be identical to the replay's, and the summary's end (endedAtMs, else
 * durationMs) to the replay's. On success `summary` is the submitted one with drill, durationMs and
 * seed from the log's cfg, the numbers from the replay, endedAtMs present exactly when the replay
 * ended early, total (clusters only) from the cfg's params, no firstClusters, and switchRules: SWITCH_RULES for a switching drill alone.
 */
export function verifyRun(summary: RunSummary, log: RunLog): Verified {
  return checked(summary, log, ineligible(summary, log.cfg));
}

/**
 * verifyRun for a run of the daily `d`, the day the run's signed ticket names: the same steps, with
 * the eligibility of a daily's run in place of a board's. Why it cannot rank, in this order:
 * - drill, length: the summary's drill, seed or length is not the log's config's;
 * - daily: the config is not exactly d's (drill, length, seed, default params, the twist's modifiers
 *   and variant and nothing else), the summary is not labelled with d's number and twist, or d is no
 *   daily (a twist the daily never plays, or one its drill does not take);
 * - rules, playlist, sens: as for a board run.
 * The verified summary keeps daily and twist.
 *
 * `d` is trusted, never checked against anything the player sent: the caller must build it on the
 * server from the day the run's ticket signs (dailyFor(dailyDate(ticket.daily, epoch), epoch), with
 * dailySeed of that date under the server's daily key), never from the summary or the log, and never
 * from today's date (a run started before midnight is judged on its ticket's day). The caller also
 * checks the log's seed, drill and length against the ticket's (src/server/daily.ts judgeDaily).
 */
export function verifyDailyRun(summary: RunSummary, log: RunLog, d: DailyToday): Verified {
  const cfg = log.cfg;
  return checked(summary, log, sameRun(summary, cfg) ?? (notTheDaily(summary, cfg, d) ? 'daily' : null) ?? houseRules(summary, cfg));
}

/** The round a room run is judged against, built on the server from the round's row, never from the run. */
export interface RoomRoundCheck { roomId: string; round: number; config: RoundConfig; seed: number; seat: { slot: number; roster: number } | null }

const sameFields = (a: object, b: object): boolean => {
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => Object.prototype.hasOwnProperty.call(y, k) && x[k] === y[k]);
};

/**
 * Not exactly the round `r`: the config's drill, length and seed are r's; every params key is the
 * drill's and the params resolve field by field to the round's (a custom step's edited params are
 * allowed when they are exactly the round's); the modifiers and the variant resolve field by field to
 * the round's; the summary is labelled with r's room and round, and with no twist and no daily.
 */
function notTheRound(summary: RunSummary, cfg: RunConfig, r: RoomRoundCheck): boolean {
  if (cfg.drill !== r.config.drill || cfg.durationMs !== r.config.durationMs || cfg.seed !== r.seed) return true;
  const p = cfg.params as unknown;
  if (p !== undefined && (typeof p !== 'object' || p === null || Array.isArray(p))) return true;
  const keys = Object.keys(DEFAULT_PARAMS[cfg.drill]);
  if (p !== undefined && !Object.keys(p).every((k) => keys.includes(k))) return true;
  if (!sameFields(resolveParams(cfg.drill, cfg.params), resolveParams(cfg.drill, r.config.params))) return true;
  if (!sameFields(resolveModifiers(cfg.drill, cfg.modifiers), resolveModifiers(cfg.drill, r.config.modifiers))) return true;
  if (!sameFields(resolveVariant(cfg.variant), resolveVariant(r.config.variant))) return true;
  const a = r.config.arcade;
  if (a === undefined) {
    if (cfg.arcade !== undefined) return true;
  } else {
    if (cfg.arcade === undefined || r.seat === null) return true;
    const want = { v: 1, win: a.win, slot: r.seat.slot, roster: r.seat.roster };
    if (typeof cfg.arcade !== 'object' || cfg.arcade === null || !sameFields(cfg.arcade, want)) return true;
  }
  if (summary.room?.id !== r.roomId || summary.room.round !== r.round) return true;
  return summary.twist !== undefined || summary.daily !== undefined;
}

/**
 * verifyRun for a room run of the round `r`: the same steps, with the round in place of a board. Why
 * it cannot rank, in this order:
 * - drill, length: the summary's drill, seed or length is not the log's config's;
 * - room: the config is not exactly the round's (notTheRound), or the summary is not labelled with
 *   r's room and round alone;
 * - rules, playlist, sens: as for a board run.
 * No inhuman-log check: room runs never reach a board (owner, 2026-12-09). The verified summary keeps
 * room. `r` is trusted: the caller builds it from the round's row on the server.
 */
export function verifyRoomRun(summary: RunSummary, log: RunLog, r: RoomRoundCheck): Verified {
  const cfg = log.cfg;
  return checked(summary, log, sameRun(summary, cfg) ?? (notTheRound(summary, cfg, r) ? 'room' : null) ?? houseRules(summary, cfg));
}

/**
 * When a room run may be submitted: not before the round's go time plus the run's end less
 * TICKET_EARLY_MS (`too_soon`), and not after the round's deadline (`late`). All in epoch ms.
 */
export function roomTiming(goAt: number, endedAtMs: number, deadline: number, now: number): 'ok' | 'too_soon' | 'late' {
  if (now < goAt + endedAtMs - TICKET_EARLY_MS) return 'too_soon';
  if (now > deadline) return 'late';
  return 'ok';
}

type Verified = { ok: true; summary: RunSummary; result: RunResult; analysis: RunAnalysis } | { ok: false; failure: VerifyFailure };

/** The steps after eligibility, shared by verifyRun, verifyDailyRun and verifyRoomRun. */
function checked(summary: RunSummary, log: RunLog, why: Ineligible | null): Verified {
  const cfg = log.cfg;
  if (why) return { ok: false, failure: { kind: 'ineligible', why } };
  const shape = badShape(log);
  if (shape) return { ok: false, failure: { kind: 'shape', why: shape } };

  const analysis = analyzeRun(log);
  const result = analysis.result;
  const early = result.endedAtMs < cfg.durationMs;
  if (early && log.n > 0 && log.t[log.n - 1] >= result.endedAtMs + TICK_MS) return { ok: false, failure: { kind: 'shape', why: 'late' } };
  const submitted = numbersOf({ ...summary, endedAtMs: summary.endedAtMs ?? summary.durationMs });
  const replayed = numbersOf(result);
  const keys = new Set([...Object.keys(replayed), ...Object.keys(submitted)]) as Set<keyof Numbers>;
  if ([...keys].some((k) => submitted[k] !== replayed[k])) {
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
  // The rules a switching run was verified under: the server's, never the submitted claim; no other drill has one.
  delete verified.switchRules;
  if (isSwitchDrill(cfg.drill)) verified.switchRules = SWITCH_RULES;
  if (early) verified.endedAtMs = result.endedAtMs;
  if (cfg.drill === 'clusters') verified.total = resolveParams('clusters', cfg.params as Partial<ClustersParams>).total;
  return { ok: true, summary: verified, result, analysis };
}

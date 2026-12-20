import { isSwitchDrill, resolveParams, type RunLog, type SwitchFlickParams } from '../sim';
import { analyzeRun, type RunAnalysis } from '../stats';
import { PERCENTILE_MIN_TOTAL } from './boards';

// Fixed checks that hold a verified run for the owner to look at: a log that does not look like a
// person's hand, or a score far past the best of a board with enough players. They catch a careless
// bot, not a careful one.

/** A median kill time (flicks: time to the first click) under this, ms, is faster than a person. */
export const REACTION_MS = 80;
/** Flicks: a click this soon after a hit is the same press bouncing (a double tap, switch chatter), not a reaction to the next target. */
export const CHATTER_MS = 50;
/** The reaction check needs at least this many timed kills. */
export const REACTION_MIN_KILLS = 10;
/** This many kills in a row with no move before each is held. */
export const NO_INPUT_STREAK = 5;
/** The uniform check needs at least this many moves. */
export const UNIFORM_MIN_MOVES = 100;
/** A score over the board's #1 times this is held, on a board of PERCENTILE_MIN_TOTAL players or more (holdsOverTop). */
export const HOLD_OVER_TOP = 1.1;

export type Inhuman = 'reaction' | 'no_input' | 'uniform';

/**
 * - killTimes: every kill's time, ms, in order.
 * - killMs: per timed kill, how long it took. Flicks: from the target's appearance to the first
 *   click after it, hit or miss, not counting a click under CHATTER_MS after the previous hit (the
 *   opening hit on the centre target left out). Other clicking drills: the gap since the previous
 *   kill or the run's start (a first kill at time 0 left out).
 *   Tracking and the switching drills: none (a held drill has no click to react to).
 * - moveTimes, moveSizes: the log's move events, in order, and their [dx, dy] counts.
 */
export interface InputStats { killTimes: number[]; killMs: number[]; moveTimes: number[]; moveSizes: [number, number][] }

/** `analysis` must be analyzeRun(log) (verifyRun returns it), so the log is simulated once. */
export function inputStats(log: RunLog, analysis?: RunAnalysis): InputStats {
  const a = analysis ?? analyzeRun(log);
  const killTimes = a.kills.map((k) => k.t);
  let killMs: number[];
  if (a.drill === 'tracking' || isSwitchDrill(a.drill)) killMs = [];
  else if (a.drill === 'flicks') {
    // Each kill is a hit click, in order. A target appears flickMs before its kill (at the previous
    // hit, or an expiry); its first click is the first one after the previous hit's click, not before
    // the appearance (a click at an expiry's time comes after it) and not chatter of the previous hit,
    // the kill's own at the latest. Times are compared as spans back from the kill, as flickMs is
    // measured, so the kill's own click gives flickMs exactly.
    killMs = [];
    let k = 0;
    let after = 0;
    let prevHit = -Infinity;
    a.clicks.forEach((c, i) => {
      if (!c.hit) return;
      const kill = a.kills[k++];
      const flick = kill.flickMs;
      if (flick !== null) {
        let j = after;
        while (j < i && (kill.t - a.clicks[j].t > flick || a.clicks[j].t - prevHit < CHATTER_MS)) j++;
        killMs.push(flick - (kill.t - a.clicks[j].t));
      }
      after = i + 1;
      prevHit = c.t;
    });
  } else killMs = (a.kills.length > 0 && a.kills[0].t === 0 ? a.kills.slice(1) : a.kills).map((k) => k.gapMs);
  const moveTimes: number[] = [];
  const moveSizes: [number, number][] = [];
  for (let i = 0; i < log.n; i++) {
    if (log.kind[i] !== 0) continue;
    moveTimes.push(log.t[i]);
    moveSizes.push([log.dx[i], log.dy[i]]);
  }
  return { killTimes, killMs, moveTimes, moveSizes };
}

function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * The first that applies, in this order, or null (times ascending, as a log's are):
 * - reaction: REACTION_MIN_KILLS or more killMs with a median under REACTION_MS;
 * - no_input: NO_INPUT_STREAK or more kills in a row, each with no move after the kill before it
 *   (the first kill: from the start) and up to its own time;
 * - uniform: UNIFORM_MIN_MOVES or more moves after time 0, all of the same |dx| and the same |dy|.
 */
export function inhumanFrom(s: InputStats): Inhuman | null {
  if (s.killMs.length >= REACTION_MIN_KILLS && median(s.killMs) < REACTION_MS) return 'reaction';

  let streak = 0;
  let m = 0;
  let prev = -Infinity;
  for (const t of s.killTimes) {
    while (m < s.moveTimes.length && s.moveTimes[m] <= prev) m++;
    const moved = m < s.moveTimes.length && s.moveTimes[m] <= t;
    streak = moved ? 0 : streak + 1;
    if (streak >= NO_INPUT_STREAK) return 'no_input';
    prev = t;
  }

  let count = 0;
  let ax = 0;
  let ay = 0;
  for (let i = 0; i < s.moveTimes.length; i++) {
    if (!(s.moveTimes[i] > 0)) continue;
    const x = Math.abs(s.moveSizes[i][0]);
    const y = Math.abs(s.moveSizes[i][1]);
    if (count === 0) {
      ax = x;
      ay = y;
    } else if (x !== ax || y !== ay) return null;
    count++;
  }
  return count >= UNIFORM_MIN_MOVES ? 'uniform' : null;
}

/**
 * Switch flicking: more kills than a hand can hold for. Each kill takes holdMs on a target, so a run
 * of durationMs has at most floor(durationMs / holdMs). Never reached by the sim's own runs, which is
 * what makes more a log that was not played.
 */
function overHold(log: RunLog, a: RunAnalysis): boolean {
  if (a.drill !== 'switchflick') return false;
  const { holdMs } = resolveParams('switchflick', log.cfg.params as Partial<SwitchFlickParams> | undefined);
  return a.kills.length > Math.floor(log.cfg.durationMs / holdMs);
}

/** `analysis` as for inputStats. The first of overHold (switchflick only: reaction) and inhumanFrom. */
export function inhuman(log: RunLog, analysis?: RunAnalysis): Inhuman | null {
  const a = analysis ?? analyzeRun(log);
  if (overHold(log, a)) return 'reaction';
  return inhumanFrom(inputStats(log, a));
}

/** Whether `score` beats a positive board top by more than HOLD_OVER_TOP times it. */
export function beatsTopTooFar(score: number, top: number | null): boolean {
  return top !== null && top > 0 && score > top * HOLD_OVER_TOP;
}

/**
 * Whether a verified run of `score` is held as over_top on a board whose all-time #1 scores `top`
 * and which counts `total` players: beatsTopTooFar, on a board of PERCENTILE_MIN_TOTAL players or
 * more. On fewer, #1 says nothing about what a hand can do (the owner's amendment of 2026-12-06).
 */
export function holdsOverTop(score: number, board: { top: number | null; total: number }): boolean {
  return board.total >= PERCENTILE_MIN_TOTAL && beatsTopTooFar(score, board.top);
}

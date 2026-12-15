// The daily on the server: today's definition with its seed (GET /api/daily, and the daily tickets of
// tickets.ts), and the judging of a daily run (handleSubmitAs sends a run on a daily ticket here). The
// seed of a day is never handed out before that day starts by the server's clock. Nothing here holds
// the secret: the key comes in through ServerDeps.daily, so the fake may import this file.

import type { Reason, SubmitResult, Ticket } from '../account/backend';
import { holdsOverTop, inhuman } from '../account/plausibility';
import { ticketTiming } from '../account/ticket';
import { verifyDailyRun } from '../account/verify';
import { dailyDate, dailyFor, easternDate, type DailyToday } from '../daily/def';
import { dailySeed } from '../daily/seed';
import type { RunSummary } from '../store';
import { isUint32, logOf, result, runAt } from './runs';
import type { DailyDeps, Reply, ServerDeps } from './store';
import { easternMidnight, nextEasternMidnight } from '../time/eastern';
import type { Timings } from './timing';

/**
 * How long after its day ends (00:00 eastern, by the server's clock) a daily still takes runs: a run started
 * just before midnight counts, but a ticket minted at 23:59 cannot keep improving a closed day's board.
 */
export const DAILY_GRACE_MS = 900_000;

/** The daily of `date` with its seed, or null when there is none (a date before day 1, or a bad date or epoch). */
async function dailyOn(d: DailyDeps, date: string | null): Promise<DailyToday | null> {
  const def = date === null ? null : dailyFor(date, d.epoch);
  return def === null ? null : { ...def, seed: await dailySeed(d.key, def.date) };
}

/** Today's daily (the Eastern date of `now`) with its seed, or null before day 1. */
export function dailyToday(d: DailyDeps, now: number): Promise<DailyToday | null> {
  return dailyOn(d, easternDate(now));
}

/** GET /api/daily's core: 503 `unconfigured` without the daily secret, 404 `no_daily` before day 1, else today's daily. */
export async function handleDailyToday(deps: Pick<ServerDeps, 'daily' | 'now'>): Promise<Reply<DailyToday>> {
  if (deps.daily === null) return { status: 503, body: { error: 'unconfigured' } };
  const today = await dailyToday(deps.daily, deps.now());
  return today === null ? { status: 404, body: { error: 'no_daily' } } : { status: 200, body: today };
}

/**
 * judge (runs.ts) for a run on a daily ticket, with its parameters and result. The day is the one the
 * ticket signs, never today's: a run started before midnight counts for the day it was minted. The
 * run's summary goes to runs as an unverified row (no drill board, best or season sees it) and the
 * verdict to daily_runs; no log is kept. In order: a run id that already has a verdict of another day
 * (an old daily run's id, its submission since forgotten) is refused, `ticket_used`, with nothing
 * written; the log decodes; its seed, drill and length are the ticket's (ticket_mismatch); it is
 * exactly the ticket's day (verifyDailyRun on the day built from the ticket); a retry the ticket's
 * timing, the day's close (its end plus DAILY_GRACE_MS: `daily_closed`) or a ban would refuse answers
 * from the stored verdict, else unverified; an inhuman log, or a score far over the day's #1, is held; the day's best is read, the
 * run written, then its verdict; the rank is read unless held. A run id whose stored run is verified
 * (a board run's) gets no daily row: `ticket_used`. `planned` is judge's; nothing here plans a log.
 */
export async function judgeDaily(
  deps: ServerDeps,
  user: string,
  banned: boolean,
  summary: RunSummary,
  ticket: Ticket,
  logGz: Uint8Array,
  userAgent: string | undefined,
  planned: { landed: boolean; uploaded: boolean },
  timings: Timings,
): Promise<{ result: SubmitResult; detail: unknown }> {
  const unverified = async (reason: Reason, detail: unknown = null) => {
    await timings.time('write', () => deps.store.writeRun(user, { summary, verified: false, held: false, logPath: null, consistency: null }));
    return { result: result('unverified', reason, null, false), detail };
  };
  // handleSubmitAs sends only daily tickets, and refuses them while the daily secret is not set.
  if (deps.daily === null || ticket.daily === undefined) throw new Error('judgeDaily: no daily');
  const used = { result: result('unverified', 'ticket_used', null, false), detail: null };
  // Before anything is written: an old daily run's row and verdict are never touched by a new day's ticket.
  const prior = await timings.time('guard', () => deps.store.dailyVerdict(user, summary.id));
  if (prior !== null && prior.day !== ticket.daily) return used;

  const log = await timings.time('replay', () => logOf(logGz));
  if (log === null) return unverified('bad_log');
  const { cfg } = log;
  if (!isUint32(cfg.seed) || cfg.seed !== ticket.seed || cfg.drill !== ticket.drill || cfg.durationMs !== ticket.durationMs) return unverified('ticket_mismatch');

  // The day the ticket signs, its definition and seed rebuilt here from the server's own key.
  const day = ticket.daily;
  const d = await dailyOn(deps.daily, dailyDate(day, deps.daily.epoch));
  if (d === null || d.number !== day) return unverified('ineligible:daily');

  const v = await timings.time('replay', async () => verifyDailyRun(summary, log, d));
  if (!v.ok) {
    const f = v.failure;
    if (f.kind === 'mismatch') return unverified('mismatch', { submitted: f.submitted, replayed: f.replayed, userAgent: userAgent ?? null });
    return unverified(f.kind === 'ineligible' ? `ineligible:${f.why}` : `shape:${f.why}`);
  }
  const now = deps.now();
  const kind = inhuman(log, v.analysis);
  const rankOf = () => timings.time('rank', () => deps.store.dailyRankOf(user, day).catch(() => null));
  /** The answer from a verdict already stored for this run. */
  const stored = async (held: boolean) => {
    const why: Reason | null = held ? (kind !== null ? `inhuman:${kind}` : 'over_top') : null;
    return { result: result(held ? 'held' : 'verified', why, held ? null : await rankOf(), false), detail: null };
  };
  const timing = ticketTiming(ticket, v.result.endedAtMs, now);
  const closed = now > nextEasternMidnight(easternMidnight(d.date)) + DAILY_GRACE_MS;
  if (timing !== 'ok' || closed || banned) {
    // A retry after the ticket's time, the day's close (or a ban) of a run an earlier call on this ticket judged: the stored verdict stands.
    const verdict = await deps.store.dailyVerdict(user, summary.id);
    if (verdict !== null) return verdict.day === day ? stored(verdict.held) : used;
    return unverified(timing !== 'ok' ? timing : closed ? 'daily_closed' : 'banned');
  }

  // An inhuman log is held; a score far over the day's #1 only on a board of enough players.
  const score = v.summary.score;
  const reason: Reason | null = kind !== null ? `inhuman:${kind}` : holdsOverTop(score, await timings.time('write', () => deps.store.dailyTop(day))) ? 'over_top' : null;
  const held = reason !== null;
  const at = runAt(summary.at, ticket.iat, v.result.endedAtMs, now);
  // The day's best, read before the write.
  const best = await timings.time('write', () => deps.store.dailyBest(user, day));

  const run = { ...v.summary, at };
  const wrote = await timings.time('write', () => deps.store.writeRun(user, { summary: run, verified: false, held: false, logPath: null, consistency: null }));
  // The stored run is verified: a board run of this id (its submission since forgotten). It is left
  // alone, and no daily row may point at it.
  if (!wrote) return used;
  // The run id is the one the guard bound to this ticket; every number is the replay's.
  const row = { runId: summary.id, day, at, score, accuracy: run.accuracy, cm360: run.cm360, held };
  const fresh = await timings.time('write', () => deps.store.writeDaily(user, row));
  // The verdict is stored now: nothing after it may turn the run into an error.
  if (!fresh) {
    // An earlier call on this ticket stored it (a retry past the claim's lease): that verdict stands.
    const first = await deps.store.dailyVerdict(user, summary.id).catch(() => null);
    return first !== null && first.day !== day ? used : stored(first?.held ?? held);
  }
  const rank = held ? null : await rankOf();
  // A new best: counted (not held) and above the day's best read before the write; an equal score is not.
  const newBest = !held && (best === null || score > best);
  return { result: result(held ? 'held' : 'verified', reason, rank, false, newBest), detail: null };
}

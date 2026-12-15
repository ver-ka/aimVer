// POST /api/runs: a ranked run's submission. The ticket says which run the server allowed; the log is
// replayed to the summary's numbers; plausibility may hold the run for a look. Every failure after
// the ticket is accepted is answered, and stored, as an unverified run with a reason, once; a retry
// of the same ticket and run gets the first outcome back. A run id goes with one ticket only (the
// guard). A run is never downgraded: a verified row is left alone by every later write.

import type { Reason, RunRow, SubmitResult, Ticket } from '../account/backend';
import type { Board } from '../account/boards';
import { GzipError, gunzipCapped } from '../account/gzip';
import { periodStart } from '../account/periods';
import { holdsOverTop, inhuman } from '../account/plausibility';
import { parseRunSummary } from '../account/summary';
import { ticketTiming, verifyTicket } from '../account/ticket';
import { verifyRun } from '../account/verify';
import { LogFormatError, MAX_LOG_BYTES, MAX_SUBMIT_BYTES, decodeLog } from '../account/wire';
import type { RunLog } from '../sim';
import type { RunSummary } from '../store';
import type { Reply, ServerDeps } from './store';
import { judgeDaily } from './daily';
import { Timings } from './timing';

const UINT32_MAX = 2 ** 32 - 1;
/** How long a submit waits on its badge award before it answers without it (the grants may still land). */
export const BADGES_TIMEOUT_MS = 2500;
/** The most of a user agent a mismatch's detail keeps. */
export const USER_AGENT_MAX = 256;

/** A whole number 0 to 2^32 - 1: mulberry32 takes seed >>> 0, so 1.5 or 1 + 2^32 would play seed 1's game, and only the very integer counts. */
export function isUint32(v: number): boolean {
  return Number.isInteger(v) && v >= 0 && v <= UINT32_MAX;
}

/** Where a run's gzipped log is kept in the logs bucket. */
export function logPath(userId: string, runId: string): string {
  return `${userId}/${runId}.avl.gz`;
}

/** `{ summary, ticket }` with a summary that parses and a ticket the server signed, else null. */
async function submission(deps: ServerDeps, meta: unknown): Promise<{ summary: RunSummary; ticket: Ticket } | null> {
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) return null;
  const m = meta as Record<string, unknown>;
  const summary = parseRunSummary(m.summary);
  if (summary === null) return null;
  const ticket = await verifyTicket(deps.key, m.ticket);
  return ticket === null ? null : { summary, ticket };
}

/**
 * When a verified run is dated: the time the device claims, kept to `now` at the latest, and to no
 * earlier than its ticket's issue time plus its replayed play, nor than the start of the Eastern day it
 * is judged on, so that it lands in no day, week, month or season that has closed. The lower bound
 * wins over `now`: a run whose issue plus play is ahead of the server's clock (as ticket timing
 * allows, by TICKET_EARLY_MS) is dated there. A claim that is no time reads as `now`.
 */
export function runAt(claimedAt: string, iat: number, playedMs: number, now: number): string {
  const claimed = Date.parse(claimedAt);
  const lo = Math.max(iat + playedMs, Date.parse(periodStart('today', new Date(now))!));
  return new Date(Math.max(lo, Math.min(Number.isNaN(claimed) ? now : claimed, now))).toISOString();
}

/** The played time the runs table allows: 0 to the run's length. */
function playedFits(s: RunSummary): boolean {
  const played = s.endedAtMs ?? s.durationMs;
  return played >= 0 && played <= s.durationMs;
}

export const result = (status: SubmitResult['status'], reason: Reason | null, rank: { rank: number; total: number } | null, logStored: boolean, newBest = false): SubmitResult => ({
  status,
  reason,
  rank: rank?.rank ?? null,
  total: rank?.total ?? null,
  logStored,
  newBest,
});

/** The log in the gzip, or null when it is no gzip, gunzips past MAX_LOG_BYTES or is no whole log. */
export async function logOf(gz: Uint8Array): Promise<RunLog | null> {
  try {
    return decodeLog(await gunzipCapped(gz, MAX_LOG_BYTES));
  } catch (e) {
    if (e instanceof GzipError || e instanceof LogFormatError) return null;
    throw e;
  }
}

/**
 * awardBadges for the run, and once more when a rank grant passed over its run for a lock (aimed at a
 * hide in flight, which goes first on the profile; a lock held by another writer likely outlasts the
 * retry, and the daily award_ranks grants it then). An award that throws is logged, and is otherwise
 * nothing: the run's answer stands. One that takes past BADGES_TIMEOUT_MS is logged and left to finish
 * on its own (every grant is idempotent; the sweep catches up), so it never holds up the answer.
 */
async function award(deps: ServerDeps, user: string, place: { runId: string; rank: number } | null): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), BADGES_TIMEOUT_MS);
  });
  try {
    if ((await Promise.race([awarding(deps, user, place), late])) === 'timeout') console.error('badges', 'timeout');
  } finally {
    clearTimeout(timer);
  }
}

/** The award itself, never throwing (a late throw after the timeout is logged too). */
async function awarding(deps: ServerDeps, user: string, place: { runId: string; rank: number } | null): Promise<'done'> {
  try {
    if (!(await deps.store.awardBadges(user, place)) && place !== null) await deps.store.awardBadges(user, place);
  } catch (e) {
    console.error('badges', e instanceof Error ? e.message : String(e));
  }
  return 'done';
}

/**
 * Judges a claimed submission and writes its run: unverified with a reason (the summary as sent), or
 * verified, maybe held, with the replayed summary. When an earlier call on this ticket already
 * verified the run (a retry past the claim's lease overtaking a slow first call), nothing is
 * written or uploaded and the outcome is this replay's, with logStored false; a retry the ticket's
 * timing (or a ban since) would answer unverified answers from the stored verified row instead.
 * `landed` is set once this call's verified write has landed naming a log path, and `uploaded` once
 * that log's upload has run, so a caller whose judge threw in between can forget a path whose log
 * never went up (a throw from the write itself says nothing of whether it landed: nothing is cleared).
 */
async function judge(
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

  const log = await timings.time('replay', () => logOf(logGz));
  if (log === null) return unverified('bad_log');
  const { cfg } = log;
  const seedOk = isUint32(cfg.seed) && cfg.seed === ticket.seed;
  if (!seedOk || cfg.drill !== ticket.drill || cfg.durationMs !== ticket.durationMs) return unverified('ticket_mismatch');

  const v = await timings.time('replay', async () => verifyRun(summary, log));
  if (!v.ok) {
    const f = v.failure;
    if (f.kind === 'mismatch') return unverified('mismatch', { submitted: f.submitted, replayed: f.replayed, userAgent: userAgent ?? null });
    return unverified(f.kind === 'ineligible' ? `ineligible:${f.why}` : `shape:${f.why}`);
  }
  const now = deps.now();
  const board: Board = { drill: cfg.drill, durationMs: cfg.durationMs };
  const kind = inhuman(log, v.analysis);
  const timing = ticketTiming(ticket, v.result.endedAtMs, now);
  if (timing !== 'ok' || banned) {
    // A retry after the ticket's time (or a ban) of a run an earlier call on this ticket verified:
    // the stored row stands, and is the answer, as the first call's would have been.
    const stored = await deps.store.runFlags(user, summary.id);
    if (stored?.verified) {
      const why: Reason | null = stored.held ? (kind !== null ? `inhuman:${kind}` : 'over_top') : null;
      const rank = stored.held ? null : await timings.time('rank', () => deps.store.rankOf(user, board).catch(() => null));
      return { result: result(stored.held ? 'held' : 'verified', why, rank, false), detail: null };
    }
    return unverified(timing !== 'ok' ? timing : 'banned');
  }

  // An inhuman log is held on every board; a score far over #1 only on a board of enough players.
  const score = v.summary.score;
  // The reads the write depends on are timed with it (`write`).
  const reason: Reason | null = kind !== null ? `inhuman:${kind}` : holdsOverTop(score, await timings.time('write', () => deps.store.boardTop(board))) ? 'over_top' : null;
  const held = reason !== null;

  // The device's clock sets the summary's time, kept within the ticket, the replayed play and today.
  const at = runAt(summary.at, ticket.iat, v.result.endedAtMs, now);

  // The log is kept for the player's best of the board, all time or this week (read before the write).
  const [allTime, week] = await timings.time('write', () => Promise.all([deps.store.bestOf(user, board, null), deps.store.bestOf(user, board, periodStart('week', new Date(now)))]));
  const above = (best: number | null) => best === null || score > best;
  const path = above(allTime) || above(week) ? logPath(user, summary.id) : null;

  // The row first, and the log only once it is written. A verified row is left alone: the guard keeps
  // a run id to one ticket, so it is this ticket's own, written by an earlier call that has not
  // finished (or stopped before finishing). The replay is deterministic, so this call's outcome is
  // that call's: it is recorded (the first one recorded stays), without an upload, so no claim is
  // left pending for good.
  // the replay's consistency is stored for the perfect badge; the browser's numbers are never read for it
  const row: RunRow = { summary: { ...v.summary, at }, verified: true, held, logPath: path, consistency: v.analysis.consistency };
  const wrote = await timings.time('write', () => deps.store.writeRun(user, row));
  // The run is verified (or held) now: nothing after the write may turn that into an error.
  let logStored = false;
  if (wrote && path !== null) {
    planned.landed = true;
    logStored = await timings.time('log', async () => {
      const stored = await deps.store.putLog(path, logGz).catch(() => false);
      planned.uploaded = true;
      if (!stored) await deps.store.clearLog(user, summary.id).catch(() => {});
      return stored;
    });
  }
  const rank = held ? null : await timings.time('rank', () => deps.store.rankOf(user, board).catch(() => null));
  // A new best: counted (verified, not held) and above the all-time best read before the write; an equal score is not.
  const newBest = !held && above(allTime);
  // The run's badges: the account's and runs' always, the rank's only for a new best (the rank read is
  // the player's best). They never change the answer.
  await timings.time('badges', () => award(deps, user, !held && newBest && rank !== null ? { runId: summary.id, rank: rank.rank } : null));
  return { result: result(held ? 'held' : 'verified', reason, rank, logStored, newBest), detail: null };
}

/** handleSubmitAs for the player of `token`: 401 `unauthorised` without one. */
export async function handleSubmit(
  deps: ServerDeps,
  token: string | null,
  meta: unknown,
  logGz: Uint8Array,
  userAgent?: string,
): Promise<Reply<SubmitResult>> {
  const user = await submitUser(deps, token);
  if (user === null) return { status: 401, body: { error: 'unauthorised' } };
  return handleSubmitAs(deps, user, meta, logGz, userAgent);
}

/** The user of a session token, or null; checked before any of a submission's body is read (the route). */
export async function submitUser(deps: ServerDeps, token: string | null): Promise<string | null> {
  return token === null ? null : deps.store.userOf(token);
}

/**
 * As the signed-in `user` (submitUser), in order: 403 `no_handle` without a profile;
 * 413 `too_large` past MAX_SUBMIT_BYTES; 400 `bad_request` for meta that is not `{ summary, ticket }`
 * with a summary that parses (and plays 0 to its length) and a ticket the server signed; 403 `ticket`
 * for a ticket of another player or of another board than the summary's, or whose day is not the
 * summary's (a daily ticket for a board run, a regular ticket for a run labelled as a daily, or a daily
 * ticket for another day's label); 503 `unconfigured` for a daily ticket while the daily secret is not
 * set (nothing claimed). Then the guard: 429
 * `too_fast` or `daily_cap`; 409 `ticket_used` for a ticket already used for another run, or a run
 * already submitted under another ticket (nothing written); 503 `pending` while a first call holds
 * the claim (retry later); 200 with the first outcome for a retry of a finished one. Else the run is
 * judged (a daily ticket's run by judgeDaily, src/server/daily.ts) and written, the outcome recorded,
 * and 200 with the first outcome recorded. `timings` gets
 * each phase's time (guard, replay, write, log, rank, badges), for the route's Server-Timing header.
 */
export async function handleSubmitAs(
  deps: ServerDeps,
  user: string,
  meta: unknown,
  logGz: Uint8Array,
  userAgent?: string,
  timings: Timings = new Timings(),
): Promise<Reply<SubmitResult>> {
  const profile = await deps.store.profileOf(user);
  if (profile === null) return { status: 403, body: { error: 'no_handle' } };
  if (logGz.length > MAX_SUBMIT_BYTES) return { status: 413, body: { error: 'too_large' } };
  const sub = await submission(deps, meta);
  if (sub === null || !playedFits(sub.summary)) return { status: 400, body: { error: 'bad_request' } };
  const { summary, ticket } = sub;
  if (ticket.uid !== user || ticket.drill !== summary.drill || ticket.durationMs !== summary.durationMs) return { status: 403, body: { error: 'ticket' } };
  if (ticket.daily !== summary.daily) return { status: 403, body: { error: 'ticket' } };
  if (ticket.daily !== undefined && deps.daily === null) return { status: 503, body: { error: 'unconfigured' } };

  switch (await timings.time('guard', () => deps.store.guard(user, ticket.id, summary.id))) {
    case 'too_fast':
      return { status: 429, body: { error: 'too_fast' } };
    case 'daily_cap':
      return { status: 429, body: { error: 'daily_cap' } };
    case 'ticket_used':
      return { status: 409, body: { error: 'ticket_used' } };
    case 'pending':
      return { status: 503, body: { error: 'pending' } };
    case 'done': {
      const first = await timings.time('guard', () => deps.store.outcome(ticket.id));
      return first === null ? { status: 503, body: { error: 'pending' } } : { status: 200, body: first };
    }
    case 'ok':
      break;
  }

  // The claim is finished whatever happens: a judge that throws leaves the run unverified (`error`)
  // rather than pending, so a retry is answered from the record instead of failing the same way.
  // Only a throw up to the verified write lands here: judge catches everything after it.
  let judged: { result: SubmitResult; detail: unknown };
  const planned = { landed: false, uploaded: false };
  try {
    const judgeOf = ticket.daily !== undefined ? judgeDaily : judge;
    judged = await judgeOf(deps, user, profile.banned, summary, ticket, logGz, userAgent?.slice(0, USER_AGENT_MAX), planned, timings);
  } catch (e) {
    // This call's verified write landed naming a log, and its upload never ran: forget the path.
    if (planned.landed && !planned.uploaded) await deps.store.clearLog(user, summary.id).catch(() => {});
    await deps.store.writeRun(user, { summary, verified: false, held: false, logPath: null }).catch(() => false);
    judged = { result: result('unverified', 'error', null, false), detail: { error: e instanceof Error ? e.message : String(e) } };
  }
  await deps.store.finish(ticket.id, judged.result, judged.detail);
  // The first outcome recorded is the answer: a call overtaken by a retry of its ticket gives the same one.
  return { status: 200, body: (await deps.store.outcome(ticket.id)) ?? judged.result };
}

// POST /api/runs: a ranked run's submission. The ticket says which run the server allowed; the log is
// replayed to the summary's numbers; plausibility may hold the run for a look. Every failure after
// the ticket is accepted is answered, and stored, as an unverified run with a reason, once; a retry
// of the same ticket and run gets the first outcome back. A run id goes with one ticket only (the
// guard). A run is never downgraded: a verified row is left alone by every later write.

import type { Reason, RunRow, SubmitResult, Ticket } from '../account/backend';
import type { Board } from '../account/boards';
import { GzipError, gunzipCapped } from '../account/gzip';
import { periodStart } from '../account/periods';
import { beatsTopTooFar, inhuman } from '../account/plausibility';
import { parseRunSummary } from '../account/summary';
import { ticketTiming, verifyTicket } from '../account/ticket';
import { verifyRun } from '../account/verify';
import { LogFormatError, MAX_LOG_BYTES, MAX_SUBMIT_BYTES, decodeLog } from '../account/wire';
import type { RunLog } from '../sim';
import type { RunSummary } from '../store';
import type { Reply, ServerDeps } from './store';

const UINT32_MAX = 2 ** 32 - 1;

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

/** The played time the runs table allows: 0 to the run's length. */
function playedFits(s: RunSummary): boolean {
  const played = s.endedAtMs ?? s.durationMs;
  return played >= 0 && played <= s.durationMs;
}

const result = (status: SubmitResult['status'], reason: Reason | null, rank: { rank: number; total: number } | null, logStored: boolean): SubmitResult => ({
  status,
  reason,
  rank: rank?.rank ?? null,
  total: rank?.total ?? null,
  logStored,
});

/** The log in the gzip, or null when it is no gzip, gunzips past MAX_LOG_BYTES or is no whole log. */
async function logOf(gz: Uint8Array): Promise<RunLog | null> {
  try {
    return decodeLog(await gunzipCapped(gz, MAX_LOG_BYTES));
  } catch (e) {
    if (e instanceof GzipError || e instanceof LogFormatError) return null;
    throw e;
  }
}

/**
 * Judges a claimed submission and writes its run: unverified with a reason (the summary as sent), or
 * verified, maybe held, with the replayed summary; 'pending' when the run is already verified by
 * an earlier call on this ticket (a retry past the claim's lease overtaking a slow first call), which
 * then writes, uploads and records nothing.
 */
async function judge(
  deps: ServerDeps,
  user: string,
  banned: boolean,
  summary: RunSummary,
  ticket: Ticket,
  logGz: Uint8Array,
  userAgent: string | undefined,
): Promise<{ result: SubmitResult; detail: unknown } | 'pending'> {
  const unverified = async (reason: Reason, detail: unknown = null) => {
    await deps.store.writeRun(user, { summary, verified: false, held: false, logPath: null });
    return { result: result('unverified', reason, null, false), detail };
  };

  const log = await logOf(logGz);
  if (log === null) return unverified('bad_log');
  const { cfg } = log;
  // mulberry32 takes seed >>> 0, so 1.5 or 1 + 2^32 would play seed 1's game: only the very integer counts.
  const seedOk = Number.isInteger(cfg.seed) && cfg.seed >= 0 && cfg.seed <= UINT32_MAX && cfg.seed === ticket.seed;
  if (!seedOk || cfg.drill !== ticket.drill || cfg.durationMs !== ticket.durationMs) return unverified('ticket_mismatch');

  const v = verifyRun(summary, log);
  if (!v.ok) {
    const f = v.failure;
    if (f.kind === 'mismatch') return unverified('mismatch', { submitted: f.submitted, replayed: f.replayed, userAgent: userAgent ?? null });
    return unverified(f.kind === 'ineligible' ? `ineligible:${f.why}` : `shape:${f.why}`);
  }
  const now = deps.now();
  const timing = ticketTiming(ticket, v.result.endedAtMs, now);
  if (timing !== 'ok') return unverified(timing);
  if (banned) return unverified('banned');

  const board: Board = { drill: cfg.drill, durationMs: cfg.durationMs };
  const score = v.summary.score;
  const kind = inhuman(log, v.analysis);
  const reason: Reason | null = kind !== null ? `inhuman:${kind}` : beatsTopTooFar(score, await deps.store.topScore(board)) ? 'over_top' : null;
  const held = reason !== null;

  // The device's clock sets the summary's time: kept only between the ticket's issue and now.
  const atMs = Date.parse(summary.at);
  const at = atMs >= ticket.iat && atMs <= now ? summary.at : new Date(now).toISOString();

  // The log is kept for the player's best of the board, all time or this week (read before the write).
  const [allTime, week] = await Promise.all([deps.store.bestOf(user, board, null), deps.store.bestOf(user, board, periodStart('week', new Date(now)))]);
  const above = (best: number | null) => best === null || score > best;
  const path = above(allTime) || above(week) ? logPath(user, summary.id) : null;

  // The row first, and the log only once it is written. A verified row is left alone: the guard keeps
  // a run id to one ticket, so it is this ticket's own, written by an earlier call that has not
  // finished (or stopped before finishing). That call's outcome is the one to record, so this one
  // claims nothing and leaves the submission pending; it uploads nothing either.
  const row: RunRow = { summary: { ...v.summary, at }, verified: true, held, logPath: path };
  if (!(await deps.store.writeRun(user, row))) return 'pending';
  // The run is verified (or held) now: nothing after the write may turn that into an error.
  let logStored = false;
  if (path !== null) {
    logStored = await deps.store.putLog(path, logGz).catch(() => false);
    if (!logStored) await deps.store.clearLog(user, summary.id).catch(() => {});
  }
  const rank = held ? null : await deps.store.rankOf(user, board).catch(() => null);
  return { result: result(held ? 'held' : 'verified', reason, rank, logStored), detail: null };
}

/**
 * In order: 401 `unauthorised` without a user for the token, 403 `no_handle` without a profile;
 * 413 `too_large` past MAX_SUBMIT_BYTES; 400 `bad_request` for meta that is not `{ summary, ticket }`
 * with a summary that parses (and plays 0 to its length) and a ticket the server signed; 403 `ticket`
 * for a ticket of another player or of another board than the summary's. Then the guard: 429
 * `too_fast` or `daily_cap`; 409 `ticket_used` for a ticket already used for another run, or a run
 * already submitted under another ticket (nothing written); 503 `pending` while a first call holds
 * the claim (retry later); 200 with the first outcome for a retry of a finished one. Else the run is
 * judged and written, the outcome recorded, and 200 with it; 503 `pending`, nothing recorded, when an
 * earlier call on the ticket already verified the run but has not recorded its outcome.
 */
export async function handleSubmit(
  deps: ServerDeps,
  token: string | null,
  meta: unknown,
  logGz: Uint8Array,
  userAgent?: string,
): Promise<Reply<SubmitResult>> {
  const user = token === null ? null : await deps.store.userOf(token);
  if (user === null) return { status: 401, body: { error: 'unauthorised' } };
  const profile = await deps.store.profileOf(user);
  if (profile === null) return { status: 403, body: { error: 'no_handle' } };
  if (logGz.length > MAX_SUBMIT_BYTES) return { status: 413, body: { error: 'too_large' } };
  const sub = await submission(deps, meta);
  if (sub === null || !playedFits(sub.summary)) return { status: 400, body: { error: 'bad_request' } };
  const { summary, ticket } = sub;
  if (ticket.uid !== user || ticket.drill !== summary.drill || ticket.durationMs !== summary.durationMs) return { status: 403, body: { error: 'ticket' } };

  switch (await deps.store.guard(user, ticket.id, summary.id)) {
    case 'too_fast':
      return { status: 429, body: { error: 'too_fast' } };
    case 'daily_cap':
      return { status: 429, body: { error: 'daily_cap' } };
    case 'ticket_used':
      return { status: 409, body: { error: 'ticket_used' } };
    case 'pending':
      return { status: 503, body: { error: 'pending' } };
    case 'done': {
      const first = await deps.store.outcome(ticket.id);
      return first === null ? { status: 503, body: { error: 'pending' } } : { status: 200, body: first };
    }
    case 'ok':
      break;
  }

  // The claim is finished whatever happens: a judge that throws leaves the run unverified (`error`)
  // rather than pending, so a retry is answered from the record instead of failing the same way.
  // Only a throw before a verified write lands here: judge catches everything after it.
  let judged: { result: SubmitResult; detail: unknown } | 'pending';
  try {
    judged = await judge(deps, user, profile.banned, summary, ticket, logGz, userAgent);
  } catch (e) {
    await deps.store.writeRun(user, { summary, verified: false, held: false, logPath: null }).catch(() => false);
    judged = { result: result('unverified', 'error', null, false), detail: { error: e instanceof Error ? e.message : String(e) } };
  }
  if (judged === 'pending') return { status: 503, body: { error: 'pending' } };
  await deps.store.finish(ticket.id, judged.result, judged.detail);
  // The first outcome recorded is the answer: a call overtaken by a retry of its ticket gives the same one.
  return { status: 200, body: (await deps.store.outcome(ticket.id)) ?? judged.result };
}

// Sending one queued job: a ranked run's submission, unverified run summaries, a doc, or the profile's
// cards. Each answers the queue's outcome (`done`, `retry`, `wait`) and never throws on a refusal. A
// local read that fails answers `retry`, never `done`: a failed read is not taken for "none".

import type { DocKind, Doc, SubmitResult, Ticket } from '../account/backend';
import { gzip } from '../account/gzip';
import { finderCardOf, setupCardOf } from '../account/profile';
import { parseRunSummary } from '../account/summary';
import { TICKET_TTL_MS } from '../account/ticket';
import { MAX_SUBMIT_BYTES, encodeLog } from '../account/wire';
import type { RunLog } from '../sim';
import { loadPresets, loadSettings, readFinderSessions, type PlaylistResult, type RunSummary } from '../store';
import { LOGS, PLAYLISTS, RUNS, withDb, wrap } from '../store/db';
import { getMeta, markSynced, setMeta, setStatus, syncedTo } from './db';
import { isRunActive, runStatusOf, setRunStatus, syncTimingLog, type RunStatus } from './hooks';
import { docPushable, pushable, timeOf } from './merge';
import type { Preset } from '../preset';
import { PRESETS_REMOVED, QUOTA_DOC_MS, SETTINGS_CHANGED_AT, SETTINGS_DIRTY, cardKey, finderRemovedKey, isoNow, presetsPendingKey, quotaKey, withPresets, type SyncCtx } from './meta';
import { RUN_BATCH, type QueueItem, type Sent } from './queue';

/** A submit the server keeps failing goes up as an unverified summary this long after it was queued (preflight S9). */
export const SUBMIT_GIVE_UP_MS = TICKET_TTL_MS + 600_000;
/** A frame is not waited for longer than this: a hidden tab gives none. */
export const FRAME_WAIT_MS = 100;
/** A batch of runs that keeps failing is split (nothing dropped) after this many `failed` tries. */
export const SPLIT_AFTER_FAILED = 5;
/** ...but only while each half holds at least this many runs, so an outage never fans out into single-run jobs. */
export const SPLIT_MIN_HALF = 50;

/** One task. */
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * One frame (or FRAME_WAIT_MS, whichever comes first; none in a hidden document, which draws none)
 * and then one task, so encoding a log never starts in the same task as a run's last frame.
 */
export function yieldToPage(): Promise<void> {
  const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
  if (!visible || typeof requestAnimationFrame !== 'function') return nextTask();
  return new Promise<void>((resolve) => {
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      setTimeout(resolve, 0);
    };
    const timer = setTimeout(go, FRAME_WAIT_MS);
    requestAnimationFrame(go);
  });
}

/** Queues these runs as unverified summaries, RUN_BATCH to a job, in order; `mark` records each batch as the player's with its job. */
export async function queueRuns(ctx: SyncCtx, uid: string, ids: readonly string[], mark = false): Promise<void> {
  for (let i = 0; i < ids.length; i += RUN_BATCH) {
    const runIds = ids.slice(i, i + RUN_BATCH);
    await ctx.enqueue(uid, { kind: 'run', runIds }, mark ? runIds : []);
  }
}

/** Stored summaries by id (the store's rows as written), those found, in order; null when the database cannot be read. */
export function storedRuns(ids: readonly string[]): Promise<RunSummary[] | null> {
  return withDb<RunSummary[] | null>(null, async (db) => {
    const store = db.transaction(RUNS).objectStore(RUNS);
    const rows = (await Promise.all(ids.map((id) => wrap(store.get(id))))) as (RunSummary | undefined)[];
    return rows.filter((r) => r !== undefined);
  });
}

/** A run's stored log, null when it has none (pruned), undefined when the database cannot be read. */
function storedLog(id: string): Promise<RunLog | null | undefined> {
  return withDb<RunLog | null | undefined>(undefined, async (db) => {
    const rec = (await wrap(db.transaction(LOGS).objectStore(LOGS).get(id))) as RunLog | undefined;
    return rec ? { cfg: rec.cfg, n: rec.n, t: rec.t, dx: rec.dx, dy: rec.dy, kind: rec.kind } : null;
  });
}

/** A stored playlist play, null when there is none, undefined when the database cannot be read. */
function storedPlaylist(id: string): Promise<PlaylistResult | null | undefined> {
  return withDb<PlaylistResult | null | undefined>(undefined, async (db) => ((await wrap(db.transaction(PLAYLISTS).objectStore(PLAYLISTS).get(id))) as PlaylistResult | undefined) ?? null);
}

/**
 * Until when this kind waits because the account was found full (QUOTA_DOC_MS from then; docs also
 * until a prune clears it); null when it need not. Runs and docs alike: the flag expires, so a player
 * who made room (or whose budget was raised) syncs again a day later.
 */
async function fullUntil(ctx: SyncCtx, kind: 'run' | 'doc', uid: string): Promise<number | null> {
  const at = await getMeta<number | boolean>(quotaKey(kind, uid));
  const now = ctx.now();
  // A flag of an older version (true) counts from now, once.
  if (at === true) {
    await setMeta(quotaKey(kind, uid), now);
    return now + QUOTA_DOC_MS;
  }
  if (typeof at !== 'number') return null;
  // A flag stamped ahead of this clock (another clock, a clock set back) counts from now: it never
  // holds a kind longer than one window.
  if (at > now) await setMeta(quotaKey(kind, uid), now);
  const until = Math.min(at, now) + QUOTA_DOC_MS;
  return now < until ? until : null;
}

/** A full database (`capacity`): everyone's, for a while; this job is sent again later, with no flag set and nothing dropped. */
const capacityWait = (ctx: SyncCtx): Sent => ({ waitUntil: ctx.now() + QUOTA_DOC_MS });

/** A run's status from the server's outcome; an outcome from before `newBest` reads false. */
export function statusOf(r: SubmitResult): RunStatus {
  if (r.status === 'verified') return { state: 'verified', rank: r.rank, total: r.total, newBest: r.newBest === true };
  if (r.status === 'held') return { state: 'held' };
  return r.reason === 'daily_closed' ? { state: 'unverified', closed: true } : { state: 'unverified' };
}

/** Held back by a live run: the result line says `waiting` (this page only; nothing is stored). */
function waiting(runId: string): Sent {
  setRunStatus(runId, { state: 'waiting' });
  return 'wait';
}

async function recordStatus(uid: string, runId: string, s: RunStatus): Promise<void> {
  setRunStatus(runId, s);
  await setStatus(runId, uid, s);
}

/** The run goes up as an unverified summary to its own account instead (preflight S9). */
async function unranked(ctx: SyncCtx, uid: string, runId: string): Promise<Sent> {
  await queueRuns(ctx, uid, [runId]);
  await recordStatus(uid, runId, { state: 'unverified' });
  return 'done';
}

/**
 * In development, or while the play page's debug overlay is open (syncTimingLog): the time from the
 * run being queued (its end) to the request leaving, and to its answer. Nothing otherwise.
 */
function logSubmitTiming(runId: string, queuedAt: number | undefined, sentAt: number, answeredAt: number): void {
  if (!syncTimingLog() || queuedAt === undefined) return;
  console.info(`[aimver sync] run ${runId.slice(0, 8)}: sent ${sentAt - queuedAt} ms after the run ended, answered ${answeredAt - queuedAt} ms after (${answeredAt - sentAt} ms in flight)`);
}

async function sendSubmit(ctx: SyncCtx, uid: string, runId: string, ticket: Ticket, queuedAt: number | undefined): Promise<Sent> {
  const rows = await storedRuns([runId]);
  if (rows === null) return 'retry';
  const [stored] = rows;
  if (stored === undefined) return 'done';
  const log = await storedLog(runId);
  if (log === undefined) return 'retry';
  // The encoding and gzip are the heaviest work here: never started while a run is live.
  await yieldToPage();
  if (isRunActive()) return waiting(runId);
  const summary = parseRunSummary(stored);
  const bytes = summary && log ? encodeLog(log) : null;
  if (summary === null || bytes === null) return unranked(ctx, uid, runId);
  // A task between the encoding and gzip, so a run that started meanwhile is seen.
  await nextTask();
  if (isRunActive()) return waiting(runId);
  const gz = await gzip(bytes);
  if (gz.length > MAX_SUBMIT_BYTES) return unranked(ctx, uid, runId);
  // The body is ready: it goes now, even if the next run has begun (the request costs the page
  // nothing). The answer is recorded; the queue sends nothing more until the run ends (queue.pause).
  if (runStatusOf(runId)?.state === 'waiting') setRunStatus(runId, { state: 'queued' });
  const sentAt = ctx.now();
  const res = await ctx.backend.submit(summary, ticket, gz);
  logSubmitTiming(runId, queuedAt, sentAt, ctx.now());
  if (!res.ok && res.error === 'offline') setRunStatus(runId, { state: 'waiting' });
  if (res.ok) {
    await markSynced([runId], uid);
    await recordStatus(uid, runId, statusOf(res.data));
    return 'done';
  }
  // The job's age on this device's own clock (an older job lacks it: the ticket's issue time).
  const givenUp = ctx.now() - (queuedAt ?? ticket.iat) > SUBMIT_GIVE_UP_MS;
  switch (res.error) {
    case 'too_fast':
      return 'wait';
    case 'rejected':
      return unranked(ctx, uid, runId);
    case 'failed':
    case 'daily_cap':
      return givenUp ? unranked(ctx, uid, runId) : 'retry';
    default:
      // offline: later; past the ticket's 2 hours the server answers unverified.
      return 'retry';
  }
}

/**
 * One pushRuns call for the batch. `quota` holds this player's runs for QUOTA_DOC_MS (the flag, kept
 * jobs); `capacity` holds this job as long, with no flag. `invalid` (the
 * database refuses a row for good) splits the batch in halves, and a single run refused is dropped
 * from sync: it stays local, and stays recorded as the player's. Any other failure is retried; a
 * batch that keeps failing is split after SPLIT_AFTER_FAILED tries, dropping nothing.
 */
async function sendRuns(ctx: SyncCtx, uid: string, runIds: readonly string[], tries: number): Promise<Sent> {
  const full = await fullUntil(ctx, 'run', uid);
  if (full !== null) return { waitUntil: full };
  const rows = await storedRuns(runIds);
  if (rows === null) return 'retry';
  const summaries = rows.map(parseRunSummary).filter((s) => s !== null && pushable(s)) as RunSummary[];
  if (summaries.length === 0) return 'done';
  const res = await ctx.backend.pushRuns(summaries);
  if (res.ok) {
    await markSynced(summaries.map((s) => s.id), uid);
    return 'done';
  }
  if (res.error === 'quota') {
    const at = ctx.now();
    await setMeta(quotaKey('run', uid), at);
    return { waitUntil: at + QUOTA_DOC_MS };
  }
  if (res.error === 'capacity') return capacityWait(ctx);
  const ids = summaries.map((s) => s.id);
  if (res.error === 'invalid' || (res.error === 'failed' && tries >= SPLIT_AFTER_FAILED && Math.floor(ids.length / 2) >= SPLIT_MIN_HALF)) {
    // One row the database refuses would hold the rest back: each half goes on its own. Only a
    // single run refused for good (`invalid`) is dropped.
    if (ids.length === 1) return 'done';
    const half = Math.ceil(ids.length / 2);
    await queueRuns(ctx, uid, ids.slice(0, half));
    await queueRuns(ctx, uid, ids.slice(half));
    return 'done';
  }
  return 'retry';
}

/** The local copy of a doc: null when there is none (removed here), undefined when it cannot be read. */
async function localDoc(ctx: SyncCtx, kind: DocKind, id: string): Promise<Doc | null | undefined> {
  const live = (data: unknown, changedAt: string): Doc => ({ kind, id, data, changedAt, deleted: false });
  switch (kind) {
    case 'settings':
      return live(loadSettings(), (await getMeta<string>(SETTINGS_CHANGED_AT)) ?? isoNow(ctx));
    case 'preset': {
      const p = loadPresets().find((x) => x.id === id);
      return p ? live(p, p.updatedAt) : null;
    }
    case 'finder': {
      const all = await readFinderSessions();
      if (all === null) return undefined;
      const s = all.find((x) => x.id === id);
      return s ? live(s, s.at) : null;
    }
    case 'playlist': {
      const p = await storedPlaylist(id);
      return p ? live(p, p.at) : p;
    }
  }
}

/**
 * The local copy, or a tombstone when there is none (a preset only when the player removed it; one
 * the cap dropped goes up from its kept body, or not at all). While the account is full the doc waits
 * for the end of that window. `invalid` drops it from sync (it stays local); anything else is retried.
 */
async function sendDoc(ctx: SyncCtx, uid: string, kind: DocKind, id: string, removed: boolean): Promise<Sent> {
  const local = await localDoc(ctx, kind, id);
  if (local === undefined) return 'retry';
  let doc: Doc;
  let pendingBody = false;
  // A kept body (presetsPending) and a local copy may both be there: the newer edit goes.
  const kept = kind === 'preset' && !removed ? ((await getMeta<Record<string, Preset>>(presetsPendingKey(uid))) ?? {})[id] : undefined;
  if (local !== null && (kept === undefined || instant(local.changedAt) >= instant(kept.updatedAt))) doc = local;
  else if (kept !== undefined) {
    doc = { kind, id, data: kept, changedAt: kept.updatedAt, deleted: false };
    pendingBody = true;
  } else if (kind === 'preset' && !removed) return 'done';
  else doc = { kind, id, data: null, changedAt: isoNow(ctx), deleted: true };
  // Refused for good: a kept body is dropped, and a removal is no longer protected from pulls.
  const forget = async () => {
    // A kept body goes once the newer of the two has gone up (or never can).
    if (pendingBody || kept !== undefined) await dropPending(uid, id);
    if (kind === 'preset' && doc.deleted) await clearRemoval(id);
    if (kind === 'finder' && doc.deleted) await clearFinderRemoval(uid, id);
  };
  if (!docPushable(doc)) {
    await forget();
    return 'done';
  }
  // A full account still takes a tombstone (it makes room); a live doc waits for the window's end.
  if (!doc.deleted) {
    const until = await fullUntil(ctx, 'doc', uid);
    if (until !== null) return { waitUntil: until };
  }
  const res = await ctx.backend.pushDocs([doc]);
  if (res.ok) {
    if (kind === 'settings') {
      if ((await getMeta<string>(SETTINGS_CHANGED_AT)) === doc.changedAt) await setMeta(SETTINGS_DIRTY, false);
    } else if (!doc.deleted) await markSynced([id], uid);
    // Sent: a kept body is dropped, and the removal is done (until now a pull kept the account's copy from coming back).
    await forget();
    return 'done';
  }
  if (res.error === 'quota') {
    const at = ctx.now();
    await setMeta(quotaKey('doc', uid), at);
    return { waitUntil: at + QUOTA_DOC_MS };
  }
  if (res.error === 'capacity') return capacityWait(ctx);
  if (res.error === 'invalid') {
    await forget();
    return 'done';
  }
  return 'retry';
}

/** A time for comparing edits: an unreadable one is the earliest. */
function instant(x: string): number {
  const t = timeOf(x);
  return Number.isNaN(t) ? -Infinity : t;
}

/** Forgets a finder reset's id (its tombstone went up, or never can): pulls may bring the account's copy again. */
async function clearFinderRemoval(uid: string, id: string): Promise<void> {
  const left = ((await getMeta<string[]>(finderRemovedKey(uid))) ?? []).filter((x) => x !== id);
  await setMeta(finderRemovedKey(uid), left);
}

/** Forgets a removal (its tombstone went up, or never can). */
function clearRemoval(id: string): Promise<void> {
  return withPresets(async () => setMeta(PRESETS_REMOVED, ((await getMeta<string[]>(PRESETS_REMOVED)) ?? []).filter((x) => x !== id)));
}

/** Forgets a kept preset body (sent, or refused for good). */
function dropPending(uid: string, id: string): Promise<void> {
  return withPresets(async () => {
    const pending = (await getMeta<Record<string, Preset>>(presetsPendingKey(uid))) ?? {};
    delete pending[id];
    await setMeta(presetsPendingKey(uid), pending);
  });
}

/**
 * The setup card, and the finder card over this player's sessions (and those no account has yet) at
 * the settings' setup: only when they differ from the cards last sent from here (cardKey), so a page
 * load sends nothing. A settings change queues this job again (engine.ts), so the finder card follows a
 * change of mouse or game.
 */
async function sendCard(ctx: SyncCtx, uid: string): Promise<Sent> {
  const sessions = await readFinderSessions();
  if (sessions === null) return 'retry';
  const owners = await syncedTo(sessions.map((s) => s.id));
  if (owners === null) return 'retry';
  const mine = sessions.filter((s) => (owners.get(s.id) ?? uid) === uid);
  const settings = loadSettings();
  const cards = { setup: setupCardOf(settings), finder: finderCardOf(mine, settings) };
  const text = JSON.stringify(cards);
  if ((await getMeta<string>(cardKey(uid))) === text) return 'done';
  const res = await ctx.backend.updateProfile(cards);
  if (res.ok) await setMeta(cardKey(uid), text);
  return res.ok || (res.error !== 'offline' && res.error !== 'failed') ? 'done' : 'retry';
}

/** How long a job waits when the backend's session is not its player's. */
export const SESSION_WAIT_MS = 30_000;

/**
 * Sends one queued job of `item.userId`, who must be the player signed in (the engine checks, and so
 * does this, against the backend's own session: a session switched in another tab, or since the
 * account was last read, sends nothing; the job waits SESSION_WAIT_MS).
 */
export async function sendJob(ctx: SyncCtx, item: QueueItem): Promise<Sent> {
  const session = await ctx.backend.session().catch(() => null);
  if (session?.id !== item.userId) return { waitUntil: ctx.now() + SESSION_WAIT_MS };
  return sendAs(ctx, item);
}

function sendAs(ctx: SyncCtx, item: QueueItem): Promise<Sent> {
  const uid = item.userId;
  switch (item.job.kind) {
    case 'submit':
      return sendSubmit(ctx, uid, item.job.runId, item.job.ticket, item.job.queuedAt);
    case 'run':
      return sendRuns(ctx, uid, item.job.runIds, item.tries);
    case 'doc':
      return sendDoc(ctx, uid, item.job.doc, item.job.id, item.job.removed === true);
    case 'card':
      return sendCard(ctx, uid);
  }
}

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
import { setRunStatus, type RunStatus } from './hooks';
import { docPushable, pushable } from './merge';
import { QUOTA_DOC_MS, SETTINGS_CHANGED_AT, SETTINGS_DIRTY, isoNow, presetsCutKey, quotaKey, type SyncCtx } from './meta';
import { RUN_BATCH, type QueueItem, type Sent } from './queue';

/** A submit the server keeps failing goes up as an unverified summary this long after it was queued (preflight S9). */
export const SUBMIT_GIVE_UP_MS = TICKET_TTL_MS + 600_000;
/**
 * A send the server keeps answering `failed` this many times is split (a batch, in halves) or, alone,
 * dropped from sync: it stays local, and stays recorded as the player's.
 */
export const SPLIT_AFTER_TRIES = 3;

/** Queues these runs as unverified summaries, RUN_BATCH to a job, in order. */
export async function queueRuns(ctx: SyncCtx, uid: string, ids: readonly string[]): Promise<void> {
  for (let i = 0; i < ids.length; i += RUN_BATCH) await ctx.enqueue(uid, { kind: 'run', runIds: ids.slice(i, i + RUN_BATCH) });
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

/** Whether the account was found full for this kind: runs for good, docs for QUOTA_DOC_MS (or until a prune deletes some). */
export async function quotaHit(ctx: SyncCtx, kind: 'run' | 'doc', uid: string): Promise<boolean> {
  const at = await getMeta<number | boolean>(quotaKey(kind, uid));
  if (at === null || at === false) return false;
  return kind === 'run' || typeof at !== 'number' || ctx.now() - at < QUOTA_DOC_MS;
}

function statusOf(r: SubmitResult): RunStatus {
  if (r.status === 'verified') return { state: 'verified', rank: r.rank, total: r.total };
  return r.status === 'held' ? { state: 'held' } : { state: 'unverified' };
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

async function sendSubmit(ctx: SyncCtx, uid: string, runId: string, ticket: Ticket, queuedAt: number | undefined): Promise<Sent> {
  const rows = await storedRuns([runId]);
  if (rows === null) return 'retry';
  const [stored] = rows;
  if (stored === undefined) return 'done';
  const log = await storedLog(runId);
  if (log === undefined) return 'retry';
  const summary = parseRunSummary(stored);
  const bytes = summary && log ? encodeLog(log) : null;
  if (summary === null || bytes === null) return unranked(ctx, uid, runId);
  const gz = await gzip(bytes);
  if (gz.length > MAX_SUBMIT_BYTES) return unranked(ctx, uid, runId);
  const res = await ctx.backend.submit(summary, ticket, gz);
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

/** One pushRuns call for the batch; `quota` stops sending runs for this player; a batch failing again and again is split. */
async function sendRuns(ctx: SyncCtx, uid: string, runIds: readonly string[], tries: number): Promise<Sent> {
  if (await quotaHit(ctx, 'run', uid)) return 'done';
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
    await setMeta(quotaKey('run', uid), ctx.now());
    return 'done';
  }
  if (res.error === 'failed' && tries >= SPLIT_AFTER_TRIES) {
    // One row the database refuses would hold the rest back: each half goes on its own, and a single
    // run still refused is dropped from sync (it stays local).
    const ids = summaries.map((s) => s.id);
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

/** The local copy, or a tombstone when there is none; `quota` stops sending docs for a while. */
async function sendDoc(ctx: SyncCtx, uid: string, kind: DocKind, id: string, tries: number): Promise<Sent> {
  if (await quotaHit(ctx, 'doc', uid)) return 'done';
  const local = await localDoc(ctx, kind, id);
  if (local === undefined) return 'retry';
  if (local === null && kind === 'preset') {
    // Dropped here by the 50 cap after it went up, not removed by the player: no tombstone.
    const cut = (await getMeta<string[]>(presetsCutKey(uid))) ?? [];
    if (cut.includes(id)) return 'done';
  }
  const doc = local ?? { kind, id, data: null, changedAt: isoNow(ctx), deleted: true };
  if (!docPushable(doc)) return 'done';
  const res = await ctx.backend.pushDocs([doc]);
  if (res.ok) {
    if (kind === 'settings') {
      if ((await getMeta<string>(SETTINGS_CHANGED_AT)) === doc.changedAt) await setMeta(SETTINGS_DIRTY, false);
    } else if (!doc.deleted) await markSynced([id], uid);
    return 'done';
  }
  if (res.error === 'quota') {
    await setMeta(quotaKey('doc', uid), ctx.now());
    return 'done';
  }
  // A doc the database keeps refusing is dropped from sync; it stays local.
  return res.error === 'failed' && tries >= SPLIT_AFTER_TRIES ? 'done' : 'retry';
}

/** The setup card, and the finder card over this player's sessions (and those no account has yet). */
async function sendCard(ctx: SyncCtx, uid: string): Promise<Sent> {
  const sessions = await readFinderSessions();
  if (sessions === null) return 'retry';
  const owners = await syncedTo(sessions.map((s) => s.id));
  const mine = sessions.filter((s) => (owners.get(s.id) ?? uid) === uid);
  const res = await ctx.backend.updateProfile({ setup: setupCardOf(loadSettings()), finder: finderCardOf(mine) });
  return res.ok || (res.error !== 'offline' && res.error !== 'failed') ? 'done' : 'retry';
}

/** Sends one queued job of `item.userId`, who must be the player signed in (the engine checks). */
export function sendJob(ctx: SyncCtx, item: QueueItem): Promise<Sent> {
  const uid = item.userId;
  switch (item.job.kind) {
    case 'submit':
      return sendSubmit(ctx, uid, item.job.runId, item.job.ticket, item.job.queuedAt);
    case 'run':
      return sendRuns(ctx, uid, item.job.runIds, item.tries);
    case 'doc':
      return sendDoc(ctx, uid, item.job.doc, item.job.id, item.tries);
    case 'card':
      return sendCard(ctx, uid);
  }
}

// Sending one queued job: a ranked run's submission, unverified run summaries, a doc, or the profile's
// cards. Each answers the queue's outcome (`done`, `retry`, `wait`) and never throws on a refusal.

import type { DocKind, Doc, SubmitResult, Ticket } from '../account/backend';
import { gzip } from '../account/gzip';
import { finderCardOf, setupCardOf } from '../account/profile';
import { parseRunSummary } from '../account/summary';
import { TICKET_TTL_MS } from '../account/ticket';
import { MAX_SUBMIT_BYTES, encodeLog } from '../account/wire';
import { getLog, listFinderSessions, listPlaylists, loadPresets, loadSettings, type RunSummary } from '../store';
import { RUNS, withDb, wrap } from '../store/db';
import { getMeta, markSynced, setMeta, setStatus } from './db';
import { setRunStatus, type RunStatus } from './hooks';
import { SETTINGS_CHANGED_AT, isoNow, quotaKey, type SyncCtx } from './meta';
import { RUN_BATCH, type QueueItem, type Sent } from './queue';

/** A submit the server keeps failing goes up as an unverified summary this long after its ticket's TTL (preflight S9). */
export const SUBMIT_GIVE_UP_MS = TICKET_TTL_MS + 600_000;

/** Queues these runs as unverified summaries, RUN_BATCH to a job, in order. */
export async function queueRuns(ctx: SyncCtx, uid: string, ids: readonly string[]): Promise<void> {
  for (let i = 0; i < ids.length; i += RUN_BATCH) await ctx.enqueue(uid, { kind: 'run', runIds: ids.slice(i, i + RUN_BATCH) });
}

/** Stored summaries by id (the store's rows as written), those found, in order. */
function storedRuns(ids: readonly string[]): Promise<RunSummary[]> {
  return withDb<RunSummary[]>([], async (db) => {
    const store = db.transaction(RUNS).objectStore(RUNS);
    const rows = (await Promise.all(ids.map((id) => wrap(store.get(id))))) as (RunSummary | undefined)[];
    return rows.filter((r) => r !== undefined);
  });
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

async function sendSubmit(ctx: SyncCtx, uid: string, runId: string, ticket: Ticket): Promise<Sent> {
  const [stored] = await storedRuns([runId]);
  if (stored === undefined) return 'done';
  const summary = parseRunSummary(stored);
  const log = await getLog(runId);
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
  switch (res.error) {
    case 'too_fast':
      return 'wait';
    case 'rejected':
      return unranked(ctx, uid, runId);
    case 'failed':
      return ctx.now() > ticket.iat + SUBMIT_GIVE_UP_MS ? unranked(ctx, uid, runId) : 'retry';
    default:
      // offline, daily_cap: later; past the ticket's 2 hours the server answers unverified.
      return 'retry';
  }
}

/** One pushRuns call for the batch; `quota` stops sending runs for this player. */
async function sendRuns(ctx: SyncCtx, uid: string, runIds: readonly string[]): Promise<Sent> {
  if (await getMeta<boolean>(quotaKey('run', uid))) return 'done';
  const summaries = (await storedRuns(runIds)).map(parseRunSummary).filter((s) => s !== null);
  if (summaries.length === 0) return 'done';
  const res = await ctx.backend.pushRuns(summaries);
  if (res.ok) {
    await markSynced(summaries.map((s) => s.id), uid);
    return 'done';
  }
  if (res.error === 'quota') {
    await setMeta(quotaKey('run', uid), true);
    return 'done';
  }
  return 'retry';
}

/** The local copy of a doc, or null when there is none (it was removed here). */
async function localDoc(ctx: SyncCtx, kind: DocKind, id: string): Promise<Doc | null> {
  const live = (data: unknown, changedAt: string): Doc => ({ kind, id, data, changedAt, deleted: false });
  switch (kind) {
    case 'settings':
      return live(loadSettings(), (await getMeta<string>(SETTINGS_CHANGED_AT)) ?? isoNow(ctx));
    case 'preset': {
      const p = loadPresets().find((x) => x.id === id);
      return p ? live(p, p.updatedAt) : null;
    }
    case 'finder': {
      const s = (await listFinderSessions()).find((x) => x.id === id);
      return s ? live(s, s.at) : null;
    }
    case 'playlist': {
      const p = (await listPlaylists()).find((x) => x.id === id);
      return p ? live(p, p.at) : null;
    }
  }
}

/** The local copy, or a tombstone when there is none; `quota` stops sending docs for this player. */
async function sendDoc(ctx: SyncCtx, uid: string, kind: DocKind, id: string): Promise<Sent> {
  if (await getMeta<boolean>(quotaKey('doc', uid))) return 'done';
  const doc = (await localDoc(ctx, kind, id)) ?? { kind, id, data: null, changedAt: isoNow(ctx), deleted: true };
  const res = await ctx.backend.pushDocs([doc]);
  if (res.ok) {
    if (kind !== 'settings' && !doc.deleted) await markSynced([id], uid);
    return 'done';
  }
  if (res.error === 'quota') {
    await setMeta(quotaKey('doc', uid), true);
    return 'done';
  }
  return 'retry';
}

async function sendCard(ctx: SyncCtx): Promise<Sent> {
  const res = await ctx.backend.updateProfile({ setup: setupCardOf(loadSettings()), finder: finderCardOf(await listFinderSessions()) });
  return res.ok || (res.error !== 'offline' && res.error !== 'failed') ? 'done' : 'retry';
}

/** Sends one queued job of `item.userId`, who must be the player signed in (the engine checks). */
export function sendJob(ctx: SyncCtx, item: QueueItem): Promise<Sent> {
  const uid = item.userId;
  switch (item.job.kind) {
    case 'submit':
      return sendSubmit(ctx, uid, item.job.runId, item.job.ticket);
    case 'run':
      return sendRuns(ctx, uid, item.job.runIds);
    case 'doc':
      return sendDoc(ctx, uid, item.job.doc, item.job.id);
    case 'card':
      return sendCard(ctx);
  }
}

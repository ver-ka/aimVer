// The sync engine: puts this device's runs, settings, presets, playlists and finder sessions on the
// signed-in player's account and brings the account's into the local stores. It runs in the
// background only: the game and the result screen never wait on it, and it never throws to a page.
//
// It runs only while a player is signed in with a handle (account state `in`).
// - First sync on this device for this player (meta `merged:<userId>` unset): every run and doc is
//   pulled and joined by Task 16's rules (merge.ts), the local data the account lacks is queued, and
//   the flag is set. Local runs go up as unverified `run` jobs, never through `submit` (backfill).
// - Later: a pull from the stored cursors on start, on `online` and when the page becomes visible, at
//   most once a minute; the server's copies are pruned (pruneKeys) at most once a day.
// - A local change (hooks.ts) queues its jobs and drains. Every queued row is recorded as the
//   player's (markSynced) when it is queued, so it can never go to another account on this device
//   (preflight S11, Review Focus 2), even if the player signs out before it is sent.
// - Sign out stops the queue and drops the ticket pool; queued jobs stay under their player. A
//   deleted account's jobs and meta go (clearUserData); local stores are untouched.

import type { Backend, Doc, DocKind, Page, Res, RunRow, SubmitResult, Ticket } from '../account/backend';
import { gzip } from '../account/gzip';
import { finderCardOf, setupCardOf } from '../account/profile';
import { parseRunSummary } from '../account/summary';
import { TICKET_TTL_MS } from '../account/ticket';
import { MAX_SUBMIT_BYTES, encodeLog } from '../account/wire';
import { replacePresets } from '../app/custom/components/usePresets';
import { replaceSettings } from '../app/components/useSettings';
import { getAccount, onAccount, type Account } from '../app/components/useAccount';
import { loadBackend } from '../account/client';
import type { Preset } from '../preset';
import {
  deleteFinderSessions,
  getLog,
  listFinderSessions,
  listPlaylists,
  listRuns,
  loadPresets,
  loadSettings,
  putFinderSessions,
  putPlaylists,
  putSummaries,
  type FinderSession,
  type PlaylistResult,
  type RunSummary,
  type Settings,
} from '../store';
import { RUNS, withDb, wrap } from '../store/db';
import { clearUserData, getMeta, markSynced, setMeta, setStatus, syncedTo } from './db';
import { onLocal, setRunStatus, type LocalChange, type RunStatus } from './hooks';
import { FINDER_KEEP, groupDocs, mergePresets, playlistsToSend, pruneKeys, runsToSend, settingsWinner, summaryOfRow, toStore, toUpload } from './merge';
import { SyncQueue, type Job, type QueueItem, type Sent } from './queue';
import { clearTickets } from './tickets';

/** Pulls are at most this often. */
export const PULL_EVERY_MS = 60_000;
/** The server's copies are pruned at most this often per player and device. */
export const PRUNE_EVERY_MS = 86_400_000;
/** A submit the server keeps failing goes up as an unverified summary this long after its ticket's TTL (preflight S9). */
export const SUBMIT_GIVE_UP_MS = TICKET_TTL_MS + 600_000;
/** The one settings doc's id. */
export const SETTINGS_DOC_ID = 'settings';
/** Meta: when this device's settings last changed or were taken from an account (ISO); settingsWinner's local time. */
export const SETTINGS_CHANGED_AT = 'settingsChangedAt';

// Per-player meta keys end in `:<userId>`, so clearUserData removes them with the account.
const mergedKey = (u: string) => `merged:${u}`;
const runsCursorKey = (u: string) => `runsCursor:${u}`;
const docsCursorKey = (u: string) => `docsCursor:${u}`;
/** The presets as last synced, id → updatedAt: a local change sends what differs from it. */
const presetsKey = (u: string) => `presets:${u}`;
/** Pulled playlists whose runs were not stored yet (putPlaylists skipped them), tried again on each pull. */
const waitingKey = (u: string) => `playlistsWaiting:${u}`;
/** The account is full for this kind: nothing more of it is sent. */
const quotaKey = (kind: 'run' | 'doc', u: string) => `quota-${kind}:${u}`;
const prunedKey = (u: string) => `pruned:${u}`;

export interface SyncDeps {
  backend: Backend;
  now(): number;
  /** Calls cb after ms; returns the cancel. */
  later(ms: number, cb: () => void): () => void;
  rand?(): number;
}

/** A pull step that could not be done: the pull stops without storing its cursors, to be tried again. */
class PullFailed extends Error {}

function must<T>(r: Res<T, string>): T {
  if (!r.ok) throw new PullFailed(r.error);
  return r.data;
}

/** Every page from `cursor` until an empty one; the rows and the cursor to carry on from. */
async function pullAll<T>(pull: (c: string | null) => Promise<Res<Page<T>>>, cursor: string | null): Promise<{ rows: T[]; cursor: string | null }> {
  const rows: T[] = [];
  let c = cursor;
  for (;;) {
    const page = must(await pull(c));
    if (page.rows.length === 0) return { rows, cursor: page.cursor ?? c };
    rows.push(...page.rows);
    if (page.cursor === c) throw new PullFailed('the cursor did not move');
    c = page.cursor;
  }
}

/** A stored summary by id (the store's row as written), or null. */
function storedRun(id: string): Promise<RunSummary | null> {
  return withDb<RunSummary | null>(null, async (db) => ((await wrap(db.transaction(RUNS).objectStore(RUNS).get(id))) as RunSummary | undefined) ?? null);
}

function statusOf(r: SubmitResult): RunStatus {
  if (r.status === 'verified') return { state: 'verified', rank: r.rank, total: r.total };
  return r.status === 'held' ? { state: 'held' } : { state: 'unverified' };
}

const snapshotOf = (list: readonly Preset[]): Record<string, string> => Object.fromEntries(list.map((p) => [p.id, p.updatedAt]));
const sameIds = (a: readonly Preset[], b: readonly Preset[]) => a.length === b.length && a.every((p, i) => p === b[i]);

export class SyncEngine {
  private readonly queue: SyncQueue;
  private user: string | null = null;
  /** Pulls, one at a time. */
  private pulling: Promise<void> = Promise.resolve();
  private lastPull = -Infinity;

  constructor(private readonly deps: SyncDeps) {
    this.queue = new SyncQueue({ send: (item) => this.send(item), now: deps.now, later: deps.later, rand: deps.rand });
  }

  /** The player signed in with a handle, or null; `signedOut` (no session at all) also drops the ticket pool. */
  setUser(userId: string | null, signedOut = userId === null): void {
    if (signedOut) clearTickets();
    if (userId === this.user) return;
    this.queue.stop();
    this.user = userId;
    this.lastPull = -Infinity;
    if (userId !== null) void this.sync();
  }

  /** Pulls (when one is due) and sends what is queued, for the signed-in player; never rejects. */
  async sync(): Promise<void> {
    const uid = this.user;
    if (uid === null) return;
    await this.pull(uid);
    if (this.user === uid) await this.queue.drain(uid);
  }

  /** Queues what a local change needs, then drains; never rejects. Nothing while no player is signed in. */
  async local(c: LocalChange): Promise<void> {
    try {
      if (c.kind === 'account-deleted') {
        await this.queue.clear(c.userId);
        await clearUserData(c.userId);
        clearTickets();
        return;
      }
      const uid = this.user;
      if (uid === null) return;
      await this.queueChange(uid, c);
      if (this.user === uid) await this.queue.drain(uid);
    } catch {
      // Whatever was queued stays queued for the next drain.
    }
  }

  stop(): void {
    this.queue.stop();
    this.user = null;
  }

  private async queueChange(uid: string, c: Exclude<LocalChange, { kind: 'account-deleted' }>): Promise<void> {
    const q = (job: Job) => this.queue.enqueue(uid, job);
    switch (c.kind) {
      case 'run': {
        const id = c.summary.id;
        await markSynced([id], uid);
        await q(c.ticket !== null && c.ticket.uid === uid ? { kind: 'submit', runId: id, ticket: c.ticket } : { kind: 'run', runId: id });
        return;
      }
      case 'playlist':
        // Its runs first, so the account never holds a playlist pointing at runs it lacks.
        await markSynced([...c.runIds, c.id], uid);
        for (const runId of c.runIds) await q({ kind: 'run', runId });
        await q({ kind: 'doc', doc: 'playlist', id: c.id });
        return;
      case 'finder':
        await markSynced([c.id], uid);
        await q({ kind: 'doc', doc: 'finder', id: c.id });
        await q({ kind: 'card' });
        return;
      case 'finder-reset':
        // Each goes up as a tombstone (no local copy is left), so no pull brings it back.
        for (const id of c.ids) await q({ kind: 'doc', doc: 'finder', id });
        await q({ kind: 'card' });
        return;
      case 'presets':
        return this.queuePresets(uid);
      case 'settings':
        await setMeta(SETTINGS_CHANGED_AT, new Date(this.deps.now()).toISOString());
        await q({ kind: 'doc', doc: 'settings', id: SETTINGS_DOC_ID });
        await q({ kind: 'card' });
        return;
    }
  }

  /** A doc per preset added, changed or removed since the snapshot; presets of another account stay local. */
  private async queuePresets(uid: string): Promise<void> {
    const snap = (await getMeta<Record<string, string>>(presetsKey(uid))) ?? {};
    const list = loadPresets();
    const ids = new Set(list.map((p) => p.id));
    const touched = [...list.filter((p) => snap[p.id] !== p.updatedAt).map((p) => p.id), ...Object.keys(snap).filter((id) => !ids.has(id))];
    const owners = await syncedTo(touched);
    const mine = touched.filter((id) => (owners.get(id) ?? uid) === uid);
    await markSynced(mine.filter((id) => ids.has(id)), uid);
    for (const id of mine) await this.queue.enqueue(uid, { kind: 'doc', doc: 'preset', id });
    await setMeta(presetsKey(uid), snapshotOf(list));
  }

  // Pulling.

  private pull(uid: string): Promise<void> {
    const run = async () => {
      if (this.user !== uid || this.deps.now() - this.lastPull < PULL_EVERY_MS) return;
      this.lastPull = this.deps.now();
      try {
        if (await getMeta<boolean>(mergedKey(uid))) await this.laterPull(uid);
        else await this.firstSync(uid);
      } catch {
        // Offline, failed, or the player changed: the cursors were not moved; tried again on the next pull.
      }
    };
    const p = this.pulling.then(run, run);
    this.pulling = p;
    return p;
  }

  private alive(uid: string): void {
    if (this.user !== uid) throw new PullFailed('signed out');
  }

  /** Writes pulled runs the device lacks and records every pulled id as the player's; the account's run ids. */
  private async applyRuns(uid: string, rows: readonly RunRow[]): Promise<Set<string>> {
    const pulled = rows.map(summaryOfRow).filter((s) => s !== null);
    const local = new Set((await listRuns()).map((r) => r.id));
    this.alive(uid);
    if (!(await putSummaries(toStore(pulled, local)))) throw new PullFailed('runs not stored');
    await markSynced(pulled.map((s) => s.id), uid);
    return new Set(pulled.map((s) => s.id));
  }

  /** Writes pulled playlists (and those still waiting for their runs); those whose runs are missing wait for the next pull. */
  private async applyPlaylists(uid: string, pulled: readonly PlaylistResult[]): Promise<void> {
    const waiting = (await getMeta<PlaylistResult[]>(waitingKey(uid))) ?? [];
    const local = new Set((await listPlaylists()).map((p) => p.id));
    const fresh = toStore([...waiting, ...pulled], local);
    this.alive(uid);
    const skipped = await putPlaylists(fresh);
    if (skipped === null) throw new PullFailed('playlists not stored');
    const left = new Set(skipped);
    await setMeta(waitingKey(uid), fresh.filter((p) => left.has(p.id)));
    await markSynced(pulled.map((p) => p.id), uid);
  }

  /** Writes pulled finder sessions the device lacks and removes those the account marked deleted. */
  private async applyFinder(uid: string, pulled: readonly FinderSession[], deleted: readonly string[]): Promise<FinderSession[]> {
    const local = await listFinderSessions();
    this.alive(uid);
    if (!(await putFinderSessions(toStore(pulled, new Set(local.map((s) => s.id)))))) throw new PullFailed('finder not stored');
    if (!(await deleteFinderSessions(deleted))) throw new PullFailed('finder not deleted');
    await markSynced(pulled.map((s) => s.id), uid);
    return local;
  }

  /** Takes the account's settings when settingsWinner says so; the answer. */
  private async applySettings(localChangedAt: string | null, doc: Doc | null): Promise<'take' | 'upload' | 'same'> {
    const winner = settingsWinner(localChangedAt, doc);
    if (winner === 'take' && doc !== null && replaceSettings(doc.data as Settings)) await setMeta(SETTINGS_CHANGED_AT, doc.changedAt);
    return winner;
  }

  private async firstSync(uid: string): Promise<void> {
    const b = this.deps.backend;
    const runs = await pullAll((c) => b.pullRuns(c), null);
    const docs = await pullAll((c) => b.pullDocs(c), null);
    this.alive(uid);
    const g = groupDocs(docs.rows);
    const q = (job: Job) => this.queue.enqueue(uid, job);

    // Runs: the account's land here; this device's go up, unverified.
    const accountRuns = await this.applyRuns(uid, runs.rows);
    const sendable = runsToSend(await listRuns());
    const runOwners = await syncedTo(sendable.map((r) => r.id));
    const upRuns = toUpload(sendable, accountRuns, runOwners, uid);
    await markSynced(upRuns.map((r) => r.id), uid);
    for (const r of upRuns) await q({ kind: 'run', runId: r.id });

    // Settings: the account's win when it has some (the device never synced to it).
    if ((await this.applySettings(null, g.settings)) === 'upload') {
      await setMeta(SETTINGS_CHANGED_AT, new Date(this.deps.now()).toISOString());
      await q({ kind: 'doc', doc: 'settings', id: SETTINGS_DOC_ID });
    }

    // Presets: a local one the 50 cap drops from this device goes up now, before it is dropped.
    const presetOwners = await syncedTo([...loadPresets().map((p) => p.id), ...g.presets.map((d) => d.id)]);
    const before = loadPresets();
    const merged = mergePresets(before, g.presets, presetOwners, uid);
    const dropped = new Set(merged.overflow);
    const cut = merged.upload.filter((p) => dropped.has(p.id));
    if (cut.length > 0) must(await b.pushDocs(cut.map((p) => ({ kind: 'preset', id: p.id, data: p, changedAt: p.updatedAt, deleted: false }) satisfies Doc)));
    this.alive(uid);
    if (!sameIds(before, merged.next) && !replacePresets(merged.next)) throw new PullFailed('presets not stored');
    await markSynced([...merged.upload.map((p) => p.id), ...g.presets.filter((d) => !d.deleted).map((d) => d.id)], uid);
    for (const p of merged.upload) if (!dropped.has(p.id)) await q({ kind: 'doc', doc: 'preset', id: p.id });
    await setMeta(presetsKey(uid), snapshotOf(merged.next));

    // Finder sessions: the account's land here; the newest FINDER_KEEP of this device's go up.
    const localFinder = await this.applyFinder(uid, g.finder, g.finderDeleted);
    const finderOwners = await syncedTo(localFinder.map((s) => s.id));
    const upFinder = toUpload(localFinder, g.ids.finder, finderOwners, uid)
      .sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0))
      .slice(0, FINDER_KEEP);
    await markSynced(upFinder.map((s) => s.id), uid);
    for (const s of upFinder) await q({ kind: 'doc', doc: 'finder', id: s.id });

    // Playlists, after the runs: the account's whose runs are here; this device's whose runs go up too.
    await this.applyPlaylists(uid, g.playlists);
    const localPlaylists = await listPlaylists();
    const playlistOwners = await syncedTo(localPlaylists.map((p) => p.id));
    const runsThere = new Set([...accountRuns, ...upRuns.map((r) => r.id)]);
    const upPlaylists = playlistsToSend(toUpload(localPlaylists, g.ids.playlist, playlistOwners, uid), runsThere);
    await markSynced(upPlaylists.map((p) => p.id), uid);
    for (const p of upPlaylists) await q({ kind: 'doc', doc: 'playlist', id: p.id });

    await q({ kind: 'card' });
    this.alive(uid);
    await setMeta(runsCursorKey(uid), runs.cursor);
    await setMeta(docsCursorKey(uid), docs.cursor);
    await setMeta(mergedKey(uid), true);
    await this.prune(uid, async () => docs.rows);
  }

  private async laterPull(uid: string): Promise<void> {
    const b = this.deps.backend;
    const runs = await pullAll((c) => b.pullRuns(c), await getMeta<string>(runsCursorKey(uid)));
    const docs = await pullAll((c) => b.pullDocs(c), await getMeta<string>(docsCursorKey(uid)));
    this.alive(uid);
    const g = groupDocs(docs.rows);
    await this.applyRuns(uid, runs.rows);
    await this.applySettings(await getMeta<string>(SETTINGS_CHANGED_AT), g.settings);
    if (g.presets.length > 0) {
      // Only this pull's docs: what was changed here is queued already, so `upload` means nothing.
      const owners = await syncedTo(g.presets.map((d) => d.id));
      const before = loadPresets();
      const merged = mergePresets(before, g.presets, owners, uid);
      if (!sameIds(before, merged.next) && !replacePresets(merged.next)) throw new PullFailed('presets not stored');
      await markSynced(g.presets.filter((d) => !d.deleted).map((d) => d.id), uid);
      const snap = (await getMeta<Record<string, string>>(presetsKey(uid))) ?? {};
      const pulled = new Set(g.presets.map((d) => d.id));
      for (const id of pulled) delete snap[id];
      for (const p of merged.next) if (pulled.has(p.id)) snap[p.id] = p.updatedAt;
      await setMeta(presetsKey(uid), snap);
    }
    await this.applyFinder(uid, g.finder, g.finderDeleted);
    await this.applyPlaylists(uid, g.playlists);
    this.alive(uid);
    await setMeta(runsCursorKey(uid), runs.cursor);
    await setMeta(docsCursorKey(uid), docs.cursor);
    // Every doc the account holds, read again only when a prune is due.
    await this.prune(uid, async () => (await pullAll((c) => b.pullDocs(c), null)).rows);
  }

  /**
   * At most once a day: deletes the server's finder sessions past FINDER_KEEP, playlist plays past
   * PLAYLIST_KEEP and old tombstones, judged over `docs` (every doc the account holds).
   */
  private async prune(uid: string, docs: () => Promise<readonly Doc[]>): Promise<void> {
    const at = await getMeta<number>(prunedKey(uid));
    const now = this.deps.now();
    if (at !== null && now - at < PRUNE_EVERY_MS) return;
    const keys = pruneKeys(await docs(), now);
    if (keys.length > 0) must(await this.deps.backend.deleteDocs(keys));
    await setMeta(prunedKey(uid), now);
  }

  // Sending.

  /** One queued job; a job of another player than the one signed in waits for that player. */
  private async send(item: QueueItem): Promise<Sent> {
    const uid = item.userId;
    if (uid !== this.user) return 'wait';
    switch (item.job.kind) {
      case 'submit':
        return this.sendSubmit(uid, item.job.runId, item.job.ticket);
      case 'run':
        return this.sendRun(uid, item.job.runId);
      case 'doc':
        return this.sendDoc(uid, item.job.doc, item.job.id);
      case 'card':
        return this.sendCard();
    }
  }

  private async recordStatus(uid: string, runId: string, s: RunStatus): Promise<void> {
    setRunStatus(runId, s);
    await setStatus(runId, uid, s);
  }

  /** The run goes up as an unverified summary to its own account instead (preflight S9). */
  private async unranked(uid: string, runId: string): Promise<Sent> {
    await this.queue.enqueue(uid, { kind: 'run', runId });
    await this.recordStatus(uid, runId, { state: 'unverified' });
    return 'done';
  }

  private async sendSubmit(uid: string, runId: string, ticket: Ticket): Promise<Sent> {
    const stored = await storedRun(runId);
    if (stored === null) return 'done';
    const summary = parseRunSummary(stored);
    const log = await getLog(runId);
    const bytes = summary && log ? encodeLog(log) : null;
    if (summary === null || bytes === null) return this.unranked(uid, runId);
    const gz = await gzip(bytes);
    if (gz.length > MAX_SUBMIT_BYTES) return this.unranked(uid, runId);
    const res = await this.deps.backend.submit(summary, ticket, gz);
    if (res.ok) {
      await markSynced([runId], uid);
      await this.recordStatus(uid, runId, statusOf(res.data));
      return 'done';
    }
    switch (res.error) {
      case 'too_fast':
        return 'wait';
      case 'rejected':
        return this.unranked(uid, runId);
      case 'failed':
        return this.deps.now() > ticket.iat + SUBMIT_GIVE_UP_MS ? this.unranked(uid, runId) : 'retry';
      default:
        // offline, daily_cap: later; past the ticket's 2 hours the server answers unverified.
        return 'retry';
    }
  }

  private async sendRun(uid: string, runId: string): Promise<Sent> {
    if (await getMeta<boolean>(quotaKey('run', uid))) return 'done';
    const stored = await storedRun(runId);
    const summary = stored && parseRunSummary(stored);
    if (!summary) return 'done';
    const res = await this.deps.backend.pushRuns([summary]);
    if (res.ok) {
      await markSynced([runId], uid);
      return 'done';
    }
    if (res.error === 'quota') {
      await setMeta(quotaKey('run', uid), true);
      return 'done';
    }
    return 'retry';
  }

  /** The local copy of a doc, or null when there is none (it was removed here). */
  private async localDoc(kind: DocKind, id: string): Promise<Doc | null> {
    const live = (data: unknown, changedAt: string): Doc => ({ kind, id, data, changedAt, deleted: false });
    switch (kind) {
      case 'settings':
        return live(loadSettings(), (await getMeta<string>(SETTINGS_CHANGED_AT)) ?? new Date(this.deps.now()).toISOString());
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

  private async sendDoc(uid: string, kind: DocKind, id: string): Promise<Sent> {
    if (await getMeta<boolean>(quotaKey('doc', uid))) return 'done';
    const doc = (await this.localDoc(kind, id)) ?? { kind, id, data: null, changedAt: new Date(this.deps.now()).toISOString(), deleted: true };
    const res = await this.deps.backend.pushDocs([doc]);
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

  private async sendCard(): Promise<Sent> {
    const res = await this.deps.backend.updateProfile({ setup: setupCardOf(loadSettings()), finder: finderCardOf(await listFinderSessions()) });
    return res.ok || (res.error !== 'offline' && res.error !== 'failed') ? 'done' : 'retry';
  }
}

// The page's one engine, mounted by SyncMount in the root layout.

/**
 * Whom the engine syncs for: the player in state `in` (a session and a handle), else nobody.
 * `signedOut` (no session, or no backend) also drops the ticket pool; a player still loading, without
 * a handle, or whose profile could not be read keeps it.
 */
export function syncUserOf(a: Account): { userId: string | null; signedOut: boolean } {
  return { userId: a.state === 'in' ? a.user.id : null, signedOut: a.state === 'out' || a.state === 'off' };
}

let mounted: { refs: number; stop(): void } | null = null;

function launch(): { refs: number; stop(): void } {
  let alive = true;
  let engine: SyncEngine | null = null;
  const offs: (() => void)[] = [];
  const apply = (a: Account) => {
    const { userId, signedOut } = syncUserOf(a);
    engine?.setUser(userId, signedOut);
  };
  loadBackend().then(
    (backend) => {
      if (!alive || backend === null) return;
      const e = new SyncEngine({
        backend,
        now: () => Date.now(),
        later: (ms, cb) => {
          const t = setTimeout(cb, ms);
          return () => clearTimeout(t);
        },
      });
      engine = e;
      offs.push(onLocal((c) => void e.local(c)));
      offs.push(onAccount(apply));
      apply(getAccount());
      const wake = () => void e.sync();
      const visible = () => {
        if (document.visibilityState === 'visible') wake();
      };
      window.addEventListener('online', wake);
      document.addEventListener('visibilitychange', visible);
      offs.push(() => window.removeEventListener('online', wake));
      offs.push(() => document.removeEventListener('visibilitychange', visible));
    },
    () => undefined,
  );
  return {
    refs: 0,
    stop() {
      alive = false;
      for (const off of offs) off();
      engine?.stop();
    },
  };
}

/** Starts the page's sync engine once (later calls share it); the returned stop ends it when every caller has stopped. */
export function startSync(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const m = (mounted ??= launch());
  m.refs++;
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    if (--m.refs === 0 && mounted === m) {
      mounted = null;
      m.stop();
    }
  };
}

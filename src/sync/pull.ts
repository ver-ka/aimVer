// Pulling: the account's rows into the local stores (Task 16's rules, merge.ts), and the local rows the
// account lacks onto the queue. The first sync on a device joins everything; later pulls carry on from
// stored cursors; every sign-in catches up on local rows no account has yet.

import type { Doc, Page, Res, RunRow } from '../account/backend';
import { replacePresets } from '../app/custom/components/usePresets';
import { replaceSettings } from '../app/components/useSettings';
import type { Preset } from '../preset';
import {
  deleteFinderSessions,
  listFinderSessions,
  listPlaylists,
  loadPresets,
  putFinderSessions,
  putPlaylists,
  putSummaries,
  type FinderSession,
  type PlaylistResult,
  type Settings,
} from '../store';
import { allSynced, getMeta, markSynced, setMeta, syncedTo } from './db';
import { FINDER_KEEP, PLAYLIST_KEEP, groupDocs, mergePresets, playlistsToSend, pruneKeys, runsToSend, settingsWinner, summaryOfRow, toStore, toUpload } from './merge';
import {
  SETTINGS_CHANGED_AT,
  SETTINGS_DIRTY,
  SETTINGS_DOC_ID,
  docsCursorKey,
  isoNow,
  mergedKey,
  presetsCutKey,
  presetsKey,
  prunedKey,
  quotaKey,
  runsCursorKey,
  waitingKey,
  type SyncCtx,
} from './meta';
import { queueRuns, storedRuns } from './send';
import { RUNS, withDb, wrap } from '../store/db';

/**
 * The ids of every stored run: keys only, as reading 20000 whole summaries takes most of a second
 * in Chromium. Throws PullFailed when the database cannot be read.
 */
async function localRunIds(): Promise<Set<string>> {
  const keys = await withDb<IDBValidKey[] | null>(null, async (db) => await wrap(db.transaction(RUNS).objectStore(RUNS).getAllKeys()));
  if (keys === null) throw new PullFailed('runs not read');
  return new Set(keys as string[]);
}

/** The server's copies are pruned at most this often per player and device. */
export const PRUNE_EVERY_MS = 86_400_000;
/** Pulled playlists waiting for their runs: at most this many, each for at most WAITING_MS. */
export const WAITING_MAX = 100;
export const WAITING_MS = 7 * 86_400_000;

export interface PullCtx extends SyncCtx {
  /** Throws PullFailed once `uid` is no longer the player signed in, or while a run is live (setRunActive). */
  alive(uid: string): void;
}

/** A pull step that could not be done: the pull stops without storing its cursors, to be tried again. */
export class PullFailed extends Error {}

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

export const snapshotOf = (list: readonly Preset[]): Record<string, string> => Object.fromEntries(list.map((p) => [p.id, p.updatedAt]));
const sameList = (a: readonly Preset[], b: readonly Preset[]) => a.length === b.length && a.every((p, i) => p === b[i]);
const newestFirst = (x: { at: string }, y: { at: string }) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0);

/** Writes pulled runs the device lacks and records every pulled id as the player's. */
async function applyRuns(ctx: PullCtx, uid: string, rows: readonly RunRow[]): Promise<{ ids: Set<string>; wrote: boolean }> {
  const pulled = rows.map(summaryOfRow).filter((s) => s !== null);
  const fresh = toStore(pulled, await localRunIds());
  ctx.alive(uid);
  if (!(await putSummaries(fresh))) throw new PullFailed('runs not stored');
  await markSynced(pulled.map((s) => s.id), uid);
  return { ids: new Set(pulled.map((s) => s.id)), wrote: fresh.length > 0 };
}

/** Writes pulled playlists (and those still waiting for their runs); those whose runs are missing wait for the next pull. */
async function applyPlaylists(ctx: PullCtx, uid: string, pulled: readonly PlaylistResult[]): Promise<boolean> {
  const now = ctx.now();
  const stored = (await getMeta<Waiting[]>(waitingKey(uid))) ?? [];
  const waiting = stored.filter((w) => typeof w?.since === 'number' && now - w.since < WAITING_MS && w.playlist);
  const since = new Map(waiting.map((w) => [w.playlist.id, w.since]));
  const fresh = toStore([...waiting.map((w) => w.playlist), ...pulled], new Set((await listPlaylists()).map((p) => p.id)));
  ctx.alive(uid);
  const skipped = await putPlaylists(fresh);
  if (skipped === null) throw new PullFailed('playlists not stored');
  const left = new Set(skipped);
  const next = fresh.filter((p) => left.has(p.id)).map((p) => ({ playlist: p, since: since.get(p.id) ?? now }));
  // The newest waiting ones when there are too many.
  await setMeta(waitingKey(uid), next.sort((a, b) => b.since - a.since).slice(0, WAITING_MAX));
  await markSynced(pulled.map((p) => p.id), uid);
  return fresh.length > left.size;
}

/** A pulled playlist whose runs were not stored yet, and since when (ms) it waits. */
interface Waiting { playlist: PlaylistResult; since: number }

/** Writes pulled finder sessions the device lacks and removes those the account marked deleted. */
async function applyFinder(ctx: PullCtx, uid: string, pulled: readonly FinderSession[], deleted: readonly string[]): Promise<boolean> {
  const local = new Set((await listFinderSessions()).map((s) => s.id));
  const fresh = toStore(pulled, local);
  ctx.alive(uid);
  if (!(await putFinderSessions(fresh))) throw new PullFailed('finder not stored');
  if (!(await deleteFinderSessions(deleted))) throw new PullFailed('finder not deleted');
  await markSynced(pulled.map((s) => s.id), uid);
  return fresh.length > 0 || deleted.some((id) => local.has(id));
}

/** Takes the account's settings when settingsWinner says so; the answer. */
async function applySettings(localChangedAt: string | null, doc: Doc | null): Promise<'take' | 'upload' | 'same'> {
  const winner = settingsWinner(localChangedAt, doc);
  if (winner === 'take' && doc !== null && replaceSettings(doc.data as Settings)) {
    await setMeta(SETTINGS_CHANGED_AT, doc.changedAt);
    await setMeta(SETTINGS_DIRTY, false);
  }
  return winner;
}

/**
 * Applies a preset merge: local presets the cap drops that may still go up (this player's, or no
 * account's) are pushed first, then recorded as cut so a queued doc of one is not taken for a
 * removal, then the list is replaced. Throws PullFailed when the push or the write fails.
 */
async function replaceMerged(ctx: PullCtx, uid: string, before: readonly Preset[], merged: ReturnType<typeof mergePresets>, owners: ReadonlyMap<string, string>): Promise<void> {
  const dropped = new Set(merged.overflow);
  const cut = before.filter((p) => dropped.has(p.id) && (owners.get(p.id) ?? uid) === uid);
  if (cut.length > 0) {
    must(await ctx.backend.pushDocs(cut.map((p) => ({ kind: 'preset', id: p.id, data: p, changedAt: p.updatedAt, deleted: false }) satisfies Doc)));
    await markSynced(cut.map((p) => p.id), uid);
    const was = (await getMeta<string[]>(presetsCutKey(uid))) ?? [];
    await setMeta(presetsCutKey(uid), [...new Set([...was, ...cut.map((p) => p.id)])]);
  }
  ctx.alive(uid);
  if (!sameList(before, merged.next) && !replacePresets(merged.next)) throw new PullFailed('presets not stored');
}

/**
 * Queues a doc per preset added, changed or removed since the snapshot (presets of another account
 * stay local), then moves the snapshot on: the player's own edits, made signed in or not.
 */
export async function queuePresetChanges(ctx: SyncCtx, uid: string): Promise<void> {
  const snap = (await getMeta<Record<string, string>>(presetsKey(uid))) ?? {};
  const list = loadPresets();
  const ids = new Set(list.map((p) => p.id));
  const touched = [...list.filter((p) => snap[p.id] !== p.updatedAt).map((p) => p.id), ...Object.keys(snap).filter((id) => !ids.has(id))];
  const owners = await syncedTo(touched);
  const mine = touched.filter((id) => (owners.get(id) ?? uid) === uid);
  await markSynced(mine.filter((id) => ids.has(id)), uid);
  for (const id of mine) await ctx.enqueue(uid, { kind: 'doc', doc: 'preset', id });
  await setMeta(presetsKey(uid), snapshotOf(list));
}

/**
 * At most once a day: deletes the server's finder sessions past FINDER_KEEP, playlist plays past
 * PLAYLIST_KEEP and old tombstones, judged over `docs` (every doc the account holds).
 */
async function prune(ctx: PullCtx, uid: string, docs: () => Promise<readonly Doc[]>): Promise<void> {
  const at = await getMeta<number>(prunedKey(uid));
  const now = ctx.now();
  if (at !== null && now - at < PRUNE_EVERY_MS) return;
  const keys = pruneKeys(await docs(), now);
  if (keys.length > 0) {
    must(await ctx.backend.deleteDocs(keys));
    // Room was made: docs may go up again.
    await setMeta(quotaKey('doc', uid), null);
  }
  await setMeta(prunedKey(uid), now);
}

/** What the account holds of each kind, when known (the first sync's full pull). */
export interface AccountIds {
  runs: ReadonlySet<string>;
  finder: ReadonlySet<string>;
  playlist: ReadonlySet<string>;
}

/**
 * Queues the local rows no account has yet (none recorded in `synced`), through toUpload's rule:
 * runs as unverified summaries, the newest FINDER_KEEP finder sessions and the newest PLAYLIST_KEEP
 * playlist plays whose runs are on the account or going up (older ones are recorded as the
 * player's without going up, as the server would prune them, so they never trickle up later). On a
 * later sign-in also the settings when they changed since they last went up, and the preset changes
 * since the snapshot. So a run played while signed out goes up the next time a player signs in.
 */
export async function catchUp(ctx: PullCtx, uid: string, account: AccountIds | null): Promise<void> {
  const owners = await allSynced();
  const none = new Set<string>();
  const unowned = <T extends { id: string }>(xs: readonly T[], there: ReadonlySet<string> = none) => toUpload(xs.filter((x) => !owners.has(x.id)), there, owners, uid);
  ctx.alive(uid);

  // Only the runs no account has are read whole.
  const candidates = [...(await localRunIds())].filter((id) => !owners.has(id) && !account?.runs.has(id));
  const rows = await storedRuns(candidates);
  if (rows === null) throw new PullFailed('runs not read');
  const upRuns = unowned(runsToSend(rows), account?.runs).map((r) => r.id);
  await markSynced(upRuns, uid);
  await queueRuns(ctx, uid, upRuns);

  const sessions = unowned(await listFinderSessions(), account?.finder).sort(newestFirst);
  const upFinder = sessions.slice(0, FINDER_KEEP);
  await markSynced(sessions.map((s) => s.id), uid);
  for (const s of upFinder) await ctx.enqueue(uid, { kind: 'doc', doc: 'finder', id: s.id });

  const runsThere = new Set([...(account?.runs ?? []), ...upRuns]);
  for (const [id, owner] of owners) if (owner === uid) runsThere.add(id);
  const plays = playlistsToSend(unowned(await listPlaylists(), account?.playlist), runsThere).sort(newestFirst);
  await markSynced(plays.map((p) => p.id), uid);
  for (const p of plays.slice(0, PLAYLIST_KEEP)) await ctx.enqueue(uid, { kind: 'doc', doc: 'playlist', id: p.id });

  if (account === null) {
    ctx.alive(uid);
    if (await getMeta<boolean>(SETTINGS_DIRTY)) await ctx.enqueue(uid, { kind: 'doc', doc: 'settings', id: SETTINGS_DOC_ID });
    await queuePresetChanges(ctx, uid);
  }
  if (upFinder.length > 0 || account === null) await ctx.enqueue(uid, { kind: 'card' });
}

/** The first sync on this device for this player; whether it wrote pulled rows here. */
export async function firstSync(ctx: PullCtx, uid: string): Promise<boolean> {
  const b = ctx.backend;
  const runs = await pullAll((c) => b.pullRuns(c), null);
  const docs = await pullAll((c) => b.pullDocs(c), null);
  ctx.alive(uid);
  const g = groupDocs(docs.rows);
  const q = (job: Parameters<SyncCtx['enqueue']>[1]) => ctx.enqueue(uid, job);

  const pulledRuns = await applyRuns(ctx, uid, runs.rows);

  // Settings: the account's win when it has some (the device never synced to it).
  if ((await applySettings(null, g.settings)) === 'upload') {
    await setMeta(SETTINGS_CHANGED_AT, isoNow(ctx));
    await q({ kind: 'doc', doc: 'settings', id: SETTINGS_DOC_ID });
  }

  // Presets: a local one the 50 cap drops from this device goes up now, before it is dropped.
  const presetOwners = await syncedTo([...loadPresets().map((p) => p.id), ...g.presets.map((d) => d.id)]);
  const before = loadPresets();
  const merged = mergePresets(before, g.presets, presetOwners, uid);
  const dropped = new Set(merged.overflow);
  await replaceMerged(ctx, uid, before, merged, presetOwners);
  await markSynced([...merged.upload.map((p) => p.id), ...g.presets.filter((d) => !d.deleted).map((d) => d.id)], uid);
  for (const p of merged.upload) if (!dropped.has(p.id)) await q({ kind: 'doc', doc: 'preset', id: p.id });
  await setMeta(presetsKey(uid), snapshotOf(merged.next));

  const wroteFinder = await applyFinder(ctx, uid, g.finder, g.finderDeleted);
  // After the runs, so a playlist's runs are stored before it.
  const wrotePlaylists = await applyPlaylists(ctx, uid, g.playlists);

  // This device's runs, finder sessions and playlists the account lacks.
  await catchUp(ctx, uid, { runs: pulledRuns.ids, finder: g.ids.finder, playlist: g.ids.playlist });
  await q({ kind: 'card' });

  ctx.alive(uid);
  await setMeta(runsCursorKey(uid), runs.cursor);
  await setMeta(docsCursorKey(uid), docs.cursor);
  await setMeta(mergedKey(uid), true);
  // A prune that fails is tried again on a later pull; what was pulled stands.
  await prune(ctx, uid, async () => docs.rows).catch(() => undefined);
  return pulledRuns.wrote || wroteFinder || wrotePlaylists;
}

/** A pull from the stored cursors; whether it wrote pulled rows here. */
export async function laterPull(ctx: PullCtx, uid: string): Promise<boolean> {
  const b = ctx.backend;
  const runs = await pullAll((c) => b.pullRuns(c), await getMeta<string>(runsCursorKey(uid)));
  const docs = await pullAll((c) => b.pullDocs(c), await getMeta<string>(docsCursorKey(uid)));
  ctx.alive(uid);
  const g = groupDocs(docs.rows);
  const pulledRuns = await applyRuns(ctx, uid, runs.rows);
  await applySettings(await getMeta<string>(SETTINGS_CHANGED_AT), g.settings);
  if (g.presets.length > 0) {
    // Only this pull's docs: what was changed here is queued already, so `upload` means nothing.
    const owners = await syncedTo([...loadPresets().map((p) => p.id), ...g.presets.map((d) => d.id)]);
    const before = loadPresets();
    const merged = mergePresets(before, g.presets, owners, uid);
    await replaceMerged(ctx, uid, before, merged, owners);
    await markSynced(g.presets.filter((d) => !d.deleted).map((d) => d.id), uid);
    const snap = (await getMeta<Record<string, string>>(presetsKey(uid))) ?? {};
    const pulled = new Set(g.presets.map((d) => d.id));
    for (const id of pulled) delete snap[id];
    for (const p of merged.next) if (pulled.has(p.id)) snap[p.id] = p.updatedAt;
    await setMeta(presetsKey(uid), snap);
  }
  const wroteFinder = await applyFinder(ctx, uid, g.finder, g.finderDeleted);
  const wrotePlaylists = await applyPlaylists(ctx, uid, g.playlists);
  ctx.alive(uid);
  await setMeta(runsCursorKey(uid), runs.cursor);
  await setMeta(docsCursorKey(uid), docs.cursor);
  // Every doc the account holds, read again only when a prune is due.
  await prune(ctx, uid, async () => (await pullAll((c) => b.pullDocs(c), null)).rows).catch(() => undefined);
  return pulledRuns.wrote || wroteFinder || wrotePlaylists;
}

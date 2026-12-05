// Pulling: the account's rows into the local stores (Task 16's rules, merge.ts), and the local rows the
// account lacks onto the queue. The first sync on a device joins everything; later pulls carry on from
// stored cursors; every sign-in catches up on local rows no account has yet.

import { overlapCursor, type Doc, type Page, type Res, type RunRow } from '../account/backend';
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
  withPresets,
  PRESETS_LOCAL,
  PRESETS_REMOVED,
  SETTINGS_CHANGED_AT,
  SETTINGS_DIRTY,
  SETTINGS_DOC_ID,
  docsCursorKey,
  isoNow,
  mergedKey,
  presetsKey,
  presetsPendingKey,
  prunedKey,
  quotaKey,
  runsCursorKey,
  waitingKey,
  gaveUpKey,
  finderRemovedKey,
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

/**
 * The account's preset docs, less those the player removed here through the presets UI and whose
 * tombstones have not gone up yet: a pull never brings back a preset the player just removed.
 */
async function presetDocs(docs: readonly Doc[]): Promise<Doc[]> {
  const removing = new Set((await getMeta<string[]>(PRESETS_REMOVED)) ?? []);
  return docs.filter((d) => !removing.has(d.id));
}

/** Each id's recorded account; throws PullFailed when that cannot be read (never taken for "none"). */
export async function ownersOf(ids: readonly string[]): Promise<Map<string, string>> {
  const owners = await syncedTo(ids);
  if (owners === null) throw new PullFailed('synced not read');
  return owners;
}

/** Every page from `cursor` until an empty one; the rows and the cursor to carry on from. Stops between pages once `uid` is not alive. */
async function pullAll<T>(ctx: PullCtx, uid: string, pull: (c: string | null) => Promise<Res<Page<T>>>, cursor: string | null): Promise<{ rows: T[]; cursor: string | null }> {
  const rows: T[] = [];
  let c = cursor;
  for (;;) {
    ctx.alive(uid);
    const page = must(await pull(c));
    ctx.alive(uid);
    if (page.rows.length === 0) return { rows, cursor: page.cursor ?? c };
    rows.push(...page.rows);
    if (page.cursor === c) throw new PullFailed('the cursor did not move');
    c = page.cursor;
  }
}

/**
 * pullAll from PULL_OVERLAP_MS before the stored cursor (overlapCursor), so a row written with an
 * earlier time than the cursor but committed after the last pull read past it is still seen; what
 * comes twice is joined harmlessly (runs and pulled rows by id, docs by their newest edit, presets
 * merged again). When nothing comes, the stored cursor stays as it was (never moved back).
 */
async function pullOverlapping<T>(ctx: PullCtx, uid: string, pull: (c: string | null) => Promise<Res<Page<T>>>, stored: string | null): Promise<{ rows: T[]; cursor: string | null }> {
  const got = await pullAll(ctx, uid, pull, overlapCursor(stored, PULL_OVERLAP_MS));
  return got.rows.length > 0 ? got : { rows: [], cursor: stored };
}

/** One task. */
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
/** Local runs catchUp reads whole at once. */
export const CATCH_UP_CHUNK = 1000;
/** How far before its stored cursor a later pull starts. */
export const PULL_OVERLAP_MS = 5 * 60_000;

export const snapshotOf = (list: readonly Preset[]): Record<string, string> => Object.fromEntries(list.map((p) => [p.id, p.updatedAt]));
const sameList = (a: readonly Preset[], b: readonly Preset[]) => a.length === b.length && a.every((p, i) => p === b[i]);
const newestFirst = (x: { at: string }, y: { at: string }) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0);

/**
 * Writes pulled runs the device lacks and records every pulled id as the player's: those it wrote as
 * `pulled` (they leave with the player: purgePulled), those it already had as the device's own.
 */
async function applyRuns(ctx: PullCtx, uid: string, rows: readonly RunRow[]): Promise<{ ids: Set<string>; wrote: boolean }> {
  const pulled = rows.map(summaryOfRow).filter((s) => s !== null);
  const fresh = toStore(pulled, await localRunIds());
  ctx.alive(uid);
  if (!(await putSummaries(fresh))) throw new PullFailed('runs not stored');
  await markSynced(fresh.map((s) => s.id), uid, true);
  await markSynced(pulled.map((s) => s.id), uid);
  return { ids: new Set(pulled.map((s) => s.id)), wrote: fresh.length > 0 };
}

/** Writes pulled playlists (and those still waiting for their runs); those whose runs are missing wait for the next pull. */
async function applyPlaylists(ctx: PullCtx, uid: string, pulled: readonly PlaylistResult[]): Promise<boolean> {
  const now = ctx.now();
  const stored = (await getMeta<Waiting[]>(waitingKey(uid))) ?? [];
  const waiting = stored.filter((w) => typeof w?.since === 'number' && now - w.since < WAITING_MS && w.playlist);
  const since = new Map(waiting.map((w) => [w.playlist.id, w.since]));
  // Given up on: a later pull's overlap (pullOverlapping) may bring one again, which must not start its wait over.
  const gaveUp = new Set([
    ...((await getMeta<string[]>(gaveUpKey(uid))) ?? []),
    ...stored.filter((w) => typeof w?.since === 'number' && now - w.since >= WAITING_MS && w.playlist).map((w) => w.playlist.id),
  ]);
  await setMeta(gaveUpKey(uid), [...gaveUp].slice(-WAITING_MAX));
  const fresh = toStore([...waiting.map((w) => w.playlist), ...pulled.filter((p) => !gaveUp.has(p.id))], new Set((await listPlaylists()).map((p) => p.id)));
  ctx.alive(uid);
  const skipped = await putPlaylists(fresh);
  if (skipped === null) throw new PullFailed('playlists not stored');
  const left = new Set(skipped);
  const next = fresh.filter((p) => left.has(p.id)).map((p) => ({ playlist: p, since: since.get(p.id) ?? now }));
  // The newest waiting ones when there are too many.
  await setMeta(waitingKey(uid), next.sort((a, b) => b.since - a.since).slice(0, WAITING_MAX));
  // Those written now came only by pull; those the device had are its own; waiting ones are recorded once written.
  const freshIds = new Set(fresh.map((p) => p.id));
  await markSynced([...freshIds].filter((id) => !left.has(id)), uid, true);
  await markSynced(pulled.map((p) => p.id).filter((id) => !freshIds.has(id)), uid);
  return fresh.length > left.size;
}

/** A pulled playlist whose runs were not stored yet, and since when (ms) it waits. */
interface Waiting { playlist: PlaylistResult; since: number }

/** Writes pulled finder sessions the device lacks and removes those the account marked deleted. */
async function applyFinder(ctx: PullCtx, uid: string, all: readonly FinderSession[], deleted: readonly string[]): Promise<boolean> {
  // A session reset here whose tombstone has not gone up yet stays gone (finderRemovedKey).
  const removing = new Set((await getMeta<string[]>(finderRemovedKey(uid))) ?? []);
  const pulled = all.filter((s) => !removing.has(s.id));
  const local = new Set((await listFinderSessions()).map((s) => s.id));
  const fresh = toStore(pulled, local);
  ctx.alive(uid);
  if (!(await putFinderSessions(fresh))) throw new PullFailed('finder not stored');
  if (!(await deleteFinderSessions(deleted))) throw new PullFailed('finder not deleted');
  await markSynced(fresh.map((s) => s.id), uid, true);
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
 * Applies a preset merge; call it under withPresets. Local presets the cap drops that may still go
 * up (this player's, or no account's) are pushed first. When the account is full (`quota`) or refuses
 * the batch (`invalid`), their bodies are kept in meta and each is queued on its own, so they go up
 * from there later (only a doc refused alone is dropped) and no pull stalls on them. When the player
 * changed the presets meanwhile, nothing is replaced (PullFailed: the pull is tried again). The list
 * the player last left (PRESETS_LOCAL) is written as the ids both lists hold before the replace, and
 * as the new list after it, so a reload between the two never takes a drop for a removal. Throws
 * PullFailed when the push fails otherwise, or the write.
 */
async function replaceMerged(ctx: PullCtx, uid: string, before: readonly Preset[], merged: ReturnType<typeof mergePresets>, owners: ReadonlyMap<string, string>): Promise<void> {
  const dropped = new Set(merged.overflow);
  // Another account's presets the cap drops here are never lost: each body is kept for that account
  // (presetsPending), and a job queued under it sends the body once that player signs in, whether
  // or not the account already holds it (an older copy is replaced, a newer one stays).
  const theirs = new Map<string, Preset[]>();
  for (const p of before) {
    const owner = owners.get(p.id);
    if (dropped.has(p.id) && owner !== undefined && owner !== uid) theirs.set(owner, [...(theirs.get(owner) ?? []), p]);
  }
  for (const [owner, list] of theirs) {
    const pending = (await getMeta<Record<string, Preset>>(presetsPendingKey(owner))) ?? {};
    for (const p of list) pending[p.id] = p;
    await setMeta(presetsPendingKey(owner), pending);
    for (const p of list) await ctx.enqueue(owner, { kind: 'doc', doc: 'preset', id: p.id });
  }
  const cut = before.filter((p) => dropped.has(p.id) && (owners.get(p.id) ?? uid) === uid);
  if (cut.length > 0) {
    const res = await ctx.backend.pushDocs(cut.map((p) => ({ kind: 'preset', id: p.id, data: p, changedAt: p.updatedAt, deleted: false }) satisfies Doc));
    // A full database (capacity) is kept and queued as a full account is, with no flag.
    if (!res.ok && (res.error === 'quota' || res.error === 'capacity' || res.error === 'invalid')) {
      if (res.error === 'quota') await setMeta(quotaKey('doc', uid), ctx.now());
      const pending = (await getMeta<Record<string, Preset>>(presetsPendingKey(uid))) ?? {};
      for (const p of cut) pending[p.id] = p;
      await setMeta(presetsPendingKey(uid), pending);
      for (const p of cut) await ctx.enqueue(uid, { kind: 'doc', doc: 'preset', id: p.id });
    } else if (!res.ok) throw new PullFailed(res.error);
    await markSynced(cut.map((p) => p.id), uid);
  }
  if (!sameList(before, merged.next)) {
    const next = new Set(merged.next.map((p) => p.id));
    await setMeta(PRESETS_LOCAL, before.map((p) => p.id).filter((id) => next.has(id)));
    // No await from here to the replace: an edit made at any point before it is seen, kept, and
    // the merge is tried again on a later pull.
    ctx.alive(uid);
    if (JSON.stringify(loadPresets()) !== JSON.stringify(before)) throw new PullFailed('presets changed meanwhile');
    if (!replacePresets(merged.next)) throw new PullFailed('presets not stored');
  }
  await setMeta(PRESETS_LOCAL, merged.next.map((p) => p.id));
}

/**
 * Records what a change through the presets UI removed (signed in or not): the ids in the list the
 * player last left that are gone now. Only these are ever sent as tombstones; a preset that left
 * this device any other way (a cap, another account's merge) is never deleted from an account.
 */
export function notePresetEdit(): Promise<void> {
  return withPresets(noteEdit);
}

async function noteEdit(): Promise<void> {
  const now = loadPresets().map((p) => p.id);
  const before = await getMeta<string[]>(PRESETS_LOCAL);
  if (before !== null) {
    const here = new Set(now);
    const removed = before.filter((id) => !here.has(id));
    if (removed.length > 0) {
      const was = (await getMeta<string[]>(PRESETS_REMOVED)) ?? [];
      await setMeta(PRESETS_REMOVED, [...new Set([...was, ...removed])]);
    }
  }
  await setMeta(PRESETS_LOCAL, now);
}

/**
 * Queues a doc per preset of this player (or no account's) added or changed since the snapshot, and
 * a tombstone per preset of this player the player removed through the presets UI; then moves the
 * snapshot on. A removed preset of another account waits for that account's sign-in; one no account
 * has is forgotten. Throws PullFailed when ownership cannot be read.
 */
export function queuePresetChanges(ctx: SyncCtx, uid: string): Promise<void> {
  return withPresets(() => queueChanges(ctx, uid));
}

async function queueChanges(ctx: SyncCtx, uid: string): Promise<void> {
  const snap = (await getMeta<Record<string, string>>(presetsKey(uid))) ?? {};
  const list = loadPresets();
  const ids = new Set(list.map((p) => p.id));
  const changed = list.filter((p) => snap[p.id] !== p.updatedAt).map((p) => p.id);
  const removed = ((await getMeta<string[]>(PRESETS_REMOVED)) ?? []).filter((id) => !ids.has(id));
  const owners = await ownersOf([...changed, ...removed]);
  const mine = changed.filter((id) => (owners.get(id) ?? uid) === uid);
  await markSynced(mine, uid);
  for (const id of mine) await ctx.enqueue(uid, { kind: 'doc', doc: 'preset', id });
  for (const id of removed) if (owners.get(id) === uid) await ctx.enqueue(uid, { kind: 'doc', doc: 'preset', id, removed: true });
  // This player's stay until their tombstones go up (sendDoc), so pulls keep them away meanwhile;
  // another account's wait for it; one no account has is forgotten.
  await setMeta(PRESETS_REMOVED, removed.filter((id) => owners.has(id)));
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
    // Room was made: docs go up again, those held for the full account at once.
    const wasFull = (await getMeta<number>(quotaKey('doc', uid))) !== null;
    await setMeta(quotaKey('doc', uid), null);
    if (wasFull) await ctx.release(uid, (job) => job.kind === 'doc');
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
  ctx.alive(uid);
  const owners = await allSynced();
  if (owners === null) throw new PullFailed('synced not read');
  const none = new Set<string>();
  const unowned = <T extends { id: string }>(xs: readonly T[], there: ReadonlySet<string> = none) => toUpload(xs.filter((x) => !owners.has(x.id)), there, owners, uid);
  ctx.alive(uid);

  // Only the runs no account has are read whole, CATCH_UP_CHUNK at a time with a task between, so
  // 20000 of them never hold the page; each chunk is recorded and queued with its jobs.
  const candidates = [...(await localRunIds())].filter((id) => !owners.has(id) && !account?.runs.has(id));
  const upRuns: string[] = [];
  for (let i = 0; i < candidates.length; i += CATCH_UP_CHUNK) {
    const rows = await storedRuns(candidates.slice(i, i + CATCH_UP_CHUNK));
    if (rows === null) throw new PullFailed('runs not read');
    ctx.alive(uid);
    const up = unowned(runsToSend(rows), account?.runs).map((r) => r.id);
    await queueRuns(ctx, uid, up, true);
    upRuns.push(...up);
    if (i + CATCH_UP_CHUNK < candidates.length) await nextTask();
  }

  const sessions = unowned(await listFinderSessions(), account?.finder).sort(newestFirst);
  const upFinder = sessions.slice(0, FINDER_KEEP);
  for (const s of upFinder) await ctx.enqueue(uid, { kind: 'doc', doc: 'finder', id: s.id }, [s.id]);
  // The older ones are the player's too, but stay here: the server would prune them.
  await markSynced(sessions.slice(FINDER_KEEP).map((s) => s.id), uid);

  const runsThere = new Set([...(account?.runs ?? []), ...upRuns]);
  for (const [id, owner] of owners) if (owner === uid) runsThere.add(id);
  const plays = playlistsToSend(unowned(await listPlaylists(), account?.playlist), runsThere).sort(newestFirst);
  for (const p of plays.slice(0, PLAYLIST_KEEP)) await ctx.enqueue(uid, { kind: 'doc', doc: 'playlist', id: p.id }, [p.id]);
  await markSynced(plays.slice(PLAYLIST_KEEP).map((p) => p.id), uid);

  if (account === null) {
    ctx.alive(uid);
    if (await getMeta<boolean>(SETTINGS_DIRTY)) await ctx.enqueue(uid, { kind: 'doc', doc: 'settings', id: SETTINGS_DOC_ID });
    await queuePresetChanges(ctx, uid);
  }
  if (upFinder.length > 0 || account === null) await ctx.enqueue(uid, { kind: 'card' });
}

/**
 * The first sync on this device for this player; whether it wrote pulled rows here. The runs carry on
 * from a cursor an earlier first sync stored once its runs were written and recorded, so a first sync
 * that failed later on never pulls them all again.
 */
export async function firstSync(ctx: PullCtx, uid: string): Promise<boolean> {
  const b = ctx.backend;
  const runs = await pullAll(ctx, uid, (c) => b.pullRuns(c), await getMeta<string>(runsCursorKey(uid)));
  const docs = await pullAll(ctx, uid, (c) => b.pullDocs(c), null);
  ctx.alive(uid);
  const g = groupDocs(docs.rows);
  const q = (job: Parameters<SyncCtx['enqueue']>[1]) => ctx.enqueue(uid, job);

  const pulledRuns = await applyRuns(ctx, uid, runs.rows);
  // Written and recorded: a retry of this first sync starts after them.
  await setMeta(runsCursorKey(uid), runs.cursor);

  // Settings: the account's win when it has some (the device never synced to it).
  if ((await applySettings(null, g.settings)) === 'upload') {
    await setMeta(SETTINGS_CHANGED_AT, isoNow(ctx));
    await q({ kind: 'doc', doc: 'settings', id: SETTINGS_DOC_ID });
  }

  // Presets: a local one the 50 cap drops from this device goes up now, before it is dropped.
  await withPresets(async () => {
    const pulledPresets = await presetDocs(g.presets);
    const presetOwners = await ownersOf([...loadPresets().map((p) => p.id), ...pulledPresets.map((d) => d.id)]);
    const before = loadPresets();
    const merged = mergePresets(before, pulledPresets, presetOwners, uid);
    const dropped = new Set(merged.overflow);
    await replaceMerged(ctx, uid, before, merged, presetOwners);
    await markSynced([...merged.upload.map((p) => p.id), ...pulledPresets.filter((d) => !d.deleted).map((d) => d.id)], uid);
    for (const p of merged.upload) if (!dropped.has(p.id)) await q({ kind: 'doc', doc: 'preset', id: p.id });
    await setMeta(presetsKey(uid), snapshotOf(merged.next));
  });

  const wroteFinder = await applyFinder(ctx, uid, g.finder, g.finderDeleted);
  // After the runs, so a playlist's runs are stored before it.
  const wrotePlaylists = await applyPlaylists(ctx, uid, g.playlists);

  // This device's runs, finder sessions and playlists the account lacks.
  await catchUp(ctx, uid, { runs: pulledRuns.ids, finder: g.ids.finder, playlist: g.ids.playlist });
  await q({ kind: 'card' });

  ctx.alive(uid);
  await setMeta(docsCursorKey(uid), docs.cursor);
  await setMeta(mergedKey(uid), true);
  // A prune that fails is tried again on a later pull; what was pulled stands.
  await prune(ctx, uid, async () => docs.rows).catch(() => undefined);
  return pulledRuns.wrote || wroteFinder || wrotePlaylists;
}

/** A pull from the stored cursors; whether it wrote pulled rows here. */
export async function laterPull(ctx: PullCtx, uid: string): Promise<boolean> {
  const b = ctx.backend;
  const runs = await pullOverlapping(ctx, uid, (c) => b.pullRuns(c), await getMeta<string>(runsCursorKey(uid)));
  const docs = await pullOverlapping(ctx, uid, (c) => b.pullDocs(c), await getMeta<string>(docsCursorKey(uid)));
  ctx.alive(uid);
  const g = groupDocs(docs.rows);
  const pulledRuns = await applyRuns(ctx, uid, runs.rows);
  await applySettings(await getMeta<string>(SETTINGS_CHANGED_AT), g.settings);
  await withPresets(async () => {
    const pulledPresets = await presetDocs(g.presets);
    if (pulledPresets.length > 0) {
      // Only this pull's docs: what was changed here is queued already, so `upload` means nothing.
      const owners = await ownersOf([...loadPresets().map((p) => p.id), ...pulledPresets.map((d) => d.id)]);
      const before = loadPresets();
      const merged = mergePresets(before, pulledPresets, owners, uid);
      await replaceMerged(ctx, uid, before, merged, owners);
      await markSynced(pulledPresets.filter((d) => !d.deleted).map((d) => d.id), uid);
      const snap = (await getMeta<Record<string, string>>(presetsKey(uid))) ?? {};
      const pulled = new Set(pulledPresets.map((d) => d.id));
      for (const id of pulled) delete snap[id];
      for (const p of merged.next) if (pulled.has(p.id)) snap[p.id] = p.updatedAt;
      await setMeta(presetsKey(uid), snap);
    }
  });
  const wroteFinder = await applyFinder(ctx, uid, g.finder, g.finderDeleted);
  const wrotePlaylists = await applyPlaylists(ctx, uid, g.playlists);
  ctx.alive(uid);
  await setMeta(runsCursorKey(uid), runs.cursor);
  await setMeta(docsCursorKey(uid), docs.cursor);
  // Every doc the account holds, read again only when a prune is due.
  await prune(ctx, uid, async () => (await pullAll(ctx, uid, (c) => b.pullDocs(c), null)).rows).catch(() => undefined);
  return pulledRuns.wrote || wroteFinder || wrotePlaylists;
}

// The rules for joining this device's data with an account's: on first sign-in (both ways), and for
// writing what a later pull brings into the local stores. Pure: the engine (Task 17) reads the stores
// and the pull, asks these, and does the writes.
//
// The order a pull is applied in matters: runs first (putSummaries), then playlists (putPlaylists
// skips one whose runs are not stored, preflight N20). Every row a pull writes, and every row the
// account already holds that is also here, is recorded with markSynced (preflight S11), so toUpload
// never hands it to another account.

import { parseRunSummary } from '../account/summary';
import type { Doc, DocKind, RunRow } from '../account/backend';
import { BUILTIN_PRESETS, MAX_PRESETS, repairPreset, type Preset } from '../preset';
import type { FinderSession, PlaylistResult, RunSummary } from '../store';

/** The server keeps the newest this many finder sessions (by when played); older ones are deleted with deleteDocs. */
export const FINDER_KEEP = 10;
/** The server keeps the newest this many playlist plays (by when played). */
export const PLAYLIST_KEEP = 100;
/** A tombstone older than this is deleted from the server: every device that syncs in time has seen it. */
export const TOMBSTONE_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

const builtinIds = new Set(BUILTIN_PRESETS.map((p) => p.id));
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** An instant from an ISO time in any spelling (`Z` or `+00:00`, any fraction); an unreadable one is the earliest. */
const ms = (iso: string): number => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : -Infinity;
};

/**
 * Whether this device takes the account's settings, uploads its own, or has the same.
 * `localChangedAt` null: this device's settings were never synced. Then the account's doc wins when
 * there is one, else upload. Afterwards the later changedAt wins. A tombstone, or a doc whose data is
 * not an object, counts as no settings.
 */
export function settingsWinner(localChangedAt: string | null, account: Doc | null): 'take' | 'upload' | 'same' {
  const live = account !== null && !account.deleted && isObj(account.data) ? account : null;
  if (localChangedAt === null) return live ? 'take' : 'upload';
  if (live === null) return 'upload';
  const mine = ms(localChangedAt);
  const theirs = ms(live.changedAt);
  return mine > theirs ? 'upload' : theirs > mine ? 'take' : 'same';
}

/**
 * By id, the later updatedAt wins; a tombstone later than the local copy removes it. `next` is cut to
 * the `max` newest by updatedAt; `upload` are local presets missing from or newer than the account's.
 * Pulled presets pass through repairPreset under their doc id (an unreadable one, or a built-in id, is
 * skipped). `next` keeps the local order, the account's new presets after it, oldest made first.
 * `upload` is not cut: a local preset the cap drops from this device still goes up (preflight N27).
 * On a later pull, given only that pull's docs, `upload` means nothing: changes made here are already
 * queued as they happen.
 */
export function mergePresets(local: readonly Preset[], account: readonly Doc[], max: number = MAX_PRESETS): { next: Preset[]; upload: Preset[]; overflow: string[] } {
  const theirs = new Map<string, { preset: Preset | null; at: number }>();
  for (const d of account) {
    if (d.kind !== 'preset' || builtinIds.has(d.id)) continue;
    const preset = d.deleted ? null : repairPreset(d.data, d.id, d.changedAt);
    if (!d.deleted && preset === null) continue;
    const at = preset ? ms(preset.updatedAt) : ms(d.changedAt);
    const seen = theirs.get(d.id);
    if (seen === undefined || at > seen.at) theirs.set(d.id, { preset, at });
  }

  const merged: Preset[] = [];
  const upload: Preset[] = [];
  const mine = new Set<string>();
  for (const p of local) {
    if (mine.has(p.id)) continue;
    mine.add(p.id);
    const t = theirs.get(p.id);
    const at = ms(p.updatedAt);
    if (t !== undefined && t.at > at) {
      if (t.preset) merged.push(t.preset);
      continue;
    }
    merged.push(p);
    if (t === undefined || t.preset === null || at > t.at) upload.push(p);
  }
  const added: Preset[] = [];
  for (const [id, t] of theirs) if (!mine.has(id) && t.preset) added.push(t.preset);
  added.sort((a, b) => ms(a.createdAt) - ms(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  merged.push(...added);

  const newest = [...merged].sort((a, b) => ms(b.updatedAt) - ms(a.updatedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const keep = new Set(newest.slice(0, Math.max(0, max)).map((p) => p.id));
  return { next: merged.filter((p) => keep.has(p.id)), upload, overflow: merged.filter((p) => !keep.has(p.id)).map((p) => p.id) };
}

/**
 * Local items to upload: not on the account, and not recorded as synced to a different account.
 * `accountIds` holds every id of that kind the account has, tombstones included, so a session the
 * account marked deleted is not sent back up.
 */
export function toUpload<T extends { id: string }>(local: readonly T[], accountIds: ReadonlySet<string>, syncedTo: ReadonlyMap<string, string>, userId: string): T[] {
  return local.filter((x) => !accountIds.has(x.id) && (syncedTo.get(x.id) ?? userId) === userId);
}

/** Account rows to write locally: ids the device lacks, each once. */
export function toStore<T extends { id: string }>(account: readonly T[], localIds: ReadonlySet<string>): T[] {
  const seen = new Set(localIds);
  return account.filter((x) => {
    if (seen.has(x.id)) return false;
    seen.add(x.id);
    return true;
  });
}

/**
 * The local runs that can go up, as the server takes them (parseRunSummary): one that fails, such as
 * a run saved before ids were UUIDs, is left out, never an error. Read-time marks are dropped.
 */
export function runsToSend(local: readonly RunSummary[]): RunSummary[] {
  const out: RunSummary[] = [];
  for (const r of local) {
    const s = parseRunSummary(r);
    if (s !== null) out.push(s);
  }
  return out;
}

/**
 * A pulled run as the local store keeps it, or null to skip. The database writes `at` as
 * `+00:00`, maybe with microseconds; it is written again as toISOString writes it before
 * parseRunSummary. A row with no rules stays one of older rules.
 */
export function summaryOfRow(row: RunRow): RunSummary | null {
  const s: unknown = row.summary;
  if (!isObj(s) || typeof s.at !== 'string') return null;
  const at = Date.parse(s.at);
  if (!Number.isFinite(at)) return null;
  return parseRunSummary({ ...s, at: new Date(at).toISOString() });
}

/** A live finder doc's session, when it has the shape the finder pages read and its id is the doc's. */
function finderOf(d: Doc): FinderSession | null {
  const v = d.data;
  if (!isObj(v) || v.id !== d.id || typeof v.at !== 'string' || typeof v.rules !== 'number') return null;
  if (!Array.isArray(v.values) || !Array.isArray(v.order) || !Array.isArray(v.blocks)) return null;
  return v as unknown as FinderSession;
}

/** A live playlist doc's result, when it has the shape the stores read and its id is the doc's. */
function playlistOf(d: Doc): PlaylistResult | null {
  const v = d.data;
  if (!isObj(v) || v.id !== d.id || typeof v.at !== 'string' || typeof v.rules !== 'number') return null;
  if (!Array.isArray(v.steps) || !v.steps.every((s: unknown) => isObj(s) && typeof s.runId === 'string')) return null;
  return v as unknown as PlaylistResult;
}

export interface PulledDocs {
  /** The newest live settings doc, or null (settingsWinner, then replaceSettings). */
  settings: Doc | null;
  /** Every preset doc, tombstones included, for mergePresets. */
  presets: Doc[];
  /** Live finder sessions of a readable shape (toStore, then putFinderSessions). */
  finder: FinderSession[];
  /** Finder sessions the account marked deleted (a reset on some device): deleteFinderSessions here too. */
  finderDeleted: string[];
  /** Live playlists of a readable shape (toStore, then putPlaylists after the runs). */
  playlists: PlaylistResult[];
  /** Every id of each kind the account sent, tombstones and unreadable docs included: toUpload's `accountIds`. */
  ids: Record<DocKind, Set<string>>;
}

/** Sorts pulled docs by kind. Pages come in update order, so a later doc of the same key replaces an earlier one. */
export function groupDocs(docs: readonly Doc[]): PulledDocs {
  const last = new Map<string, Doc>();
  for (const d of docs) last.set(`${d.kind}:${d.id}`, d);
  const out: PulledDocs = {
    settings: null,
    presets: [],
    finder: [],
    finderDeleted: [],
    playlists: [],
    ids: { settings: new Set(), finder: new Set(), preset: new Set(), playlist: new Set() },
  };
  for (const d of last.values()) {
    out.ids[d.kind]?.add(d.id);
    if (d.kind === 'settings') {
      if (!d.deleted && isObj(d.data) && (out.settings === null || ms(d.changedAt) >= ms(out.settings.changedAt))) out.settings = d;
    } else if (d.kind === 'preset') {
      out.presets.push(d);
    } else if (d.kind === 'finder') {
      if (d.deleted) out.finderDeleted.push(d.id);
      else {
        const s = finderOf(d);
        if (s) out.finder.push(s);
      }
    } else if (d.kind === 'playlist' && !d.deleted) {
      const p = playlistOf(d);
      if (p) out.playlists.push(p);
    }
  }
  return out;
}

/** Tombstones for these ids: a finder reset while signed in marks the account's sessions deleted, so no pull brings them back. */
export function tombstones(kind: DocKind, ids: readonly string[], changedAt: string): Doc[] {
  return ids.map((id) => ({ kind, id, data: null, changedAt, deleted: true }));
}

/** When a live doc's session or play was played: its data's `at`, else when it changed. */
function playedAt(d: Doc): number {
  return isObj(d.data) && typeof d.data.at === 'string' ? ms(d.data.at) : ms(d.changedAt);
}

/**
 * The docs to delete from the server (deleteDocs), given every doc the account holds: live finder
 * sessions past the newest FINDER_KEEP, playlist plays past the newest PLAYLIST_KEEP, and tombstones
 * older than TOMBSTONE_KEEP_MS at `nowMs`. In the order given.
 */
export function pruneKeys(docs: readonly Doc[], nowMs: number): Pick<Doc, 'kind' | 'id'>[] {
  const drop = new Set<Doc>();
  for (const d of docs) if (d.deleted && nowMs - ms(d.changedAt) > TOMBSTONE_KEEP_MS) drop.add(d);
  for (const [kind, keep] of [['finder', FINDER_KEEP], ['playlist', PLAYLIST_KEEP]] as const) {
    const live = docs.filter((d) => d.kind === kind && !d.deleted).sort((a, b) => playedAt(b) - playedAt(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const d of live.slice(keep)) drop.add(d);
  }
  return docs.filter((d) => drop.has(d)).map((d) => ({ kind: d.kind, id: d.id }));
}

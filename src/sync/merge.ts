// The rules for joining this device's data with an account's: on first sign-in (both ways), and for
// writing what a later pull brings into the local stores. Pure: the engine (Task 17) reads the stores
// and the pull, asks these, and does the writes.
//
// The order a pull is applied in matters: runs first (putSummaries), then playlists (putPlaylists
// skips one whose runs are not stored, preflight N20). Every row a pull writes, and every row the
// account already holds that is also here, is recorded with markSynced (preflight S11), so toUpload
// and mergePresets never hand it to another account. Preset ids are recorded too: a preset that came
// from (or went up to) one account is never uploaded to another.

import { parseRunSummary } from '../account/summary';
import type { Doc, DocKind, RunRow } from '../account/backend';
import { DOC_BYTES_MAX, RUN_BYTES_MAX, RUN_MS_MAX, jsonbBytes } from '../account/fake/limits';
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
/** Date, time (seconds optional), fraction (any digits), zone (`Z`, `±hh`, `±hhmm`, `±hh:mm`, or none for UTC). */
const TIME = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)?$/i;

/**
 * The instant of a time as the server or this app writes it, in milliseconds; NaN only for a time
 * that is not one. Postgres writes `+00:00` (or `+00`) and microseconds, and Date.parse is only
 * guaranteed on the ECMAScript form (WebKit may refuse 6 fraction digits), so the time is rewritten
 * in that form first: `T`, seconds, the fraction cut to 3 digits, the zone as `Z` or `±hh:mm`.
 */
export function timeOf(x: string): number {
  const m = typeof x === 'string' ? TIME.exec(x.trim()) : null;
  if (m === null) return NaN;
  const [, date, hm, sec = '00', frac = '', zone = 'Z'] = m;
  const z = zone.toUpperCase() === 'Z' ? 'Z' : zone.length === 3 ? `${zone}:00` : zone.length === 5 ? `${zone.slice(0, 3)}:${zone.slice(3)}` : zone;
  const t = Date.parse(`${date}T${hm}:${sec}.${(frac + '000').slice(0, 3)}${z}`);
  return Number.isFinite(t) ? t : NaN;
}

/** For ordering: an unreadable time is the earliest, so it never wins over a readable one. */
const ms = (x: string): number => {
  const t = timeOf(x);
  return Number.isNaN(t) ? -Infinity : t;
};

/**
 * Whether this device takes the account's settings, uploads its own, or has the same.
 * `localChangedAt` null: this device's settings were never synced. Then the account's doc wins when
 * there is one, else upload. Afterwards the later changedAt wins. A tombstone, or a doc whose data is
 * not an object, counts as no settings. An unreadable time never sends this device's settings over the
 * account's: an unreadable local time counts as never synced (take), an unreadable account time
 * against a readable local one changes nothing (same).
 */
export function settingsWinner(localChangedAt: string | null, account: Doc | null): 'take' | 'upload' | 'same' {
  const live = account !== null && !account.deleted && isObj(account.data) ? account : null;
  const mine = localChangedAt === null ? NaN : timeOf(localChangedAt);
  if (Number.isNaN(mine)) return live ? 'take' : 'upload';
  if (live === null) return 'upload';
  const theirs = timeOf(live.changedAt);
  if (Number.isNaN(theirs)) return 'same';
  return mine > theirs ? 'upload' : theirs > mine ? 'take' : 'same';
}

/**
 * By id, the later updatedAt wins; a tombstone later than the local copy removes it. `next` is cut to
 * the `max` newest by updatedAt; `upload` are local presets missing from or newer than the account's.
 * Pulled presets pass through repairPreset under their doc id (an unreadable one, or a built-in id, is
 * skipped). `next` keeps the local order, the account's new presets after it, oldest made first.
 * `upload` is not cut: a local preset the cap drops from this device still goes up (preflight N27).
 * As toUpload, a local preset recorded as synced to a different account (`syncedTo`) is never in
 * `upload` for `userId`; it stays on this device. A time that cannot be read counts as the earliest,
 * so an unreadable tombstone never removes a local preset.
 * On a later pull, given only that pull's docs, `upload` means nothing: changes made here are already
 * queued as they happen.
 */
export function mergePresets(
  local: readonly Preset[],
  account: readonly Doc[],
  syncedTo: ReadonlyMap<string, string>,
  userId: string,
  max: number = MAX_PRESETS,
): { next: Preset[]; upload: Preset[]; overflow: string[] } {
  const theirs = new Map<string, { preset: Preset | null; at: number }>();
  for (const d of account) {
    if (d.kind !== 'preset' || builtinIds.has(d.id)) continue;
    // A date the preset lacks falls back to when the doc changed, written as toISOString writes it.
    const changed = timeOf(d.changedAt);
    const preset = d.deleted ? null : repairPreset(d.data, d.id, new Date(Number.isNaN(changed) ? 0 : changed).toISOString());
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
    const theirsOrNone = t === undefined || t.preset === null || at > t.at;
    if (theirsOrNone && (syncedTo.get(p.id) ?? userId) === userId) upload.push(p);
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

const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** Whether the JSON of `v` fits `max` bytes as the database counts them; false for what is not JSON. */
function fits(v: unknown, max: number): boolean {
  try {
    return jsonbBytes(v) <= max;
  } catch {
    return false;
  }
}

/** The first instant of year 10000: a time at or past it is refused. */
const YEAR_10000 = Date.UTC(10000, 0, 1);
/** Whether a time is readable and before year 10000. */
const timeOk = (x: string) => {
  const t = Date.parse(x);
  return Number.isFinite(t) && t < YEAR_10000;
};
/** Whether any string in `v` (object keys included) holds the character U+0000, which Postgres text and jsonb refuse. */
function hasNul(v: unknown, depth = 0): boolean {
  // Deeper than any stored shape (or a cycle): refused, as the database would not take it either.
  if (depth > 64) return true;
  if (typeof v === 'string') return v.includes('\0');
  if (Array.isArray(v)) return v.some((x) => hasNul(x, depth + 1));
  if (typeof v === 'object' && v !== null) return Object.entries(v).some(([k, x]) => k.includes('\0') || hasNul(x, depth + 1));
  return false;
}

/**
 * Whether the database's checks on a run row pass (src/account/fake/limits.ts): a whole length of 1 to
 * RUN_MS_MAX, a played time (endedAtMs, else the length) from 0 to the length, finite numbers, and a
 * summary of at most RUN_BYTES_MAX, a time before year 10000, and no U+0000 in any string. One that
 * fails would refuse its whole batch: it stays local. A room run (labelled `room`) always stays local.
 */
export function pushable(r: RunSummary): boolean {
  // A room run stays local: it never reaches the account, boards or bests.
  if (r.room !== undefined) return false;
  const played = r.endedAtMs ?? r.durationMs;
  const numbers = [r.durationMs, r.seed, r.score, r.hits, r.shots, r.accuracy, r.dpi, r.cm360, played, r.rules ?? 0, r.total ?? 0];
  if (!numbers.every(finite)) return false;
  if (!Number.isInteger(r.durationMs) || r.durationMs < 1 || r.durationMs > RUN_MS_MAX || played < 0 || played > r.durationMs) return false;
  return timeOk(r.at) && !hasNul(r) && fits(r, RUN_BYTES_MAX);
}

/** Whether the database takes this doc: a time before year 10000, no U+0000 in any string, and a tombstone or data of at most DOC_BYTES_MAX. */
export function docPushable(d: Doc): boolean {
  if (!timeOk(d.changedAt) || hasNul(d)) return false;
  return d.deleted || (d.data !== null && d.data !== undefined && fits(d.data, DOC_BYTES_MAX));
}

/**
 * The local runs that can go up, as the server takes them (parseRunSummary, then pushable): one that
 * fails, such as a run saved before ids were UUIDs, is left out, never an error. Read-time marks are
 * dropped.
 */
export function runsToSend(local: readonly RunSummary[]): RunSummary[] {
  const out: RunSummary[] = [];
  for (const r of local) {
    const s = parseRunSummary(r);
    if (s !== null && pushable(s)) out.push(s);
  }
  return out;
}

/**
 * The local playlists that can go up: every step's run can go up too (its id is in `sendableRunIds`,
 * the ids runsToSend kept), so the account never holds a playlist pointing at runs it lacks. One
 * with no steps, or an id holding `|` (the pull cursor's separator), stays local.
 */
export function playlistsToSend(local: readonly PlaylistResult[], sendableRunIds: ReadonlySet<string>): PlaylistResult[] {
  return local.filter((p) => !p.id.includes('|') && Array.isArray(p.steps) && p.steps.length > 0 && p.steps.every((s) => sendableRunIds.has(s.runId)));
}

/**
 * A pulled run as the local store keeps it, or null to skip. The database writes `at` as
 * `+00:00`, maybe with microseconds; it is written again as toISOString writes it before
 * parseRunSummary. A row with no rules stays one of older rules.
 */
export function summaryOfRow(row: RunRow): RunSummary | null {
  const s: unknown = row.summary;
  if (!isObj(s) || typeof s.at !== 'string') return null;
  const at = timeOf(s.at);
  if (Number.isNaN(at)) return null;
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
  /**
   * Every id of each kind the account sent: toUpload's `accountIds`. Tombstones count, so a session
   * deleted on the account is not sent back. Docs this app cannot read count too, on purpose: the key
   * is taken on the account, and a local copy is not pushed over a doc that may be newer than this
   * code understands (a later app version's shape). The local copy stays here either way.
   */
  ids: Record<DocKind, Set<string>>;
}

/** One doc per (kind, id): the last given. Pages come in update order, so the last is the newest. */
function latestByKey(docs: readonly Doc[]): Doc[] {
  const last = new Map<string, Doc>();
  for (const d of docs) last.set(`${d.kind}:${d.id}`, d);
  return [...last.values()];
}

/** Sorts pulled docs by kind; a later doc of the same key replaces an earlier one (latestByKey). */
export function groupDocs(docs: readonly Doc[]): PulledDocs {
  const out: PulledDocs = {
    settings: null,
    presets: [],
    finder: [],
    finderDeleted: [],
    playlists: [],
    ids: { settings: new Set(), finder: new Set(), preset: new Set(), playlist: new Set() },
  };
  for (const d of latestByKey(docs)) {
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
 * The docs to delete from the server (deleteDocs), given every doc the account holds, one per key
 * (latestByKey: a key given twice is judged by its last doc and counted once): live finder sessions
 * past the newest FINDER_KEEP, playlist plays past the newest PLAYLIST_KEEP, and tombstones older than
 * TOMBSTONE_KEEP_MS at `nowMs`. A tombstone whose time cannot be read is kept. In the order given.
 */
export function pruneKeys(docs: readonly Doc[], nowMs: number): Pick<Doc, 'kind' | 'id'>[] {
  const latest = latestByKey(docs);
  const drop = new Set<Doc>();
  for (const d of latest) {
    const t = timeOf(d.changedAt);
    if (d.deleted && !Number.isNaN(t) && nowMs - t > TOMBSTONE_KEEP_MS) drop.add(d);
  }
  for (const [kind, keep] of [['finder', FINDER_KEEP], ['playlist', PLAYLIST_KEEP]] as const) {
    const live = latest.filter((d) => d.kind === kind && !d.deleted).sort((a, b) => playedAt(b) - playedAt(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const d of live.slice(keep)) drop.add(d);
  }
  return latest.filter((d) => drop.has(d)).map((d) => ({ kind: d.kind, id: d.id }));
}

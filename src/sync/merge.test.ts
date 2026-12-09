import { describe, expect, it } from 'vitest';
import type { Doc, RunRow } from '../account/backend';
import { BUILTIN_PRESETS, MAX_PRESETS, type Preset } from '../preset';
import { RULES_VERSION } from '../sim';
import type { FinderSession, PlaylistResult, RunSummary } from '../store';
import {
  FINDER_KEEP,
  PLAYLIST_KEEP,
  TOMBSTONE_KEEP_MS,
  groupDocs,
  mergePresets,
  playlistsToSend,
  pruneKeys,
  docPushable,
  pushable,
  runsToSend,
  settingsWinner,
  summaryOfRow,
  timeOf,
  toStore,
  toUpload,
  tombstones,
} from './merge';

const T0 = Date.UTC(2026, 11, 1);
const iso = (s: number): string => new Date(T0 + s * 1000).toISOString();
const NONE: ReadonlyMap<string, string> = new Map();
const uuid = (i: number): string => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

function doc(kind: Doc['kind'], id: string, data: unknown, changedAt: string): Doc {
  return { kind, id, data, changedAt, deleted: false };
}
function tomb(kind: Doc['kind'], id: string, changedAt: string): Doc {
  return { kind, id, data: null, changedAt, deleted: true };
}

const step = BUILTIN_PRESETS[0].steps[0];
function preset(id: string, updated: number, over: Partial<Preset> = {}): Preset {
  return { id, name: id, steps: [step], createdAt: iso(updated), updatedAt: iso(updated), ...over };
}
const presetDoc = (p: Preset, changedAt = p.updatedAt): Doc => doc('preset', p.id, p, changedAt);

function summary(i: number, over: Partial<RunSummary> = {}): RunSummary {
  return {
    id: uuid(i), at: iso(i), drill: 'gridshot', durationMs: 30000, seed: i, score: 10 * i, hits: i, shots: i + 1, accuracy: 0.5,
    mouseId: 'm', mouseName: 'mouse', dpi: 800, cm360: 34, gameId: null, raw: true, rules: RULES_VERSION, ...over,
  };
}
const row = (s: unknown): RunRow => ({ summary: s as RunSummary, verified: false, held: false, logPath: null });

function finder(id: string, at: number): FinderSession {
  return {
    id, at: iso(at), rules: 2, seed: 1, centre: 34, ratio: 1.24, values: [30, 34], order: [0, 1], warmupLogId: null, blocks: [],
    result: null, mouseId: 'm', dpi: 800, raw: true, gameId: null,
  };
}
function playlist(id: string, at: number): PlaylistResult {
  const p = BUILTIN_PRESETS[0];
  return {
    id, at: iso(at), rules: RULES_VERSION, presetId: p.id, presetHash: 'h', presetName: p.name, preset: p, seed: 1,
    steps: [{ runId: uuid(1), drill: 'gridshot', plannedMs: 30000, endedAtMs: 30000, score: 1, hits: 1, shots: 1, accuracy: 1 }],
    mouseId: 'm', mouseName: 'mouse', dpi: 800, cm360: 34, gameId: null, raw: true,
  };
}

describe('settingsWinner', () => {
  const settings = (at: number): Doc => doc('settings', 'settings', { cm360: 30 }, iso(at));

  it('a device never synced takes the account settings, or uploads its own when the account has none', () => {
    expect(settingsWinner(null, settings(5))).toBe('take');
    expect(settingsWinner(null, null)).toBe('upload');
  });

  it('afterwards the later change wins', () => {
    expect(settingsWinner(iso(6), settings(5))).toBe('upload');
    expect(settingsWinner(iso(4), settings(5))).toBe('take');
    expect(settingsWinner(iso(5), settings(5))).toBe('same');
    expect(settingsWinner(iso(5), null)).toBe('upload');
  });

  it('compares instants, not spellings: +00:00 and microseconds', () => {
    expect(settingsWinner('2026-12-01T00:00:05+00:00', settings(5))).toBe('same');
    expect(settingsWinner(iso(5), doc('settings', 'settings', {}, '2026-12-01T00:00:05.000900+00:00'))).toBe('same');
  });

  it('an unreadable time never makes this device upload over the account', () => {
    expect(settingsWinner(iso(9), doc('settings', 'settings', {}, 'garbage'))).toBe('same');
    expect(settingsWinner('garbage', settings(5))).toBe('take');
    expect(settingsWinner('garbage', null)).toBe('upload');
  });

  it('a tombstone or a doc with no settings object counts as none', () => {
    expect(settingsWinner(null, tomb('settings', 'settings', iso(5)))).toBe('upload');
    expect(settingsWinner(null, doc('settings', 'settings', 'junk', iso(5)))).toBe('upload');
    expect(settingsWinner(iso(1), doc('settings', 'settings', null, iso(5)))).toBe('upload');
  });
});

describe('mergePresets', () => {
  it('a preset only on the account is added; one only here goes up', () => {
    const mine = preset('a', 1);
    const theirs = preset('b', 2);
    const m = mergePresets([mine], [presetDoc(theirs)], NONE, 'u1');
    expect(m.next).toEqual([mine, theirs]);
    expect(m.upload).toEqual([mine]);
    expect(m.overflow).toEqual([]);
  });

  it('on both, the newer updatedAt wins: the account copy is taken, a newer local copy goes up', () => {
    const older = preset('a', 1, { name: 'old' });
    const newer = preset('a', 2, { name: 'new' });
    expect(mergePresets([older], [presetDoc(newer)], NONE, 'u1')).toEqual({ next: [newer], upload: [], overflow: [] });
    expect(mergePresets([newer], [presetDoc(older)], NONE, 'u1')).toEqual({ next: [newer], upload: [newer], overflow: [] });
  });

  it('the same copy on both stays and does not go up', () => {
    const p = preset('a', 1);
    expect(mergePresets([p], [presetDoc(p)], NONE, 'u1')).toEqual({ next: [p], upload: [], overflow: [] });
  });

  it('a tombstone newer than the local copy removes it; an older one does not, and the copy goes up', () => {
    const p = preset('a', 5);
    expect(mergePresets([p], [tomb('preset', 'a', iso(6))], NONE, 'u1')).toEqual({ next: [], upload: [], overflow: [] });
    expect(mergePresets([p], [tomb('preset', 'a', iso(4))], NONE, 'u1')).toEqual({ next: [p], upload: [p], overflow: [] });
    expect(mergePresets([], [tomb('preset', 'a', iso(4))], NONE, 'u1').next).toEqual([]);
  });

  it('a tombstone with an unreadable time never removes the local copy', () => {
    const p = preset('a', 5);
    expect(mergePresets([p], [tomb('preset', 'a', 'garbage')], NONE, 'u1').next).toEqual([p]);
  });

  it("another account's preset is kept here but never uploaded to this one", () => {
    const fromA = preset('a', 1);
    const mine = preset('b', 1);
    const synced = new Map([['a', 'userA']]);
    const forB = mergePresets([fromA, mine], [], synced, 'userB');
    expect(forB.next).toEqual([fromA, mine]);
    expect(forB.upload).toEqual([mine]);
    expect(mergePresets([fromA, mine], [], synced, 'userA').upload).toEqual([fromA, mine]);
  });

  it('a pulled preset with no dates takes the doc time, written as toISOString writes it', () => {
    const bare: Partial<Preset> = preset('a', 1);
    delete bare.createdAt;
    delete bare.updatedAt;
    const m = mergePresets([], [doc('preset', 'a', bare, '2026-12-01T00:00:07.123456+00:00')], NONE, 'u1');
    expect(m.next[0].updatedAt).toBe('2026-12-01T00:00:07.123Z');
  });

  it('pulled presets pass through repairPreset: broken ones and built-in ids are skipped', () => {
    const m = mergePresets([], [
      doc('preset', 'x', { name: 'no steps', steps: [] }, iso(1)),
      doc('preset', BUILTIN_PRESETS[0].id, BUILTIN_PRESETS[0], iso(1)),
      doc('preset', 'y', { ...preset('y', 1), name: '  spaced  ', id: 'other' }, iso(1)),
    ], NONE, 'u1');
    expect(m.next.map((p) => [p.id, p.name])).toEqual([['y', 'spaced']]);
  });

  it('30 local and 30 account presets keep the 50 newest; the 10 cut are overflow, and local ones cut still go up', () => {
    expect(MAX_PRESETS).toBe(50);
    // Local presets are the even seconds 0..58, account ones the odd: the 10 oldest are 0..9.
    const local = Array.from({ length: 30 }, (_, i) => preset(`l${i}`, 2 * i));
    const account = Array.from({ length: 30 }, (_, i) => presetDoc(preset(`a${i}`, 2 * i + 1)));
    const m = mergePresets(local, account, NONE, 'u1');
    expect(m.next).toHaveLength(50);
    const cut = [...local.slice(0, 5).map((p) => p.id), ...account.slice(0, 5).map((d) => d.id)];
    expect([...m.overflow].sort()).toEqual([...cut].sort());
    expect(m.next.some((p) => cut.includes(p.id))).toBe(false);
    // Anti-goal: losing local data (N27). Every local-only preset goes up, the cut ones included.
    expect(m.upload.map((p) => p.id)).toEqual(local.map((p) => p.id));
  });

  it('keeps the local order and appends the account presets, oldest made first', () => {
    const m = mergePresets([preset('z', 3), preset('a', 1)], [presetDoc(preset('n2', 9, { createdAt: iso(8) })), presetDoc(preset('n1', 9, { createdAt: iso(7) }))], NONE, 'u1');
    expect(m.next.map((p) => p.id)).toEqual(['z', 'a', 'n1', 'n2']);
  });
});

describe('toUpload and toStore', () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

  it('toUpload leaves out ids already on the account', () => {
    expect(toUpload(items, new Set(['b']), new Map(), 'u1')).toEqual([{ id: 'a' }, { id: 'c' }]);
  });

  it('runs synced to another account are not uploaded', () => {
    const synced = new Map([['a', 'userA']]);
    expect(toUpload(items, new Set(), synced, 'userB').map((x) => x.id)).toEqual(['b', 'c']);
    expect(toUpload(items, new Set(), synced, 'userA').map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });

  it('toStore returns only the ids the device lacks, each once', () => {
    expect(toStore([...items, { id: 'c' }], new Set(['a']))).toEqual([{ id: 'b' }, { id: 'c' }]);
  });
});

describe('timeOf', () => {
  it('reads the spellings Postgres and toISOString write as one instant', () => {
    const t = Date.UTC(2026, 11, 1, 0, 0, 7, 123);
    for (const x of [
      '2026-12-01T00:00:07.123Z',
      '2026-12-01T00:00:07.123456+00:00',
      '2026-12-01 00:00:07.123456+00',
      '2026-12-01T00:00:07.1239+0000',
      '2026-12-01T05:30:07.123+05:30',
      '2026-11-30T16:00:07.123-08:00',
      '2026-12-01t00:00:07.123z',
    ]) expect(timeOf(x), x).toBe(t);
    expect(timeOf('2026-12-01T00:00:07+00:00')).toBe(t - 123);
    expect(timeOf('2026-12-01T00:00Z')).toBe(t - 7123);
    expect(timeOf('2026-12-01T00:00:07.1')).toBe(t - 23);
  });

  it('is NaN only for what is not a time', () => {
    for (const x of ['', 'garbage', '2026-12-01', '2026-13-01T00:00:00Z', '2026-12-01T00:00:00+0', 'Mon, 01 Dec 2026 00:00:00 GMT']) expect(timeOf(x), x).toBeNaN();
    expect(timeOf(null as unknown as string)).toBeNaN();
  });
});

describe('runs', () => {
  it('a local run goes up only as a valid summary: a non-UUID id is skipped, firstClusters dropped', () => {
    const ok = summary(1);
    const marked = { ...summary(2), firstClusters: true as const };
    const legacy = summary(3, { id: 'run-3' });
    expect(runsToSend([ok, marked, legacy])).toEqual([ok, summary(2)]);
  });

  it('a room run never goes up', () => {
    const plain = summary(1);
    const room = { ...summary(2), room: { id: uuid(42), round: 1 } };
    expect(pushable(room)).toBe(false);
    expect(runsToSend([plain, room])).toEqual([plain]);
  });

  it('a run the database would refuse stays local, and so does a doc too large', () => {
    const ok = summary(1);
    expect(pushable(ok)).toBe(true);
    expect(pushable({ ...ok, durationMs: 600_001 })).toBe(false);
    expect(pushable({ ...ok, durationMs: 0 })).toBe(false);
    expect(pushable({ ...ok, durationMs: 15000.5 })).toBe(false);
    expect(pushable({ ...ok, endedAtMs: ok.durationMs + 1 })).toBe(false);
    expect(pushable({ ...ok, endedAtMs: -1 })).toBe(false);
    expect(pushable({ ...ok, score: Infinity })).toBe(false);
    expect(pushable({ ...ok, mouseName: 'x'.repeat(5000) })).toBe(false);
    expect(runsToSend([ok, { ...ok, id: uuid(9), durationMs: 700_000 }])).toEqual([ok]);
    expect(docPushable({ kind: 'finder', id: 'f', data: { a: 'x'.repeat(300_000) }, changedAt: iso(1), deleted: false })).toBe(false);
    expect(docPushable({ kind: 'finder', id: 'f', data: { a: 1 }, changedAt: iso(1), deleted: false })).toBe(true);
    expect(docPushable({ kind: 'finder', id: 'f', data: null, changedAt: iso(1), deleted: true })).toBe(true);
    expect(pushable({ ...ok, mouseName: 'a\u0000b' })).toBe(false);
    // The six characters backslash, u, 0, 0, 0, 0 are text like any other.
    expect(pushable({ ...ok, mouseName: 'a\\u0000b' })).toBe(true);
    expect(docPushable({ kind: 'preset', id: 'p', data: { name: '\\u0000' }, changedAt: iso(1), deleted: false })).toBe(true);
    expect(pushable({ ...ok, at: new Date(Date.UTC(10000, 0, 1)).toISOString() })).toBe(false);
    expect(pushable({ ...ok, at: '9999-12-31T23:59:59.999Z' })).toBe(true);
    expect(docPushable({ kind: 'finder', id: 'f', data: { note: 'x\u0000' }, changedAt: iso(1), deleted: false })).toBe(false);
    expect(docPushable({ kind: 'finder', id: 'f', data: { ['k\u0000']: 1 }, changedAt: iso(1), deleted: false })).toBe(false);
    expect(docPushable({ kind: 'finder', id: 'f', data: null, changedAt: '+010000-01-01T00:00:00.000Z', deleted: true })).toBe(false);
  });

  it('a pulled row: its +00:00 time is written as toISOString writes it', () => {
    const s = summary(1);
    expect(summaryOfRow(row({ ...s, at: '2026-12-01T00:00:01+00:00' }))).toEqual(s);
    expect(summaryOfRow(row({ ...s, at: '2026-12-01T00:00:01.250999+00:00' }))!.at).toBe('2026-12-01T00:00:01.250Z');
  });

  it('a pulled row with no rules stays a run of older rules', () => {
    const rest: Partial<RunSummary> = { ...summary(1) };
    delete rest.rules;
    const got = summaryOfRow(row({ ...rest, rules: null }));
    expect(got).not.toBeNull();
    expect('rules' in got!).toBe(false);
  });

  it('a pulled row that fails parseRunSummary is skipped', () => {
    expect(summaryOfRow(row({ ...summary(1), at: 'yesterday' }))).toBeNull();
    expect(summaryOfRow(row({ ...summary(1), drill: 'nope' }))).toBeNull();
    expect(summaryOfRow(row(null))).toBeNull();
  });
});

describe('playlistsToSend', () => {
  it('a playlist goes up only when every step run can go up', () => {
    const ok = playlist('l1', 1);
    const legacy = { ...playlist('l2', 2), steps: [{ ...playlist('l2', 2).steps[0], runId: 'run-7' }] };
    const empty = { ...playlist('l3', 3), steps: [] };
    const piped = playlist('l|4', 4);
    const sendable = new Set(runsToSend([summary(1), summary(7, { id: 'run-7' })]).map((r) => r.id));
    expect(playlistsToSend([ok, legacy, empty, piped], sendable)).toEqual([ok]);
  });
});

describe('groupDocs', () => {
  it('sorts a pull by kind: the newest settings, presets as they are, live finder sessions and playlists, finder tombstones', () => {
    const g = groupDocs([
      doc('settings', 'settings', { cm360: 1 }, iso(1)),
      doc('settings', 'settings', { cm360: 2 }, iso(3)),
      tomb('preset', 'p1', iso(1)),
      presetDoc(preset('p2', 1)),
      doc('finder', 'f1', finder('f1', 1), iso(1)),
      tomb('finder', 'f2', iso(2)),
      doc('playlist', 'l1', playlist('l1', 1), iso(1)),
    ]);
    expect(g.settings?.data).toEqual({ cm360: 2 });
    expect(g.presets.map((d) => d.id)).toEqual(['p1', 'p2']);
    expect(g.finder).toEqual([finder('f1', 1)]);
    expect(g.finderDeleted).toEqual(['f2']);
    expect(g.playlists).toEqual([playlist('l1', 1)]);
    expect([...g.ids.finder].sort()).toEqual(['f1', 'f2']);
    expect([...g.ids.playlist]).toEqual(['l1']);
  });

  it('a later doc of the same key replaces an earlier one (pages come in update order)', () => {
    const g = groupDocs([doc('finder', 'f1', finder('f1', 1), iso(1)), tomb('finder', 'f1', iso(2))]);
    expect(g.finder).toEqual([]);
    expect(g.finderDeleted).toEqual(['f1']);
  });

  it('a settings tombstone is not settings', () => {
    expect(groupDocs([tomb('settings', 'settings', iso(1))]).settings).toBeNull();
  });

  it('finder sessions and playlists that are not their shape, or whose id differs from the key, are skipped', () => {
    const g = groupDocs([
      doc('finder', 'f1', { ...finder('f1', 1), blocks: 'no' }, iso(1)),
      doc('finder', 'f2', finder('other', 1), iso(1)),
      doc('playlist', 'l1', { ...playlist('l1', 1), steps: [{ runId: 3 }] }, iso(1)),
      doc('playlist', 'l2', 'junk', iso(1)),
    ]);
    expect(g.finder).toEqual([]);
    expect(g.playlists).toEqual([]);
    expect([...g.ids.finder].sort()).toEqual(['f1', 'f2']);
  });
});

describe('tombstones and pruning', () => {
  it('a finder reset marks each session deleted', () => {
    expect(tombstones('finder', ['a', 'b'], iso(9))).toEqual([tomb('finder', 'a', iso(9)), tomb('finder', 'b', iso(9))]);
  });

  it('keeps the newest 10 finder sessions and 100 playlist plays, by when they were played', () => {
    expect([FINDER_KEEP, PLAYLIST_KEEP]).toEqual([10, 100]);
    const now = T0 + 1000 * 1000;
    const finders = Array.from({ length: 12 }, (_, i) => doc('finder', `f${i}`, finder(`f${i}`, i), iso(500 - i)));
    const plays = Array.from({ length: 101 }, (_, i) => doc('playlist', `l${i}`, playlist(`l${i}`, i), iso(1)));
    const keys = pruneKeys([...finders, ...plays, presetDoc(preset('p', 1)), doc('settings', 'settings', {}, iso(1))], now);
    expect(keys).toEqual([
      { kind: 'finder', id: 'f0' },
      { kind: 'finder', id: 'f1' },
      { kind: 'playlist', id: 'l0' },
    ]);
  });

  it('deletes tombstones older than 30 days, and no newer ones', () => {
    expect(TOMBSTONE_KEEP_MS).toBe(30 * 24 * 3600 * 1000);
    const now = T0 + TOMBSTONE_KEEP_MS + 10_000;
    const keys = pruneKeys([tomb('preset', 'old', iso(9)), tomb('finder', 'edge', iso(10)), tomb('preset', 'new', iso(11))], now);
    expect(keys).toEqual([{ kind: 'preset', id: 'old' }]);
  });

  it('a tombstone whose time cannot be read is never pruned', () => {
    expect(pruneKeys([tomb('preset', 'p', 'garbage')], T0 + 10 * TOMBSTONE_KEEP_MS)).toEqual([]);
  });

  it('a key judged by its last doc: an old tombstone replaced by a live doc is not pruned', () => {
    const now = T0 + TOMBSTONE_KEEP_MS + 1000 * 1000;
    expect(pruneKeys([tomb('preset', 'p', iso(0)), presetDoc(preset('p', 999))], now)).toEqual([]);
  });

  it('a key given twice counts once toward the cap and never pushes a distinct newer doc out', () => {
    const live = Array.from({ length: FINDER_KEEP }, (_, i) => doc('finder', `f${i}`, finder(`f${i}`, i), iso(1)));
    const again = doc('finder', 'f9', finder('f9', 9), iso(2));
    expect(pruneKeys([...live, again], T0 + 1000 * 1000)).toEqual([]);
  });

  it('tombstones do not count toward the finder cap', () => {
    const live = Array.from({ length: 10 }, (_, i) => doc('finder', `f${i}`, finder(`f${i}`, i), iso(1)));
    expect(pruneKeys([...live, tomb('finder', 'gone', iso(100))], T0 + 1000 * 1000)).toEqual([]);
  });
});

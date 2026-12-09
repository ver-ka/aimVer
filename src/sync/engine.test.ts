import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, Doc, Res, Ticket } from '../account/backend';
import { FakeBackend } from '../account/fake/backend';
import { PROVIDER_USERS, type FakeRun } from '../account/fake/state';
import type { OwnProfile } from '../account/profile';
import { humanRun, runCfg, summaryFor } from '../account/testing';
import { TICKET_TTL_MS } from '../account/ticket';
import { BLOCKS_PER_SESSION } from '../finder/plan';
import type { FinderBlockRecord } from '../finder/record';
import { BUILTIN_PRESETS, repairPreset, type Preset } from '../preset';
import { RULES_VERSION } from '../sim';
import {
  DEFAULT_SETTINGS,
  PRESETS_KEY,
  SETTINGS_KEY,
  clearFinder,
  listFinderSessions,
  listRuns,
  loadPresets,
  loadSettings,
  putSummaries,
  saveFinderSession,
  savePlaylist,
  saveRun,
  type FinderSession,
  type PlaylistResult,
  type RunSummary,
} from '../store';
import { getMeta, getStatus, setMeta } from './db';
import { SETTINGS_CHANGED_AT, SyncEngine, syncUserOf } from './engine';
import { onLocal, onRunStatus, setRunActive, type RunStatus } from './hooks';
import { SyncQueue } from './queue';
import { SUBMIT_GIVE_UP_MS } from './send';
import { QUOTA_DOC_MS } from './meta';
import { MAX_SUBMIT_BYTES } from '../account/wire';
import { putPlaylists } from '../store';
import { loadPerformance, setPerformance } from '../store/performance';

/** Set by a test: runs while the merge records the presets' common ids (an edit at that moment). */
const edit = vi.hoisted(() => ({ duringLocal: null as null | (() => void) }));
vi.mock('./db', async (importOriginal) => {
  const real = await importOriginal<typeof import('./db')>();
  return {
    ...real,
    setMeta: async (key: string, value: unknown) => {
      await real.setMeta(key, value);
      if (key === 'presetsLocal' && edit.duringLocal) {
        const run = edit.duringLocal;
        edit.duringLocal = null;
        run();
      }
    },
  };
});

/** Turned on by a test: the page "reloads" right after the presets are replaced (the write throws). */
const crash = vi.hoisted(() => ({ afterReplace: false }));
vi.mock('../app/custom/components/usePresets', async (importOriginal) => {
  const real = await importOriginal<typeof import('../app/custom/components/usePresets')>();
  return {
    ...real,
    replacePresets: (list: Parameters<typeof real.replacePresets>[0]) => {
      const ok = real.replacePresets(list);
      if (crash.afterReplace) {
        crash.afterReplace = false;
        throw new Error('reloaded');
      }
      return ok;
    },
  };
});

/** Turned on by a test: gzip answers more than a submission may carry. */
const oversize = vi.hoisted(() => ({ on: false }));
/** Set by a test: runs once the body is compressed, or while the log is encoded (a run starting then). */
const hook = vi.hoisted(() => ({ afterGzip: null as null | (() => void), duringEncode: null as null | (() => void) }));
vi.mock('../account/gzip', async (importOriginal) => {
  const real = await importOriginal<typeof import('../account/gzip')>();
  const { MAX_SUBMIT_BYTES: max } = await import('../account/wire');
  return {
    ...real,
    gzip: async (b: Uint8Array) => {
      const out = oversize.on ? new Uint8Array(max + 1) : await real.gzip(b);
      hook.afterGzip?.();
      return out;
    },
  };
});
vi.mock('../account/wire', async (importOriginal) => {
  const real = await importOriginal<typeof import('../account/wire')>();
  return {
    ...real,
    encodeLog: (...a: Parameters<typeof real.encodeLog>) => {
      hook.duringEncode?.();
      return real.encodeLog(...a);
    },
  };
});

const BOARD = { drill: 'gridshot', durationMs: 15000 } as const;
const ME = PROVIDER_USERS.discord;
const YOU = PROVIDER_USERS.google;

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const mapStorage = (): Store => {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

/** One device: its own IndexedDB and localStorage, made current by `use`. */
function device() {
  const idb = new IDBFactory();
  const local = new Map<string, string>();
  const storage = {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => void local.set(k, v),
    removeItem: (k: string) => void local.delete(k),
  };
  return {
    local,
    use() {
      vi.stubGlobal('indexedDB', idb);
      vi.stubGlobal('localStorage', storage);
    },
  };
}

let server: Store;
let fake: FakeBackend;
let clock: { now: number };

function engineOn(backend: Backend = fake): SyncEngine {
  return new SyncEngine({ backend, now: () => clock.now, later: () => () => undefined, rand: () => 0.5 });
}

function data<T>(r: Res<T, string>): T {
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

/** Signs `provider` in on the fake with a handle. */
async function player(provider: 'discord' | 'google', handle: string): Promise<string> {
  await fake.signIn(provider);
  data(await fake.claimHandle(handle));
  return PROVIDER_USERS[provider];
}

/** A ranked run on a fresh ticket, saved locally with its log (`idle` lowers its score). */
async function rankedRun(idle: [at: number, ms: number] | null = null): Promise<{ summary: RunSummary; ticket: Ticket }> {
  const [ticket] = data(await fake.tickets(BOARD, 1));
  const run = humanRun(runCfg('gridshot', 15000, ticket.seed), 3, idle);
  const summary = summaryFor(run);
  expect(await saveRun(summary, run.log)).toBe(true);
  return { summary, ticket };
}

/** An unranked local run with a log. */
async function localRun(seed: number, over: Partial<RunSummary> = {}): Promise<RunSummary> {
  const run = humanRun(runCfg('gridshot', 15000, seed), seed);
  const summary = summaryFor(run, over);
  expect(await saveRun(summary, run.log)).toBe(true);
  return summary;
}

const pending = (uid: string) => new SyncQueue({ send: async () => 'done', now: () => clock.now, later: () => () => undefined }).pending(uid);
const fakeRuns = (uid: string) => fake.control.get().runs.filter((r) => r.userId === uid);
const fakeDocs = (uid: string, kind?: Doc['kind']) => fake.control.get().docs.filter((d) => d.userId === uid && (kind === undefined || d.kind === kind));

function preset(name: string, updatedAt: string): Preset {
  return repairPreset({ ...BUILTIN_PRESETS[0], name, updatedAt, createdAt: updatedAt }, crypto.randomUUID(), updatedAt)!;
}

const flicks = () => ({ distanceDeg: [10, 12, 14], mtMs: [300, 320, 340], errDeg: [0.1, -0.1, 0], hit: [1, 1, 1] });

/** A complete session at the default settings' setup (800 dpi, no game), so it pools for the finder card. */
function finderSession(at: string): FinderSession {
  return {
    id: crypto.randomUUID(),
    at,
    rules: 2,
    seed: 1,
    centre: 34,
    ratio: 1.2,
    values: [30, 34, 38],
    order: [0, 1, 2],
    warmupLogId: null,
    blocks: Array.from({ length: BLOCKS_PER_SESSION }, (_, index) => ({ index, cm360: 30, unscored: 1, ...flicks(), returns: flicks(), complete: true }) as unknown as FinderBlockRecord),
    result: { state: 'found', cm360: 35 } as FinderSession['result'],
    mouseId: 'm',
    dpi: 800,
    raw: true,
    gameId: null,
  };
}

/** A played playlist of two gridshot steps, saved locally with its runs. */
async function localPlaylist(): Promise<PlaylistResult> {
  const id = crypto.randomUUID();
  const at = new Date(clock.now).toISOString();
  const runs = [7, 8].map((seed) => {
    const run = humanRun(runCfg('gridshot', 15000, seed), seed);
    return { summary: summaryFor(run, { playlistId: id }), log: run.log };
  });
  const result: PlaylistResult = {
    id,
    at,
    rules: RULES_VERSION,
    presetId: BUILTIN_PRESETS[0].id,
    presetHash: 'h',
    presetName: BUILTIN_PRESETS[0].name,
    preset: structuredClone(BUILTIN_PRESETS[0]) as Preset,
    seed: 1,
    steps: runs.map(({ summary }) => ({ runId: summary.id, drill: 'gridshot', plannedMs: 15000, endedAtMs: 15000, score: summary.score, hits: summary.hits, shots: summary.shots, accuracy: summary.accuracy })),
    mouseId: 'm',
    mouseName: 'mouse',
    dpi: 800,
    cm360: 34,
    gameId: null,
    raw: true,
  };
  expect(await savePlaylist(result, runs)).toBe(true);
  return result;
}

/** An account row as the database holds it. */
function accountRun(userId: string, summary: RunSummary): FakeRun {
  return { userId, summary, verified: false, held: false, hidden: false, logPath: null, updatedAt: new Date(clock.now).toISOString() };
}

function accountSummary(i: number): RunSummary {
  return {
    id: crypto.randomUUID(),
    at: new Date(Date.UTC(2026, 10, 1) + i * 1000).toISOString(),
    drill: 'gridshot',
    durationMs: 30000,
    seed: i,
    score: 1000 + i,
    hits: 90,
    shots: 100,
    accuracy: 0.9,
    mouseId: 'm',
    mouseName: 'mouse',
    dpi: 800,
    cm360: 34,
    gameId: null,
    raw: true,
    rules: RULES_VERSION,
  };
}

let here: ReturnType<typeof device>;

beforeEach(() => {
  clock = { now: Date.now() };
  server = mapStorage();
  fake = new FakeBackend(server);
  here = device();
  here.use();
});

afterEach(() => {
  vi.unstubAllGlobals();
  oversize.on = false;
});

describe('sync engine: ranked runs', () => {
  it('a ticketed run is submitted and its status recorded', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const { summary, ticket } = await rankedRun();
    fake.control.advance(20000);
    const seen: RunStatus[] = [];
    onRunStatus(summary.id, (s) => seen.push(s));
    await engine.local({ kind: 'run', summary, ticket });
    const [row] = fakeRuns(uid);
    expect(row.summary.id).toBe(summary.id);
    expect(row.verified).toBe(true);
    expect(row.logPath).not.toBeNull();
    const verified = { state: 'verified', rank: 1, total: 1, newBest: true };
    expect(seen).toEqual([verified]);
    expect(await getStatus(summary.id)).toEqual({ userId: uid, status: verified });
    expect(await pending(uid)).toBe(0);
  });

  it('a second, lower ranked run records newBest false', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const first = await rankedRun();
    fake.control.advance(20000);
    await engine.local({ kind: 'run', ...first });
    const second = await rankedRun([1000, 9000]);
    expect(second.summary.score).toBeLessThan(first.summary.score);
    fake.control.advance(20000);
    clock.now += 20000;
    await engine.local({ kind: 'run', ...second });
    expect((await getStatus(first.summary.id))?.status).toEqual({ state: 'verified', rank: 1, total: 1, newBest: true });
    expect((await getStatus(second.summary.id))?.status).toEqual({ state: 'verified', rank: 1, total: 1, newBest: false });
  });

  it('offline keeps it queued; back online it is sent once', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const { summary, ticket } = await rankedRun();
    fake.control.advance(20000);
    fake.control.set({ offline: true });
    await engine.local({ kind: 'run', summary, ticket });
    expect(await pending(uid)).toBe(1);
    expect(fake.control.get().submissions).toHaveLength(0);
    fake.control.set({ offline: false });
    clock.now += 3000;
    await engine.sync();
    await engine.sync();
    expect(fake.control.get().submissions).toHaveLength(1);
    expect(fakeRuns(uid).map((r) => r.verified)).toEqual([true]);
    expect(await pending(uid)).toBe(0);
  });

  it('a run submitted after two hours ends unverified and leaves the queue', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const { summary, ticket } = await rankedRun();
    fake.control.set({ offline: true });
    await engine.local({ kind: 'run', summary, ticket });
    expect(await pending(uid)).toBe(1);
    fake.control.set({ offline: false });
    fake.control.advance(TICKET_TTL_MS + 60_000);
    clock.now += TICKET_TTL_MS + 60_000;
    await engine.sync();
    expect(fakeRuns(uid).map((r) => [r.summary.id, r.verified])).toEqual([[summary.id, false]]);
    expect((await getStatus(summary.id))?.status).toEqual({ state: 'unverified' });
    expect(await pending(uid)).toBe(0);
  });

  it('a submit refused for good, or still failing past its ticket, goes up as an unverified summary', async () => {
    const uid = await player('discord', 'player');
    let answer: 'rejected' | 'failed' = 'rejected';
    const stub = Object.create(fake) as FakeBackend;
    stub.submit = async () => ({ ok: false, error: answer });
    const engine = engineOn(stub);
    engine.setUser(uid);
    await engine.sync();
    const first = await rankedRun();
    await engine.local({ kind: 'run', ...first });
    expect(fakeRuns(uid).map((r) => [r.summary.id, r.verified])).toEqual([[first.summary.id, false]]);
    expect(await pending(uid)).toBe(0);

    answer = 'failed';
    const second = await rankedRun();
    await engine.local({ kind: 'run', ...second });
    expect(await pending(uid)).toBe(1);
    clock.now = second.ticket.iat + TICKET_TTL_MS + 3_600_000;
    await engine.sync();
    expect(fakeRuns(uid).map((r) => r.summary.id)).toEqual([first.summary.id, second.summary.id]);
    expect((await getStatus(second.summary.id))?.status).toEqual({ state: 'unverified' });
    expect(await pending(uid)).toBe(0);
  });

  it('a pruned log falls back to an unverified summary', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const [ticket] = data(await fake.tickets(BOARD, 1));
    const summary = summaryFor(humanRun(runCfg('gridshot', 15000, ticket.seed), 3));
    expect(await putSummaries([summary])).toBe(true);
    fake.control.advance(20000);
    await engine.local({ kind: 'run', summary, ticket });
    expect(fakeRuns(uid).map((r) => [r.summary.id, r.verified])).toEqual([[summary.id, false]]);
    expect(fake.control.get().submissions).toHaveLength(0);
    expect(await pending(uid)).toBe(0);
  });
});

describe('sync engine: first sign-in', () => {
  it('first sign-in with an empty account uploads everything', async () => {
    const runs = [await localRun(1), await localRun(2)];
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, cm360: 40 }));
    const presets = [preset('one', '2026-11-01T00:00:00.000Z'), preset('two', '2026-11-02T00:00:00.000Z')];
    localStorage.setItem(PRESETS_KEY, JSON.stringify(presets));
    const sessions = [finderSession('2026-11-03T00:00:00.000Z'), finderSession('2026-11-04T00:00:00.000Z')];
    for (const s of sessions) expect(await saveFinderSession(s)).toBe(true);
    const playlist = await localPlaylist();

    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();

    const ids = [...runs.map((r) => r.id), ...playlist.steps.map((s) => s.runId)];
    expect(fakeRuns(uid).map((r) => r.summary.id).sort()).toEqual(ids.sort());
    expect(fakeRuns(uid).every((r) => !r.verified)).toBe(true);
    expect(fake.control.get().submissions).toHaveLength(0);
    expect(fakeDocs(uid, 'settings').map((d) => (d.data as { cm360: number }).cm360)).toEqual([40]);
    expect(fakeDocs(uid, 'preset').map((d) => d.id).sort()).toEqual(presets.map((p) => p.id).sort());
    expect(fakeDocs(uid, 'finder').map((d) => d.id).sort()).toEqual(sessions.map((s) => s.id).sort());
    expect(fakeDocs(uid, 'playlist').map((d) => d.id)).toEqual([playlist.id]);
    const profile = fake.control.get().profiles.find((p) => p.id === uid)!;
    expect(profile.setup).toMatchObject({ cm360: 40 });
    // the finder's sessions sync, but its result is never on the profile
    expect(profile.finder).toBeNull();
    expect(await getMeta(`merged:${uid}`)).toBe(true);
    expect(await pending(uid)).toBe(0);
  });

  it('first sign-in with an account that has settings takes them', async () => {
    const uid = await player('discord', 'player');
    const shared = accountSummary(1);
    const theirs = [shared, accountSummary(2)];
    const changedAt = '2026-11-20T10:00:00.000Z';
    fake.control.set({
      runs: theirs.map((s) => accountRun(uid, s)),
      docs: [{ kind: 'settings', id: 'settings', data: { ...DEFAULT_SETTINGS, cm360: 50 }, changedAt, deleted: false, userId: uid, updatedAt: changedAt }],
    });
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, cm360: 40 }));
    const mine = [await localRun(1), await localRun(2)];
    expect(await putSummaries([shared])).toBe(true);

    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();

    expect(loadSettings().cm360).toBe(50);
    expect(await getMeta(SETTINGS_CHANGED_AT)).toBe(changedAt);
    const local = (await listRuns()).map((r) => r.id);
    expect(local.sort()).toEqual([...mine, ...theirs].map((r) => r.id).sort());
    expect(new Set(local).size).toBe(local.length);
    expect(fakeRuns(uid).map((r) => r.summary.id).sort()).toEqual([...mine, ...theirs].map((r) => r.id).sort());
    expect(fakeDocs(uid, 'settings').map((d) => (d.data as { cm360: number }).cm360)).toEqual([50]);
  });

  it('1001 account runs all land locally', async () => {
    const uid = await player('discord', 'player');
    const theirs = Array.from({ length: 1001 }, (_, i) => accountSummary(i));
    fake.control.set({ runs: theirs.map((s) => accountRun(uid, s)) });
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const local = await listRuns();
    expect(local).toHaveLength(1001);
    expect(new Set(local.map((r) => r.id))).toEqual(new Set(theirs.map((r) => r.id)));
  }, 30_000);

  it('a second user on the device uploads none of the first user\'s runs, and the local count does not change', async () => {
    await localRun(1);
    await localRun(2);
    const a = await player('discord', 'first');
    fake.control.set({ runs: [...fake.control.get().runs, accountRun(a, accountSummary(1))] });
    const engine = engineOn();
    engine.setUser(a);
    await engine.sync();
    expect(fakeRuns(a)).toHaveLength(3);
    expect(await listRuns()).toHaveLength(3);

    await fake.signOut();
    engine.setUser(null);
    const b = await player('google', 'second');
    engine.setUser(b);
    await engine.sync();
    expect(b).toBe(YOU);
    expect(fakeRuns(b)).toHaveLength(0);
    expect(fakeRuns(a)).toHaveLength(3);
    expect(await listRuns()).toHaveLength(3);
  });
});

describe('sync engine: catching up', () => {
  it('runs played while signed out go up the next time the player signs in', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    engine.setUser(null);
    const offline = await localRun(4);
    const session = finderSession('2026-11-05T00:00:00.000Z');
    expect(await saveFinderSession(session)).toBe(true);
    const p = preset('later', '2026-11-06T00:00:00.000Z');
    localStorage.setItem(PRESETS_KEY, JSON.stringify([p]));
    await engine.local({ kind: 'run', summary: offline, ticket: null });
    expect(fakeRuns(uid)).toHaveLength(0);

    engine.setUser(uid);
    await engine.sync();
    expect(fakeRuns(uid).map((r) => r.summary.id)).toEqual([offline.id]);
    expect(fakeDocs(uid, 'finder').map((d) => d.id)).toEqual([session.id]);
    expect(fakeDocs(uid, 'preset').map((d) => d.id)).toEqual([p.id]);
    expect(await pending(uid)).toBe(0);
    // Caught up once per sign-in: nothing is sent again.
    clock.now += 61_000;
    await engine.sync();
    expect(fakeRuns(uid)).toHaveLength(1);
  });

  it('a first sign-in with 2000 local runs sends them in 4 requests', async () => {
    expect(await putSummaries(Array.from({ length: 2000 }, (_, i) => accountSummary(i)))).toBe(true);
    const uid = await player('discord', 'player');
    let calls = 0;
    const counting = Object.create(fake) as FakeBackend;
    counting.pushRuns = (runs) => {
      calls++;
      return fake.pushRuns(runs);
    };
    const engine = engineOn(counting);
    engine.setUser(uid);
    await engine.sync();
    expect(fakeRuns(uid)).toHaveLength(2000);
    expect(calls).toBe(4);
    expect(await pending(uid)).toBe(0);
  }, 30_000);

  it('a pull that wrote rows tells the pages; one that wrote none does not', async () => {
    const uid = await player('discord', 'player');
    const seen: string[] = [];
    const off = onLocal((c) => seen.push(c.kind));
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    expect(seen).toEqual([]);
    fake.control.set({ runs: [accountRun(uid, accountSummary(1))] });
    clock.now += 61_000;
    await engine.sync();
    expect(seen).toEqual(['pulled']);
    clock.now += 61_000;
    await engine.sync();
    expect(seen).toEqual(['pulled']);
    off();
  });

  it('a batch the account has no room for holds the player\'s runs for a day, then they go', async () => {
    expect(await putSummaries(Array.from({ length: 600 }, (_, i) => accountSummary(i)))).toBe(true);
    const uid = await player('discord', 'player');
    let calls = 0;
    const full = Object.create(fake) as FakeBackend;
    full.pushRuns = async () => (calls++, { ok: false, error: 'quota' });
    const engine = engineOn(full);
    engine.setUser(uid);
    await engine.sync();
    expect(calls).toBe(1);
    // Kept, not dropped: both batches wait out the flag.
    expect(await pending(uid)).toBe(2);
    expect(await getMeta(`quota-run:${uid}`)).toEqual(expect.any(Number));
    // A day on, the flag has run out and the room is there: they go.
    full.pushRuns = (runs) => fake.pushRuns(runs);
    clock.now += QUOTA_DOC_MS + 1;
    await engine.sync();
    expect(await pending(uid)).toBe(0);
    expect(fakeRuns(uid)).toHaveLength(600);
    // A bulk test, as the 1001- and 2000-run ones: 600 rows through the IndexedDB fake take under a second
    // alone and have taken over 5 s beside the database suites.
  }, 30_000);

  it('a first sign-in past the day-0 allowance lands 5000, holds the rest a day, then sends them', async () => {
    expect(await putSummaries(Array.from({ length: 6000 }, (_, i) => accountSummary(i)))).toBe(true);
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    // The batch that crosses the allowance landed nothing; the runs before it did.
    expect(fakeRuns(uid)).toHaveLength(5000);
    expect(await getMeta(`quota-run:${uid}`)).toEqual(expect.any(Number));
    expect(await pending(uid)).toBeGreaterThan(0);
    // A day on (the engine's clock and the fake's), the allowance has grown and the rest goes.
    clock.now += QUOTA_DOC_MS + 1;
    fake.control.advance(QUOTA_DOC_MS + 1);
    await engine.sync();
    expect(fakeRuns(uid)).toHaveLength(6000);
    expect(await pending(uid)).toBe(0);
    expect(await listRuns()).toHaveLength(6000);
  }, 120_000);

  it('a full database (capacity) holds each job a while, with no flag, and drops nothing', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    fake.control.set({ capacityFull: true });
    await engine.local({ kind: 'run', summary: await localRun(3), ticket: null });
    localStorage.setItem(PRESETS_KEY, JSON.stringify([preset('one', '2026-11-01T00:00:00.000Z')]));
    await engine.local({ kind: 'presets' });
    expect(fakeRuns(uid)).toEqual([]);
    expect(fakeDocs(uid, 'preset')).toEqual([]);
    expect(await getMeta(`quota-run:${uid}`)).toBeNull();
    expect(await getMeta(`quota-doc:${uid}`)).toBeNull();
    expect(await pending(uid)).toBe(2);
    fake.control.set({ capacityFull: false });
    clock.now += QUOTA_DOC_MS + 1;
    await engine.sync();
    expect(fakeRuns(uid)).toHaveLength(1);
    expect(fakeDocs(uid, 'preset')).toHaveLength(1);
    expect(await pending(uid)).toBe(0);
  });
});

describe('sync engine: gate and finder', () => {
  it('signed out or without a handle nothing is sent', async () => {
    await localRun(1);
    const engine = engineOn();
    engine.setUser(null);
    await engine.sync();
    await fake.signIn('discord');
    const { summary, ticket } = { summary: await localRun(2), ticket: null };
    await engine.local({ kind: 'run', summary, ticket });
    await engine.local({ kind: 'settings' });
    await engine.local({ kind: 'presets' });
    expect(fake.control.get().runs).toHaveLength(0);
    expect(fake.control.get().docs).toHaveLength(0);
    expect(await pending(ME)).toBe(0);

    const user = { id: ME, avatarUrl: null, provider: null };
    expect(syncUserOf({ state: 'claim', user })).toEqual({ userId: null, signedOut: false, session: ME });
    expect(syncUserOf({ state: 'offline', user })).toEqual({ userId: null, signedOut: false, session: ME });
    expect(syncUserOf({ state: 'loading' })).toEqual({ userId: null, signedOut: false, session: undefined });
    expect(syncUserOf({ state: 'out' })).toEqual({ userId: null, signedOut: true, session: null });
    expect(syncUserOf({ state: 'off' })).toEqual({ userId: null, signedOut: true, session: undefined });
    expect(syncUserOf({ state: 'in', user, profile: {} as OwnProfile })).toEqual({ userId: ME, signedOut: false, session: ME });
  });

  it('a finder reset removes the account\'s sessions, and a second device\'s pull deletes them locally', async () => {
    const uid = await player('discord', 'player');
    const one = engineOn();
    one.setUser(uid);
    await one.sync();
    const sessions = [finderSession('2026-11-03T00:00:00.000Z'), finderSession('2026-11-04T00:00:00.000Z')];
    for (const s of sessions) {
      expect(await saveFinderSession(s)).toBe(true);
      await one.local({ kind: 'finder', id: s.id });
    }
    expect(fakeDocs(uid, 'finder').filter((d) => !d.deleted)).toHaveLength(2);

    const other = device();
    other.use();
    const two = engineOn(new FakeBackend(server));
    two.setUser(uid);
    await two.sync();
    expect(await listFinderSessions()).toHaveLength(2);

    here.use();
    const ids = (await listFinderSessions()).map((s) => s.id);
    expect(await clearFinder()).toBe(true);
    clock.now += 1000;
    await one.local({ kind: 'finder-reset', ids });
    expect(fakeDocs(uid, 'finder').map((d) => d.deleted)).toEqual([true, true]);
    expect(fake.control.get().profiles[0].finder).toBeNull();

    other.use();
    clock.now += 61_000;
    await two.sync();
    expect(await listFinderSessions()).toHaveLength(0);
  });

  it('the server keeps the newest 10 finder sessions, pruned at most once a day', async () => {
    const uid = await player('discord', 'player');
    const docOf = (s: FinderSession) => ({ kind: 'finder' as const, id: s.id, data: s, changedAt: s.at, deleted: false, userId: uid, updatedAt: s.at });
    const twelve = Array.from({ length: 12 }, (_, i) => finderSession(new Date(Date.UTC(2026, 10, 1 + i)).toISOString()));
    fake.control.set({ docs: twelve.map(docOf) });
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    expect(fakeDocs(uid, 'finder').map((d) => d.id).sort()).toEqual(twelve.slice(2).map((s) => s.id).sort());
    expect(await listFinderSessions()).toHaveLength(12);

    const more = finderSession('2026-11-30T00:00:00.000Z');
    fake.control.set({ docs: [...fake.control.get().docs, docOf(more)] });
    clock.now += 61_000;
    await engine.sync();
    expect(fakeDocs(uid, 'finder')).toHaveLength(11);
    clock.now += 86_400_000;
    await engine.sync();
    expect(fakeDocs(uid, 'finder')).toHaveLength(10);
    expect(await listFinderSessions()).toHaveLength(13);
  });

  it('presets changed while signed in go up; removed ones as tombstones', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const [a, b] = [preset('a', '2026-11-01T00:00:00.000Z'), preset('b', '2026-11-02T00:00:00.000Z')];
    localStorage.setItem(PRESETS_KEY, JSON.stringify([a, b]));
    await engine.local({ kind: 'presets' });
    expect(fakeDocs(uid, 'preset').map((d) => d.id).sort()).toEqual([a.id, b.id].sort());
    localStorage.setItem(PRESETS_KEY, JSON.stringify([a]));
    clock.now += 1000;
    await engine.local({ kind: 'presets' });
    expect(fakeDocs(uid, 'preset').find((d) => d.id === b.id)?.deleted).toBe(true);
    expect(fakeDocs(uid, 'preset').find((d) => d.id === a.id)?.deleted).toBe(false);
    expect(loadPresets().map((p) => p.id)).toEqual([a.id]);
  });
});

/** Engines whose timers are kept, to be fired by the test. */
function timedEngine(backend: Backend = fake) {
  const timers: { ms: number; cb: () => void; live: boolean }[] = [];
  const engine = new SyncEngine({
    backend,
    now: () => clock.now,
    later: (ms, cb) => {
      const t = { ms, cb, live: true };
      timers.push(t);
      return () => void (t.live = false);
    },
    rand: () => 0.5,
  });
  return { engine, timers };
}

/** Sends until the queue is empty (or `max` rounds), moving the clock past every backoff. */
async function drainAll(engine: SyncEngine, uid: string, max = 40): Promise<void> {
  for (let i = 0; i < max && (await pending(uid)) > 0; i++) {
    clock.now += 600_000;
    await engine.sync();
  }
}

describe('sync engine: fix round', () => {
  it('a deleted account\'s rows are never adopted by the next account, and the local count does not change', async () => {
    await localRun(1);
    await localRun(2);
    const a = await player('discord', 'first');
    const engine = engineOn();
    engine.setUser(a);
    await engine.sync();
    expect(fakeRuns(a)).toHaveLength(2);
    expect(data(await fake.deleteAccount())).toBeNull();
    await engine.local({ kind: 'account-deleted', userId: a });
    engine.setUser(null);
    expect(await getMeta(`merged:${a}`)).toBeNull();

    const b = await player('google', 'second');
    engine.setUser(b);
    await engine.sync();
    expect(fakeRuns(b)).toHaveLength(0);
    expect(await listRuns()).toHaveLength(2);
    expect(await pending(b)).toBe(0);
  });

  it('a 500-run batch with one row the database refuses sends the other 499 and leaves the queue', async () => {
    const runs = Array.from({ length: 500 }, (_, i) => accountSummary(i));
    runs[250] = { ...runs[250], durationMs: 700_000 };
    expect(await putSummaries(runs)).toBe(true);
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    await engine.local({ kind: 'playlist', id: crypto.randomUUID(), runIds: runs.map((r) => r.id) });
    expect(fakeRuns(uid)).toHaveLength(499);
    expect(fakeRuns(uid).some((r) => r.summary.id === runs[250].id)).toBe(false);
    expect(await pending(uid)).toBe(0);
  }, 30_000);

  it('a batch the database refuses is split until only the refused run is left, which is dropped', async () => {
    const runs = Array.from({ length: 8 }, (_, i) => accountSummary(i));
    expect(await putSummaries(runs)).toBe(true);
    const poison = runs[5].id;
    const uid = await player('discord', 'player');
    const picky = Object.create(fake) as FakeBackend;
    picky.pushRuns = async (list) => (list.some((r) => r.id === poison) ? { ok: false, error: 'invalid' } : fake.pushRuns(list));
    const engine = engineOn(picky);
    engine.setUser(uid);
    await engine.sync();
    await drainAll(engine, uid);
    expect(fakeRuns(uid).map((r) => r.summary.id).sort()).toEqual(runs.filter((r) => r.id !== poison).map((r) => r.id).sort());
    expect(await pending(uid)).toBe(0);
    expect((await listRuns()).map((r) => r.id)).toContain(poison);
  });

  it('a doc the database refuses is dropped', async () => {
    const uid = await player('discord', 'player');
    const picky = Object.create(fake) as FakeBackend;
    picky.pushDocs = async () => ({ ok: false, error: 'invalid' });
    const engine = engineOn(picky);
    engine.setUser(uid);
    await engine.sync();
    await drainAll(engine, uid);
    expect(await pending(uid)).toBe(0);
  });

  it('a long run of failed and offline answers never drops anything', async () => {
    const runs = Array.from({ length: 3 }, (_, i) => accountSummary(i));
    expect(await putSummaries(runs)).toBe(true);
    const session = finderSession('2026-11-03T00:00:00.000Z');
    expect(await saveFinderSession(session)).toBe(true);
    const uid = await player('discord', 'player');
    let down = 40;
    const flaky = Object.create(fake) as FakeBackend;
    const answer = <T,>(real: () => Promise<T>) => (down-- > 0 ? Promise.resolve({ ok: false, error: down % 2 ? 'failed' : 'offline' } as const) : real());
    flaky.pushRuns = (list) => answer(() => fake.pushRuns(list));
    flaky.pushDocs = (docs) => answer(() => fake.pushDocs(docs));
    flaky.updateProfile = (patch) => answer(() => fake.updateProfile(patch));
    const engine = engineOn(flaky);
    engine.setUser(uid);
    await engine.sync();
    await drainAll(engine, uid, 200);
    expect(down).toBeLessThan(0);
    expect(fakeRuns(uid)).toHaveLength(3);
    expect(fakeDocs(uid, 'finder').map((d) => d.id)).toEqual([session.id]);
    expect(fakeDocs(uid, 'settings')).toHaveLength(1);
    expect(await pending(uid)).toBe(0);
  });

  it('the finder card counts only this player\'s sessions, and a reset tombstones only those', async () => {
    const a = await player('discord', 'first');
    const engine = engineOn();
    engine.setUser(a);
    await engine.sync();
    const theirs = finderSession('2026-11-10T00:00:00.000Z');
    expect(await saveFinderSession(theirs)).toBe(true);
    await engine.local({ kind: 'finder', id: theirs.id });
    await fake.signOut();
    engine.setUser(null);

    const b = await player('google', 'second');
    engine.setUser(b);
    await engine.sync();
    expect(fake.control.get().profiles.find((p) => p.id === b)!.finder).toBeNull();
    expect(fakeDocs(b, 'finder')).toHaveLength(0);
    expect(await clearFinder()).toBe(true);
    await engine.local({ kind: 'finder-reset', ids: [theirs.id] });
    expect(fakeDocs(b, 'finder')).toHaveLength(0);
    expect(fakeDocs(a, 'finder').map((d) => d.deleted)).toEqual([false]);
  });

  it("the finder's result is never sent to the profile, and one an older version sent is cleared", async () => {
    expect(await saveFinderSession(finderSession('2026-11-03T00:00:00.000Z'))).toBe(true);
    const uid = await player('discord', 'player');
    // an older version put a finder card on this profile
    fake.control.set({ profiles: fake.control.get().profiles.map((p) => (p.id === uid ? { ...p, finder: { state: 'found', cm360: 35 } } : p)) });
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const profile = () => fake.control.get().profiles.find((p) => p.id === uid)!;
    expect(profile().finder).toBeNull();
    expect(profile().setup).toMatchObject({ cm360: DEFAULT_SETTINGS.cm360 });
    // a settings change re-sends the setup card, still with no finder card
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, mice: [{ id: 'default', name: 'mouse', dpi: 1600 }] }));
    await engine.local({ kind: 'settings' });
    expect(profile().setup).toMatchObject({ dpi: 1600 });
    expect(profile().finder).toBeNull();
  });

  it('a submit held by the daily cap past its give-up time goes up unverified', async () => {
    const uid = await player('discord', 'player');
    const capped = Object.create(fake) as FakeBackend;
    capped.submit = async () => ({ ok: false, error: 'daily_cap' });
    const engine = engineOn(capped);
    engine.setUser(uid);
    await engine.sync();
    const run = await rankedRun();
    await engine.local({ kind: 'run', ...run });
    expect(await pending(uid)).toBe(1);
    clock.now += SUBMIT_GIVE_UP_MS + 1;
    await engine.sync();
    expect(fakeRuns(uid).map((r) => [r.summary.id, r.verified])).toEqual([[run.summary.id, false]]);
    expect(await pending(uid)).toBe(0);
  });

  it('a log too large to submit goes up as an unverified summary', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const run = await rankedRun();
    fake.control.advance(20000);
    oversize.on = true;
    expect(MAX_SUBMIT_BYTES).toBeGreaterThan(0);
    await engine.local({ kind: 'run', ...run });
    expect(fakeRuns(uid).map((r) => r.verified)).toEqual([false]);
    expect(fake.control.get().submissions).toHaveLength(0);
    expect((await getStatus(run.summary.id))?.status).toEqual({ state: 'unverified' });
  });

  it('a run on another player\'s ticket goes to that player, not to the one signed in', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const run = await rankedRun();
    await engine.local({ kind: 'run', summary: run.summary, ticket: { ...run.ticket, uid: YOU } });
    expect(fakeRuns(uid)).toEqual([]);
    expect(fake.control.get().submissions).toHaveLength(0);
    // Recorded as the ticket's player's and queued under them, so no catch-up hands it to this one.
    expect((await getStatus(run.summary.id)) ?? null).toBeNull();
    expect(await pending(YOU)).toBe(1);
    expect(await pending(uid)).toBe(0);
    engine.setUser(null);
    engine.setUser(uid);
    await engine.sync();
    expect(fakeRuns(uid)).toEqual([]);
  });

  it('a run finished while the player has a session but is not in yet is recorded as theirs and goes up once they are', async () => {
    await fake.signIn('discord');
    const engine = engineOn();
    engine.setSession(ME);
    engine.setUser(null, false);
    const summary = await localRun(5);
    await engine.local({ kind: 'run', summary, ticket: null });
    expect(fakeRuns(ME)).toEqual([]);
    expect(await pending(ME)).toBe(1);
    // Another player signing in on this device later never gets it.
    await fake.signOut();
    engine.setSession(null);
    const you = await player('google', 'other');
    engine.setSession(you);
    engine.setUser(you);
    await engine.sync();
    expect(fakeRuns(you)).toEqual([]);
    await fake.signOut();
    engine.setUser(null);
    // Back as the first player, with a handle now: it goes up.
    await player('discord', 'first');
    engine.setSession(ME);
    engine.setUser(ME);
    await engine.sync();
    expect(fakeRuns(ME).map((r) => r.summary.id)).toEqual([summary.id]);
  });

  it('a job of a player whose session the backend no longer holds waits', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    // Another tab switched the session; this engine has not heard yet.
    await fake.signIn('google');
    await engine.local({ kind: 'run', summary: await localRun(6), ticket: null });
    expect(fake.control.get().runs).toEqual([]);
    expect(await pending(uid)).toBe(1);
  });

  it('a full account stops docs for a day', async () => {
    const uid = await player('discord', 'player');
    let full = true;
    let pushes = 0;
    const b = Object.create(fake) as FakeBackend;
    b.pushDocs = async (docs) => (pushes++, full ? { ok: false, error: 'quota' } : fake.pushDocs(docs));
    const engine = engineOn(b);
    engine.setUser(uid);
    await engine.sync();
    const first = pushes;
    expect(first).toBe(1);
    expect(await getMeta(`quota-doc:${uid}`)).toEqual(expect.any(Number));
    full = false;
    await engine.local({ kind: 'settings' });
    expect(pushes).toBe(first);
    // Held, not dropped, until the window ends.
    expect(await pending(uid)).toBeGreaterThan(0);
    clock.now += 86_400_000;
    await engine.local({ kind: 'settings' });
    expect(pushes).toBe(first + 1);
    expect(fakeDocs(uid, 'settings')).toHaveLength(1);
  });

  it('catch-up sends the newest 100 playlist plays and keeps the rest from trickling up', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    engine.setUser(null);
    const runs = Array.from({ length: 101 }, (_, i) => accountSummary(i));
    expect(await putSummaries(runs)).toBe(true);
    const plays: PlaylistResult[] = runs.map((r, i) => ({
      id: crypto.randomUUID(),
      at: new Date(Date.UTC(2026, 10, 1) + i * 60_000).toISOString(),
      rules: RULES_VERSION,
      presetId: BUILTIN_PRESETS[0].id,
      presetHash: 'h',
      presetName: 'p',
      preset: structuredClone(BUILTIN_PRESETS[0]) as Preset,
      seed: 1,
      steps: [{ runId: r.id, drill: 'gridshot', plannedMs: 30000, endedAtMs: 30000, score: r.score, hits: r.hits, shots: r.shots, accuracy: r.accuracy }],
      mouseId: 'm',
      mouseName: 'mouse',
      dpi: 800,
      cm360: 34,
      gameId: null,
      raw: true,
    }));
    expect(await putPlaylists(plays)).toEqual([]);
    engine.setUser(uid);
    await engine.sync();
    expect(fakeDocs(uid, 'playlist')).toHaveLength(100);
    expect(fakeDocs(uid, 'playlist').some((d) => d.id === plays[0].id)).toBe(false);
    clock.now += 61_000;
    engine.setUser(null);
    engine.setUser(uid);
    await engine.sync();
    expect(fakeDocs(uid, 'playlist')).toHaveLength(100);
    // A bulk test (101 runs and 101 plays): about 0.7 s alone, over 4 s beside the database suites.
  }, 30_000);

  it('nothing is sent or pulled while a run is live; it carries on when the run ends', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    engine.setPaused(true);
    const s = await localRun(3);
    await engine.local({ kind: 'run', summary: s, ticket: null });
    await engine.sync();
    expect(fakeRuns(uid)).toHaveLength(0);
    expect(await pending(uid)).toBe(1);
    engine.setPaused(false);
    await engine.sync();
    expect(fakeRuns(uid)).toHaveLength(1);
  });

  it('settings changed while signed out go up at the next sign-in, and an older account doc does not replace them', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    engine.setUser(null);
    const older = new Date(clock.now + 1000).toISOString();
    clock.now += 5000;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, cm360: 44 }));
    await engine.local({ kind: 'settings' });
    // Another device's change, made before this one, lands on the account meanwhile.
    fake.control.set({
      docs: fake.control.get().docs.map((d) => (d.kind === 'settings' ? { ...d, data: { ...DEFAULT_SETTINGS, cm360: 20 }, changedAt: older, updatedAt: new Date(Date.now() + 60_000).toISOString() } : d)),
    });
    clock.now += 61_000;
    engine.setUser(uid);
    await engine.sync();
    expect(loadSettings().cm360).toBe(44);
    expect(fakeDocs(uid, 'settings').map((d) => (d.data as { cm360: number }).cm360)).toEqual([44]);
    expect(await getMeta('settingsDirty')).toBe(false);
  });

  it('settings taken from the account are not sent back (S10)', async () => {
    const uid = await player('discord', 'player');
    const changedAt = '2026-11-20T10:00:00.000Z';
    fake.control.set({ docs: [{ kind: 'settings', id: 'settings', data: { ...DEFAULT_SETTINGS, cm360: 50 }, changedAt, deleted: false, userId: uid, updatedAt: changedAt }] });
    const seen: string[] = [];
    const off = onLocal((c) => seen.push(c.kind));
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    off();
    expect(loadSettings().cm360).toBe(50);
    expect(seen).not.toContain('settings');
    expect(fakeDocs(uid, 'settings')[0].changedAt).toBe(changedAt);
  });

  it('local presets the 50 cap drops go up before they are dropped, and never as tombstones', async () => {
    const uid = await player('discord', 'player');
    const day = (d: number) => new Date(Date.UTC(2026, 9, 1 + d)).toISOString();
    const mine = Array.from({ length: 30 }, (_, i) => preset(`mine ${i}`, day(i)));
    const theirs = Array.from({ length: 30 }, (_, i) => preset(`theirs ${i}`, day(40 + i)));
    localStorage.setItem(PRESETS_KEY, JSON.stringify(mine));
    fake.control.set({ docs: theirs.map((p) => ({ kind: 'preset' as const, id: p.id, data: p, changedAt: p.updatedAt, deleted: false, userId: uid, updatedAt: p.updatedAt })) });
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    expect(loadPresets()).toHaveLength(50);
    expect(fakeDocs(uid, 'preset')).toHaveLength(60);
    expect(fakeDocs(uid, 'preset').every((d) => !d.deleted)).toBe(true);
    // A later change while signed in does not take the dropped ones for removals.
    await engine.local({ kind: 'presets' });
    expect(fakeDocs(uid, 'preset').every((d) => !d.deleted)).toBe(true);
  });

  it('a failed first sync is tried once more a minute on', async () => {
    const uid = await player('discord', 'player');
    await localRun(1);
    fake.control.set({ offline: true });
    const { engine, timers } = timedEngine();
    engine.setUser(uid);
    await engine.sync();
    const retry = timers.filter((t) => t.live && t.ms === 60_000);
    expect(retry).toHaveLength(1);
    fake.control.set({ offline: false });
    clock.now += 60_000;
    retry[0].cb();
    await engine.sync();
    expect(await getMeta(`merged:${uid}`)).toBe(true);
    expect(fakeRuns(uid)).toHaveLength(1);
  });

  it('a pulled playlist waits for its runs at most 7 days', async () => {
    const uid = await player('discord', 'player');
    const play = { id: crypto.randomUUID(), at: '2026-11-01T00:00:00.000Z', rules: RULES_VERSION, steps: [{ runId: crypto.randomUUID() }] };
    fake.control.set({ docs: [{ kind: 'playlist', id: play.id, data: play, changedAt: play.at, deleted: false, userId: uid, updatedAt: play.at }] });
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    expect(await getMeta<unknown[]>(`playlistsWaiting:${uid}`)).toHaveLength(1);
    clock.now += 8 * 86_400_000;
    await engine.sync();
    expect(await getMeta<unknown[]>(`playlistsWaiting:${uid}`)).toEqual([]);
  });
});

describe('sync engine: fix round 3', () => {
  it('another account\'s merge cutting a player\'s presets never makes that player send tombstones', async () => {
    const a = await player('discord', 'first');
    const day = (d: number) => new Date(Date.UTC(2026, 9, 1 + d)).toISOString();
    const mine = Array.from({ length: 30 }, (_, i) => preset(`a ${i}`, day(i)));
    localStorage.setItem(PRESETS_KEY, JSON.stringify(mine));
    const engine = engineOn();
    engine.setUser(a);
    await engine.sync();
    expect(fakeDocs(a, 'preset')).toHaveLength(30);
    await fake.signOut();
    engine.setUser(null);

    const c = await player('google', 'third');
    const theirs = Array.from({ length: 30 }, (_, i) => preset(`c ${i}`, day(40 + i)));
    fake.control.set({ docs: [...fake.control.get().docs, ...theirs.map((p) => ({ kind: 'preset' as const, id: p.id, data: p, changedAt: p.updatedAt, deleted: false, userId: c, updatedAt: p.updatedAt }))] });
    engine.setUser(c);
    await engine.sync();
    expect(loadPresets()).toHaveLength(50);
    expect(fakeDocs(c, 'preset')).toHaveLength(30);
    await fake.signOut();
    engine.setUser(null);

    await fake.signIn('discord');
    engine.setUser(a);
    await engine.sync();
    expect(fakeDocs(a, 'preset')).toHaveLength(30);
    expect(fakeDocs(a, 'preset').every((d) => !d.deleted)).toBe(true);
  });

  it('a preset the player removes in the presets UI while signed out is deleted from the account at the next sign-in', async () => {
    const uid = await player('discord', 'player');
    const [x, y] = [preset('x', '2026-11-01T00:00:00.000Z'), preset('y', '2026-11-02T00:00:00.000Z')];
    localStorage.setItem(PRESETS_KEY, JSON.stringify([x, y]));
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    engine.setUser(null);
    localStorage.setItem(PRESETS_KEY, JSON.stringify([x]));
    clock.now += 1000;
    await engine.local({ kind: 'presets' });
    engine.setUser(uid);
    await engine.sync();
    expect(fakeDocs(uid, 'preset').find((d) => d.id === y.id)?.deleted).toBe(true);
    expect(fakeDocs(uid, 'preset').find((d) => d.id === x.id)?.deleted).toBe(false);
  });

  it('presets the cap drops while the account is full are kept and go up when there is room; the pull still completes', async () => {
    const uid = await player('discord', 'player');
    const day = (d: number) => new Date(Date.UTC(2026, 9, 1 + d)).toISOString();
    const mine = Array.from({ length: 30 }, (_, i) => preset(`mine ${i}`, day(i)));
    const theirs = Array.from({ length: 30 }, (_, i) => preset(`theirs ${i}`, day(40 + i)));
    localStorage.setItem(PRESETS_KEY, JSON.stringify(mine));
    fake.control.set({ docs: theirs.map((p) => ({ kind: 'preset' as const, id: p.id, data: p, changedAt: p.updatedAt, deleted: false, userId: uid, updatedAt: p.updatedAt })) });
    let full = true;
    const b = Object.create(fake) as FakeBackend;
    b.pushDocs = async (docs) => (full ? { ok: false, error: 'quota' } : fake.pushDocs(docs));
    const engine = engineOn(b);
    engine.setUser(uid);
    await engine.sync();
    expect(await getMeta(`merged:${uid}`)).toBe(true);
    expect(loadPresets()).toHaveLength(50);
    full = false;
    clock.now += 86_400_000;
    await engine.sync();
    expect(fakeDocs(uid, 'preset')).toHaveLength(60);
    expect(fakeDocs(uid, 'preset').every((d) => !d.deleted)).toBe(true);
  });

  it('a pull stopped by a run starting mid-call runs again in full once the run ends', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const theirs = [accountSummary(1), accountSummary(2)];
    fake.control.set({ runs: theirs.map((s) => accountRun(uid, s)) });
    let calls = 0;
    const b = Object.create(fake) as FakeBackend;
    const live = engineOn(b);
    b.pullRuns = async (c) => {
      calls++;
      if (calls === 1) live.setPaused(true);
      return fake.pullRuns(c);
    };
    live.setUser(uid);
    await live.sync();
    expect(await listRuns()).toHaveLength(0);
    live.setPaused(false);
    await live.sync();
    expect((await listRuns()).map((r) => r.id).sort()).toEqual(theirs.map((r) => r.id).sort());
    expect(calls).toBeGreaterThan(1);
  });
});

describe('sync engine: fix round 4', () => {
  const day = (d: number) => new Date(Date.UTC(2026, 9, 1 + d)).toISOString();
  const presetDoc = (uid: string, p: Preset, updatedAt = p.updatedAt) => ({ kind: 'preset' as const, id: p.id, data: p, changedAt: p.updatedAt, deleted: false, userId: uid, updatedAt });

  it('a reload between replacing the presets and recording them never sends a tombstone', async () => {
    const uid = await player('discord', 'player');
    const mine = Array.from({ length: 30 }, (_, i) => preset(`mine ${i}`, day(i)));
    localStorage.setItem(PRESETS_KEY, JSON.stringify(mine));
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    expect(fakeDocs(uid, 'preset')).toHaveLength(30);
    // Another device's 30 newer presets arrive: the cap cuts 10 of these here.
    const theirs = Array.from({ length: 30 }, (_, i) => preset(`theirs ${i}`, day(40 + i)));
    const later = new Date(Date.now() + 60_000).toISOString();
    fake.control.set({ docs: [...fake.control.get().docs, ...theirs.map((p) => presetDoc(uid, p, later))] });
    crash.afterReplace = true;
    clock.now += 61_000;
    await engine.sync();
    expect(crash.afterReplace).toBe(false);
    expect(loadPresets()).toHaveLength(50);
    // After the "reload": a change in the presets UI, and pulls again.
    await engine.local({ kind: 'presets' });
    clock.now += 61_000;
    await engine.sync();
    expect(fakeDocs(uid, 'preset')).toHaveLength(60);
    expect(fakeDocs(uid, 'preset').every((d) => !d.deleted)).toBe(true);
  });

  it('a removal stays protected until its tombstone has gone up', async () => {
    const uid = await player('discord', 'player');
    const [x, y] = [preset('x', day(1)), preset('y', day(2))];
    localStorage.setItem(PRESETS_KEY, JSON.stringify([x, y]));
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    fake.control.set({ offline: true });
    localStorage.setItem(PRESETS_KEY, JSON.stringify([x]));
    clock.now += 1000;
    await engine.local({ kind: 'presets' });
    expect(await getMeta('presetsRemoved')).toEqual([y.id]);
    fake.control.set({ offline: false });
    // The account's copy of y comes past the cursor again (another device touched it): it is not taken back.
    const later = new Date(Date.now() + 60_000).toISOString();
    fake.control.set({ docs: fake.control.get().docs.map((d) => (d.id === y.id ? { ...d, updatedAt: later } : d)) });
    clock.now += 61_000;
    await engine.sync();
    expect(loadPresets().map((p) => p.id)).toEqual([x.id]);
    await drainAll(engine, uid);
    expect(fakeDocs(uid, 'preset').find((d) => d.id === y.id)?.deleted).toBe(true);
    expect(await getMeta('presetsRemoved')).toEqual([]);
  });

  it('cut presets the account refuses as a batch go up one by one; only the refused one drops', async () => {
    const uid = await player('discord', 'player');
    const mine = Array.from({ length: 30 }, (_, i) => preset(`mine ${i}`, day(i)));
    const poison = mine[0].id;
    localStorage.setItem(PRESETS_KEY, JSON.stringify(mine));
    fake.control.set({ docs: Array.from({ length: 30 }, (_, i) => presetDoc(uid, preset(`theirs ${i}`, day(40 + i)))) });
    const b = Object.create(fake) as FakeBackend;
    b.pushDocs = async (docs) => (docs.some((d) => d.id === poison) ? { ok: false, error: 'invalid' } : fake.pushDocs(docs));
    const engine = engineOn(b);
    engine.setUser(uid);
    await engine.sync();
    await drainAll(engine, uid);
    expect(fakeDocs(uid, 'preset')).toHaveLength(59);
    expect(fakeDocs(uid, 'preset').some((d) => d.id === poison)).toBe(false);
    expect(Object.keys((await getMeta<Record<string, unknown>>(`presetsPending:${uid}`)) ?? {})).toEqual([]);
  });

  it('a prune that makes room sends the docs held for the full account at once', async () => {
    const uid = await player('discord', 'player');
    const finderDoc = (s: FinderSession) => ({ kind: 'finder' as const, id: s.id, data: s, changedAt: s.at, deleted: false, userId: uid, updatedAt: s.at });
    fake.control.set({ docs: Array.from({ length: 10 }, (_, i) => finderDoc(finderSession(day(i)))) });
    let full = false;
    const b = Object.create(fake) as FakeBackend;
    b.pushDocs = async (docs) => (full ? { ok: false, error: 'quota' } : fake.pushDocs(docs));
    const engine = engineOn(b);
    engine.setUser(uid);
    await engine.sync();
    clock.now += 86_400_000 - 1000;
    full = true;
    await engine.local({ kind: 'settings' });
    expect(await pending(uid)).toBe(1);
    full = false;
    fake.control.set({ docs: [...fake.control.get().docs, ...[20, 21].map((i) => finderDoc(finderSession(day(i))))] });
    clock.now += 61_000;
    await engine.sync();
    await engine.sync();
    expect(await pending(uid)).toBe(0);
    expect(fakeDocs(uid, 'finder')).toHaveLength(10);
  });

  it('a tombstone goes up while the account is full, and a flag stamped ahead holds docs one window at most', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const s = finderSession(day(3));
    expect(await saveFinderSession(s)).toBe(true);
    await engine.local({ kind: 'finder', id: s.id });
    const { setMeta } = await import('./db');
    await setMeta(`quota-doc:${uid}`, clock.now + 10 * 86_400_000);
    expect(await clearFinder()).toBe(true);
    await engine.local({ kind: 'finder-reset', ids: [s.id] });
    expect(fakeDocs(uid, 'finder').map((d) => d.deleted)).toEqual([true]);
    await engine.local({ kind: 'settings' });
    expect(await pending(uid)).toBeGreaterThan(0);
    clock.now += 86_400_000 + 1;
    await engine.sync();
    expect(await pending(uid)).toBe(0);
  });

  it('a batch that keeps failing is split after five tries into halves of 50 or more, and nothing is dropped', async () => {
    const runs = Array.from({ length: 100 }, (_, i) => accountSummary(i));
    expect(await putSummaries(runs)).toBe(true);
    const uid = await player('discord', 'player');
    const calls: number[] = [];
    const b = Object.create(fake) as FakeBackend;
    b.pushRuns = async (list) => (calls.push(list.length), list.length > 50 ? { ok: false, error: 'failed' } : fake.pushRuns(list));
    const engine = engineOn(b);
    engine.setUser(uid);
    await engine.sync();
    await drainAll(engine, uid, 100);
    expect(fakeRuns(uid)).toHaveLength(100);
    expect(calls).toEqual([100, 100, 100, 100, 100, 100, 50, 50]);
  });

  it('a batch of fewer than 100 runs is never split for failing: it waits out the outage whole', async () => {
    const runs = Array.from({ length: 99 }, (_, i) => accountSummary(i));
    expect(await putSummaries(runs)).toBe(true);
    const uid = await player('discord', 'player');
    let down = true;
    const calls: number[] = [];
    const b = Object.create(fake) as FakeBackend;
    b.pushRuns = async (list) => (calls.push(list.length), down ? { ok: false, error: 'failed' } : fake.pushRuns(list));
    const engine = engineOn(b);
    engine.setUser(uid);
    await engine.sync();
    for (let i = 0; i < 12; i++) {
      clock.now += 600_000;
      await engine.sync();
    }
    expect(calls.every((n) => n === 99)).toBe(true);
    expect(await pending(uid)).toBe(1);
    down = false;
    await drainAll(engine, uid);
    expect(fakeRuns(uid)).toHaveLength(99);
  });

  it('a removal whose tombstone the account refuses is no longer kept from pulls', async () => {
    const uid = await player('discord', 'player');
    const [x, y] = [preset('x', day(1)), preset('y', day(2))];
    localStorage.setItem(PRESETS_KEY, JSON.stringify([x, y]));
    const b = Object.create(fake) as FakeBackend;
    b.pushDocs = async (docs) => (docs.some((d) => d.deleted) ? { ok: false, error: 'invalid' } : fake.pushDocs(docs));
    const engine = engineOn(b);
    engine.setUser(uid);
    await engine.sync();
    localStorage.setItem(PRESETS_KEY, JSON.stringify([x]));
    clock.now += 1000;
    await engine.local({ kind: 'presets' });
    expect(await getMeta('presetsRemoved')).toEqual([]);
    expect(await pending(uid)).toBe(0);
  });

  it('an edit made while the merge records the list survives, and the merge is tried again', async () => {
    const uid = await player('discord', 'player');
    const mine = Array.from({ length: 30 }, (_, i) => preset(`mine ${i}`, day(i)));
    localStorage.setItem(PRESETS_KEY, JSON.stringify(mine));
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const theirs = Array.from({ length: 30 }, (_, i) => preset(`theirs ${i}`, day(40 + i)));
    const later = new Date(Date.now() + 60_000).toISOString();
    fake.control.set({ docs: [...fake.control.get().docs, ...theirs.map((p) => presetDoc(uid, p, later))] });
    const edited = preset('edited', day(100));
    edit.duringLocal = () => localStorage.setItem(PRESETS_KEY, JSON.stringify([...loadPresets(), edited]));
    clock.now += 61_000;
    await engine.sync();
    expect(edit.duringLocal).toBeNull();
    // The edit stands; the merge waits.
    expect(loadPresets()).toHaveLength(31);
    expect(loadPresets().some((p) => p.id === edited.id)).toBe(true);
    await engine.local({ kind: 'presets' });
    clock.now += 61_000;
    await engine.sync();
    expect(loadPresets()).toHaveLength(50);
    expect(loadPresets().some((p) => p.id === edited.id)).toBe(true);
    expect(fakeDocs(uid, 'preset').find((d) => d.id === edited.id)?.deleted).toBe(false);
    expect(fakeDocs(uid, 'preset').every((d) => !d.deleted)).toBe(true);
  });
});

describe('sync engine: final fixes', () => {
  const accountRunsOf = (uid: string, n: number) => fake.control.set({ runs: [...fake.control.get().runs, ...Array.from({ length: n }, (_, i) => accountRun(uid, accountSummary(i)))] });
  const localIds = async () => (await listRuns()).map((r) => r.id).sort();

  it('a shared device: sign-out removes the rows that came only by pull, keeps its own, and the next sign-in pulls them back', async () => {
    const a = await player('discord', 'first');
    accountRunsOf(a, 3);
    const pulledIds = fake.control.get().runs.map((r) => r.summary.id).sort();
    const finder = finderSession('2026-11-03T00:00:00.000Z');
    fake.control.set({ docs: [{ kind: 'finder', id: finder.id, data: finder, changedAt: finder.at, deleted: false, userId: a, updatedAt: finder.at }] });
    const own = await localRun(1);
    const engine = engineOn();
    engine.setSession(a);
    engine.setUser(a);
    await engine.sync();
    expect(await localIds()).toEqual([...pulledIds, own.id].sort());
    expect((await listFinderSessions()).map((s) => s.id)).toEqual([finder.id]);
    // A run played here while signed in stays too.
    const later = await localRun(2);
    await engine.local({ kind: 'run', summary: later, ticket: null });

    await setMeta(`playlistsWaiting:${a}`, [{ playlist: { id: 'x' }, since: clock.now }]);
    await setMeta(`playlistsGaveUp:${a}`, ['y']);
    await fake.signOut();
    engine.setSession(null);
    engine.setUser(null);
    await engine.purgePulled(null);
    expect(await localIds()).toEqual([own.id, later.id].sort());
    expect(await listFinderSessions()).toEqual([]);
    // Their waiting and given-up playlists go too.
    expect(await getMeta(`playlistsWaiting:${a}`)).toBeNull();
    expect(await getMeta(`playlistsGaveUp:${a}`)).toBeNull();

    // Another player on the device sees none of the first one's history, and uploads none of it.
    const b = await player('google', 'second');
    engine.setSession(b);
    await engine.purgePulled(b);
    engine.setUser(b);
    await engine.sync();
    expect(fakeRuns(b)).toEqual([]);
    await fake.signOut();
    engine.setSession(null);
    engine.setUser(null);
    await engine.purgePulled(null);

    // The first player back: pulled again in full.
    await fake.signIn('discord');
    engine.setSession(a);
    engine.setUser(a);
    clock.now += 61_000;
    await engine.sync();
    expect(await localIds()).toEqual([...pulledIds, own.id, later.id].sort());
    expect((await listFinderSessions()).map((s) => s.id)).toEqual([finder.id]);
  });

  it('another account\'s presets the cap drops here are kept for it and sent when it signs in', async () => {
    const a = await player('discord', 'first');
    const day = (d: number) => new Date(Date.UTC(2026, 9, 1 + d)).toISOString();
    const mine = Array.from({ length: 30 }, (_, i) => preset(`a ${i}`, day(i)));
    localStorage.setItem(PRESETS_KEY, JSON.stringify(mine));
    const engine = engineOn();
    engine.setUser(a);
    await engine.sync();
    // The account loses its copies (as if pruned elsewhere): only this device holds them now.
    fake.control.set({ docs: fake.control.get().docs.filter((d) => d.kind !== 'preset') });
    await fake.signOut();
    engine.setUser(null);

    const c = await player('google', 'third');
    const theirs = Array.from({ length: 30 }, (_, i) => preset(`c ${i}`, day(40 + i)));
    fake.control.set({ docs: [...fake.control.get().docs, ...theirs.map((p) => ({ kind: 'preset' as const, id: p.id, data: p, changedAt: p.updatedAt, deleted: false, userId: c, updatedAt: p.updatedAt }))] });
    engine.setUser(c);
    await engine.sync();
    expect(loadPresets()).toHaveLength(50);
    const cut = mine.slice(0, 10).map((p) => p.id);
    expect(Object.keys((await getMeta<Record<string, Preset>>(`presetsPending:${a}`)) ?? {}).sort()).toEqual([...cut].sort());
    expect(await pending(a)).toBe(10);
    await fake.signOut();
    engine.setUser(null);

    await fake.signIn('discord');
    engine.setUser(a);
    await engine.sync();
    expect(fakeDocs(a, 'preset').map((d) => d.id).sort()).toEqual(expect.arrayContaining([...cut].sort()));
  });

  it('the profile cards go up only when they changed', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const update = vi.spyOn(fake, 'updateProfile');
    // A new sign-in or page load queues a card again: nothing changed, nothing is sent.
    engine.setUser(null);
    engine.setUser(uid);
    await engine.sync();
    expect(update).not.toHaveBeenCalled();
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, cm360: 41 }));
    await engine.local({ kind: 'settings' });
    expect(update).toHaveBeenCalledTimes(1);
    expect(fake.control.get().profiles.find((p) => p.id === uid)!.setup).toMatchObject({ cm360: 41 });
  });

  it('a first sync that fails after its runs carries on from them: they are not pulled again', async () => {
    const uid = await player('discord', 'player');
    accountRunsOf(uid, 5);
    // A later step of the first sync fails (the finder sessions cannot be stored): it is not finished.
    const store = await import('../store');
    const put = vi.spyOn(store, 'putFinderSessions').mockResolvedValue(false);
    const finder = finderSession('2026-11-03T00:00:00.000Z');
    fake.control.set({ docs: [{ kind: 'finder', id: finder.id, data: finder, changedAt: finder.at, deleted: false, userId: uid, updatedAt: finder.at }] });
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    expect(await getMeta(`merged:${uid}`)).toBeNull();
    expect(await localIds()).toHaveLength(5);
    const cursor = await getMeta<string>(`runsCursor:${uid}`);
    expect(cursor).not.toBeNull();
    put.mockRestore();

    const pulls = vi.spyOn(fake, 'pullRuns');
    clock.now += 61_000;
    await engine.sync();
    expect(await getMeta(`merged:${uid}`)).toBe(true);
    // The retry starts from the stored cursor, and so brings no run again.
    expect(pulls.mock.calls[0][0]).toBe(cursor);
    expect((await Promise.all(pulls.mock.results.map((r) => r.value))).flatMap((r) => (r.ok ? r.data.rows : []))).toEqual([]);
  });

  it('a later pull overlaps the last one by 5 minutes, and a row stamped inside the window but committed after it is seen', async () => {
    const uid = await player('discord', 'player');
    accountRunsOf(uid, 1);
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const cursor = await getMeta<string>(`runsCursor:${uid}`);
    expect(cursor).not.toBeNull();
    // A row written with a time 1 minute before the cursor, landing only now (a late commit).
    const late = accountSummary(9);
    const stamp = new Date(Date.parse(cursor!.split('|')[0]) - 60_000).toISOString();
    fake.control.set({ runs: [...fake.control.get().runs, { ...accountRun(uid, late), updatedAt: stamp }] });
    clock.now += 61_000;
    await engine.sync();
    expect(await localIds()).toContain(late.id);
    // Nothing new: the stored cursor is never moved back.
    const after = await getMeta<string>(`runsCursor:${uid}`);
    clock.now += 61_000;
    await engine.sync();
    expect(await getMeta<string>(`runsCursor:${uid}`)).toBe(after);
  });

  it('a sync database that will not open stops the engine: no pull, and no retry', async () => {
    const uid = await player('discord', 'player');
    vi.stubGlobal('indexedDB', undefined);
    const pulls = vi.spyOn(fake, 'pullRuns');
    let retries = 0;
    const engine = new SyncEngine({ backend: fake, now: () => clock.now, later: () => (retries++, () => undefined) });
    engine.setUser(uid);
    await engine.sync();
    clock.now += 61_000;
    await engine.sync();
    expect(pulls).not.toHaveBeenCalled();
    expect(retries).toBe(0);
  });

  it('a finder reset whose tombstone has not gone up is not undone by an overlapping pull, nor sent up live', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const session = finderSession('2026-11-03T00:00:00.000Z');
    expect(await saveFinderSession(session)).toBe(true);
    await engine.local({ kind: 'finder', id: session.id });
    expect(fakeDocs(uid, 'finder').map((d) => [d.id, d.deleted])).toEqual([[session.id, false]]);
    clock.now += 61_000;
    await engine.sync();
    // The reset, with the service out of reach: its tombstone waits in the queue.
    expect(await clearFinder()).toBe(true);
    fake.control.set({ offline: true });
    await engine.local({ kind: 'finder-reset', ids: [session.id] });
    expect(await getMeta(`finderRemoved:${uid}`)).toEqual([session.id]);
    fake.control.set({ offline: false });
    // The next pull overlaps the last one and brings the live session again; then the queue drains.
    const stamp = fake.control.get().docs.find((d) => d.id === session.id)!.updatedAt;
    expect(Date.parse((await getMeta<string>(`docsCursor:${uid}`))!.split('|')[0]) - Date.parse(stamp)).toBeLessThan(300_000);
    clock.now += 61_000;
    await engine.sync();
    expect(await listFinderSessions()).toEqual([]);
    expect(fakeDocs(uid, 'finder').map((d) => [d.id, d.deleted])).toEqual([[session.id, true]]);
    expect(await getMeta(`finderRemoved:${uid}`)).toEqual([]);
  });

  it('a preset with a kept body and a local copy goes up as whichever was edited later', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const older = preset('local', '2026-11-01T00:00:00.000Z');
    const newer = { ...older, name: 'kept', updatedAt: '2026-11-05T00:00:00.000Z' };
    localStorage.setItem(PRESETS_KEY, JSON.stringify([older]));
    await setMeta(`presetsPending:${uid}`, { [older.id]: newer });
    await engine.local({ kind: 'presets' });
    expect(fakeDocs(uid, 'preset').map((d) => (d.data as Preset).name)).toEqual(['kept']);
    expect(await getMeta(`presetsPending:${uid}`)).toEqual({});
  });
});

describe('sync engine: performance settings stay on the device', () => {
  it('a performance change emits no settings change, and the settings doc sent has no performance key', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const seen: string[] = [];
    const off = onLocal((c) => seen.push(c.kind));
    setPerformance({ renderScale: 0.5, antialias: false, fpsCounter: true, lowLatency: true });
    off();
    expect(loadPerformance()).toEqual({ renderScale: 0.5, antialias: false, fpsCounter: true, lowLatency: true });
    expect(seen).toEqual([]);
    // the next settings change goes up as the settings alone
    clock.now += 5000;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, cm360: 44 }));
    await engine.local({ kind: 'settings' });
    const docs = fakeDocs(uid, 'settings');
    expect(docs.map((d) => (d.data as { cm360: number }).cm360)).toEqual([44]);
    const sent = docs[0].data as Record<string, unknown> & { display: Record<string, unknown> };
    expect(Object.keys(sent)).not.toContain('performance');
    expect(Object.keys(sent.display)).toEqual(['colourBlind', 'target', 'map']);
    expect(JSON.stringify(sent)).not.toMatch(/performance|renderScale|antialias|fpsCounter|lowLatency|desynchronized/);
  });
});

describe('sync engine: the send queue and a live run', () => {
  afterEach(() => {
    setRunActive(false);
    hook.afterGzip = null;
    hook.duringEncode = null;
  });

  /** An engine whose timers are kept, to fire by hand. */
  function timedEngine(backend: Backend = fake) {
    const timers: { ms: number; cb: () => void; live: boolean }[] = [];
    const engine = new SyncEngine({
      backend,
      now: () => clock.now,
      later: (ms, cb) => {
        const t = { ms, cb, live: true };
        timers.push(t);
        return () => void (t.live = false);
      },
      rand: () => 0.5,
    });
    return { engine, live: () => timers.filter((t) => t.live) };
  }

  /** As the page does: the hook and the engine's pause together. */
  const runLive = (engine: SyncEngine, on: boolean) => {
    setRunActive(on);
    engine.setPaused(on);
  };

  it('a run that starts after the body is compressed does not stop the request', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const { summary, ticket } = await rankedRun();
    fake.control.advance(20000);
    const seen: RunStatus[] = [];
    onRunStatus(summary.id, (s) => seen.push(s));
    hook.afterGzip = () => {
      hook.afterGzip = null;
      runLive(engine, true);
    };
    await engine.local({ kind: 'run', summary, ticket });
    expect(fake.control.get().submissions).toHaveLength(1);
    expect(seen).toEqual([{ state: 'verified', rank: 1, total: 1, newBest: true }]);
    expect(await pending(uid)).toBe(0);
  });

  it('a run that starts before the body is compressed holds it, `waiting`, until the run ends', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const { summary, ticket } = await rankedRun();
    fake.control.advance(20000);
    const seen: RunStatus[] = [];
    onRunStatus(summary.id, (s) => seen.push(s));
    hook.duringEncode = () => {
      hook.duringEncode = null;
      runLive(engine, true);
    };
    await engine.local({ kind: 'run', summary, ticket });
    expect(fake.control.get().submissions).toHaveLength(0);
    expect(await pending(uid)).toBe(1);
    expect(seen).toEqual([{ state: 'waiting' }]);
    clock.now += 3000;
    runLive(engine, false);
    await engine.sync();
    expect(fake.control.get().submissions).toHaveLength(1);
    expect(seen).toEqual([{ state: 'waiting' }, { state: 'queued' }, { state: 'verified', rank: 1, total: 1, newBest: true }]);
  });

  it('a run already live when the run is queued: `waiting`, and sent once it ends', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const { summary, ticket } = await rankedRun();
    fake.control.advance(20000);
    const seen: RunStatus[] = [];
    onRunStatus(summary.id, (s) => seen.push(s));
    runLive(engine, true);
    await engine.local({ kind: 'run', summary, ticket });
    expect(seen).toEqual([{ state: 'waiting' }]);
    runLive(engine, false);
    await engine.sync();
    expect(seen.at(-1)).toEqual({ state: 'verified', rank: 1, total: 1, newBest: true });
  });

  it('offline: `waiting`; back online it is sent', async () => {
    const uid = await player('discord', 'player');
    const engine = engineOn();
    engine.setUser(uid);
    await engine.sync();
    const { summary, ticket } = await rankedRun();
    fake.control.advance(20000);
    fake.control.set({ offline: true });
    const seen: RunStatus[] = [];
    onRunStatus(summary.id, (s) => seen.push(s));
    await engine.local({ kind: 'run', summary, ticket });
    expect(seen).toEqual([{ state: 'waiting' }]);
    fake.control.set({ offline: false });
    clock.now += 3000;
    await engine.sync();
    expect(seen).toEqual([{ state: 'waiting' }, { state: 'queued' }, { state: 'verified', rank: 1, total: 1, newBest: true }]);
  });

  it('a request in flight survives a run that starts and ends before it answers; its answer is followed up at once', async () => {
    const uid = await player('discord', 'player');
    const b = Object.create(fake) as FakeBackend;
    let answer: (r: Awaited<ReturnType<Backend['submit']>>) => void = () => undefined;
    let calls = 0;
    b.submit = (...args) => {
      calls++;
      return calls === 1 ? new Promise((r) => (answer = r)) : fake.submit(...args);
    };
    const { engine, live } = timedEngine(b);
    engine.setUser(uid);
    await engine.sync();
    const first = await rankedRun();
    fake.control.advance(20000);
    const seen: RunStatus[] = [];
    onRunStatus(first.summary.id, (s) => seen.push(s));
    const sent = engine.local({ kind: 'run', ...first });
    await vi.waitFor(() => expect(calls).toBe(1));
    // A short run (started and given up) while the request is out.
    runLive(engine, true);
    runLive(engine, false);
    // The engine's sync after the run has reached the queue before the answer comes.
    await new Promise((r) => setTimeout(r, 100));
    answer({ ok: false, error: 'too_fast' });
    await sent;
    await vi.waitFor(async () => expect(await pending(uid)).toBe(1));
    // Followed up when the wait ends, not when the lease would have run out.
    await vi.waitFor(() => expect(live().map((t) => t.ms)).toContain(2000));
    clock.now += 2000;
    for (const t of live()) t.cb();
    await vi.waitFor(() => expect(seen.at(-1)).toEqual({ state: 'verified', rank: 1, total: 1, newBest: true }));
    expect(calls).toBe(2);
  });

  it('an answer that comes while a run is live is recorded, and nothing else is sent until the run ends', async () => {
    const uid = await player('discord', 'player');
    const b = Object.create(fake) as FakeBackend;
    let release: () => void = () => undefined;
    let calls = 0;
    b.submit = async (...args) => {
      calls++;
      if (calls === 1) await new Promise<void>((r) => (release = r));
      return fake.submit(...args);
    };
    const engine = engineOn(b);
    engine.setUser(uid);
    await engine.sync();
    const first = await rankedRun();
    fake.control.advance(20000);
    const sent = engine.local({ kind: 'run', ...first });
    await vi.waitFor(() => expect(calls).toBe(1));
    runLive(engine, true);
    // Queued during the run (an older run's job, say): it must wait.
    const s = await localRun(3);
    await engine.local({ kind: 'run', summary: s, ticket: null });
    release();
    await sent;
    expect((await getStatus(first.summary.id))?.status).toEqual({ state: 'verified', rank: 1, total: 1, newBest: true });
    expect(fakeRuns(uid).map((r) => r.summary.id)).toEqual([first.summary.id]);
    expect(await pending(uid)).toBe(1);
    runLive(engine, false);
    await engine.sync();
    expect(await pending(uid)).toBe(0);
  });
});

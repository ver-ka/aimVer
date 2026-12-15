import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeServerStore } from '../account/fake/server';
import { emptyState, type FakeRun, type FakeState } from '../account/fake/state';
import { RULES_VERSION } from '../sim';
import { storageAvatarUrl } from '../account/avatarUpload';
import { FAKE_STORAGE_ORIGIN } from '../account/fake/state';
import {
  BANNER_KEEP_MS,
  CLEANUP_BATCH,
  ORPHAN_AGE_MS,
  ORPHAN_BUDGET_MS,
  ORPHAN_PAGES,
  STALE_BUDGET_MS,
  SUBMISSIONS_BATCH,
  cleanupAvatars,
  cleanupBanners,
  cleanupLogs,
  cleanupSubmissions,
  orphanShard,
} from './cleanup';
import { logPath } from './runs';
import type { ServerDeps, ServerStore } from './store';

let deps: ServerDeps | null = null;
vi.mock('./env', async (load) => ({ ...(await load<typeof import('./env')>()), serverDeps: async () => deps }));

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
/** A Wednesday, noon UTC. */
const NOW = Date.parse('2026-12-02T12:00:00.000Z');
const ME = '00000000-0000-4000-8000-000000000001';
const THEM = 'f0000000-0000-4000-8000-000000000002';

let state: FakeState;

function depsOver(store: ServerStore, now: number): ServerDeps {
  return { store, key: {} as CryptoKey, daily: null, now: () => now, seed: () => 1, uuid: () => crypto.randomUUID() };
}

const fakeStore = () =>
  new FakeServerStore(
    () => state,
    (s) => void (state = s),
  );

let n = 0;
/** A verified gridshot 15 s run with its log stored, `daysAgo` before NOW. */
function run(userId: string, score: number, daysAgo: number, over: Partial<FakeRun> = {}): FakeRun {
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const at = new Date(NOW - daysAgo * DAY_MS).toISOString();
  const path = logPath(userId, id);
  state.logs[path] = 'AA==';
  state.logsAt[path] = NOW - daysAgo * DAY_MS;
  const r: FakeRun = {
    userId,
    summary: {
      id,
      at,
      drill: 'gridshot',
      durationMs: 15000,
      total: 1,
      seed: 1,
      score,
      hits: 1,
      shots: 1,
      accuracy: 1,
      mouseId: 'm',
      mouseName: 'm',
      dpi: 800,
      cm360: 30,
      gameId: null,
      raw: true,
      rules: RULES_VERSION,
    },
    verified: true,
    held: false,
    hidden: false,
    logPath: path,
    updatedAt: at,
    ...over,
  };
  state.runs.push(r);
  return r;
}

const rowOf = (r: FakeRun) => state.runs.find((x) => x.userId === r.userId && x.summary.id === r.summary.id)!;
const stored = (r: FakeRun) => Object.hasOwn(state.logs, logPath(r.userId, r.summary.id));

/** A log stored at `path`, written `ageMs` before `at`, that no run names. */
function orphan(path: string, at: number, ageMs: number): string {
  state.logs[path] = 'AA==';
  state.logsAt[path] = at - ageMs;
  return path;
}

/** The first time at or after `from` whose day sweeps the orphans under `shard`. */
function dayOf(shard: string, from: number): number {
  let t = from;
  while (orphanShard(t) !== shard) t += DAY_MS;
  return t;
}

beforeEach(() => {
  state = emptyState();
  n = 0;
});

describe('cleanupLogs', () => {
  it('an all-time best keeps its log; a weekly best keeps it this week and loses it a week later', async () => {
    const allTime = run(ME, 100, 30);
    const weekly = run(ME, 80, 1);
    const neither = run(ME, 50, 2);
    const theirs = run(THEM, 10, 1);

    expect(await cleanupLogs(depsOver(fakeStore(), NOW))).toEqual({ removed: 1, failed: 0 });
    expect(rowOf(neither).logPath).toBeNull();
    expect(stored(neither)).toBe(false);
    for (const r of [allTime, weekly, theirs]) {
      expect(rowOf(r).logPath).toBe(logPath(r.userId, r.summary.id));
      expect(stored(r)).toBe(true);
    }

    expect(await cleanupLogs(depsOver(fakeStore(), NOW + WEEK_MS))).toEqual({ removed: 1, failed: 0 });
    expect(rowOf(weekly).logPath).toBeNull();
    expect(stored(weekly)).toBe(false);
    expect(rowOf(allTime).logPath).not.toBeNull();
    expect(stored(allTime)).toBe(true);
    // Their only run is their all-time best.
    expect(stored(theirs)).toBe(true);
  });

  it('a best is verified, not hidden and not held; a held run keeps its own log', async () => {
    const unverified = run(ME, 500, 1, { verified: false });
    const hidden = run(ME, 400, 1, { hidden: true });
    const held = run(ME, 300, 1, { held: true });
    const heldLower = run(ME, 100, 1, { held: true });
    // The counted best, though a held run scores more.
    const below = run(ME, 200, 1);
    expect(await cleanupLogs(depsOver(fakeStore(), NOW))).toEqual({ removed: 2, failed: 0 });
    expect([unverified, hidden, held, heldLower, below].map(stored)).toEqual([false, false, true, true, true]);
    expect(await cleanupLogs(depsOver(fakeStore(), NOW + WEEK_MS))).toEqual({ removed: 0, failed: 0 });
    expect([held, heldLower, below].map(stored)).toEqual([true, true, true]);
  });

  it('a removal that fails leaves the log path set and is counted as failed', async () => {
    run(ME, 100, 30);
    const fails = run(ME, 50, 30);
    const goes = run(ME, 40, 30);
    class Failing extends FakeServerStore {
      override removeLogs(paths: readonly string[]): Promise<string[]> {
        return super.removeLogs(paths.filter((p) => p !== fails.logPath));
      }
    }
    const store = new Failing(
      () => state,
      (s) => void (state = s),
    );
    expect(await cleanupLogs(depsOver(store, NOW))).toEqual({ removed: 1, failed: 1 });
    expect(rowOf(fails).logPath).toBe(fails.logPath);
    expect(stored(fails)).toBe(true);
    expect(rowOf(goes).logPath).toBeNull();
  });

  it(`removes stale logs ${CLEANUP_BATCH} a batch, batch after batch while full ones come back`, async () => {
    run(ME, 10_000, 30);
    for (let i = 0; i < 2 * CLEANUP_BATCH + 100; i++) run(ME, i, 30);
    const store = fakeStore();
    const stale = vi.spyOn(store, 'staleLogs');
    expect(await cleanupLogs(depsOver(store, NOW))).toEqual({ removed: 2 * CLEANUP_BATCH + 100, failed: 0 });
    // Monday 00:00 Eastern of NOW's week.
    expect(stale).toHaveBeenCalledWith('2026-11-30T05:00:00.000Z', CLEANUP_BATCH);
    expect(stale).toHaveBeenCalledTimes(3);
    expect(state.runs.filter((r) => r.logPath !== null)).toHaveLength(1);
  });

  it(`starts no further batch of stale logs once ${STALE_BUDGET_MS / 1000} s have passed, nor after one that removed nothing`, async () => {
    run(ME, 10_000, 30);
    for (let i = 0; i < 2 * CLEANUP_BATCH; i++) run(ME, i, 30);
    const store = fakeStore();
    let t = NOW;
    const deps = { ...depsOver(store, NOW), now: () => t };
    const stale = vi.spyOn(store, 'staleLogs').mockImplementation(async (...args) => {
      const out = await FakeServerStore.prototype.staleLogs.apply(store, args);
      t += STALE_BUDGET_MS;
      return out;
    });
    expect(await cleanupLogs(deps)).toMatchObject({ removed: CLEANUP_BATCH });
    stale.mockRestore();
    // A removal that fails: the same batch would come back, so one call tries it once.
    vi.spyOn(store, 'removeLogs').mockResolvedValue([]);
    const again = vi.spyOn(store, 'staleLogs');
    expect(await cleanupLogs(depsOver(store, NOW))).toEqual({ removed: 0, failed: CLEANUP_BATCH });
    expect(again).toHaveBeenCalledTimes(1);
  });

  it(`removes a log no run names once it is ${ORPHAN_AGE_MS / 60_000} minutes old, on its shard's day`, async () => {
    const at = dayOf('0', NOW);
    const kept = run(ME, 100, (NOW - at) / DAY_MS + 30);
    orphan(`${ME}/11111111-1111-4111-8111-111111111111.avl.gz`, at, ORPHAN_AGE_MS + 1);
    // An upload whose request may still be on its way.
    const young = orphan(`${ME}/22222222-2222-4222-8222-222222222222.avl.gz`, at, ORPHAN_AGE_MS - 60_000);
    const otherShard = orphan(`${THEM}/33333333-3333-4333-8333-333333333333.avl.gz`, at, 2 * ORPHAN_AGE_MS);

    expect(orphanShard(at)).toBe('0');
    expect(await cleanupLogs(depsOver(fakeStore(), at))).toEqual({ removed: 1, failed: 0 });
    expect(Object.keys(state.logs).sort()).toEqual([kept.logPath, otherShard, young].sort());

    const fDay = dayOf('f', at);
    expect(await cleanupLogs(depsOver(fakeStore(), fDay))).toEqual({ removed: 1, failed: 0 });
    expect(Object.keys(state.logs).sort()).toEqual([kept.logPath, young].sort());
    expect(stored(kept)).toBe(true);
  });

  it(`sweeps ${ORPHAN_PAGES} pages of the bucket a call at most, each removal counted`, async () => {
    const at = dayOf('0', NOW);
    const count = ORPHAN_PAGES * CLEANUP_BATCH + 10;
    for (let i = 0; i < count; i++) orphan(`${ME}/${String(i).padStart(6, '0')}.avl.gz`, at, 2 * ORPHAN_AGE_MS);
    class Failing extends FakeServerStore {
      override removeLogs(paths: readonly string[]): Promise<string[]> {
        return super.removeLogs(paths.filter((p) => !p.endsWith('000003.avl.gz')));
      }
    }
    const store = new Failing(
      () => state,
      (s) => void (state = s),
    );
    const list = vi.spyOn(store, 'listLogs');
    expect(await cleanupLogs(depsOver(store, at))).toEqual({ removed: ORPHAN_PAGES * CLEANUP_BATCH - 1, failed: 1 });
    expect(list).toHaveBeenCalledTimes(ORPHAN_PAGES);
    expect(Object.keys(state.logs)).toHaveLength(11);
  });

  it(`starts no orphan page once ${ORPHAN_BUDGET_MS / 1000} s have passed`, async () => {
    const at = dayOf('0', NOW);
    for (let i = 0; i < ORPHAN_PAGES * CLEANUP_BATCH; i++) orphan(`${ME}/${String(i).padStart(6, '0')}.avl.gz`, at, 2 * ORPHAN_AGE_MS);
    let t = at;
    class Slow extends FakeServerStore {
      override async listLogs(prefix: string, cursor: string | null, limit: number) {
        t += 6000;
        return super.listLogs(prefix, cursor, limit);
      }
    }
    const store = new Slow(
      () => state,
      (s) => void (state = s),
    );
    const list = vi.spyOn(store, 'listLogs');
    const result = await cleanupLogs({ ...depsOver(store, at), now: () => t });
    // Pages start at 0, 6, 12 and 18 s; at 24 s none starts.
    expect(list).toHaveBeenCalledTimes(4);
    expect(result).toEqual({ removed: 4 * CLEANUP_BATCH, failed: 0 });
  });

  it('a log with no known write time is never an orphan', async () => {
    const at = dayOf('0', NOW);
    const path = orphan(`${ME}/11111111-1111-4111-8111-111111111111.avl.gz`, at, 2 * ORPHAN_AGE_MS);
    delete state.logsAt[path];
    expect((await fakeStore().listLogs('0', null, 10)).logs[0].at).toBeNaN();
    expect(await cleanupLogs(depsOver(fakeStore(), at))).toEqual({ removed: 0, failed: 0 });
    expect(Object.keys(state.logs)).toEqual([path]);
  });
});

describe('cleanupAvatars', () => {
  const P1 = '01111111-1111-4111-8111-111111111111';
  const P2 = '02222222-2222-4222-8222-222222222222';
  const P3 = '03333333-3333-4333-8333-333333333333';
  const P4 = '04444444-4444-4444-8444-444444444444';
  const F1 = 'f1111111-1111-4111-8111-111111111111';
  const DISCORD = 'https://cdn.discordapp.com/avatars/1/abc.png';
  /** The report's crafted URL: written raw (a PATCH before 000015), its parsed path is `id`'s file in the bucket. */
  const CRAFTED = (id: string) => `https://cdn.discordapp.com/storage/v1/object/public/x/../avatars/${id}/avatar.webp`;
  /** An avatar of `userId` stored at `ext`, written `ageMs` before `at`. */
  const avatar = (userId: string, ext: string, at: number, ageMs: number) => {
    const path = `${userId}/avatar.${ext}`;
    state.avatars[path] = { type: 'image/webp', data: 'AA==', at: at - ageMs };
    return path;
  };
  /** A profile whose avatar_url is its storage avatar at `ext` (`url` for anything else). */
  const profile = (id: string, ext: 'webp' | 'jpg' | null, over: { banned?: boolean; avatarHidden?: boolean; avatarUrl?: string | null } = {}) =>
    state.profiles.push({
      id,
      handle: `p_${id.slice(0, 6)}`,
      avatarUrl: ext === null ? null : storageAvatarUrl(FAKE_STORAGE_ORIGIN, id, ext, NOW),
      bio: '',
      country: null,
      socials: {},
      setup: null,
      finder: null,
      createdAt: new Date(NOW).toISOString(),
      showSetup: true,
      showFinder: true,
      handleChangedAt: null,
      banned: false,
      ...over,
    });
  const urlOf = (id: string) => state.profiles.find((p) => p.id === id)!.avatarUrl;

  it('removes the files and clears avatar_url of every banned or hidden player, whatever avatar_url holds', async () => {
    const at = dayOf('0', NOW);
    const [B1, B2, B3, B4, H1] = ['1', '5', '9', 'c', 'e'].map((d) => `${d}1111111-1111-4111-8111-111111111111`);
    // Banned players' URLs as rows from before 000015 may hold them, written straight into the state:
    // their own storage avatar, the crafted URL whose parsed path is the bucket's, a provider picture, none.
    profile(B1, 'webp', { banned: true });
    profile(B2, null, { banned: true, avatarUrl: CRAFTED(B2) });
    profile(B3, null, { banned: true, avatarUrl: DISCORD });
    profile(B4, null, { banned: true });
    // Hidden: the flag and no URL, as the hide script leaves it, with the file still there.
    profile(H1, null, { avatarHidden: true });
    profile(P1, 'webp');
    for (const id of [B1, B2, B3, B4, H1]) avatar(id, 'webp', at, 0);
    const kept = avatar(P1, 'webp', at, 0);
    expect(await cleanupAvatars(depsOver(fakeStore(), at), at)).toEqual({ removed: 5, failed: 0 });
    expect(Object.keys(state.avatars)).toEqual([kept]);
    expect([B1, B2, B3, B4, H1].map(urlOf)).toEqual([null, null, null, null, null]);
    expect(urlOf(P1)).toBe(storageAvatarUrl(FAKE_STORAGE_ORIGIN, P1, 'webp', NOW));
    // Done: they are not asked for again.
    const store = fakeStore();
    const hidden = vi.spyOn(store, 'hiddenAvatars');
    expect(await cleanupAvatars(depsOver(store, at), at)).toEqual({ removed: 0, failed: 0 });
    expect(hidden).toHaveBeenCalledTimes(1);
  });

  it("the sweep keeps a file only for its shown player's own storage URL", async () => {
    const at = dayOf('0', NOW);
    profile(P1, 'webp');
    profile(P2, null, { avatarUrl: CRAFTED(P2) });
    const kept = avatar(P1, 'webp', at, 2 * ORPHAN_AGE_MS);
    const crafted = avatar(P2, 'webp', at, 2 * ORPHAN_AGE_MS);
    expect(await cleanupAvatars(depsOver(fakeStore(), at), at)).toEqual({ removed: 1, failed: 0 });
    expect(Object.keys(state.avatars)).toEqual([kept]);
    expect(state.avatars[crafted]).toBeUndefined();
  });

  it(`sweeps its shard for files no shown player's own storage URL names, once ${ORPHAN_AGE_MS / 60_000} minutes old`, async () => {
    const at = dayOf('0', NOW);
    profile(P1, 'webp');
    profile(P2, null);
    profile(P3, null, { avatarUrl: DISCORD });
    profile(P4, 'webp');
    const kept = avatar(P1, 'webp', at, 2 * ORPHAN_AGE_MS);
    // Another extension than the URL's: left by an upload whose removal failed.
    const stale = avatar(P1, 'jpg', at, 2 * ORPHAN_AGE_MS);
    // No URL (an upload whose URL was never set); a provider picture; no profile at all.
    const unnamed = avatar(P2, 'webp', at, ORPHAN_AGE_MS + 1);
    const provider = avatar(P3, 'jpg', at, 2 * ORPHAN_AGE_MS);
    const noProfile = avatar('05555555-5555-4555-8555-555555555555', 'webp', at, 2 * ORPHAN_AGE_MS);
    // Not yet old: an upload about to set its URL.
    const young = avatar(P4, 'jpg', at, ORPHAN_AGE_MS - 60_000);
    const otherShard = avatar(F1, 'webp', at, 2 * ORPHAN_AGE_MS);
    // No avatar's path: never touched.
    state.avatars[`${P2}/x.webp`] = { type: 'image/webp', data: 'AA==', at: 0 };
    state.avatars[`${P2}/avatar.png`] = { type: 'image/png', data: 'AA==', at: 0 };

    expect(await cleanupAvatars(depsOver(fakeStore(), at), at)).toEqual({ removed: 4, failed: 0 });
    expect(Object.keys(state.avatars).sort()).toEqual([kept, young, otherShard, `${P2}/x.webp`, `${P2}/avatar.png`].sort());
    for (const p of [stale, unnamed, provider, noProfile]) expect(state.avatars[p]).toBeUndefined();
    expect(urlOf(P1)).toBe(storageAvatarUrl(FAKE_STORAGE_ORIGIN, P1, 'webp', NOW));

    expect(await cleanupAvatars(depsOver(fakeStore(), dayOf('f', at)), dayOf('f', at))).toEqual({ removed: 1, failed: 0 });
    expect(state.avatars[otherShard]).toBeUndefined();
  });

  it('a removal that fails is counted and keeps the URL; pages stop at the budget but the first of each part runs', async () => {
    const at = dayOf('0', NOW);
    profile(P2, 'webp', { banned: true });
    avatar(P2, 'webp', at, 0);
    for (let i = 0; i < CLEANUP_BATCH + 10; i++) avatar(`0${String(i).padStart(7, '0')}-1111-4111-8111-111111111111`, 'webp', at, 2 * ORPHAN_AGE_MS);
    let t = at + ORPHAN_BUDGET_MS;
    class Failing extends FakeServerStore {
      override removeAvatars(paths: readonly string[]): Promise<string[]> {
        return super.removeAvatars(paths.filter((p) => !p.startsWith(P2) && !p.startsWith('00000000')));
      }
      override async listAvatars(prefix: string, cursor: string | null, limit: number) {
        t += 1000;
        return super.listAvatars(prefix, cursor, limit);
      }
    }
    const store = new Failing(
      () => state,
      (s) => void (state = s),
    );
    const list = vi.spyOn(store, 'listAvatars');
    expect(await cleanupAvatars({ ...depsOver(store, at), now: () => t }, at)).toEqual({ removed: CLEANUP_BATCH - 1, failed: 2 });
    expect(list).toHaveBeenCalledTimes(1);
    expect(urlOf(P2)).toBe(storageAvatarUrl(FAKE_STORAGE_ORIGIN, P2, 'webp', NOW));
  });
});

describe('cleanupBanners', () => {
  const P1 = '01111111-1111-4111-8111-111111111111';
  const P2 = '02222222-2222-4222-8222-222222222222';
  const P3 = '03333333-3333-4333-8333-333333333333';
  const F1 = 'f1111111-1111-4111-8111-111111111111';
  /** A banner of `userId` (a WebP unless `ext` says a JPEG), written `ageMs` before `at`. */
  const banner = (userId: string, at: number, ageMs: number, ext: 'webp' | 'jpg' = 'webp') => {
    const path = `${userId}/banner.${ext}`;
    state.banners[path] = { type: ext === 'webp' ? 'image/webp' : 'image/jpeg', data: 'AA==', at: at - ageMs };
    return path;
  };
  /** A profile whose supporter time ends `days` days after `at` (negative: lapsed that long; null: none), its WebP banner stamped unless `bannerAt` and `bannerExt` say otherwise. */
  const profile = (
    id: string,
    at: number,
    days: number | null,
    over: { banned?: boolean; bannerHidden?: boolean; bannerAt?: number | null; bannerExt?: 'webp' | 'jpg' | null } = {},
  ) =>
    state.profiles.push({
      id,
      handle: `p_${id.slice(0, 6)}`,
      avatarUrl: null,
      bio: '',
      country: null,
      socials: {},
      setup: null,
      finder: null,
      createdAt: new Date(NOW).toISOString(),
      showSetup: true,
      showFinder: true,
      handleChangedAt: null,
      banned: false,
      supporterUntil: days === null ? null : new Date(at + days * DAY_MS).toISOString(),
      supporterMonths: 1,
      bannerAt: NOW,
      bannerExt: over.bannerAt === null ? null : 'webp',
      ...over,
    });
  const stampOf = (id: string) => state.profiles.find((p) => p.id === id)!.bannerAt;
  const extOf = (id: string) => state.profiles.find((p) => p.id === id)!.bannerExt;

  it('removes the file and the stamp of players lapsed past 60 days (61, not 59), with no time at all, banned or hidden', async () => {
    expect(BANNER_KEEP_MS).toBe(60 * DAY_MS);
    const at = dayOf('0', NOW);
    const [L61, L59, NONE, B1, H1, A1] = ['1', '2', '3', '5', '9', 'c'].map((d) => `${d}1111111-1111-4111-8111-111111111111`);
    profile(L61, at, -61);
    profile(L59, at, -59);
    profile(NONE, at, null);
    profile(B1, at, 30, { banned: true });
    profile(H1, at, 30, { bannerHidden: true, bannerAt: null });
    profile(A1, at, 30);
    for (const id of [L61, NONE, B1, H1]) banner(id, at, 0);
    // Both formats of one player go: a JPEG beside the WebP, and a JPEG alone.
    banner(L61, at, 0, 'jpg');
    banner(NONE, at, 0, 'jpg');
    const kept = [banner(L59, at, 0), banner(A1, at, 0), banner(A1, at, 0, 'jpg')];
    expect(await cleanupBanners(depsOver(fakeStore(), at), at)).toEqual({ removed: 4, failed: 0 });
    expect(Object.keys(state.banners).sort()).toEqual(kept.sort());
    expect([L61, NONE, B1, H1].map(stampOf)).toEqual([null, null, null, null]);
    expect([L61, NONE, B1, H1].map(extOf)).toEqual([null, null, null, null]);
    expect([L59, A1].map(stampOf)).toEqual([NOW, NOW]);
    // Done: they are not asked for again.
    const store = fakeStore();
    const lapsed = vi.spyOn(store, 'lapsedBanners');
    expect(await cleanupBanners(depsOver(store, at), at)).toEqual({ removed: 0, failed: 0 });
    expect(lapsed).toHaveBeenCalledTimes(1);
    expect(lapsed).toHaveBeenCalledWith(at - BANNER_KEEP_MS, CLEANUP_BATCH);
  });

  it(`sweeps its shard for files no stamp names, once ${ORPHAN_AGE_MS / 60_000} minutes old`, async () => {
    const at = dayOf('0', NOW);
    profile(P1, at, 30);
    // A removal whose file stayed: the stamp is gone.
    profile(P2, at, 30, { bannerAt: null });
    // An upload whose stamp is not written yet.
    profile(P3, at, 30, { bannerAt: null });
    const kept = banner(P1, at, 2 * ORPHAN_AGE_MS);
    const unstamped = banner(P2, at, ORPHAN_AGE_MS + 1);
    const young = banner(P3, at, ORPHAN_AGE_MS - 60_000);
    const noProfile = banner('05555555-5555-4555-8555-555555555555', at, 2 * ORPHAN_AGE_MS);
    const otherShard = banner(F1, at, 2 * ORPHAN_AGE_MS);
    // The stamp names the JPEG: the WebP beside it (a removal after a format change that failed) goes.
    const jpegStamped = '04444444-4444-4444-8444-444444444444';
    profile(jpegStamped, at, 30, { bannerExt: 'jpg' });
    const keptJpeg = banner(jpegStamped, at, 2 * ORPHAN_AGE_MS, 'jpg');
    const staleWebp = banner(jpegStamped, at, 2 * ORPHAN_AGE_MS);
    // No banner's path: never touched.
    state.banners[`${P2}/x.webp`] = { type: 'image/webp', data: 'AA==', at: 0 };
    state.banners[`${P2}/banner.png`] = { type: 'image/png', data: 'AA==', at: 0 };
    expect(await cleanupBanners(depsOver(fakeStore(), at), at)).toEqual({ removed: 3, failed: 0 });
    expect(Object.keys(state.banners).sort()).toEqual([kept, young, otherShard, keptJpeg, `${P2}/x.webp`, `${P2}/banner.png`].sort());
    for (const p of [unstamped, noProfile, staleWebp]) expect(state.banners[p]).toBeUndefined();
    expect(await cleanupBanners(depsOver(fakeStore(), dayOf('f', at)), dayOf('f', at))).toEqual({ removed: 1, failed: 0 });
    expect(state.banners[otherShard]).toBeUndefined();
  });

  it('a removal that fails is counted and keeps the stamp; pages stop at the budget but the first of each part runs', async () => {
    const at = dayOf('0', NOW);
    profile(P2, at, -90);
    banner(P2, at, 0);
    for (let i = 0; i < CLEANUP_BATCH + 10; i++) banner(`0${String(i).padStart(7, '0')}-1111-4111-8111-111111111111`, at, 2 * ORPHAN_AGE_MS);
    let t = at + ORPHAN_BUDGET_MS;
    class Failing extends FakeServerStore {
      override removeBanners(paths: readonly string[]): Promise<string[]> {
        return super.removeBanners(paths.filter((p) => !p.startsWith(P2) && !p.startsWith('00000000')));
      }
      override async listBanners(prefix: string, cursor: string | null, limit: number) {
        t += 1000;
        return super.listBanners(prefix, cursor, limit);
      }
    }
    const store = new Failing(
      () => state,
      (s) => void (state = s),
    );
    const list = vi.spyOn(store, 'listBanners');
    expect(await cleanupBanners({ ...depsOver(store, at), now: () => t }, at)).toEqual({ removed: CLEANUP_BATCH - 1, failed: 2 });
    expect(list).toHaveBeenCalledTimes(1);
    expect(stampOf(P2)).toBe(NOW);
  });
});

describe('cleanupSubmissions', () => {
  const submission = (daysAgo: number, detail: unknown = null) =>
    state.submissions.push({ ticketId: crypto.randomUUID(), userId: ME, runId: crypto.randomUUID(), at: NOW - daysAgo * DAY_MS, claimedAt: 0, outcome: null, detail });

  it('forgets submissions past 7 days, and past 30 with a detail, batch after batch', async () => {
    vi.useFakeTimers({ now: NOW });
    try {
      for (const d of [1, 6, 8, 20]) submission(d);
      for (const d of [8, 29, 31]) submission(d, { submitted: {}, replayed: {} });
      const store = fakeStore();
      const prune = vi.spyOn(store, 'pruneSubmissions');
      expect(await cleanupSubmissions(depsOver(store, NOW), NOW)).toBe(3);
      expect(prune).toHaveBeenCalledWith(SUBMISSIONS_BATCH);
      expect(state.submissions.map((x) => [(NOW - x.at) / DAY_MS, x.detail !== null])).toEqual([
        [1, false],
        [6, false],
        [8, true],
        [29, true],
      ]);
      prune.mockResolvedValueOnce(SUBMISSIONS_BATCH).mockResolvedValueOnce(SUBMISSIONS_BATCH).mockResolvedValueOnce(2);
      expect(await cleanupSubmissions(depsOver(store, NOW), NOW)).toBe(2 * SUBMISSIONS_BATCH + 2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the Netlify scheduled function', () => {
  it('returns the shared daily cleanup body and keeps its @daily schedule', async () => {
    const { default: scheduled, config } = await import('../../netlify/functions/cleanup-logs.mjs');
    expect(config).toEqual({ schedule: '@daily' });
    deps = null;
    const off = await scheduled();
    expect([off.status, await off.json()]).toEqual([503, { error: 'unconfigured' }]);

    run(ME, 100, 30);
    const stale = run(ME, 50, 30);
    deps = depsOver(fakeStore(), NOW);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const on = await scheduled();
    expect([on.status, await on.json()]).toEqual([200, { removed: 1, failed: 0, avatars: { removed: 0, failed: 0 }, banners: { removed: 0, failed: 0 }, submissions: 0, rooms: { closed: 0, deleted: 0 }, badges: { awarded: 0, swept: 0, done: true, last: null } }]);
    log.mockRestore();
    expect(stored(stale)).toBe(false);
  });
});

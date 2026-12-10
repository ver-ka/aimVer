import type { Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { FAKE_FLAG_KEY, FAKE_STATE_KEY } from '../src/account/client';
import { fixtureState } from '../src/account/fake/fixtures';
import { PROVIDER_USERS, emptyState, type FakeRun, type FakeState, type StoredProfile } from '../src/account/fake/state';
import { encodeLog } from '../src/account/wire';
import { resolveParams, type RunConfig } from '../src/sim';
import { summary } from './history-seed';
import { K, logOf, microEvs, scriptFor } from './scripts';

// Browser tests against the in-page fake backend. The fake keeps its whole state in localStorage, so
// a test writes the state before the page loads and reads it back from the page.

/**
 * Selects the fake backend on every page load of the test, and stores `state` (over an empty one)
 * when no state is stored yet, so a reload keeps what the page changed.
 */
export async function useFake(page: Page, state?: Partial<FakeState>): Promise<void> {
  const json = state === undefined ? null : JSON.stringify({ ...emptyState(), ...state });
  await page.addInitScript(
    ([flagKey, stateKey, value]) => {
      localStorage.setItem(flagKey, 'fake');
      if (value !== null && localStorage.getItem(stateKey) === null) localStorage.setItem(stateKey, value);
    },
    [FAKE_FLAG_KEY, FAKE_STATE_KEY, json] as const,
  );
}

/**
 * A player with this handle and profile (over a plain one), signed in as the fake's discord user, so
 * signing out and in again with discord returns to the same player. An avatar is stored as the
 * database would, normalised to its href.
 */
export function signedIn(handle: string, over: Partial<StoredProfile> = {}): Partial<FakeState> {
  const avatarUrl = over.avatarUrl ? new URL(over.avatarUrl).href : null;
  const profile: StoredProfile = {
    id: PROVIDER_USERS.discord,
    handle,
    bio: '',
    country: null,
    socials: {},
    setup: null,
    finder: null,
    bannerChoice: null,
    createdAt: '2026-11-01T12:00:00.000Z',
    showSetup: true,
    showFinder: true,
    handleChangedAt: null,
    ...over,
    avatarUrl,
    banned: false,
  };
  return { session: profile.id, users: [{ id: profile.id, avatarUrl }], profiles: [profile] };
}

/** The fake's state as the page holds it. */
export async function fakeState(page: Page): Promise<FakeState> {
  const raw = await page.evaluate((key) => localStorage.getItem(key), FAKE_STATE_KEY);
  return { ...emptyState(), ...(raw === null ? {} : (JSON.parse(raw) as Partial<FakeState>)) };
}

/** The browser tests' boards: the fixture placed against now, so `today` and `this week` hold runs; demo also holds supporter (withSupporter). */
export function fixture(): FakeState {
  return withSupporter(fixtureState(Date.now()), 'demo');
}

/**
 * `handle` also given early supporter, as only SQL grants it: the fixtures give demo beta tester alone,
 * and the badge tests want a player whose pick can differ from their rarest.
 */
export function withSupporter(state: FakeState, handle: string): FakeState {
  const p = state.profiles.find((x) => x.handle === handle)!;
  const at = state.badges?.[0]?.at ?? new Date().toISOString();
  return { ...state, badges: [...(state.badges ?? []), { userId: p.id, badge: 'supporter', at, runs: [], backfill: true }] };
}

/**
 * A badge is opt-in (a row shows the player's pick, never a default), so the boards need picks: of the
 * `userIds`, every third picks beta tester, every third (the next) is given dev and picks it, the rest
 * pick none. `state` is changed in place.
 */
export function withPicks(state: FakeState, userIds: readonly string[]): FakeState {
  const at = state.badges?.[0]?.at ?? new Date().toISOString();
  userIds.forEach((id, i) => {
    const p = state.profiles.find((x) => x.id === id)!;
    if (i % 3 === 0) p.badgeChoice = 'beta';
    else if (i % 3 === 1) {
      (state.badges ??= []).push({ userId: id, badge: 'dev', at, runs: [], backfill: true });
      p.badgeChoice = 'dev';
    }
  });
  return state;
}

/** Every player picks beta tester (the fixtures give everyone it), so every row shows a badge. `state` is changed in place. */
export function everyonePicks(state: FakeState): FakeState {
  for (const p of state.profiles) p.badgeChoice = 'beta';
  return state;
}

/**
 * The state with a verified gridshot 30 s run of `userId` played at `at`, from a real scripted run
 * (pre-flight S8: the fixture's logs are empty gzips): its times on whole microseconds, its summary
 * the replay's numbers. `log`: `real` stores the log encoded and gzipped under its logPath, `none`
 * stores no log, `corrupt` stores bytes that are not gzip.
 */
export function withLoggedRun(state: FakeState, userId: string, at: string, log: 'real' | 'none' | 'corrupt' = 'real'): { state: FakeState; run: FakeRun } {
  const cfg: RunConfig = { drill: 'gridshot', seed: 4242, durationMs: 30000, degPerCount: K, params: resolveParams('gridshot') };
  const played = logOf(cfg, microEvs(scriptFor(cfg).evs));
  const { score, hits, shots, accuracy } = played.result;
  const id = randomUUID();
  const s = summary({ id, at, drill: cfg.drill, durationMs: cfg.durationMs, seed: cfg.seed, score, hits, shots, accuracy, cm360: 31.5 });
  const logPath = log === 'none' ? null : `${userId}/${id}.avl.gz`;
  const bytes = log === 'real' ? gzipSync(encodeLog(played.log)!) : Buffer.from('not a gzip stream at all');
  const run: FakeRun = { userId, summary: s, verified: true, held: false, hidden: false, logPath, updatedAt: at };
  const logs = logPath === null ? state.logs : { ...state.logs, [logPath]: bytes.toString('base64') };
  return { state: { ...state, runs: [...state.runs, run], logs }, run };
}

/** The clock past the fixture's January: the first finished seasons are December 2026 and January 2027. */
export const SEASONS_NOW = '2027-02-10T12:00:00Z';

/**
 * The state with January 2027 runs: five players on gridshot 30 s (scores falling by player), one on
 * flicks 15 s, and the banned player above them all (who is on no podium). The fixture's own runs
 * stand in December.
 */
export function withJanuaryRuns(state: FakeState): FakeState {
  // Not `empty`, the fixture's player with no runs.
  const live = state.profiles.filter((p) => !p.banned && p.handle !== 'empty');
  const banned = state.profiles.find((p) => p.banned)!;
  const run = (userId: string, i: number, drill: 'gridshot' | 'flicks', durationMs: number, score: number): FakeRun => {
    const at = `2027-01-${String(10 + i).padStart(2, '0')}T12:00:00.000Z`;
    return { userId, summary: summary({ id: randomUUID(), at, drill, durationMs, score }), verified: true, held: false, hidden: false, logPath: null, updatedAt: at };
  };
  const runs = [
    ...live.slice(0, 5).map((p, i) => run(p.id, i, 'gridshot', 30000, 90_000 - i * 1000)),
    run(live[5].id, 6, 'flicks', 15000, 80_000),
    run(banned.id, 7, 'gridshot', 30000, 99_999),
  ];
  return { ...state, runs: [...state.runs, ...runs] };
}

/** The same state, signed in as the fixture player with this handle. */
export function asPlayer(state: FakeState, handle: string): FakeState {
  const p = state.profiles.find((x) => x.handle === handle);
  if (!p) throw new Error(`no fixture player ${handle}`);
  return { ...state, session: p.id };
}

/**
 * An image drawn in the page and encoded as `type`, for a banner upload: a dusk over hills, or
 * `bright`, a pale noon sky (to test the head's text over a light picture). The page may be
 * about:blank.
 */
export async function drawnImage(page: Page, type: 'image/png' | 'image/jpeg' | 'image/webp', width = 1500, height = 500, look: 'dusk' | 'bright' = 'dusk'): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ([type, width, height, look]) => {
      const c = new OffscreenCanvas(width, height);
      const g = c.getContext('2d')!;
      const sky = g.createLinearGradient(0, 0, 0, height);
      const stops = look === 'dusk' ? ['#1d1b3a', '#5b3a72', '#d9735b', '#f2b36b'] : ['#cfe6ff', '#eaf4ff', '#ffffff', '#fff6dd'];
      stops.forEach((col, i) => sky.addColorStop(i / (stops.length - 1), col));
      g.fillStyle = sky;
      g.fillRect(0, 0, width, height);
      // The sun, low over the hills.
      const sun = g.createRadialGradient(width * 0.68, height * 0.7, 0, width * 0.68, height * 0.7, height * 0.5);
      sun.addColorStop(0, look === 'dusk' ? 'rgba(255,214,150,0.95)' : 'rgba(255,255,240,1)');
      sun.addColorStop(1, 'rgba(255,214,150,0)');
      g.fillStyle = sun;
      g.fillRect(0, 0, width, height);
      // Three ranges of hills, nearer ones darker.
      const ranges = look === 'dusk' ? ['#3b2b4f', '#2a2140', '#17142a'] : ['#d6e4d0', '#bcd3b4', '#a3c299'];
      ranges.forEach((col, i) => {
        g.fillStyle = col;
        g.beginPath();
        g.moveTo(0, height);
        const base = height * (0.62 + i * 0.12);
        for (let x = 0; x <= width; x += width / 60) {
          const y = base - Math.sin(x / (width / (3 + i * 2)) + i * 1.7) * height * 0.08 - Math.sin(x / (width / (11 + i))) * height * 0.03;
          g.lineTo(x, y);
        }
        g.lineTo(width, height);
        g.closePath();
        g.fill();
      });
      if (look === 'dusk') {
        // A few stars in the upper sky.
        g.fillStyle = 'rgba(255,255,255,0.8)';
        for (let i = 0; i < 70; i++) {
          const x = (Math.sin(i * 91.7) * 0.5 + 0.5) * width;
          const y = (Math.sin(i * 47.3) * 0.5 + 0.5) * height * 0.4;
          g.fillRect(x, y, 2, 2);
        }
      }
      const blob = await c.convertToBlob({ type, quality: 0.9 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(bin);
    },
    [type, width, height, look] as const,
  );
  return Buffer.from(base64, 'base64');
}

/** `state` with `bytes` stored as `handle`'s custom banner (of `ext`), stamped and chosen, as the server leaves it. */
export function withCustomBanner(state: FakeState, handle: string, bytes: Buffer, ext: 'png' | 'jpg' | 'webp' = 'webp', at = Date.now()): FakeState {
  const p = state.profiles.find((x) => x.handle === handle);
  if (!p) throw new Error(`no player ${handle}`);
  const type = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[ext];
  return {
    ...state,
    profiles: state.profiles.map((x) => (x.id === p.id ? { ...x, bannerChoice: 'custom', bannerStamp: { ext, v: at } } : x)),
    banners: { ...state.banners, [`${p.id}/banner.${ext}`]: { type, data: bytes.toString('base64'), at } },
  };
}

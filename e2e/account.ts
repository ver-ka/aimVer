import type { Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { FAKE_FLAG_KEY, FAKE_STATE_KEY } from '../src/account/client';
import { fixtureState } from '../src/account/fake/fixtures';
import { PROVIDER_USERS, emptyState, type FakeRun, type FakeState } from '../src/account/fake/state';
import type { OwnProfile } from '../src/account/profile';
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
export function signedIn(handle: string, over: Partial<OwnProfile> = {}): Partial<FakeState> {
  const avatarUrl = over.avatarUrl ? new URL(over.avatarUrl).href : null;
  const profile: OwnProfile & { banned: boolean } = {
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

/** The browser tests' boards: the fixture placed against now, so `today` and `this week` hold runs. */
export function fixture(): FakeState {
  return fixtureState(Date.now());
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

/** The same state, signed in as the fixture player with this handle. */
export function asPlayer(state: FakeState, handle: string): FakeState {
  const p = state.profiles.find((x) => x.handle === handle);
  if (!p) throw new Error(`no fixture player ${handle}`);
  return { ...state, session: p.id };
}

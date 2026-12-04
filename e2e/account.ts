import type { Page } from '@playwright/test';
import { FAKE_FLAG_KEY, FAKE_STATE_KEY } from '../src/account/client';
import { fixtureState } from '../src/account/fake/fixtures';
import { emptyState, type FakeState } from '../src/account/fake/state';
import type { OwnProfile } from '../src/account/profile';

// Browser tests against the in-page fake backend. The fake keeps its whole state in localStorage, so
// a test writes the state before the page loads and reads it back from the page.

/** The fake's discord user (its sign in signs in as this id), so signing out and in again with discord returns to the same player. */
const DISCORD_USER = '00000000-0000-4000-8000-000000000001';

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

/** A player with this handle and profile (over a plain one), signed in. An avatar is stored as the database would, normalised to its href. */
export function signedIn(handle: string, over: Partial<OwnProfile> = {}): Partial<FakeState> {
  const avatarUrl = over.avatarUrl ? new URL(over.avatarUrl).href : null;
  const profile: OwnProfile & { banned: boolean } = {
    id: DISCORD_USER,
    handle,
    bio: '',
    country: null,
    socials: {},
    setup: null,
    finder: null,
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

/** The same state, signed in as the fixture player with this handle. */
export function asPlayer(state: FakeState, handle: string): FakeState {
  const p = state.profiles.find((x) => x.handle === handle);
  if (!p) throw new Error(`no fixture player ${handle}`);
  return { ...state, session: p.id };
}

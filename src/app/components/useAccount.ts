'use client';

import { useSyncExternalStore } from 'react';
import { convertLegacyAvatar, needsAdoption } from '../../account/adoptAvatar';
import type { Backend, SessionUser } from '../../account/backend';
import { AUTH_STORAGE_KEY, loadBackend, sessionMaybeHeld } from '../../account/client';
import type { OwnProfile } from '../../account/profile';
import { setSessionHint } from '../../account/sessionHint';

// One shared copy, as useSettings.ts keeps one, so the navbar, the account pages and the sync engine
// agree. Nothing is read until something asks (the sync engine does on every page, once its backend
// loads), and nothing waits on it: it is read in the background and pushed to whoever listens.
//
// A profile read that still holds a provider's picture (one claimed before
// 20261204000015_avatars_own.sql) has it copied into storage, once a page load for each player
// (convertLegacyAvatar): the account is read again when it is copied or cleared, and left as it is
// for a later load otherwise.

export type Account =
  | { state: 'loading' }
  /** No backend: neither keys nor the fake. */
  | { state: 'off' }
  | { state: 'out' }
  /** Signed in, with no handle yet. */
  | { state: 'claim'; user: SessionUser }
  | { state: 'in'; user: SessionUser; profile: OwnProfile }
  /** Signed in, but the profile could not be read. */
  | { state: 'offline'; user: SessionUser };

const LOADING: Account = { state: 'loading' };
const OFF: Account = { state: 'off' };
const OUT: Account = { state: 'out' };

let current: Account = LOADING;
let started = false;
/** Subscribed to the backend's sign in and sign out (its own: the fake hears only itself). */
let watching = false;
/** Bumped by each read, so a slow read cannot overwrite a newer one. */
let reads = 0;
/** The last read threw (the backend's code could not load): `off` until a read succeeds. */
let threw = false;
const listeners = new Set<(a: Account) => void>();
/**
 * The session as last read: undefined until a read has answered it, null signed out (or no backend).
 * Published as soon as the session is read, before the profile (a network read) is.
 */
let session: SessionUser | null | undefined;
const sessionListeners = new Set<() => void>();

function emit(next: Account): void {
  current = next;
  for (const l of [...listeners]) l(next);
}

/** Publishes the session read by read `n` (unless a newer read began), keeping the same object while it is the same player. */
function publishSession(n: number, user: SessionUser | null): void {
  if (n !== reads) return;
  setSessionHint(user !== null);
  const same = user === null ? session === null : session != null && session.id === user.id && session.avatarUrl === user.avatarUrl && session.provider === user.provider;
  if (same) return;
  session = user;
  for (const l of [...sessionListeners]) l();
}

async function read(b: Backend, n: number): Promise<Account> {
  const user = await b.session();
  publishSession(n, user);
  if (user === null) return OUT;
  const p = await b.ownProfile();
  if (!p.ok) return { state: 'offline', user };
  return p.data === null ? { state: 'claim', user } : { state: 'in', user, profile: p.data };
}

/** The players whose provider picture this page load has set out to copy: once each. */
const converting = new Set<string>();

/** For a signed-in read whose profile still holds a provider's picture: its copy, in the background, once a page load. */
function convertOnce(b: Backend, a: Account): void {
  if (a.state !== 'in' || !needsAdoption(a.profile) || converting.has(a.user.id)) return;
  converting.add(a.user.id);
  void convertLegacyAvatar(b, a.profile).then((r) => (r === 'later' ? undefined : refreshAccount()));
}

/** After a read that could not reach the profile (offline) or load the backend: read again after these, then every last one. */
export const RETRY_MS: readonly number[] = [5_000, 30_000, 120_000];
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retries = 0;

/** Whether the last read failed in a way a later read may not (the profile out of reach, the backend's code not loaded). */
const unread = () => current.state === 'offline' || threw;

/** After a failed read, the next one on the backoff (RETRY_MS); after a good one, none and the backoff starts over. */
function scheduleRetry(): void {
  if (retryTimer !== null) clearTimeout(retryTimer);
  retryTimer = null;
  if (!unread()) {
    retries = 0;
    return;
  }
  const ms = RETRY_MS[Math.min(retries, RETRY_MS.length - 1)];
  retries++;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void refreshAccount();
  }, ms);
}

/**
 * Listens, once, for the browser coming back online and the page becoming visible, to read again what
 * it could not; true the first time.
 */
function start(): boolean {
  if (started || typeof window === 'undefined') return false;
  started = true;
  window.addEventListener('online', () => {
    if (unread()) void refreshAccount();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && unread()) void refreshAccount();
  });
  // Signed in or out in another tab while this one never loaded the backend (sessionMaybeHeld).
  window.addEventListener('storage', (e) => {
    if (e.key === AUTH_STORAGE_KEY && !watching) void refreshAccount();
  });
  return true;
}

/** The account as last read; 'loading' until the backend answers. */
export function getAccount(): Account {
  return current;
}

/** Reads the session and profile again and tells every listener. */
export async function refreshAccount(): Promise<void> {
  start();
  const n = ++reads;
  let next: Account;
  let failed = false;
  let b: Backend | null = null;
  try {
    // Signed out for sure (no stored session): `out`, without downloading the backend's client.
    if (!sessionMaybeHeld()) {
      if (n !== reads) return;
      threw = false;
      publishSession(n, null);
      emit(OUT);
      scheduleRetry();
      return;
    }
    b = await loadBackend();
    if (b !== null && !watching) {
      watching = true;
      b.onSession(() => void refreshAccount());
    }
    next = b === null ? OFF : await read(b, n);
  } catch {
    // The backend's code could not load: as with no backend, until the next read.
    next = OFF;
    failed = true;
  }
  if (n !== reads) return;
  threw = failed;
  if (next.state === 'off') publishSession(n, null);
  emit(next);
  scheduleRetry();
  if (b !== null) convertOnce(b, next);
}

/** Signs out on this device and reads the account again; never rejects. Local data stays. */
export async function signOut(): Promise<void> {
  try {
    const b = await loadBackend();
    await b?.signOut();
  } catch {
    // Still signed in (or the backend could not load): the read below shows whichever it is.
  }
  await refreshAccount();
}

/** `cb` runs on each change of the account; returns the unsubscribe. */
export function onAccount(cb: (a: Account) => void): () => void {
  listeners.add(cb);
  if (start()) void refreshAccount();
  return () => void listeners.delete(cb);
}

/** `cb` runs when the session read changes (sessionKnown); returns the unsubscribe. */
export function onSessionKnown(cb: () => void): () => void {
  sessionListeners.add(cb);
  if (start()) void refreshAccount();
  return () => void sessionListeners.delete(cb);
}

/** The session as last read: undefined until read, null signed out or with no backend. */
export function getSessionKnown(): SessionUser | null | undefined {
  return session;
}

const serverSnapshot = (): Account => LOADING;

/** The account: 'loading' during server rendering and until the backend answers, 'off' with no backend. */
export function useAccount(): Account {
  return useSyncExternalStore(onAccount, getAccount, serverSnapshot);
}

/**
 * The signed-in player as soon as the session is read (fast: storage), without waiting for the profile
 * (a network read): undefined until then, null signed out or with no backend.
 */
export function useSessionKnown(): SessionUser | null | undefined {
  return useSyncExternalStore(onSessionKnown, getSessionKnown, () => undefined);
}

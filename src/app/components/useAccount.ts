'use client';

import { useSyncExternalStore } from 'react';
import type { Backend, SessionUser } from '../../account/backend';
import { loadBackend } from '../../account/client';
import type { OwnProfile } from '../../account/profile';

// One shared copy, as useSettings.ts keeps one, so the navbar, the account pages and the sync engine
// agree. Nothing is read until something asks (the sync engine does on every page, once its backend
// loads), and nothing waits on it: it is read in the background and pushed to whoever listens.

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

function emit(next: Account): void {
  current = next;
  for (const l of [...listeners]) l(next);
}

async function read(b: Backend): Promise<Account> {
  const user = await b.session();
  if (user === null) return OUT;
  const p = await b.ownProfile();
  if (!p.ok) return { state: 'offline', user };
  return p.data === null ? { state: 'claim', user } : { state: 'in', user, profile: p.data };
}

/** Listens, once, for the browser coming back online, to read again what it could not; true the first time. */
function start(): boolean {
  if (started || typeof window === 'undefined') return false;
  started = true;
  window.addEventListener('online', () => {
    if (current.state === 'offline' || threw) void refreshAccount();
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
  try {
    const b = await loadBackend();
    if (b !== null && !watching) {
      watching = true;
      b.onSession(() => void refreshAccount());
    }
    next = b === null ? OFF : await read(b);
  } catch {
    // The backend's code could not load: as with no backend, until the next read.
    next = OFF;
    failed = true;
  }
  if (n !== reads) return;
  threw = failed;
  emit(next);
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

const serverSnapshot = (): Account => LOADING;

/** The account: 'loading' during server rendering and until the backend answers, 'off' with no backend. */
export function useAccount(): Account {
  return useSyncExternalStore(onAccount, getAccount, serverSnapshot);
}

// Which backend the browser talks to: the in-page fake (development and tests, behind a localStorage
// flag), Supabase (when its public URL and key are built in), or none.

import type { Backend } from './backend';

/** localStorage key; the value 'fake' selects the fake backend outside production. */
export const FAKE_FLAG_KEY = 'aimver.backend';
/** localStorage key of the fake backend's whole state. */
export const FAKE_STATE_KEY = 'aimver.fake.v1';
/**
 * sessionStorage key, e2e only: a user id that is this tab's session in the fake, in place of the
 * stored one, so two tabs of one browser are two players.
 */
export const FAKE_TAB_SESSION_KEY = 'aimver.fake.tab-session';

/** This tab's sessionStorage, or nothing where there is none or it cannot be read. */
function tabStorage(): Pick<Storage, 'getItem'> | undefined {
  try {
    return typeof sessionStorage === 'undefined' ? undefined : sessionStorage;
  } catch {
    return undefined;
  }
}

export function backendChoice(e: { production: boolean; flag: string | null; url: string | undefined; key: string | undefined }): 'fake' | 'supabase' | null {
  if (!e.production && e.flag === 'fake') return 'fake';
  if (e.url && e.key) return 'supabase';
  return null;
}

function readFlag(): string | null {
  try {
    return localStorage.getItem(FAKE_FLAG_KEY);
  } catch {
    return null;
  }
}

async function choose(): Promise<Backend | null> {
  const choice = backendChoice({
    production: process.env.NODE_ENV === 'production',
    flag: readFlag(),
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    key: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
  // The condition is the literal NODE_ENV test so a production build drops the fake's chunk entirely.
  if (process.env.NODE_ENV !== 'production') {
    if (choice === 'fake') {
      const { FakeBackend } = await import('./fake/backend');
      return new FakeBackend(localStorage, { tab: tabStorage() });
    }
  }
  if (choice === 'supabase') {
    const { supabaseBackend } = await import('./supabase/backend');
    return supabaseBackend(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!);
  }
  return null;
}

/** Where the browser keeps the Supabase session (localStorage); the Supabase adapter stores it there. */
export const AUTH_STORAGE_KEY = 'aimver.supabase.auth';

/**
 * Whether this page may hold a session: false only for Supabase with no stored session and no
 * sign-in callback to finish (`/auth/`), so a signed-out visitor's account read answers `out`
 * without downloading the Supabase client. The fake, and storage that cannot be read, say true.
 */
export function sessionMaybeHeld(): boolean {
  if (typeof window === 'undefined') return false;
  const choice = backendChoice({
    production: process.env.NODE_ENV === 'production',
    flag: readFlag(),
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    key: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
  if (choice !== 'supabase') return true;
  try {
    return localStorage.getItem(AUTH_STORAGE_KEY) !== null || location.pathname.startsWith('/auth/');
  } catch {
    return true;
  }
}

let loaded: Promise<Backend | null> | null = null;

/** The backend of this page, made once. Null on the server and when none is configured. */
export function loadBackend(): Promise<Backend | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  // A failed load is not kept, so the next call tries again.
  loaded ??= choose().catch((e: unknown) => {
    loaded = null;
    throw e;
  });
  return loaded;
}

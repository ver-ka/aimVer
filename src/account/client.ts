// Which backend the browser talks to: the in-page fake (development and tests, behind a localStorage
// flag), Supabase (when its public URL and key are built in), or none.

import type { Backend } from './backend';

/** localStorage key; the value 'fake' selects the fake backend outside production. */
export const FAKE_FLAG_KEY = 'aimver.backend';
/** localStorage key of the fake backend's whole state. */
export const FAKE_STATE_KEY = 'aimver.fake.v1';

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
      return new FakeBackend(localStorage);
    }
  }
  if (choice === 'supabase') {
    const { supabaseBackend } = await import('./supabase/backend');
    return supabaseBackend(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!);
  }
  return null;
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

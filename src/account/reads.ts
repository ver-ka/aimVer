import type { Backend, Res } from './backend';
import { loadBackend } from './client';

/** A read's answer when the call threw. */
export const FAILED = { ok: false, error: 'failed' } as const;
const OFFLINE = { ok: false, error: 'offline' } as const;

/** A public read that never rejects: no backend is `offline`, a thrown call `failed`. */
export async function publicRead<T>(call: (b: Backend) => Promise<Res<T>>): Promise<Res<T>> {
  try {
    const b = await loadBackend();
    return b === null ? OFFLINE : await call(b);
  } catch {
    return FAILED;
  }
}

/** A read that never rejects: a thrown call is `failed`. */
export function safe<T>(read: () => Promise<Res<T>>): Promise<Res<T>> {
  try {
    return read().catch(() => FAILED);
  } catch {
    return Promise.resolve(FAILED);
  }
}

import { LOCAL_SOUNDS, type LocalManifest } from './library';

const FILE = /^[a-z-]+\.ogg$/;

/**
 * The owner's local sounds (git-ignored, made by scripts/sfx.mts --tmack). Only `next dev` asks: a
 * production build never fetches the manifest. Any failure, or no manifest, answers null. `no-store`,
 * since /sfx is cached for a week and a rerun of the script must show at once. One fetch per page load:
 * the engine and the settings screen share its promise.
 */
export function loadLocalManifest(): Promise<LocalManifest | null> {
  if (process.env.NODE_ENV !== 'development') return Promise.resolve(null);
  fetched ??= fetchManifest();
  return fetched;
}

let fetched: Promise<LocalManifest | null> | null = null;

async function fetchManifest(): Promise<LocalManifest | null> {
  try {
    const res = await fetch('/sfx/local/manifest.json', { cache: 'no-store' });
    if (!res.ok) return null;
    const raw: unknown = await res.json();
    if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as { sounds?: unknown }).sounds)) return null;
    const sounds: LocalManifest['sounds'] = [];
    for (const e of (raw as { sounds: unknown[] }).sounds) {
      if (typeof e !== 'object' || e === null) continue;
      const { id, file, gain } = e as Record<string, unknown>;
      const known = LOCAL_SOUNDS.find((l) => l === id);
      if (known === undefined || typeof file !== 'string' || !FILE.test(file)) continue;
      if (typeof gain !== 'number' || !(gain > 0 && gain <= 1)) continue;
      sounds.push({ id: known, file, gain });
    }
    return { version: 1, sounds };
  } catch {
    return null;
  }
}

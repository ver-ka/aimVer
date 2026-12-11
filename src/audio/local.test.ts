import { afterEach, describe, expect, it, vi } from 'vitest';

// The manifest is memoised per module, so each test gets a fresh copy of it.
async function fresh() {
  vi.resetModules();
  return (await import('./local')).loadLocalManifest;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const answer = (body: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => body }));

describe('loadLocalManifest', () => {
  it('outside development it answers null without fetching', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const f = answer({ version: 1, sounds: [] });
    vi.stubGlobal('fetch', f);
    const loadLocalManifest = await fresh();
    expect(await loadLocalManifest()).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it('in development a missing manifest answers null', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubGlobal('fetch', answer(null, false));
    expect(await (await fresh())()).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('net'))));
    expect(await (await fresh())()).toBeNull();
  });

  it('in development it keeps only entries with a known local id, a file matching /^[a-z-]+\\.ogg$/ and a gain in (0, 1]', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const f = answer({
      version: 1,
      sounds: [
        { id: 'vice', file: 'vice.ogg', gain: 0.5 },
        { id: 'thock', file: 'thock.ogg', gain: 1 },
        { id: 'body', file: '../body.ogg', gain: 1 },
        { id: 'pop', file: 'pop.wav', gain: 1 },
        { id: 'bell', file: 'bell.ogg', gain: 0 },
        { id: 'tok', file: 'tok.ogg', gain: 1.2 },
        { id: 'perc', file: 'perc.ogg', gain: 'loud' },
        { id: 'kick', file: 'kick.ogg', gain: 1 },
        null,
      ],
    });
    vi.stubGlobal('fetch', f);
    const loadLocalManifest = await fresh();
    expect(await loadLocalManifest()).toEqual({
      version: 1,
      sounds: [
        { id: 'vice', file: 'vice.ogg', gain: 0.5 },
        { id: 'kick', file: 'kick.ogg', gain: 1 },
      ],
    });
    expect(f).toHaveBeenCalledWith('/sfx/local/manifest.json', { cache: 'no-store' });
  });

  it('every caller on a page shares one fetch', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const f = answer({ version: 1, sounds: [{ id: 'vice', file: 'vice.ogg', gain: 1 }] });
    vi.stubGlobal('fetch', f);
    const loadLocalManifest = await fresh();
    const [a, b] = await Promise.all([loadLocalManifest(), loadLocalManifest()]);
    expect(a).toBe(b);
    expect(await loadLocalManifest()).toBe(a);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

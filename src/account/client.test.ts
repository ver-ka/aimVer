import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUTH_STORAGE_KEY, FAKE_FLAG_KEY, backendChoice, loadBackend, sessionMaybeHeld } from './client';

const URL = 'https://example.supabase.co';
const KEY = 'sb_publishable_x';

describe('backendChoice', () => {
  // Every combination of production, the fake flag and the keys (both set or both missing).
  it.each([
    { production: false, flag: 'fake', url: URL, key: KEY, want: 'fake' },
    { production: false, flag: 'fake', url: undefined, key: undefined, want: 'fake' },
    { production: false, flag: null, url: URL, key: KEY, want: 'supabase' },
    { production: false, flag: null, url: undefined, key: undefined, want: null },
    { production: true, flag: 'fake', url: URL, key: KEY, want: 'supabase' },
    { production: true, flag: 'fake', url: undefined, key: undefined, want: null },
    { production: true, flag: null, url: URL, key: KEY, want: 'supabase' },
    { production: true, flag: null, url: undefined, key: undefined, want: null },
  ] as const)('production $production, flag $flag, url $url → $want', ({ want, ...e }) => {
    expect(backendChoice(e)).toBe(want);
  });

  it('needs both keys, non-empty', () => {
    expect(backendChoice({ production: false, flag: null, url: URL, key: undefined })).toBeNull();
    expect(backendChoice({ production: false, flag: null, url: undefined, key: KEY })).toBeNull();
    expect(backendChoice({ production: false, flag: null, url: '', key: KEY })).toBeNull();
    expect(backendChoice({ production: false, flag: null, url: URL, key: '' })).toBeNull();
  });

  it('takes only the exact flag value', () => {
    expect(backendChoice({ production: false, flag: 'FAKE', url: undefined, key: undefined })).toBeNull();
    expect(backendChoice({ production: false, flag: 'supabase', url: URL, key: KEY })).toBe('supabase');
  });
});

describe('loadBackend', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('is null on the server', async () => {
    expect(await loadBackend()).toBeNull();
  });

  it('in a browser with the fake flag, is the fake, made once', async () => {
    const map = new Map([[FAKE_FLAG_KEY, 'fake']]);
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) });
    vi.resetModules();
    const client = await import('./client');
    const b = await client.loadBackend();
    expect(b?.kind).toBe('fake');
    expect(await client.loadBackend()).toBe(b);
  });

  it('the fake takes this tab\'s session from sessionStorage when it holds one', async () => {
    const state = { session: 'stored', users: [{ id: 'stored', avatarUrl: null }, { id: 'tabbed', avatarUrl: null }] };
    const map = new Map([[FAKE_FLAG_KEY, 'fake'], ['aimver.fake.v1', JSON.stringify(state)]]);
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) });
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => (k === 'aimver.fake.tab-session' ? 'tabbed' : null) });
    vi.resetModules();
    const client = await import('./client');
    expect(client.FAKE_TAB_SESSION_KEY).toBe('aimver.fake.tab-session');
    expect((await (await client.loadBackend())!.session())?.id).toBe('tabbed');
  });

  it('in a browser with both public keys and no flag, is the Supabase backend', async () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', KEY);
    vi.resetModules();
    const client = await import('./client');
    expect((await client.loadBackend())?.kind).toBe('supabase');
  });
});

describe('sessionMaybeHeld', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('with Supabase: false only with no stored session and no callback to finish', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', KEY);
    const map = new Map<string, string>();
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', { getItem: (k: string) => map.get(k) ?? null });
    vi.stubGlobal('location', { pathname: '/' });
    expect(sessionMaybeHeld()).toBe(false);
    vi.stubGlobal('location', { pathname: '/auth/callback' });
    expect(sessionMaybeHeld()).toBe(true);
    vi.stubGlobal('location', { pathname: '/leaderboards' });
    map.set(AUTH_STORAGE_KEY, '{}');
    expect(sessionMaybeHeld()).toBe(true);
  });

  it('the fake or no backend: true (nothing to spare), and storage that throws: true', () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', { getItem: () => null });
    vi.stubGlobal('location', { pathname: '/' });
    expect(sessionMaybeHeld()).toBe(true);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', KEY);
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied'); } });
    expect(sessionMaybeHeld()).toBe(true);
  });
});

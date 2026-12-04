import { afterEach, describe, expect, it, vi } from 'vitest';
import { bearer, serverDeps, siteUrl } from './env';

const req = (authorization?: string) => new Request('http://localhost/api/tickets', { method: 'POST', headers: authorization === undefined ? {} : { authorization } });

describe('bearer', () => {
  it('reads the token of a Bearer header, the scheme in any case', () => {
    expect(bearer(req('Bearer abc.def-ghi'))).toBe('abc.def-ghi');
    expect(bearer(req('bearer abc'))).toBe('abc');
    expect(bearer(req('BEARER abc'))).toBe('abc');
  });

  it('null without a header, without a token, for another scheme, or for more than one token', () => {
    expect(bearer(req())).toBeNull();
    expect(bearer(req('Bearer'))).toBeNull();
    expect(bearer(req('Bearer '))).toBeNull();
    expect(bearer(req('Basic x'))).toBeNull();
    expect(bearer(req('Bearer a b'))).toBeNull();
    expect(bearer(req('Bearerabc'))).toBeNull();
  });
});

describe('serverDeps', () => {
  const URL = 'https://example.supabase.co';
  const SECRET = 'sb_secret_0123456789abcdefghijklmnop';

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('null with either variable unset or empty', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', undefined);
    vi.stubEnv('SUPABASE_SECRET_KEY', SECRET);
    expect(await serverDeps()).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL);
    vi.stubEnv('SUPABASE_SECRET_KEY', undefined);
    expect(await serverDeps()).toBeNull();
    vi.stubEnv('SUPABASE_SECRET_KEY', '');
    expect(await serverDeps()).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('SUPABASE_SECRET_KEY', SECRET);
    expect(await serverDeps()).toBeNull();
  });

  it('null for a secret shorter than 32 characters, which would make a guessable ticket key', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL);
    vi.stubEnv('SUPABASE_SECRET_KEY', 'x'.repeat(31));
    expect(await serverDeps()).toBeNull();
  });

  it('with both set: the server clock, uint32 seeds and UUIDs', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL);
    vi.stubEnv('SUPABASE_SECRET_KEY', SECRET);
    const deps = await serverDeps();
    expect(deps).not.toBeNull();
    const before = Date.now();
    const now = deps!.now();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
    const seed = deps!.seed();
    expect(Number.isInteger(seed) && seed >= 0 && seed <= 2 ** 32 - 1).toBe(true);
    expect(deps!.uuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(deps!.key.algorithm.name).toBe('HMAC');
  });

  it('makes one service client and key per URL and secret', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL);
    vi.stubEnv('SUPABASE_SECRET_KEY', SECRET);
    const a = (await serverDeps())!;
    const b = (await serverDeps())!;
    expect(b.store).toBe(a.store);
    expect(b.key).toBe(a.key);
    vi.stubEnv('SUPABASE_SECRET_KEY', SECRET + 'x');
    const c = (await serverDeps())!;
    expect(c.store).not.toBe(a.store);
    expect(c.key).not.toBe(a.key);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://other.supabase.co');
    expect((await serverDeps())!.store).not.toBe(c.store);
  });
});

describe('siteUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('URL when set (Netlify sets it), else the local server', () => {
    vi.stubEnv('URL', 'https://aimver.gg');
    expect(siteUrl()).toBe('https://aimver.gg');
    vi.stubEnv('URL', '');
    expect(siteUrl()).toBe('http://localhost:3000');
    vi.stubEnv('URL', undefined);
    expect(siteUrl()).toBe('http://localhost:3000');
  });

  it('a URL that does not parse is not used', () => {
    vi.stubEnv('URL', 'not a url');
    expect(siteUrl()).toBe('http://localhost:3000');
  });
});

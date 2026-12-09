import { afterEach, describe, expect, it, vi } from 'vitest';
import { DAILY_EPOCH } from '../daily/def';
import { bearer, dailyDeps, serverDeps } from './env';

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

describe('dailyDeps', () => {
  const NAME = ['AIMVER', 'DAILY', 'SECRET'].join('_');

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('null while the daily secret is unset, empty or shorter than 32 characters', async () => {
    vi.stubEnv(NAME, undefined);
    expect(await dailyDeps()).toBeNull();
    vi.stubEnv(NAME, '');
    expect(await dailyDeps()).toBeNull();
    vi.stubEnv(NAME, 'x'.repeat(31));
    expect(await dailyDeps()).toBeNull();
  });

  it('with 32 characters: an HMAC key and DAILY_EPOCH, made once per secret', async () => {
    vi.stubEnv(NAME, 'x'.repeat(32));
    const a = (await dailyDeps())!;
    expect(a.key.algorithm.name).toBe('HMAC');
    expect(a.epoch).toBe(DAILY_EPOCH);
    expect((await dailyDeps())!.key).toBe(a.key);
    vi.stubEnv(NAME, 'y'.repeat(32));
    expect((await dailyDeps())!.key).not.toBe(a.key);
  });

  it('serverDeps carries it, or null without the daily secret', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('SUPABASE_SECRET_KEY', 'sb_secret_0123456789abcdefghijklmnop');
    vi.stubEnv(NAME, undefined);
    expect((await serverDeps())!.daily).toBeNull();
    vi.stubEnv(NAME, 'z'.repeat(40));
    expect((await serverDeps())!.daily).toBe(await dailyDeps());
  });
});

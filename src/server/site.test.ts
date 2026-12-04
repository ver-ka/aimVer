import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A fresh copy of the module, so its warn-once flag starts clear. */
async function load() {
  vi.resetModules();
  return (await import('./site')).siteUrl;
}

describe('siteUrl', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', undefined);
    vi.stubEnv('URL', undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('NEXT_PUBLIC_SITE_URL first, then URL (Netlify sets it), then the local server', async () => {
    const siteUrl = await load();
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://aimver.gg');
    vi.stubEnv('URL', 'https://aimver.netlify.app');
    expect(siteUrl()).toBe('https://aimver.gg');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
    expect(siteUrl()).toBe('https://aimver.netlify.app');
    vi.stubEnv('URL', '');
    expect(siteUrl()).toBe('http://localhost:3000');
  });

  it('a value that does not parse is skipped', async () => {
    const siteUrl = await load();
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'not a url');
    vi.stubEnv('URL', 'https://aimver.netlify.app');
    expect(siteUrl()).toBe('https://aimver.netlify.app');
    vi.stubEnv('URL', 'also not');
    expect(siteUrl()).toBe('http://localhost:3000');
  });

  it('falling back to localhost warns once in production, never outside it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let siteUrl = await load();
    siteUrl();
    expect(warn).not.toHaveBeenCalled();
    vi.stubEnv('NODE_ENV', 'production');
    siteUrl = await load();
    siteUrl();
    siteUrl();
    expect(warn).toHaveBeenCalledTimes(1);
    vi.stubEnv('URL', 'https://aimver.gg');
    siteUrl = await load();
    siteUrl();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A fresh copy of the module, so its warn-once flag starts clear. */
async function load() {
  vi.resetModules();
  return (await import('./site')).siteUrl;
}

async function loadHost() {
  vi.resetModules();
  return (await import('./site')).hostName;
}

describe('siteUrl', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', undefined);
    vi.stubEnv('URL', undefined);
    vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', undefined);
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

describe('siteUrl on Vercel', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', undefined);
    vi.stubEnv('URL', undefined);
    vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('the order is NEXT_PUBLIC_SITE_URL, URL, https:// + VERCEL_PROJECT_PRODUCTION_URL, then the local server', async () => {
    const siteUrl = await load();
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://aimver.gg');
    vi.stubEnv('URL', 'https://aimver.netlify.app');
    vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', 'aimver.vercel.app');
    expect(siteUrl()).toBe('https://aimver.gg');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
    expect(siteUrl()).toBe('https://aimver.netlify.app');
    vi.stubEnv('URL', '');
    expect(siteUrl()).toBe('https://aimver.vercel.app');
    vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', '');
    expect(siteUrl()).toBe('http://localhost:3000');
  });

  it('a Vercel value that is empty, has a scheme, a path, a space or other junk is skipped, never doubled', async () => {
    const siteUrl = await load();
    for (const bad of ['', 'https://aimver.vercel.app', 'http://aimver.vercel.app', 'aimver.vercel.app/path', 'aimver.vercel.app/', 'aim ver.vercel.app', ' aimver.vercel.app', 'aimver.vercel.app ', 'a@b.vercel.app', 'aimver.vercel.app:8080', 'aimver.vercel.app?x=1', 'aimver.vercel.app#x', '//aimver.vercel.app']) {
      vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', bad);
      const out = siteUrl();
      expect(out, JSON.stringify(bad)).toBe('http://localhost:3000');
    }
  });

  it('what it returns from the Vercel value always parses with protocol https: and no doubled scheme', async () => {
    const siteUrl = await load();
    vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', 'my-project-git-main.vercel.app');
    const out = siteUrl();
    expect(new URL(out).protocol).toBe('https:');
    expect(out).toBe('https://my-project-git-main.vercel.app');
    expect(out.match(/https?:\/\//g)).toHaveLength(1);
  });

  it('the production warning names all three variables', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('NODE_ENV', 'production');
    const siteUrl = await load();
    siteUrl();
    expect(warn).toHaveBeenCalledTimes(1);
    const text = String(warn.mock.calls[0][0]);
    for (const name of ['NEXT_PUBLIC_SITE_URL', 'URL', 'VERCEL_PROJECT_PRODUCTION_URL']) expect(text).toContain(name);
  });
});

describe('hostName', () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is 'Vercel' when VERCEL is '1'", async () => {
    vi.stubEnv('VERCEL', '1');
    expect((await loadHost())()).toBe('Vercel');
  });

  it("is 'Netlify' when VERCEL is unset, empty or '0'", async () => {
    for (const v of [undefined, '', '0']) {
      vi.stubEnv('VERCEL', v);
      expect((await loadHost())()).toBe('Netlify');
    }
  });
});

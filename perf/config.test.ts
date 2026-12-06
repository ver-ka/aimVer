import type { NextConfig } from 'next';
import { afterEach, describe, expect, it, vi } from 'vitest';

// next.config.mjs decides at import whether this is a probe build (NEXT_PUBLIC_AIMVER_PROBE exactly
// '1'), so each case imports a fresh copy under its own environment. The specifier is not a literal:
// the file is plain JavaScript with no declaration, which tsc would refuse to import (preflight P8).
const CONFIG = '../next.config.mjs';
const URL = 'https://example.supabase.co';

async function loadConfig(env: { probe?: string; url?: string }): Promise<NextConfig> {
  vi.stubEnv('NEXT_PUBLIC_AIMVER_PROBE', env.probe);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', env.url ?? '');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', env.url ? 'key' : '');
  vi.stubEnv('SUPABASE_SECRET_KEY', env.url ? 'secret' : '');
  vi.resetModules();
  const mod = (await import(/* @vite-ignore */ CONFIG)) as { default: NextConfig };
  return mod.default;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('next.config.mjs', () => {
  it('a probe build with a Supabase URL is refused', async () => {
    await expect(loadConfig({ probe: '1', url: URL })).rejects.toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
  });

  it('a keyless probe build uses .next-probe and tsconfig.probe.json', async () => {
    const config = await loadConfig({ probe: '1' });
    expect(config.distDir).toBe('.next-probe');
    expect(config.typescript?.tsconfigPath).toBe('tsconfig.probe.json');
    expect(config.env?.NEXT_PUBLIC_AIMVER_PROBE).toBe('1');
  });

  it('a normal build keeps the default distDir and tsconfig', async () => {
    // with or without keys, and with values of the flag that are not exactly '1'
    for (const env of [{}, { url: URL }, { probe: '0', url: URL }, { probe: 'true', url: URL }, { probe: '' }]) {
      const config = await loadConfig(env);
      expect(config.distDir, JSON.stringify(env)).toBeUndefined();
      expect(config.typescript?.tsconfigPath, JSON.stringify(env)).toBeUndefined();
      expect(typeof config.headers, JSON.stringify(env)).toBe('function');
      // Inlined as '' even when unset: an unset NEXT_PUBLIC_ variable is left as a runtime lookup on
      // the browser's process polyfill, which takes any window.process it finds.
      expect(config.env?.NEXT_PUBLIC_AIMVER_PROBE, JSON.stringify(env)).toBe('');
    }
  });
});

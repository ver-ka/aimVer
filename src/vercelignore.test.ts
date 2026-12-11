import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The Vercel CLI uploads the folder minus its own built-in list and .vercelignore (never .gitignore).
const lines = readFileSync(join(__dirname, '..', '.vercelignore'), 'utf8')
  .split('\n')
  .filter((l) => l.trim() !== '' && !l.startsWith('#'));

describe('.vercelignore', () => {
  it('leaves the local-only folders behind', () => {
    for (const entry of ['.next-probe', '.superpowers', 'perf/results', 'test-results', 'playwright-report', '.claude', 'supabase/.temp', 'AGENTS.md', 'public/sfx/local']) {
      expect(lines, entry).toContain(entry);
    }
  });

  it('never ignores what the build or the type check reads', () => {
    for (const needed of ['src', 'public', 'e2e', 'scripts', 'netlify', 'perf', 'supabase', 'package.json', 'package-lock.json', 'tsconfig.json', 'next.config.mjs', 'vercel.json', '.nvmrc']) {
      expect(lines, needed).not.toContain(needed);
    }
  });
});

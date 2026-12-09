import { createHmac } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DAILY_SECRET_MIN, dailyKey, dailySeed } from './seed';

const SECRET = 'x'.repeat(32);
const node = (secret: string, date: string) => createHmac('sha256', 'aimver-daily-v1:' + secret).update('daily.v1.' + date).digest().readUInt32BE(0);

describe('the daily seed', () => {
  it('equals node’s HMAC', async () => {
    expect(DAILY_SECRET_MIN).toBe(32);
    const key = await dailyKey(SECRET);
    for (const date of ['2026-12-09', '2027-01-01', '2028-02-29']) {
      const s = await dailySeed(key, date);
      expect(s).toBe(node(SECRET, date));
      expect(Number.isInteger(s) && s >= 0 && s < 2 ** 32).toBe(true);
    }
  });

  it('differs for the next day and for another secret', async () => {
    const s = await dailySeed(await dailyKey(SECRET), '2026-12-09');
    expect(await dailySeed(await dailyKey(SECRET), '2026-12-10')).not.toBe(s);
    expect(await dailySeed(await dailyKey('y'.repeat(32)), '2026-12-09')).not.toBe(s);
  });
});

// The seed module holds no secret, but today's and future seeds must come only from the server (or the
// fake's test secret, loaded on demand). No page, layout or use-client file loads it statically, and
// the shared daily modules never import it, so it is in no client bundle.
const ROOT = resolve(__dirname, '..', '..');
const SRC = join(ROOT, 'src');
const SEED = join(SRC, 'daily', 'seed.ts');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

/** Static, value (not type-only) imports and re-exports. */
function staticImports(path: string): string[] {
  const re = /^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?from\s+)?['"]([^'"]+)['"]/gm;
  return [...readFileSync(path, 'utf8').matchAll(re)].map((m) => m[1]);
}

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else if (spec.startsWith('@/')) base = join(SRC, spec.slice(2));
  else return null;
  for (const c of [base, ...['.ts', '.tsx'].map((x) => base + x), ...['index.ts', 'index.tsx'].map((x) => join(base, x))]) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}

function chainToSeed(start: string): string | null {
  const parent = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  for (let f = queue.shift(); f !== undefined; f = queue.shift()) {
    if (f === SEED) {
      const chain: string[] = [];
      for (let c: string | null | undefined = f; c; c = parent.get(c)) chain.unshift(relative(ROOT, c));
      return chain.join(' → ');
    }
    for (const spec of staticImports(f)) {
      const r = resolveImport(f, spec);
      if (r && !parent.has(r)) {
        parent.set(r, f);
        queue.push(r);
      }
    }
  }
  return null;
}

describe('the seed is in no client bundle', () => {
  it('no page, layout, use-client file or shared daily module statically reaches src/daily/seed.ts', () => {
    const all = files(SRC);
    const isClient = (p: string) => /^\s*(['"])use client\1/.test(readFileSync(p, 'utf8'));
    const isRoute = (p: string) => p.startsWith(join(SRC, 'app')) && /(^|\/)(page|layout|not-found|template|error)\.tsx$/.test(p);
    const shared = ['twists.ts', 'def.ts', 'label.ts', 'streak.ts'].map((f) => join(SRC, 'daily', f));
    const starts = [...all.filter((p) => isClient(p) || isRoute(p)), ...shared];
    expect(starts.length).toBeGreaterThan(10);
    expect(starts.map(chainToSeed).filter((c) => c !== null)).toEqual([]);
  });
});

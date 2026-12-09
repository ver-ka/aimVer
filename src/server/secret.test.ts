// The secret key stays on the server (pre-flight B1): its name appears only under src/server/, and
// nothing the browser can load (src/account/, src/sync/, a 'use client' file) reaches the modules
// that read it or hold the service-role client, directly or through other imports. The server's
// cores (store.ts, tickets.ts, runs.ts and the like) hold no secret, so the fake may import them.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..', '..');
const SRC = join(ROOT, 'src');
const SERVER = join(SRC, 'server');
/** The modules that read the secret or build the service-role client. */
const SECRET_HOLDERS = [join(SERVER, 'env.ts'), join(SERVER, 'supabase.ts')];
const NAME = ['SUPABASE', 'SECRET', 'KEY'].join('_');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(name) ? [path] : [];
  });
}

const ALL = files(SRC);
const isUnder = (path: string, dir: string) => path.startsWith(dir + sep);
const isClient = (path: string) => /^\s*(['"])use client\1/.test(readFileSync(path, 'utf8'));

/** The module specifiers a file imports or re-exports, statically or dynamically. */
function specifiers(path: string): string[] {
  const text = readFileSync(path, 'utf8');
  const out: string[] = [];
  for (const re of [/\bfrom\s+['"]([^'"]+)['"]/g, /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g, /^\s*import\s+['"]([^'"]+)['"]/gm]) {
    for (const m of text.matchAll(re)) out.push(m[1]);
  }
  return out;
}

/** The file a local specifier names, or null for a package. */
function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else if (spec.startsWith('@/')) base = join(SRC, spec.slice(2));
  else return null;
  for (const candidate of [base, ...['.ts', '.tsx', '.js', '.mjs'].map((x) => base + x), ...['index.ts', 'index.tsx'].map((x) => join(base, x))]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** The first of `targets` that `start` reaches through its imports, with the chain, or null. */
function reaches(start: string, targets: readonly string[]): string[] | null {
  const seen = new Set<string>([start]);
  const queue: string[][] = [[start]];
  while (queue.length) {
    const chain = queue.shift()!;
    const file = chain[chain.length - 1];
    if (targets.includes(file)) return chain;
    for (const spec of specifiers(file)) {
      const next = resolveImport(file, spec);
      if (next !== null && !seen.has(next)) {
        seen.add(next);
        queue.push([...chain, next]);
      }
    }
  }
  return null;
}

/** The secret holder `start` reaches through its imports, with the chain, or null. */
const reachesSecret = (start: string) => reaches(start, SECRET_HOLDERS);

describe('the secret key stays on the server', () => {
  it(`no file under src/ outside src/server/ names ${NAME}`, () => {
    const named = ALL.filter((f) => !isUnder(f, SERVER) && readFileSync(f, 'utf8').includes(NAME)).map((f) => relative(ROOT, f));
    expect(named).toEqual([]);
  });

  it('nothing in src/account/, src/sync/ or a use-client file reaches env.ts or supabase.ts of src/server/', () => {
    const starts = ALL.filter((f) => isUnder(f, join(SRC, 'account')) || isUnder(f, join(SRC, 'sync')) || isClient(f));
    expect(starts.length).toBeGreaterThan(10);
    const leaks = starts.map(reachesSecret).filter((c) => c !== null).map((c) => c!.map((f) => relative(ROOT, f)).join(' → '));
    expect(leaks).toEqual([]);
  });

  it('the check follows imports: a route handler does reach them', () => {
    expect(reachesSecret(join(SRC, 'app', 'api', 'tickets', 'route.ts'))).not.toBeNull();
  });
});

// The daily seed module holds no secret (the server passes it in), but the shared daily modules, which
// the browser loads, never import it: only the server and the fake's test-secret path do.
describe('the shared daily modules never load the seed module', () => {
  const DAILY = join(SRC, 'daily');
  const SEED = join(DAILY, 'seed.ts');

  it('def, twists, label and streak reach no src/daily/seed.ts', () => {
    const leaks = ['def.ts', 'twists.ts', 'label.ts', 'streak.ts']
      .map((f) => reaches(join(DAILY, f), [SEED]))
      .filter((c) => c !== null)
      .map((c) => c!.map((f) => relative(ROOT, f)).join(' → '));
    expect(leaks).toEqual([]);
  });

  it('the check follows imports: a file that imports the seed module does reach it', () => {
    expect(reaches(join(DAILY, 'seed.test.ts'), [SEED])).toEqual([join(DAILY, 'seed.test.ts'), SEED]);
  });
});

// The daily secret keys every day's seed, so it is held as the secret key is: its name appears only
// under src/server/, only env.ts reads it, and nothing the browser loads reaches env.ts (above).
describe('the daily secret stays on the server', () => {
  const DAILY_NAME = ['AIMVER', 'DAILY', 'SECRET'].join('_');
  const ENV = join(SERVER, 'env.ts');

  it(`no file under src/ outside src/server/ names ${DAILY_NAME}`, () => {
    const named = ALL.filter((f) => !isUnder(f, SERVER) && readFileSync(f, 'utf8').includes(DAILY_NAME)).map((f) => relative(ROOT, f));
    expect(named).toEqual([]);
  });

  it('only env.ts reads it: no other file names it (tests build the name in parts), and env.ts reads it from process.env', () => {
    const named = ALL.filter((f) => f !== ENV && readFileSync(f, 'utf8').includes(DAILY_NAME)).map((f) => relative(ROOT, f));
    expect(named).toEqual([]);
    expect(readFileSync(ENV, 'utf8')).toContain(`process.env.${DAILY_NAME}`);
  });

  it('src/daily/ and the fake reach no env.ts; GET /api/daily does (the check follows imports)', () => {
    const starts = ALL.filter((f) => isUnder(f, join(SRC, 'daily')) || isUnder(f, join(SRC, 'account', 'fake')));
    expect(starts.length).toBeGreaterThan(5);
    const leaks = starts.map((f) => reaches(f, [ENV])).filter((c) => c !== null).map((c) => c!.map((f) => relative(ROOT, f)).join(' → '));
    expect(leaks).toEqual([]);
    expect(reaches(join(SRC, 'app', 'api', 'daily', 'route.ts'), [ENV])).not.toBeNull();
  });
});

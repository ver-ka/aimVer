import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');
const EXTS = ['.ts', '.tsx', '.mts', '.js', '.mjs', '/index.ts', '/index.tsx'];

/** The module specifiers a source file loads statically: `import … from`, `import 'x'` and `export … from`, not `import type` and not `import()`. */
export function staticImports(src: string): string[] {
  const re = /^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?from\s+)?['"]([^'"]+)['"]/gm;
  const out: string[] = [];
  for (let m = re.exec(src); m; m = re.exec(src)) out.push(m[1]);
  return out;
}

/** Resolves `@/` (tsconfig paths: `@/*` is `./src/*`) and relative specifiers; null for packages. */
function resolve(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = path.join(ROOT, 'src', spec.slice(2));
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec);
  else return null;
  if (fs.existsSync(base) && fs.statSync(base).isFile()) return base;
  for (const e of EXTS) if (fs.existsSync(base + e)) return base + e;
  return null;
}

/** Every static import chain from `entry` (a path from the repo root) to `three` or `three/...`, as readable strings. */
export function chainsToThree(entry: string): string[] {
  const start = path.join(ROOT, entry);
  const parent = new Map<string, string | null>();
  const queue: string[] = [start];
  parent.set(start, null);
  const hits: string[] = [];
  for (let f = queue.shift(); f !== undefined; f = queue.shift()) {
    for (const spec of staticImports(fs.readFileSync(f, 'utf8'))) {
      if (spec === 'three' || spec.startsWith('three/')) {
        const chain: string[] = [spec];
        for (let c: string | null | undefined = f; c; c = parent.get(c)) chain.push(path.relative(ROOT, c));
        hits.push(chain.reverse().join(' -> '));
        continue;
      }
      const r = resolve(f, spec);
      if (r && !parent.has(r)) {
        parent.set(r, f);
        queue.push(r);
      }
    }
  }
  return hits;
}

describe('static imports', () => {
  it('sees import, side-effect import and export-from, and skips type-only and dynamic imports', () => {
    const src = [
      "import a from 'one';",
      "import { b,\n  c } from 'two';",
      "import 'three-side';",
      "export * from 'four';",
      "export { d } from 'five';",
      "import type { T } from 'skip-type';",
      "export type { U } from 'skip-type-2';",
      "const x = await import('skip-dynamic');",
    ].join('\n');
    expect(staticImports(src)).toEqual(['one', 'two', 'three-side', 'four', 'five']);
  });
});

/** Every page, layout, not-found and error file under `dir` (paths from the repo root). */
function routeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...routeFiles(rel));
    else if (/^(page|layout|not-found|error|global-error)\.tsx$/.test(e.name)) out.push(rel);
  }
  return out;
}

/** The pages that load the arena, so three: the play pages (each drill's and the daily's), and the dev still page (never in a production build). */
const ARENA_ENTRIES = (f: string): boolean => f.startsWith('src/app/play/[drill]/') || f.startsWith('src/app/play/daily/') || f.startsWith('src/app/dev/');

describe('three.js loads only with the arena', () => {
  it('the root layout and the settings page reach three by no static import', () => {
    for (const entry of ['src/app/layout.tsx', 'src/app/settings/page.tsx']) {
      expect(chainsToThree(entry), `${entry} reaches three:\n`).toEqual([]);
    }
  });

  it('no page, layout or not-found under src/app reaches three, except the play page and dev/', () => {
    const files = routeFiles('src/app');
    // the walk sees the pages it is meant to guard
    expect(files).toEqual(expect.arrayContaining(['src/app/layout.tsx', 'src/app/check/page.tsx', 'src/app/finder/page.tsx']));
    for (const entry of files.filter((f) => !ARENA_ENTRIES(f))) {
      expect(chainsToThree(entry), `${entry} reaches three:\n`).toEqual([]);
    }
  });
});

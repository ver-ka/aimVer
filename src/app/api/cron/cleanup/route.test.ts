import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const run = vi.hoisted(() => vi.fn(async () => Response.json({ removed: 3 })));
vi.mock('../../../../server/cleanupDaily', () => ({ runDailyCleanup: run }));

const URL_ = 'http://localhost/api/cron/cleanup';
const S16 = 'a'.repeat(16);
const S40 = 'b1'.repeat(20);

const call = async (header: string | null) => {
  const { GET } = await import('./route');
  return GET(new Request(URL_, header === null ? {} : { headers: { authorization: header } }));
};

beforeEach(() => {
  run.mockClear();
  vi.stubEnv('CRON_SECRET', undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe('GET /api/cron/cleanup', () => {
  it('is Node, never cached, and given 60 seconds', async () => {
    const m = await import('./route');
    expect([m.runtime, m.dynamic, m.maxDuration]).toEqual(['nodejs', 'force-dynamic', 60]);
  });

  it('exports GET only', async () => {
    const m = (await import('./route')) as Record<string, unknown>;
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(m[method]).toBeUndefined();
  });

  it('on a host without CRON_SECRET (Netlify) answers 401 with an empty body and runs nothing', async () => {
    for (const header of [null, 'Bearer ', 'Bearer undefined', `Bearer ${S16}`]) {
      const res = await call(header);
      expect([res.status, await res.text()]).toEqual([401, '']);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('answers 401, empty, and runs nothing for an empty or short secret, however the header looks', async () => {
    for (const secret of ['', 'short', 'a'.repeat(15)]) {
      vi.stubEnv('CRON_SECRET', secret);
      const res = await call(`Bearer ${secret}`);
      expect([res.status, await res.text()]).toEqual([401, '']);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('answers 401, empty, and runs nothing for each wrong form of the header', async () => {
    vi.stubEnv('CRON_SECRET', S16);
    for (const header of [null, '', S16, `bearer ${S16}`, `Bearer  ${S16}`, `Bearer ${'c'.repeat(16)}`, `Bearer ${S16}x`]) {
      const res = await call(header);
      expect([res.status, await res.text()]).toEqual([401, '']);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('with the exact header, runs the cleanup once and returns its response (16 and 40 characters)', async () => {
    for (const secret of [S16, S40]) {
      run.mockClear();
      vi.stubEnv('CRON_SECRET', secret);
      const res = await call(`Bearer ${secret}`);
      expect(run).toHaveBeenCalledTimes(1);
      expect([res.status, await res.json()]).toEqual([200, { removed: 3 }]);
    }
  });

  it('imports without a secret and without throwing', async () => {
    vi.resetModules();
    await expect(import('./route')).resolves.toBeDefined();
  });
});

describe('vercel.json', () => {
  it('declares one cron, daily at 05:10 UTC (just after midnight Eastern), at the path of the route file', () => {
    const root = join(__dirname, '../../../../..');
    const cfg = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8')) as { crons?: { path: string; schedule: string }[] };
    expect(cfg.crons).toEqual([{ path: '/api/cron/cleanup', schedule: '10 5 * * *' }]);
    // The path is where this file lives: a rename of either breaks this.
    expect(join(root, 'src/app', cfg.crons![0].path, 'route.ts')).toBe(join(__dirname, 'route.ts'));
    expect(() => readFileSync(join(root, 'src/app', cfg.crons![0].path, 'route.ts'))).not.toThrow();
  });
});

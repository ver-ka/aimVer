import { expect, test } from '@playwright/test';
import { FIXTURE_NOW, fixtureState } from '../src/account/fake/fixtures';
import { counted, ranked } from '../src/account/fake/state';
import { periodStart } from '../src/account/periods';

// Every response, whatever serves it, carries the frame and referrer headers.

test('every page, route, image and file answers with the frame and referrer headers', async ({ request }) => {
  const state = fixtureState(FIXTURE_NOW);
  const demo = state.profiles.find((p) => p.handle === 'demo')!;
  const best = ranked(counted(state), { drill: 'gridshot', durationMs: 30000 }, periodStart('all', new Date(FIXTURE_NOW))).find((r) => r.userId === demo.id)!;
  const paths = [
    '/',
    '/privacy',
    '/convert?game=cs2&sens=1.2&dpi=400',
    '/leaderboards',
    '/api/seasons',
    '/flags/us.svg',
    '/no-such-page',
    `/run/${demo.id}/${best.runId}/opengraph-image`,
  ];
  const answers = [
    ...(await Promise.all(paths.map(async (path) => ({ path, res: await request.get(path) })))),
    // The keyless suite answers 503 unconfigured before it reads a token.
    { path: 'POST /api/account/delete', res: await request.post('/api/account/delete') },
  ];
  expect(answers.find((a) => a.path === '/no-such-page')!.res.status()).toBe(404);
  expect(answers.find((a) => a.path.startsWith('POST'))!.res.status()).toBe(503);
  for (const { path, res } of answers) {
    const h = res.headers();
    expect(h['x-frame-options']?.toLowerCase(), path).toBe('deny');
    expect(h['content-security-policy'], path).toBe("frame-ancestors 'none'");
    expect(h['referrer-policy'], path).toBe('strict-origin-when-cross-origin');
  }
});

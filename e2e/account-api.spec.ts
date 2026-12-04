import { expect, test } from '@playwright/test';

// The dev server runs without the server's keys, so the account routes answer that they are not set up.
test('POST /api/tickets answers 503 unconfigured without keys', async ({ request }) => {
  const res = await request.post('/api/tickets', { data: { drill: 'gridshot', durationMs: 30000, count: 1 } });
  expect(res.status()).toBe(503);
  expect(await res.json()).toEqual({ error: 'unconfigured' });
});

test('POST /api/runs answers 503 unconfigured without keys', async ({ request }) => {
  const res = await request.post('/api/runs', { multipart: { meta: '{}', log: { name: 'log.avl.gz', mimeType: 'application/gzip', buffer: Buffer.from([]) } } });
  expect(res.status()).toBe(503);
  expect(await res.json()).toEqual({ error: 'unconfigured' });
});

import { expect, test } from '@playwright/test';

// Files that keep their name when they change (the sounds, flags and icons) are cached a week, not
// checked again on every page load.

test('the sounds, flags and icons are cached a week', async ({ request }) => {
  for (const path of ['/sfx/hit.ogg', '/flags/us.svg', '/icon.svg', '/apple-icon.png']) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(200);
    expect(res.headers()['cache-control'], path).toBe('public, max-age=604800, stale-while-revalidate=86400');
  }
});

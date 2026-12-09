import { handleDailyToday } from '../../../server/daily';
import { dailyDeps } from '../../../server/env';

// GET /api/daily: today's daily (number, date, drill, length, twist and today's seed) for everyone,
// signed in or not; never a future day's. Rendered per request (never at build time, which would bake
// a seed in), cached at the CDN until 00:00 UTC at the latest and 300 s at most. Errors are never cached.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' };
const DAY_MS = 86_400_000;
/** The longest the CDN keeps today's daily. */
const CDN_MAX_S = 300;

/** Whole seconds, rounded up, from `now` to the next 00:00 UTC, kept to 1..CDN_MAX_S: the CDN never serves a day past its end. */
function cdnSeconds(now: number): number {
  const left = DAY_MS - (((now % DAY_MS) + DAY_MS) % DAY_MS);
  return Math.min(CDN_MAX_S, Math.max(1, Math.ceil(left / 1000)));
}

export async function GET(): Promise<Response> {
  try {
    const now = Date.now();
    const reply = await handleDailyToday({ daily: await dailyDeps(), now: () => now });
    if (reply.status !== 200) return Response.json(reply.body, { status: reply.status, headers: NO_STORE });
    return Response.json(reply.body, { headers: { 'cache-control': `public, max-age=0, s-maxage=${cdnSeconds(now)}` } });
  } catch {
    return Response.json({ error: 'failed' }, { status: 503, headers: NO_STORE });
  }
}

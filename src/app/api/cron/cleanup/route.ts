import { runDailyCleanup } from '../../../../server/cleanupDaily';
import { cronAuthorized } from '../../../../server/cronAuth';

// GET /api/cron/cleanup: Vercel's cron calls it daily (vercel.json) with `Authorization: Bearer
// <CRON_SECRET>`, at 05:10 UTC, just after midnight Eastern (the seasons end then). Without a
// CRON_SECRET of at least 16 characters (Netlify, or a Vercel project not yet set up) or with any other header it answers 401 with an empty body and runs nothing. Only GET exists.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  if (!cronAuthorized(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return new Response(null, { status: 401 });
  }
  return runDailyCleanup();
}

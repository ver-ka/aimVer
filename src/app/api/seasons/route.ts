import { loadSeasonRows } from '../../../server/seasons';

// GET /api/seasons: season_podiums() as JSON, read with the publishable key and cached at the CDN for
// an hour (no stale-while-revalidate, so a ban clears within the hour). A failure is never cached.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const SEASONS_CACHE = 'public, max-age=0, s-maxage=3600';

const NO_STORE = { 'cache-control': 'no-store' };

export async function GET(): Promise<Response> {
  try {
    const rows = await loadSeasonRows();
    if (rows === null) return Response.json({ error: 'unconfigured' }, { status: 503, headers: NO_STORE });
    return Response.json(rows, { headers: { 'cache-control': SEASONS_CACHE } });
  } catch {
    return Response.json({ error: 'failed' }, { status: 503, headers: NO_STORE });
  }
}

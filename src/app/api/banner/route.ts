import { BANNER_BYTES_MAX } from '../../../account/bannerUpload';
import { bannerUser, handleBannerAs, handleBannerDelete } from '../../../server/banner';
import { bodyUpTo } from '../../../server/body';
import { bearer, serverDeps } from '../../../server/env';

// POST /api/banner: the image's bytes as the body (its declared type is never read); DELETE removes
// it. Both as the signed-in player (Bearer), who is checked before any of a body is read. The cores
// are src/server/banner.ts.

export const runtime = 'nodejs';

const UNCONFIGURED = () => Response.json({ error: 'unconfigured' }, { status: 503 });

export async function POST(request: Request): Promise<Response> {
  const deps = await serverDeps();
  if (deps === null) return UNCONFIGURED();
  const user = await bannerUser(deps, bearer(request));
  if (user === null) return Response.json({ error: 'unauthorised' }, { status: 401 });
  // Read no further than the limit, whatever the request says its length is.
  const body = await bodyUpTo(request, BANNER_BYTES_MAX);
  if (body === null) return Response.json({ error: 'too_large' }, { status: 413 });
  const reply = await handleBannerAs(deps, user, body);
  return Response.json(reply.body, { status: reply.status });
}

export async function DELETE(request: Request): Promise<Response> {
  const deps = await serverDeps();
  if (deps === null) return UNCONFIGURED();
  const reply = await handleBannerDelete(deps, bearer(request));
  return Response.json(reply.body, { status: reply.status });
}

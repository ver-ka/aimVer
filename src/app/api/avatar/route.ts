import { AVATAR_BYTES_MAX } from '../../../account/avatarUpload';
import { avatarUser, handleAvatarAs, handleAvatarDelete } from '../../../server/avatar';
import { bodyUpTo } from '../../../server/body';
import { bearer, serverDeps } from '../../../server/env';

// POST /api/avatar: the picture's bytes as the body (its declared type is never read); DELETE removes
// it and puts back the provider's picture. Both as the signed-in player (Bearer), who is checked
// before any of a body is read. The cores are src/server/avatar.ts.

export const runtime = 'nodejs';

const UNCONFIGURED = () => Response.json({ error: 'unconfigured' }, { status: 503 });

export async function POST(request: Request): Promise<Response> {
  const deps = await serverDeps();
  if (deps === null) return UNCONFIGURED();
  const user = await avatarUser(deps, bearer(request));
  if (user === null) return Response.json({ error: 'unauthorised' }, { status: 401 });
  // Read no further than the limit, whatever the request says its length is.
  const body = await bodyUpTo(request, AVATAR_BYTES_MAX);
  if (body === null) return Response.json({ error: 'too_large' }, { status: 413 });
  const reply = await handleAvatarAs(deps, user, body);
  return Response.json(reply.body, { status: reply.status });
}

export async function DELETE(request: Request): Promise<Response> {
  const deps = await serverDeps();
  if (deps === null) return UNCONFIGURED();
  const reply = await handleAvatarDelete(deps, bearer(request));
  return Response.json(reply.body, { status: reply.status });
}

import { jsonUpTo } from '../../../../../server/body';
import { bearer, serverDeps } from '../../../../../server/env';
import { handleRoomStart } from '../../../../../server/rooms';

// POST /api/rooms/[code]/start: the host starts a round, body `{ force?: boolean }` (an empty body is
// no force); the server draws the seed. The core is src/server/rooms.ts.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BODY_MAX = 1024;

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }): Promise<Response> {
  try {
    const deps = await serverDeps();
    if (deps === null) return Response.json({ error: 'unconfigured' }, { status: 503 });
    const { code } = await params;
    const body = await jsonUpTo(request, BODY_MAX, {});
    if ('refused' in body) return body.refused;
    const reply = await handleRoomStart(deps, bearer(request), code, body.value);
    return Response.json(reply.body, { status: reply.status });
  } catch {
    return Response.json({ error: 'failed' }, { status: 500 });
  }
}

import { jsonUpTo } from '../../../../../server/body';
import { bearer, serverDeps } from '../../../../../server/env';
import { handleRoomSettings } from '../../../../../server/rooms';

// POST /api/rooms/[code]/settings: the host sets the room's settings, body `{ settings }`. A service
// role route, not a member rpc, because only the server can decode a custom code. The core is
// src/server/rooms.ts.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The most a settings body may be: a custom code of CODE_MAX_LENGTH (16384) and room to spare. */
const BODY_MAX = 20 * 1024;

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }): Promise<Response> {
  try {
    const deps = await serverDeps();
    if (deps === null) return Response.json({ error: 'unconfigured' }, { status: 503 });
    const { code } = await params;
    const body = await jsonUpTo(request, BODY_MAX, null);
    if ('refused' in body) return body.refused;
    const reply = await handleRoomSettings(deps, bearer(request), code, body.value);
    return Response.json(reply.body, { status: reply.status });
  } catch {
    return Response.json({ error: 'failed' }, { status: 500 });
  }
}

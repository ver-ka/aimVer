import { jsonUpTo } from '../../../server/body';
import { bearer, serverDeps } from '../../../server/env';
import { handleRoomCreate } from '../../../server/rooms';

// POST /api/rooms: makes a room, body `{ settings }` (a built-in drill or a custom code, resolved on
// the server), as the signed-in player (Bearer). The core is src/server/rooms.ts.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The most a create's body may be: settings with a custom code of CODE_MAX_LENGTH (16384) and room to spare. */
const BODY_MAX = 20 * 1024;

export async function POST(request: Request): Promise<Response> {
  try {
    const deps = await serverDeps();
    if (deps === null) return Response.json({ error: 'unconfigured' }, { status: 503 });
    const body = await jsonUpTo(request, BODY_MAX, null);
    if ('refused' in body) return body.refused;
    const reply = await handleRoomCreate(deps, bearer(request), body.value);
    return Response.json(reply.body, { status: reply.status });
  } catch {
    return Response.json({ error: 'failed' }, { status: 500 });
  }
}

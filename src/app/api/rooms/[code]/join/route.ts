import { bearer, serverDeps } from '../../../../../server/env';
import { handleRoomJoin } from '../../../../../server/rooms';

// POST /api/rooms/[code]/join: joins the open room of the code (any case), as the signed-in player
// (Bearer). No body is read. The core is src/server/rooms.ts.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }): Promise<Response> {
  try {
    const deps = await serverDeps();
    if (deps === null) return Response.json({ error: 'unconfigured' }, { status: 503 });
    const { code } = await params;
    const reply = await handleRoomJoin(deps, bearer(request), code);
    return Response.json(reply.body, { status: reply.status });
  } catch {
    return Response.json({ error: 'failed' }, { status: 500 });
  }
}

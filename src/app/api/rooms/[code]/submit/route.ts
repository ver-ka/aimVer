import { MAX_SUBMIT_BYTES } from '../../../../../account/wire';
import { bodyUpTo } from '../../../../../server/body';
import { bearer, serverDeps } from '../../../../../server/env';
import { handleRoomSubmit } from '../../../../../server/rooms';
import { submitUser } from '../../../../../server/runs';

// POST /api/rooms/[code]/submit: a roster player's result of the round, as /api/runs takes a run:
// multipart/form-data with `meta`, the JSON of `{ round, summary }` or `{ round, forfeit: true }`, and
// `log`, the gzipped log (a forfeit may send it empty). The core is src/server/rooms.ts.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The most a request may be: the log, and room for the meta and the multipart framing (as /api/runs). */
const BODY_MAX = MAX_SUBMIT_BYTES + 65536;

const badRequest = () => Response.json({ error: 'bad_request' }, { status: 400 });

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }): Promise<Response> {
  try {
    const deps = await serverDeps();
    if (deps === null) return Response.json({ error: 'unconfigured' }, { status: 503 });
    const token = bearer(request);
    // The player first, before any of the body is read.
    if ((await submitUser(deps, token)) === null) return Response.json({ error: 'unauthorised' }, { status: 401 });
    const body = await bodyUpTo(request, BODY_MAX);
    if (body === null) return Response.json({ error: 'too_large' }, { status: 413 });
    let form: FormData;
    try {
      form = await new Response(body, { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData();
    } catch {
      return badRequest();
    }
    const meta = form.get('meta');
    const log = form.get('log');
    if (typeof meta !== 'string' || !(log instanceof Blob)) return badRequest();
    let parsed: unknown;
    try {
      parsed = JSON.parse(meta);
    } catch {
      return badRequest();
    }
    const { code } = await params;
    const reply = await handleRoomSubmit(deps, token, code, parsed, new Uint8Array(await log.arrayBuffer()));
    return Response.json(reply.body, { status: reply.status });
  } catch {
    return Response.json({ error: 'failed' }, { status: 500 });
  }
}

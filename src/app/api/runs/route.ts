import { MAX_SUBMIT_BYTES } from '../../../account/wire';
import { bodyUpTo } from '../../../server/body';
import { bearer, serverDeps } from '../../../server/env';
import { handleSubmitAs, submitUser } from '../../../server/runs';
import { Timings } from '../../../server/timing';

/** The most a request may be: the log, and room for the meta and the multipart framing. */
const BODY_MAX = MAX_SUBMIT_BYTES + 65536;

/**
 * multipart/form-data: `meta`, the JSON of `{ summary, ticket }`, and `log`, the gzipped log. Every
 * answer carries a Server-Timing header: the phases reached (guard, replay, write, log, rank, badges) and the total.
 */
export async function POST(request: Request): Promise<Response> {
  const timings = new Timings();
  let res: Response;
  try {
    res = await submit(request, timings);
  } catch {
    // The database down or timing out: the case most worth measuring keeps its header (the client reads 500 as `failed`).
    res = Response.json({ error: 'failed' }, { status: 500 });
  }
  res.headers.set('server-timing', timings.header());
  return res;
}

const tooLarge = () => Response.json({ error: 'too_large' }, { status: 413 });
const badRequest = () => Response.json({ error: 'bad_request' }, { status: 400 });

async function submit(request: Request, timings: Timings): Promise<Response> {
  const deps = await serverDeps();
  if (deps === null) return Response.json({ error: 'unconfigured' }, { status: 503 });
  // The player first, before any of the body is read.
  const user = await submitUser(deps, bearer(request));
  if (user === null) return Response.json({ error: 'unauthorised' }, { status: 401 });
  // A body sent without a Content-Length is held to BODY_MAX too.
  const body = await bodyUpTo(request, BODY_MAX);
  if (body === null) return tooLarge();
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
  const logGz = new Uint8Array(await log.arrayBuffer());
  const reply = await handleSubmitAs(deps, user, parsed, logGz, request.headers.get('user-agent') ?? undefined, timings);
  return Response.json(reply.body, { status: reply.status });
}

import { MAX_SUBMIT_BYTES } from '../../../account/wire';
import { bearer, serverDeps } from '../../../server/env';
import { handleSubmit } from '../../../server/runs';

/** The most a request may be: the log, and room for the meta and the multipart framing. */
const BODY_MAX = MAX_SUBMIT_BYTES + 65536;

const tooLarge = () => Response.json({ error: 'too_large' }, { status: 413 });
const badRequest = () => Response.json({ error: 'bad_request' }, { status: 400 });

/** The body's bytes, or null once they pass BODY_MAX: a body sent without a Content-Length is held to it too. */
async function bodyOf(request: Request): Promise<Uint8Array<ArrayBuffer> | null> {
  if (request.body === null) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > BODY_MAX) {
      reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/** multipart/form-data: `meta`, the JSON of `{ summary, ticket }`, and `log`, the gzipped log. */
export async function POST(request: Request): Promise<Response> {
  const deps = await serverDeps();
  if (deps === null) return Response.json({ error: 'unconfigured' }, { status: 503 });
  if (Number(request.headers.get('content-length') ?? 0) > BODY_MAX) return tooLarge();
  const body = await bodyOf(request);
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
  const reply = await handleSubmit(deps, bearer(request), parsed, logGz, request.headers.get('user-agent') ?? undefined);
  return Response.json(reply.body, { status: reply.status });
}

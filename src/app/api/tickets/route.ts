import { bodyUpTo } from '../../../server/body';
import { bearer, serverDeps } from '../../../server/env';
import { handleTickets } from '../../../server/tickets';

/** A ticket request is `{ drill, durationMs, count }`: far below this. */
const BODY_MAX = 1024;

export async function POST(request: Request): Promise<Response> {
  const deps = await serverDeps();
  if (deps === null) return Response.json({ error: 'unconfigured' }, { status: 503 });
  const bytes = await bodyUpTo(request, BODY_MAX);
  if (bytes === null) return Response.json({ error: 'too_large' }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return Response.json({ error: 'bad_request' }, { status: 400 });
  }
  const reply = await handleTickets(deps, bearer(request), body);
  return Response.json(reply.body, { status: reply.status });
}

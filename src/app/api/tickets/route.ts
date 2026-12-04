import { bearer, serverDeps } from '../../../server/env';
import { handleTickets } from '../../../server/tickets';

export async function POST(request: Request): Promise<Response> {
  const deps = await serverDeps();
  if (deps === null) return Response.json({ error: 'unconfigured' }, { status: 503 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'bad_request' }, { status: 400 });
  }
  const reply = await handleTickets(deps, bearer(request), body);
  return Response.json(reply.body, { status: reply.status });
}

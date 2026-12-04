import { handleDelete } from '../../../../server/account';
import { bearer, serverDeps } from '../../../../server/env';

export async function POST(request: Request): Promise<Response> {
  const deps = await serverDeps();
  if (deps === null) return Response.json({ error: 'unconfigured' }, { status: 503 });
  const reply = await handleDelete(deps, bearer(request));
  return Response.json(reply.body, { status: reply.status });
}

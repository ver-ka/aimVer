// The route handlers' view of the server: its dependencies, built from the environment, and the
// request's session token. Server only: the browser and the fake never import this file.

import type { ServerDeps } from './store';

/** The server's dependencies, or null while its keys are not set (Task 11 reads them). */
export function serverDeps(): Promise<ServerDeps | null> {
  return Promise.resolve(null);
}

/** The token of an `Authorization: Bearer <token>` header, or null. */
export function bearer(request: Request): string | null {
  const m = /^Bearer +(\S+) *$/i.exec(request.headers.get('authorization') ?? '');
  return m ? m[1] : null;
}

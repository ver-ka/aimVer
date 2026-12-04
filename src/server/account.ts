// POST /api/account/delete: deletes the signed-in player's account on the server: their stored logs,
// then their user, with the profile, runs, docs (settings, finder sessions, presets, playlists),
// submissions and ticket mints by cascade. The browser's own data is not the server's to touch. The
// answer says only that it is done: nothing of the user (no email, no provider id) is in it.

import type { Reply, ServerDeps } from './store';

const UNAUTHORISED = { status: 401, body: { error: 'unauthorised' } } as const;

export async function handleDelete(deps: ServerDeps, token: string | null): Promise<Reply<{ deleted: true }>> {
  const user = token === null ? null : await deps.store.userOf(token);
  if (user === null) return UNAUTHORISED;
  // A user deleted since the token was read (a second tab, say): answered as no user at all.
  if (!(await deps.store.deleteUser(user))) return UNAUTHORISED;
  return { status: 200, body: { deleted: true } };
}

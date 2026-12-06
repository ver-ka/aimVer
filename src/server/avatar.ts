// POST and DELETE /api/avatar: the player's custom avatar, written by the server alone (the bucket
// gives clients no write, and a trigger lets only the service role set a storage URL as avatar_url).
// An upload is held to avatarRule (src/account/avatarUpload.ts): WebP or JPEG by its first bytes (the client sends a JPEG; a stored WebP stays valid), not
// animated, exactly 256 × 256 by its own header, at most 64 KiB. It may go up once every 30 s and 20
// times a UTC day (the store's claimAvatar, which also keeps an upload and a removal of one player
// from overlapping). It is stored at `<user id>/avatar.<ext>` under the sniffed type (never one the
// client sent), avatar_url is set to the file's public URL under the project's own origin with `?v=`
// the upload time, and only then is the other name removed, so the profile never names a file that
// is gone. A banned player, one with no handle, or one whose avatar the owner has hidden is refused.
//
// A removal leaves the profile with no picture: avatar_url is cleared to null, whatever it held (the
// player's upload, or a provider's picture from before 20261204000015_avatars_own.sql). Nothing is
// put back from the provider: a provider's picture is copied into storage by the browser, never stored
// as a link (src/account/adoptAvatar.ts). The fake backend runs these cores too.

import { AVATAR_BYTES_MAX, avatarPath, avatarPaths, avatarRule } from '../account/avatarUpload';
import type { Reply, ServerDeps } from './store';

/** The least time between two uploads (or an upload and a removal) of one player. */
export const AVATAR_GAP_MS = 30_000;
/** Uploads a player may make in a UTC day. */
export const AVATAR_DAY_MAX = 20;

const UNAUTHORISED = { status: 401, body: { error: 'unauthorised' } } as const;
const REFUSED = { status: 403, body: { error: 'refused' } } as const;
const TOO_FAST = { status: 429, body: { error: 'too_fast' } } as const;
const FAILED = { status: 500, body: { error: 'failed' } } as const;

/** The signed-in player of a session token, or null: the route asks this before it reads a body. */
export async function avatarUser(deps: ServerDeps, token: string | null): Promise<string | null> {
  return token === null ? null : deps.store.userOf(token);
}

/** handleAvatarAs for the player of `token`. */
export async function handleAvatar(deps: ServerDeps, token: string | null, body: Uint8Array): Promise<Reply<{ url: string }>> {
  const user = await avatarUser(deps, token);
  return user === null ? UNAUTHORISED : handleAvatarAs(deps, user, body);
}

/**
 * Stores `body` as the avatar of `user` (a signed-in player): 200 its URL, now the profile's
 * avatar_url; 400 `invalid` or `too_large` (its pixels), 413 `too_large` (its bytes); 403 for a player
 * with no handle, banned, or whose avatar is hidden; 429 `too_fast` past the rate limit (only an
 * upload the rule takes counts); 500 when the write fails (avatar_url is left as it was). The file of
 * the other extension goes after avatar_url has moved: a removal that fails leaves a file no
 * avatar_url names, which the daily cleanup removes, and the upload still answers 200.
 */
export async function handleAvatarAs(deps: ServerDeps, user: string, body: Uint8Array): Promise<Reply<{ url: string }>> {
  const profile = await deps.store.profileOf(user);
  if (profile === null || profile.banned || profile.avatarHidden) return REFUSED;
  const checked = avatarRule(body);
  if (checked === 'too_large') return { status: body.length > AVATAR_BYTES_MAX ? 413 : 400, body: { error: 'too_large' } };
  if (checked === 'invalid') return { status: 400, body: { error: 'invalid' } };
  const claim = await deps.store.claimAvatar(user, true);
  if (claim === 'too_fast') return TOO_FAST;
  if (claim === 'no_profile') return REFUSED;
  const { ext, type, bytes } = checked;
  const path = avatarPath(user, ext);
  if (!(await deps.store.putAvatar(path, bytes, type))) return FAILED;
  const url = deps.store.avatarPublicUrl(path, deps.now());
  // The player gone since (deleted in another tab): their file goes too, by the cleanup if not here.
  if (!(await deps.store.setAvatarUrl(user, url))) return UNAUTHORISED;
  // Only now the other extension's file, which avatar_url no longer names; left behind (refused, or
  // thrown), the cleanup's: the upload has taken either way.
  await deps.store.removeAvatars(avatarPaths(user).filter((p) => p !== path)).catch(() => []);
  return { status: 200, body: { url } };
}

/**
 * Removes the player's avatar: avatar_url becomes null, then both files go. 200 `{ url: null }` (no
 * picture now); 401 without a player; 429 `too_fast` while the slot is held (an upload of theirs may
 * be under way); 500 when storage fails. A removal holds the slot too but counts toward no limit, nor
 * resets one. A player with no profile shows no avatar and holds no slot: 200 no picture at once,
 * with nothing read or written (a file of theirs is one no avatar_url names, which the daily cleanup
 * removes).
 */
export async function handleAvatarDelete(deps: ServerDeps, token: string | null): Promise<Reply<{ url: null }>> {
  const user = await avatarUser(deps, token);
  if (user === null) return UNAUTHORISED;
  const claim = await deps.store.claimAvatar(user, false);
  if (claim === 'too_fast') return TOO_FAST;
  if (claim === 'no_profile') return { status: 200, body: { url: null } };
  // avatar_url first: the custom picture stops showing even when the removal fails, and the cleanup
  // removes a file no avatar_url names. A player gone since has no row to clear.
  await deps.store.setAvatarUrl(user, null);
  const paths = avatarPaths(user);
  if ((await deps.store.removeAvatars(paths)).length !== paths.length) return FAILED;
  return { status: 200, body: { url: null } };
}

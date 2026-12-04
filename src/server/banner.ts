// POST and DELETE /api/banner: the player's custom banner, written by the server alone (the bucket
// gives clients no write). An upload is held to bannerRule (src/account/bannerUpload.ts): PNG, JPEG
// or WebP by its first bytes, its pixel size from its own header, at most 1 MiB and 3000 × 1000. It
// is stored at `<user id>/banner.<ext>` under the sniffed type (never one the client sent), the
// player's other names are removed, and the profile is stamped with the file and the time, which
// profile_page reads. A banned player, one with no handle, or one whose banner the owner has hidden
// is refused. The fake backend runs these cores too.

import { BANNER_BYTES_MAX, bannerPath, bannerPaths, bannerRule, type BannerFile } from '../account/bannerUpload';
import type { Reply, ServerDeps } from './store';

const UNAUTHORISED = { status: 401, body: { error: 'unauthorised' } } as const;
const REFUSED = { status: 403, body: { error: 'refused' } } as const;
const FAILED = { status: 500, body: { error: 'failed' } } as const;

/** The signed-in player, or null. */
async function userOf(deps: ServerDeps, token: string | null): Promise<string | null> {
  return token === null ? null : deps.store.userOf(token);
}

/**
 * Stores `body` as the player's banner: 200 the stored file; 400 `invalid` or `too_large` (its
 * pixels), 413 `too_large` (its bytes); 401 without a player; 403 for a player with no handle, banned,
 * or whose banner is hidden; 500 when storage or the stamp fails (nothing is left half done that a
 * retry does not mend).
 */
export async function handleBanner(deps: ServerDeps, token: string | null, body: Uint8Array): Promise<Reply<BannerFile>> {
  const user = await userOf(deps, token);
  if (user === null) return UNAUTHORISED;
  const profile = await deps.store.profileOf(user);
  if (profile === null || profile.banned || profile.bannerHidden) return REFUSED;
  const checked = bannerRule(body);
  if (checked === 'too_large') return { status: body.length > BANNER_BYTES_MAX ? 413 : 400, body: { error: 'too_large' } };
  if (checked === 'invalid') return { status: 400, body: { error: 'invalid' } };
  const { ext, type, bytes } = checked;
  const path = bannerPath(user, ext);
  if (!(await deps.store.putBanner(path, bytes, type))) return FAILED;
  const others = bannerPaths(user).filter((p) => p !== path);
  if ((await deps.store.removeBanners(others)).length !== others.length) return FAILED;
  const file: BannerFile = { ext, v: deps.now() };
  // The player gone since (deleted in another tab): their file goes too, by the cleanup if not here.
  if (!(await deps.store.stampBanner(user, file))) return UNAUTHORISED;
  return { status: 200, body: file };
}

/** Removes the player's banner and its stamp: 200, or 401 without a player, 500 when storage fails. */
export async function handleBannerDelete(deps: ServerDeps, token: string | null): Promise<Reply<{ removed: true }>> {
  const user = await userOf(deps, token);
  if (user === null) return UNAUTHORISED;
  // The stamp first: the banner stops showing even when the removal fails, and the cleanup removes a file no stamp names.
  await deps.store.stampBanner(user, null);
  const paths = bannerPaths(user);
  if ((await deps.store.removeBanners(paths)).length !== paths.length) return FAILED;
  return { status: 200, body: { removed: true } };
}

// POST and DELETE /api/banner: a supporter's custom banner, written by the server alone (the bucket
// gives clients no write). Uploading needs the player to be a supporter now (supporter_until ahead),
// decided here before the body is read (bannerGate; the route asks it first) and again, atomically, by
// the store's claimBanner (banner_claim), which is the last word. An upload is held to bannerRule
// (src/account/bannerUpload.ts): a WebP or a JPEG by its first bytes, not animated, at most 1500 × 500
// by its own header and 512 KiB. It may go up once every 30 s and 20 times a UTC day (claimBanner,
// which also keeps an upload and a removal of one player from overlapping). It is stored at
// `<user id>/banner.<webp|jpg>` as the type its bytes are (never a type the client sent), the profile
// is stamped with the time and that format, which profile_page reads (showing it only while the
// player is a supporter), and the file of the other format, if any, is removed. A banned player, one
// with no handle, or one whose banner the owner has hidden is refused.
//
// A removal needs no supporter time, so a lapsed supporter may take theirs down: the stamp is cleared
// first (it shows no more even if the file's removal fails, and the daily cleanup removes a file no
// stamp names), then both possible files go. The fake backend runs these cores too.

import { BANNER_BYTES_MAX, BANNER_EXTS, bannerPath, bannerPaths, bannerRule, type BannerExt } from '../account/bannerUpload';
import { isActive } from '../account/supporter';
import type { Reply, ServerDeps } from './store';

/** The least time between two uploads (or an upload and a removal) of one player. */
export const BANNER_GAP_MS = 30_000;
/** Uploads a player may make in a UTC day. */
export const BANNER_DAY_MAX = 20;

const UNAUTHORISED = { status: 401, body: { error: 'unauthorised' } } as const;
const REFUSED = { status: 403, body: { error: 'refused' } } as const;
const NOT_SUPPORTER = { status: 403, body: { error: 'not_supporter' } } as const;
const TOO_FAST = { status: 429, body: { error: 'too_fast' } } as const;
const FAILED = { status: 500, body: { error: 'failed' } } as const;

/** The signed-in player of a session token, or null: the route asks this before it reads a body. */
export async function bannerUser(deps: ServerDeps, token: string | null): Promise<string | null> {
  return token === null ? null : deps.store.userOf(token);
}

/**
 * Whether `user` (a signed-in player) may upload a banner, asked before any of the body is read: 403
 * `refused` for a player with no handle, banned, or whose banner is hidden; 403 `not_supporter` while
 * their supporter time is not ahead (at the server's now); null when they may go on.
 */
export async function bannerGate(deps: ServerDeps, user: string): Promise<Reply<never> | null> {
  const profile = await deps.store.profileOf(user);
  if (profile === null || profile.banned || profile.bannerHidden) return REFUSED;
  if (!isActive(profile.supporterUntil, new Date(deps.now()))) return NOT_SUPPORTER;
  return null;
}

/** handleBannerAs for the player of `token`. */
export async function handleBanner(deps: ServerDeps, token: string | null, body: Uint8Array): Promise<Reply<{ v: number; ext: BannerExt }>> {
  const user = await bannerUser(deps, token);
  return user === null ? UNAUTHORISED : handleBannerAs(deps, user, body);
}

/**
 * Stores `body` as the banner of `user` (a signed-in player): 200 `{ v, ext }`, the stamp (ms) and the
 * format the profile now holds (the file of the other format is removed, or left for the cleanup's
 * sweep when that fails); bannerGate's 403s first; 400 `invalid` or `too_large` (its pixels), 413 `too_large` (its
 * bytes); 429 `too_fast` past the rate limit (only an upload the rule takes counts); 403
 * `not_supporter` when the claim finds the time gone since the gate; 500 when the write fails (the
 * stamp is left as it was).
 */
export async function handleBannerAs(deps: ServerDeps, user: string, body: Uint8Array): Promise<Reply<{ v: number; ext: BannerExt }>> {
  const gate = await bannerGate(deps, user);
  if (gate !== null) return gate;
  const checked = bannerRule(body);
  if (checked === 'too_large') return { status: body.length > BANNER_BYTES_MAX ? 413 : 400, body: { error: 'too_large' } };
  if (checked === 'invalid') return { status: 400, body: { error: 'invalid' } };
  const claim = await deps.store.claimBanner(user, true);
  if (claim === 'too_fast') return TOO_FAST;
  if (claim === 'not_supporter') return NOT_SUPPORTER;
  if (claim === 'no_profile') return REFUSED;
  if (!(await deps.store.putBanner(bannerPath(user, checked.ext), checked.bytes, checked.type))) return FAILED;
  const v = deps.now();
  // The player gone since (deleted in another tab): their file goes too, by the cleanup if not here.
  if (!(await deps.store.stampBanner(user, { at: v, ext: checked.ext }))) return UNAUTHORISED;
  // The other format's file, from an upload before: no stamp names it now.
  await deps.store.removeBanners(BANNER_EXTS.filter((ext) => ext !== checked.ext).map((ext) => bannerPath(user, ext)));
  return { status: 200, body: { v, ext: checked.ext } };
}

/**
 * Removes the player's banner (both possible files) and its stamp, supporter or not: 200, 401 without a player, 429
 * `too_fast` while the slot is held (an upload of theirs may be under way), 500 when storage fails. A
 * removal holds the slot too but counts toward no limit, nor resets one. A player with no profile has
 * no stamp and holds no slot: 200 at once (a file of theirs is one no stamp names, for the cleanup).
 */
export async function handleBannerDelete(deps: ServerDeps, token: string | null): Promise<Reply<{ removed: true }>> {
  const user = await bannerUser(deps, token);
  if (user === null) return UNAUTHORISED;
  const claim = await deps.store.claimBanner(user, false);
  if (claim === 'too_fast') return TOO_FAST;
  if (claim === 'no_profile') return { status: 200, body: { removed: true } };
  // The stamp first: the banner stops showing even when the removal fails, and the cleanup removes a file no stamp names.
  await deps.store.stampBanner(user, null);
  const paths = bannerPaths(user);
  const gone = new Set(await deps.store.removeBanners(paths));
  if (!paths.every((p) => gone.has(p))) return FAILED;
  return { status: 200, body: { removed: true } };
}

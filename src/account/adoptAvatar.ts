// The sign-in provider's picture, copied into aimVer's own storage by the browser (supabase/
// migrations/20261204000015_avatars_own.sql). A provider's picture URL names the player at the
// provider (a Discord one carries their Discord user id), so a profile never stores one: after a
// claim, and on a later load for a profile from before 000015 that still holds one, the browser
// downloads the picture and sends it through the ordinary upload (Backend.uploadAvatar: checkAvatar
// re-encodes it to a 256 px WebP, then POST /api/avatar), and the profile holds the stored copy.
//
// The browser fetches it, never the server: the server fetches no URL a player chose. All three hosts
// answer with CORS headers (Discord and Google `*`, X the Origin), so a `cors` fetch with no
// credentials and no referrer reads it. What a copy comes to (Adopted):
// - `adopted`: a source's picture is stored;
// - `none`: no source has a picture. Each answered HTTP 4xx (gone: the player changed it at the
//   provider) or was unusable (the upload refused it as `invalid` or `too_large`, or it is past
//   AVATAR_ORIGINAL_BYTES_MAX), or none is on a provider's host at all;
// - `later`: anything that may go another time: a fetch blocked (no CORS header) or offline, no
//   answer within ADOPT_TIMEOUT_MS, a 408, a 429 or a server error, or an upload `too_fast` (another
//   tab's copy holds the slot), `offline` or `failed`. A picture is never cleared for one of these.

import type { Backend } from './backend';
import { AVATAR_ORIGINAL_BYTES_MAX } from './avatarUpload';
import { avatarOk, type OwnProfile } from './profile';

export type Adopted = 'adopted' | 'none' | 'later';

/** How long one source's download may take, its body included. */
export const ADOPT_TIMEOUT_MS = 5000;

/**
 * The picture of `url` (on exactly one of AVATAR_HOSTS, as avatarOk takes it) at the size the stored
 * avatar is drawn from, 256 px where the host serves sizes: Discord's `?size=256` (an animated one's
 * `.gif` as `.png`), Google's `=s256-c` (square), X's `_400x400` (its next size up). Null for a URL on
 * no provider's host, a storage URL among them.
 */
export function providerPictureUrl(url: string): string | null {
  if (typeof url !== 'string' || !avatarOk(url)) return null;
  const u = new URL(url);
  if (u.hostname === 'cdn.discordapp.com') {
    // An animated picture (`a_<hash>.gif`) as its still PNG: checkAvatar reads no GIF, and would refuse it.
    u.pathname = u.pathname.replace(/\.gif$/i, '.png');
    u.searchParams.set('size', '256');
  } else if (u.hostname === 'lh3.googleusercontent.com') {
    // The options follow the `=` in the path's last segment (`=s96-c`); a picture with none gets them.
    const slash = u.pathname.lastIndexOf('/');
    const eq = u.pathname.indexOf('=', slash);
    u.pathname = `${eq < 0 ? u.pathname : u.pathname.slice(0, eq)}=s256-c`;
  } else {
    u.pathname = u.pathname.replace(/_(normal|bigger|mini|\d+x\d+)(\.\w+)$/, '_400x400$2');
  }
  return u.href;
}

/** What one source's download came to: the picture's bytes, or why not. */
type Download = Blob | 'gone' | 'unusable' | 'later';

/** A 4xx that says the picture is not there; 408 and 429 say only "not now". */
const gone = (status: number) => status >= 400 && status < 500 && status !== 408 && status !== 429;

async function download(url: string, fetchImpl: typeof fetch): Promise<Download> {
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Raced, not only aborted: a request that answers nothing ever is given up all the same.
  const timeout = new Promise<'later'>((resolve) => {
    timer = setTimeout(() => {
      ctl.abort();
      resolve('later');
    }, ADOPT_TIMEOUT_MS);
  });
  const read = async (): Promise<Download> => {
    try {
      const res = await fetchImpl(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl.signal });
      if (!res.ok) return gone(res.status) ? 'gone' : 'later';
      if (Number(res.headers.get('content-length') ?? 0) > AVATAR_ORIGINAL_BYTES_MAX) return 'unusable';
      const blob = await res.blob();
      return blob.size > AVATAR_ORIGINAL_BYTES_MAX ? 'unusable' : blob;
    } catch {
      // Blocked by CORS, offline, aborted at the timeout, or the body cut off.
      return 'later';
    }
  };
  try {
    return await Promise.race([read(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Copies the first of `sources` that has a picture into the player's storage (see the header): each
 * source on a provider's host, in turn, downloaded at providerPictureUrl's size and uploaded. A gone
 * or unusable source moves on to the next; anything that may go another time stops at `later`.
 * Never rejects.
 */
export async function adoptAvatar(b: Pick<Backend, 'uploadAvatar'>, sources: readonly (string | null)[], fetchImpl: typeof fetch = fetch): Promise<Adopted> {
  const tried = new Set<string>();
  for (const source of sources) {
    const url = source === null ? null : providerPictureUrl(source);
    if (url === null || tried.has(url)) continue;
    tried.add(url);
    const got = await download(url, fetchImpl);
    if (got === 'later') return 'later';
    if (got === 'gone' || got === 'unusable') continue;
    let res: Awaited<ReturnType<Backend['uploadAvatar']>>;
    try {
      res = await b.uploadAvatar(got);
    } catch {
      return 'later';
    }
    if (res.ok) return 'adopted';
    if (res.error !== 'invalid' && res.error !== 'too_large') return 'later';
  }
  return 'none';
}

/** The profile still holds a provider's picture: one that is not the player's upload, and not hidden by the owner. */
export function needsAdoption(p: OwnProfile): boolean {
  return p.avatarUrl !== null && !p.avatarCustom && !p.avatarHidden;
}

/**
 * For a profile that needsAdoption: its stored picture copied (adoptAvatar), or else the session's (a
 * picture changed at the provider since the claim). `none` clears the stored URL through the removal
 * (DELETE /api/avatar); `later` leaves it for a later load, and so does a removal that does not go
 * through. Never rejects.
 */
export async function convertLegacyAvatar(b: Pick<Backend, 'uploadAvatar' | 'removeAvatar' | 'session'>, p: OwnProfile, fetchImpl: typeof fetch = fetch): Promise<Adopted> {
  try {
    const session = await b.session();
    const adopted = await adoptAvatar(b, [p.avatarUrl, session?.avatarUrl ?? null], fetchImpl);
    if (adopted !== 'none') return adopted;
    return (await b.removeAvatar()).ok ? 'none' : 'later';
  } catch {
    return 'later';
  }
}

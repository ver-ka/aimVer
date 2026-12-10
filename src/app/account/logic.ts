import { COUNTRY_CODES } from '../../account/countries';
import { HANDLE_RE, normaliseHandle } from '../../account/handle';
import { CUSTOM_BANNER, bannerDef, type BannerId } from '../../account/banners';
import type { BadgeId } from '../../account/badges';
import { utcDay } from '../../account/periods';
import { cleanBio, type OwnProfile, type ProfilePatch } from '../../account/profile';
import { PLATFORMS, parseSocial, type Platform, type Socials } from '../../account/socials';
import { drillName } from '../copy';

/** sessionStorage key: the path sign in started from, for the callback to return to. */
export const RETURN_KEY = 'aimver.returnTo';

/**
 * Where the callback may send the player: a path on this site (one leading `/`, no `//` and no `\`
 * anywhere, so no browser reads it as another host); anything else goes home. Control characters are
 * refused too, since a browser drops tabs and line breaks from a URL (`/\t/evil.com` is `//evil.com`).
 * The query and fragment are kept; the account page and the auth callback themselves go home.
 */
export function safeReturnTo(v: string | null): string {
  if (v === null || !v.startsWith('/') || v.includes('//') || v.includes('\\') || /[\x00-\x1f\x7f]/.test(v)) return '/';
  // Never back to sign in itself or the callback: it would only loop.
  const path = v.split(/[?#]/)[0];
  if (path === '/account' || path.startsWith('/account/') || path === '/auth' || path.startsWith('/auth/')) return '/';
  return v;
}

/**
 * Where the claim form goes once a new player's handle has taken: only back to a room link (`/rooms`, or
 * `/room/<code>`), so a player invited to a room reaches it. Every other stored path gives null and the
 * form stays on the account page, as it always has, whichever page sign in was opened from.
 */
export function claimReturnTo(v: string | null): string | null {
  const to = safeReturnTo(v);
  const path = to.split(/[?#]/)[0];
  return path === '/rooms' || /^\/room\/[^/]+$/.test(path) ? to : null;
}

/** The editor's fields as typed: a missing social or no country is an empty string; a null badge is auto (the rarest). */
export interface EditorForm { handle: string; bio: string; country: string; socials: Record<Platform, string>; showSetup: boolean; showFinder: boolean; banner: BannerId | null; badge: BadgeId | null }
export type EditorField = 'handle' | 'bio' | 'country' | Platform;

export function formOf(p: OwnProfile): EditorForm {
  const socials = Object.fromEntries(PLATFORMS.map((k) => [k, p.socials[k] ?? ''])) as Record<Platform, string>;
  return { handle: p.handle, bio: p.bio, country: p.country ?? '', socials, showSetup: p.showSetup, showFinder: p.showFinder, banner: p.bannerChoice, badge: p.badgeChoice };
}

/**
 * The patch that turns `p` into `form`, or the first invalid field. Unchanged fields are left out; an
 * emptied social is removed. Only changed fields are checked, so a stored value that no longer passes
 * never blocks a save. The handle is checked for its shape only: a reserved one goes to the server,
 * which answers `taken`.
 */
export function patchOf(form: EditorForm, p: OwnProfile): { ok: true; patch: ProfilePatch } | { ok: false; field: EditorField } {
  const patch: ProfilePatch = {};

  const handle = normaliseHandle(form.handle);
  if (handle !== p.handle) {
    if (!HANDLE_RE.test(handle)) return { ok: false, field: 'handle' };
    patch.handle = handle;
  }

  if (form.bio !== p.bio) {
    const bio = cleanBio(form.bio);
    if (bio === null) return { ok: false, field: 'bio' };
    if (bio !== p.bio) patch.bio = bio;
  }

  // A stored code the editor does not offer (the database takes any two letters) stays while untouched.
  const country = form.country === '' ? null : form.country;
  if (country !== p.country) {
    if (country !== null && !COUNTRY_CODES.includes(country)) return { ok: false, field: 'country' };
    patch.country = country;
  }

  const socials: Socials = {};
  for (const k of PLATFORMS) {
    const stored = p.socials[k];
    if (stored !== undefined && form.socials[k] === stored) {
      socials[k] = stored;
      continue;
    }
    const typed = form.socials[k].trim();
    if (typed === '') continue;
    const v = parseSocial(k, typed);
    if (v === null) return { ok: false, field: k };
    socials[k] = v;
  }
  if (PLATFORMS.some((k) => socials[k] !== p.socials[k])) patch.socials = socials;

  if (form.showSetup !== p.showSetup) patch.showSetup = form.showSetup;
  if (form.showFinder !== p.showFinder) patch.showFinder = form.showFinder;
  // Any banner of the list may be stored: the public read shows an unlockable one only while it is held.
  if (form.banner !== p.bannerChoice) patch.bannerChoice = form.banner;
  // Any badge of the list may be stored: a row shows it only while it is earned.
  if (form.badge !== p.badgeChoice) patch.badgeChoice = form.badge;
  return { ok: true, patch };
}

/** The export's download name: `aimVer-<handle>-<yyyy-mm-dd>.json`, the day in UTC. */
export function exportFileName(handle: string, now: Date): string {
  return `aimVer-${handle}-${utcDay(now.getTime())}.json`;
}

/** Every error the account's screens can show. */
export type AccountError = 'invalid' | 'taken' | 'cooldown' | 'too_large' | 'too_fast' | 'offline' | 'failed';

/** What each error reads as: a short lowercase label. */
export const ERROR_TEXT: Readonly<Record<AccountError, string>> = {
  invalid: 'invalid',
  taken: 'taken',
  cooldown: 'too soon',
  too_large: 'too large',
  too_fast: 'too fast',
  offline: 'offline',
  failed: 'failed',
};

/** A banner's name as the picker shows it: `grid`, `top 10`, `#1 gridshot`, `custom`. */
export function bannerName(id: BannerId): string {
  if (id === CUSTOM_BANNER) return 'custom';
  const u = bannerDef(id).unlock;
  if (u?.kind === 'top10') return 'top 10';
  if (u?.kind === 'first' && u.drill !== undefined) return `#1 ${drillName(u.drill)}`;
  return id;
}

import { currentEstimate } from '../finder/view';
import { activeMouse, type FinderSession, type Settings } from '../store';
import { theme } from '../theme';
import type { BadgeId } from './badges';
import type { BannerId } from './banners';
import { isStorageAvatar } from './avatarUpload';
import type { BannerFile } from './bannerUpload';
import type { Socials } from './socials';

/** A bio's length in code points, so an emoji counts once. */
export const BIO_MAX = 80;
/** Where an avatar may load from: the OAuth providers' image hosts. */
export const AVATAR_HOSTS = ['cdn.discordapp.com', 'lh3.googleusercontent.com', 'pbs.twimg.com'] as const;
/** An avatar URL's length, in code points, as the database's char_length counts. */
export const AVATAR_URL_MAX = 512;
/** A setup card's mouse name, in code points. */
const MOUSE_NAME_MAX = 32;

export interface SetupCard { mouse: string; dpi: number; cm360: number; gameId: string | null }
export interface FinderCard { state: 'found' | 'edge' | 'flat'; cm360: number }
export interface PublicProfile {
  id: string;
  handle: string;
  avatarUrl: string | null;
  bio: string;
  country: string | null;
  socials: Socials;
  setup: SetupCard | null;
  finder: FinderCard | null;
  /** The banner the profile shows: the player's choice only while it is allowed (src/account/banners.ts), else null. */
  banner: BannerId | null;
  /** Where the custom banner the profile shows is stored (Backend.bannerUrl): set exactly when `banner` is `custom`. */
  bannerFile: BannerFile | null;
  createdAt: string;
}
/**
 * The profile as its owner holds it. `bannerChoice` is the stored choice, allowed or not: never what
 * a profile shows (PublicProfile.banner), so the one cannot be passed for the other. `bannerUpload`
 * is the player's own custom banner, shown or not, and `bannerHidden` the owner's moderation flag on
 * it (profiles.banner_hidden): while set, the custom banner shows nowhere.
 */
export interface OwnProfile extends Omit<PublicProfile, 'banner' | 'bannerFile'> {
  showSetup: boolean;
  showFinder: boolean;
  handleChangedAt: string | null;
  bannerChoice: BannerId | null;
  bannerUpload: BannerFile | null;
  bannerHidden: boolean;
  /** `avatarUrl` is a storage avatar of this project (the player's upload, or the copy of their provider's picture), not a provider's link. */
  avatarCustom: boolean;
  /** The owner has hidden the player's avatar (profiles.avatar_hidden): no new upload while it is set. */
  avatarHidden: boolean;
  /** The stored badge pick (profiles.badge), earned or not; null is auto (the rarest). Rows show it only while earned. */
  badgeChoice: BadgeId | null;
}
export type ProfilePatch = Partial<Pick<OwnProfile, 'handle' | 'bio' | 'country' | 'socials' | 'setup' | 'finder' | 'showSetup' | 'showFinder' | 'bannerChoice' | 'badgeChoice'>>;

/**
 * The bio to store: format characters (bidi overrides, zero-width characters) removed, then each run
 * of control characters or line breaks becomes one space, trimmed; null past BIO_MAX.
 */
export function cleanBio(input: string): string | null {
  const s = input.replace(/\p{Cf}/gu, '').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();
  return Array.from(s).length > BIO_MAX ? null : s;
}

/**
 * No avatar, or an https URL on exactly one of AVATAR_HOSTS (no subdomain, credentials or port), at
 * most AVATAR_URL_MAX code points long; or, given the project's `storageOrigin`, one of its storage
 * avatars (isStorageAvatar). Without an origin only the providers' hosts pass.
 */
export function avatarOk(url: string | null, storageOrigin: string | null = null): boolean {
  if (url === null) return true;
  if (Array.from(url).length > AVATAR_URL_MAX) return false;
  if (isStorageAvatar(url, storageOrigin)) return true;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return (
    u.protocol === 'https:' &&
    u.username === '' &&
    u.password === '' &&
    u.port === '' &&
    (AVATAR_HOSTS as readonly string[]).includes(u.hostname)
  );
}

/** The setup card from settings: the active mouse, its name cut to MOUSE_NAME_MAX code points. */
export function setupCardOf(s: Settings): SetupCard {
  const m = activeMouse(s);
  return { mouse: Array.from(m.name).slice(0, MOUSE_NAME_MAX).join(''), dpi: m.dpi, cm360: s.cm360, gameId: s.gameId };
}

/**
 * The finder card: the current estimate of the settings' setup (currentEstimate, as the finder's
 * dashboard and home's card show it), or null with none. `sessions` oldest first, as the store lists them.
 */
export function finderCardOf(sessions: readonly FinderSession[], s: Settings): FinderCard | null {
  const r = currentEstimate(sessions, s).result;
  return r ? { state: r.state, cm360: r.cm360 } : null;
}

const TINTS = [theme.green, theme.blue, theme.yellow, theme.purple, theme.cyan, theme.orange] as const;

/** The disc colour of a generated avatar: FNV-1a (32-bit) of the handle picks one of six theme colours. */
export function avatarTint(handle: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < handle.length; i++) {
    h ^= handle.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return TINTS[h % TINTS.length];
}

import { activeMouse, type Settings } from '../store';
import { theme } from '../theme';
import type { BadgeId } from './badges';
import type { NameColourId } from './nameColours';
import type { SupporterTier } from './supporter';
import { isStorageAvatar } from './avatarUpload';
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
  createdAt: string;
  /** The player is a supporter now (supporter_until ahead), as the database decides it on the read. */
  supporter: boolean;
  /** The supporter badge's tier from the months ever supported (supporterTier); kept after the time lapses. */
  supporterTier: SupporterTier;
  /** The name colour shown: the player's pick while they are a supporter, else null. */
  nameColour: NameColourId | null;
  /**
   * The custom banner shown: its URL (`?v=` its upload time) while the player is a supporter, has one
   * stored and the owner has not hidden it, else null. Built from the project's origin and the
   * player's id alone (storageBannerUrl), never from anything a player wrote.
   */
  banner: string | null;
}
/**
 * The profile as its owner holds it: the stored supporter facts in place of what the public reads
 * decide from them (isActive, supporterTier and the pick give those).
 */
export interface OwnProfile extends Omit<PublicProfile, 'supporter' | 'supporterTier' | 'nameColour' | 'banner'> {
  showSetup: boolean;
  showFinder: boolean;
  handleChangedAt: string | null;
  /** `avatarUrl` is a storage avatar of this project (the player's upload, or the copy of their provider's picture), not a provider's link. */
  avatarCustom: boolean;
  /** The owner has hidden the player's avatar (profiles.avatar_hidden): no new upload while it is set. */
  avatarHidden: boolean;
  /** The stored badge pick (profiles.badge), earned or not; null is no badge. Rows show it only while earned. */
  badgeChoice: BadgeId | null;
  /** When the supporter time ends (profiles.supporter_until, ISO); null with none. Past is lapsed. */
  supporterUntil: string | null;
  /** The months ever supported (profiles.supporter_months), the badge's tier's count. */
  supporterMonths: number;
  /** The stored name colour pick (profiles.name_colour), kept whether supporter or not; null is none. */
  nameColourChoice: NameColourId | null;
  /** A custom banner is stored (profiles.banner_at, the server's stamp), shown or not (it shows only while a supporter). */
  bannerSet: boolean;
  /** The stored banner's URL, shown or not; null with none (or when it cannot be built). */
  bannerUrl: string | null;
  /** The owner has hidden the player's banner (profiles.banner_hidden): no new upload while it is set. */
  bannerHidden: boolean;
}
/** `nameColour` saves the pick (OwnProfile.nameColourChoice). */
export type ProfilePatch = Partial<
  Pick<OwnProfile, 'handle' | 'bio' | 'country' | 'socials' | 'setup' | 'finder' | 'showSetup' | 'showFinder' | 'badgeChoice'> & { nameColour: NameColourId | null }
>;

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

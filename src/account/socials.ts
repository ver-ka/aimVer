export const PLATFORMS = ['x', 'twitch', 'youtube', 'discord', 'tiktok', 'kovaaks', 'website'] as const;
export type Platform = (typeof PLATFORMS)[number];
export type Socials = Partial<Record<Platform, string>>;

type HandlePlatform = Exclude<Platform, 'website'>;

/** What a stored handle must match; the profile builds each link from it. */
const STORED: Record<HandlePlatform, RegExp> = {
  x: /^[A-Za-z0-9_]{1,15}$/,
  twitch: /^[a-z0-9_]{3,25}$/,
  youtube: /^[A-Za-z0-9._-]{3,30}$/,
  discord: /^[a-z0-9._]{2,32}$/,
  tiktok: /^[A-Za-z0-9._]{2,24}$/,
  kovaaks: /^[A-Za-z0-9_-]{2,32}$/,
};

/** The hosts a URL may name per platform, without `www.`. Discord takes a username only. */
const HOSTS: Record<HandlePlatform, readonly string[]> = {
  x: ['x.com', 'twitter.com'],
  twitch: ['twitch.tv'],
  youtube: ['youtube.com'],
  discord: [],
  tiktok: ['tiktok.com'],
  kovaaks: ['steamcommunity.com'],
};

/** Platforms whose handles are case-insensitive: stored lowercased. */
const LOWERCASED: ReadonlySet<Platform> = new Set(['twitch', 'discord']);

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
const STEAM_ID64 = /^\d{17}$/;
const WEBSITE_MAX = 100;

/**
 * Handle input with its scheme, query and one trailing slash removed: the host it names (lowercased,
 * without `www.`), or null for a bare handle, and the path's segments.
 */
function split(input: string): { host: string | null; segments: string[] } {
  let s = input.trim();
  const hadScheme = SCHEME.test(s);
  s = s.replace(SCHEME, '');
  const q = s.indexOf('?');
  if (q >= 0) s = s.slice(0, q);
  if (s.endsWith('/')) s = s.slice(0, -1);
  if (!hadScheme && !s.includes('/')) return { host: null, segments: [s] };
  const [host, ...segments] = s.split('/');
  return { host: host.toLowerCase().replace(/^www\./, ''), segments };
}

/** The handle named by the input, before its pattern is checked; null when the shape is wrong. */
function nameOf(p: HandlePlatform, input: string): string | null {
  const { host, segments } = split(input);
  if (host !== null && !HOSTS[p].includes(host)) return null;
  if (p === 'kovaaks' && host !== null) {
    if (segments.length !== 2) return null;
    const [kind, v] = segments;
    if (kind === 'profiles') return STEAM_ID64.test(v) ? v : null;
    return kind === 'id' ? v : null;
  }
  if (segments.length !== 1) return null;
  const seg = segments[0];
  // youtube.com/<name> and tiktok.com/<name> are other pages (youtube.com/watch); only /@name is a profile.
  if (host !== null && (p === 'youtube' || p === 'tiktok') && !seg.startsWith('@')) return null;
  return seg.startsWith('@') ? seg.slice(1) : seg;
}

/** An https URL (a bare domain is taken as https) as `URL.href`, or null. */
function parseWebsite(input: string): string | null {
  const s = input.trim();
  if (s === '') return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return null;
  // A domain only: no IP literal (IPv6 fails the pattern, IPv4 ends in a numeric label), no empty label, no trailing dot.
  const labels = url.hostname.split('.');
  if (!/^[a-z0-9.-]+$/.test(url.hostname) || labels.length < 2 || labels.includes('') || /^\d+$/.test(labels[labels.length - 1])) return null;
  return url.href.length <= WEBSITE_MAX ? url.href : null;
}

/** The stored form of what the player typed (a handle or a URL), or null when it is not valid. */
export function parseSocial(p: Platform, input: string): string | null {
  if (p === 'website') return parseWebsite(input);
  const name = nameOf(p, input);
  if (name === null) return null;
  const v = LOWERCASED.has(p) ? name.replace(/[A-Z]/g, (c) => c.toLowerCase()) : name;
  return STORED[p].test(v) ? v : null;
}

function validStored(p: Platform, stored: string): boolean {
  return p === 'website' ? parseWebsite(stored) === stored : STORED[p].test(stored);
}

/** The profile link for a stored value, built from the platform's pattern; null if invalid, and for discord. */
export function socialLink(p: Platform, stored: string): string | null {
  if (!validStored(p, stored)) return null;
  switch (p) {
    case 'x':
      return `https://x.com/${stored}`;
    case 'twitch':
      return `https://twitch.tv/${stored}`;
    case 'youtube':
      return `https://youtube.com/@${stored}`;
    case 'discord':
      return null;
    case 'tiktok':
      return `https://tiktok.com/@${stored}`;
    case 'kovaaks':
      return STEAM_ID64.test(stored) ? `https://steamcommunity.com/profiles/${stored}` : `https://steamcommunity.com/id/${stored}`;
    case 'website':
      return stored;
  }
}

/** The text shown for a stored value: a website as its domain without `www.`, a handle as stored. */
export function socialText(p: Platform, stored: string): string {
  if (p !== 'website') return stored;
  try {
    return new URL(stored).hostname.replace(/^www\./, '');
  } catch {
    return stored;
  }
}

/** Socials from untrusted data (storage, the network): unknown keys and invalid values dropped. */
export function repairSocials(v: unknown): Socials {
  const out: Socials = {};
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return out;
  const o = v as Record<string, unknown>;
  for (const p of PLATFORMS) {
    const s = o[p];
    if (typeof s === 'string' && validStored(p, s)) out[p] = s;
  }
  return out;
}

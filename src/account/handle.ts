/** A handle: 3–16 of `a-z 0-9 _`. It is the player's public name and their profile's URL. */
export const HANDLE_RE = /^[a-z0-9_]{3,16}$/;

/** A handle can change at most once in this long. */
export const HANDLE_COOLDOWN_MS = 30 * 86_400_000;

/** Handles nobody can claim: routes, staff-like names and words that read as missing values. */
export const RESERVED_HANDLES: readonly string[] = [
  'about', 'account', 'admin', 'administrator', 'aimver', 'anonymous', 'api', 'auth', 'boards', 'check',
  'custom', 'delete', 'deleted', 'dev', 'edit', 'everyone', 'finder', 'guest', 'help', 'here',
  'history', 'home', 'index', 'leaderboard', 'leaderboards', 'login', 'logout', 'mod', 'moderator', 'new',
  'null', 'official', 'owner', 'play', 'profile', 'root', 'run', 'settings', 'signin', 'signout',
  'signup', 'staff', 'support', 'system', 'test', 'undefined', 'user', 'users', 'www',
];

const RESERVED = new Set(RESERVED_HANDLES);

/**
 * Trims and lowercases ASCII letters only: other characters stay as typed, so a look-alike such as a
 * dotless i or a full-width letter fails `HANDLE_RE` instead of folding onto a real handle.
 */
export function normaliseHandle(input: string): string {
  return input.trim().replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
}

/** Why an already normalised handle cannot be claimed, or null. A reserved handle reads as taken. */
export function handleError(input: string): 'invalid' | 'taken' | null {
  if (!HANDLE_RE.test(input)) return 'invalid';
  return RESERVED.has(input) ? 'taken' : null;
}

/** When the handle may next change, in epoch ms: 0 (now) when it never has, or the date is unreadable. */
export function handleChangeAllowedAt(changedAt: string | null): number {
  const t = changedAt === null ? NaN : Date.parse(changedAt);
  return Number.isNaN(t) ? 0 : t + HANDLE_COOLDOWN_MS;
}

/** sessionStorage key: the path sign in started from, for the callback to return to. */
export const RETURN_KEY = 'aimver.returnTo';

/**
 * Where the callback may send the player: a path on this site (one leading `/`, no `//` and no `\`
 * anywhere, so no browser reads it as another host); anything else goes home. Control characters are
 * refused too, since a browser drops tabs and line breaks from a URL (`/\t/evil.com` is `//evil.com`).
 */
export function safeReturnTo(v: string | null): string {
  if (v === null || !v.startsWith('/') || v.includes('//') || v.includes('\\') || /[\x00-\x1f\x7f]/.test(v)) return '/';
  return v;
}

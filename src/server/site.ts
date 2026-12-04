// The site's own origin, for absolute links in share tags. Holds no secret and imports nothing that
// does, so the root layout may import it.

const LOCAL = 'http://localhost:3000';

let warned = false;

/**
 * `NEXT_PUBLIC_SITE_URL` (set it to the public domain), else `URL` (Netlify sets it to the site's main
 * address), else the local server; a value that does not parse as a URL is skipped. In production the
 * local fallback is logged once, since share tags would then point at localhost.
 */
export function siteUrl(): string {
  for (const v of [process.env.NEXT_PUBLIC_SITE_URL, process.env.URL]) {
    if (v && URL.canParse(v)) return v;
  }
  if (process.env.NODE_ENV === 'production' && !warned) {
    warned = true;
    console.warn('siteUrl: neither NEXT_PUBLIC_SITE_URL nor URL is set; share links point at ' + LOCAL);
  }
  return LOCAL;
}

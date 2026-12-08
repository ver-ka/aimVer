// The site's own origin, for absolute links in share tags. Holds no secret and imports nothing that
// does, so the root layout may import it.

const LOCAL = 'http://localhost:3000';

let warned = false;

/** Vercel's `VERCEL_PROJECT_PRODUCTION_URL` is a bare host name; anything else (a scheme, a path, a space, a port) is skipped. */
const BARE_HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i;

function vercelOrigin(host: string | undefined): string | null {
  if (!host || !BARE_HOST.test(host)) return null;
  const origin = `https://${host}`;
  return URL.canParse(origin) ? origin : null;
}

/**
 * `NEXT_PUBLIC_SITE_URL` (set it to the public domain), else `URL` (Netlify sets it to the site's main
 * address), else `https://` + `VERCEL_PROJECT_PRODUCTION_URL` (Vercel's production domain, without a
 * scheme), else the local server; a value that does not parse as a URL is skipped. In production the
 * local fallback is logged once, since share tags would then point at localhost.
 */
export function siteUrl(): string {
  for (const v of [process.env.NEXT_PUBLIC_SITE_URL, process.env.URL]) {
    if (v && URL.canParse(v)) return v;
  }
  const vercel = vercelOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  if (vercel !== null) return vercel;
  if (process.env.NODE_ENV === 'production' && !warned) {
    warned = true;
    console.warn('siteUrl: none of NEXT_PUBLIC_SITE_URL, URL or VERCEL_PROJECT_PRODUCTION_URL is set; share links point at ' + LOCAL);
  }
  return LOCAL;
}

/** The host serving the site: Vercel sets `VERCEL=1` at build and run time; otherwise it is Netlify. */
export function hostName(): 'Vercel' | 'Netlify' {
  return process.env.VERCEL === '1' ? 'Vercel' : 'Netlify';
}

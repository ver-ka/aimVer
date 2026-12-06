/**
 * Files that keep their name when they change (sounds and flags in /public, the icons) are cached a
 * week, then served from the cache for a day more while they are checked, instead of being checked on
 * every page load. A changed file takes a new name.
 */
const KEPT_A_WEEK = [{ key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=86400' }];

/** Sent on every response: no page, route, image or file can be framed, and a link out carries the origin only. */
const SECURITY = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    // The security rule first: the rules that follow set other keys, so nothing overrides it.
    const kept = ['/sfx/:path*', '/flags/:path*', '/icon.svg', '/apple-icon.png'].map((source) => ({ source, headers: KEPT_A_WEEK }));
    return [{ source: '/:path*', headers: SECURITY }, ...kept];
  },
};

export default nextConfig;

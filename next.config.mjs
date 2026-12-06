/**
 * Files that keep their name when they change (sounds and flags in /public, the icons) are cached a
 * week, then served from the cache for a day more while they are checked, instead of being checked on
 * every page load. A changed file takes a new name.
 */
const KEPT_A_WEEK = [{ key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=86400' }];

/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return ['/sfx/:path*', '/flags/:path*', '/icon.svg', '/apple-icon.png'].map((source) => ({ source, headers: KEPT_A_WEEK }));
  },
};

export default nextConfig;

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

/**
 * The framerate probe's build (`npm run probe`, perf/): a production build that honours test mode
 * (honoursTestMode in src/app/play/mode.ts), made only when NEXT_PUBLIC_AIMVER_PROBE is exactly '1'.
 * - It builds into `.next-probe`, never `.next`, where `next start` and a deploy look.
 * - It type-checks with tsconfig.probe.json, which lists `.next-probe`'s types, so the build never
 *   rewrites tsconfig.json.
 * - It is refused when a Supabase URL is set (Next has loaded `.env*` by now): a probe build is
 *   keyless, so its simulated runs reach only that browser's own store, never an account.
 * Every build inlines the flag, '' unless this is a probe build: Next inlines only the NEXT_PUBLIC_
 * variables that are set, and leaves an unset one as a lookup on the browser's process polyfill,
 * which takes any `window.process` it finds. So a normal build compiles honoursTestMode to false.
 */
const PROBE = process.env.NEXT_PUBLIC_AIMVER_PROBE === '1';
if (PROBE && process.env.NEXT_PUBLIC_SUPABASE_URL) {
  throw new Error('NEXT_PUBLIC_AIMVER_PROBE=1 builds test mode into production; refused while NEXT_PUBLIC_SUPABASE_URL is set (run the probe keyless: npm run probe)');
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: { NEXT_PUBLIC_AIMVER_PROBE: PROBE ? '1' : '' },
  ...(PROBE ? { distDir: '.next-probe', typescript: { tsconfigPath: 'tsconfig.probe.json' } } : {}),
  async headers() {
    // The security rule first: the rules that follow set other keys, so nothing overrides it.
    const kept = ['/sfx/:path*', '/flags/:path*', '/icon.svg', '/apple-icon.png'].map((source) => ({ source, headers: KEPT_A_WEEK }));
    return [{ source: '/:path*', headers: SECURITY }, ...kept];
  },
};

export default nextConfig;

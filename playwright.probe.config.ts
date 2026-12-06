import { defineConfig, devices } from '@playwright/test';

// The framerate probe (`npm run probe`, perf/framerate.probe.ts): scripted runs on a production build,
// measured per scenario. Never part of `npm test` or the e2e suite. The development machine has 8 GB:
// the probe's build, server and browser never run alongside vitest, another build or a Playwright run.
export default defineConfig({
  testDir: 'perf',
  testMatch: '**/*.probe.ts',
  workers: 1,
  retries: 0,
  timeout: 10 * 60_000,
  reporter: 'list',
  use: { baseURL: 'http://localhost:3100' },
  // Sphere detail depends on the drawing buffer, so the size is fixed: 1280 x 720 at DPR 1.
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 } }],
  webServer: {
    // A production build with test mode (NEXT_PUBLIC_AIMVER_PROBE=1), into .next-probe (next.config.mjs).
    command: 'npx next build && npx next start -p 3100',
    url: 'http://localhost:3100',
    reuseExistingServer: false,
    timeout: 5 * 60_000,
    // Keyless even when .env.local has keys, as playwright.config.ts does: Next does not override
    // variables already set, and next.config.mjs refuses a probe build with a Supabase URL.
    env: {
      NEXT_PUBLIC_AIMVER_PROBE: '1',
      URL: 'http://localhost:3100',
      NEXT_PUBLIC_SUPABASE_URL: '',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '',
      SUPABASE_SECRET_KEY: '',
    },
  },
});

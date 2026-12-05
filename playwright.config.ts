import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  // The development machine has 8 GB: more browsers at once make timing-sensitive tests flake.
  workers: 2,
  // Headless Chromium follows the system colour scheme; pinning it keeps the site on its dark (ice) palette
  // unless a test sets the mode itself (the `aimver.mode` key or `page.emulateMedia`).
  use: { baseURL: 'http://localhost:3100', colorScheme: 'dark' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npx next dev -p 3100',
    url: 'http://localhost:3100',
    reuseExistingServer: false,
    // The site's own URL on this port (B3), and no Supabase keys even when .env.local has them (S16):
    // Next does not override variables already set, so the suite always runs keyless, against the fake.
    env: {
      URL: 'http://localhost:3100',
      NEXT_PUBLIC_SUPABASE_URL: '',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '',
      SUPABASE_SECRET_KEY: '',
    },
  },
});

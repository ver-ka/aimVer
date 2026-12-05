import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// The determinism spec in all three engines: the default suite's config plus firefox and webkit, which
// run that spec only. Kept apart so the default suite needs only chromium. `npm run e2e:engines` runs
// chromium and webkit; `npm run e2e:engines:firefox` runs firefox, whose Playwright build does not
// launch on macOS 27 ("Could not find profile folder.").
export default defineConfig({
  ...base,
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testMatch: /determinism\.spec\.ts/ },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testMatch: /determinism\.spec\.ts/ },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, testMatch: /determinism\.spec\.ts/ },
  ],
});

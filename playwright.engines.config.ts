import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// The determinism spec in all three engines (npm run e2e:engines): the default suite's config plus
// firefox and webkit, which run that spec only. Kept apart so the default suite needs only chromium.
export default defineConfig({
  ...base,
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testMatch: /determinism\.spec\.ts/ },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testMatch: /determinism\.spec\.ts/ },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, testMatch: /determinism\.spec\.ts/ },
  ],
});

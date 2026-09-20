import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  // Pointer Lock requires the page to be the OS-focused window (see the
  // headless note below). Multiple workers means multiple simultaneous
  // headed browser windows competing for that single focus slot, which
  // reproduced as real cross-file failures — force fully serial execution.
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  // These specs drive real timed waits (recenter stability, prespawn
  // delay, multiple trials/blocks) rather than instant assertions.
  timeout: 90_000,
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    // Pointer Lock does not work at all in headless Chromium (confirmed
    // empirically — fails identically with the bundled Chromium and with
    // a real installed Chrome via channel:"chrome", so it's a headless
    // limitation, not a browser-build one). Every spec here needs Pointer
    // Lock, so headed is not an opt-in flag, it's required.
    headless: false,
  },
  projects: [
    {
      // Chromium only — the app itself is Chromium-only for raw input
      // (unadjustedMovement), so there's nothing meaningful to test
      // elsewhere.
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `npm run dev -- -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});

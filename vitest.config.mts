import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'supabase/tests/**/*.test.ts', 'perf/**/*.test.ts'],
    // The development machine is an M1 with 8 GB: 4 performance cores and 4 efficiency cores. The
    // default (one worker per core but one, 7) puts three files on the slow cores and drives the
    // load average past 40, and the files that do seconds of work then ran 5 to 8 times their own
    // time and hit their limits. 4 workers finish the suite sooner and keep each file near its own
    // time. Never run the suite alongside a Playwright run, a build or the stills script.
    maxWorkers: 4,
  },
});

import { defineConfig } from 'vitest/config';

/** The database's full-size reads (`npm run test:scale`): one file, alone, so its time limits are fair. */
export default defineConfig({ test: { include: ['supabase/tests/**/*.scale.ts'], maxWorkers: 1 } });

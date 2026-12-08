// Netlify scheduled function (docs.netlify.com, Functions > Scheduled functions): a file in
// netlify/functions whose `config.schedule` is a cron expression or shortcut, run in UTC; `@daily` is
// 00:00 UTC. It runs on published deploys only, may take 30 s at most, and has no URL: the Functions
// page's "Run now" button runs it by hand. The work is shared with the Vercel cron route and lives in
// src/server/cleanupDaily.ts.

import { runDailyCleanup } from '../../src/server/cleanupDaily';

export default async function cleanupLogsDaily(): Promise<Response> {
  return runDailyCleanup();
}

export const config = { schedule: '@daily' };

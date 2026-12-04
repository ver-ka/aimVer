// Netlify scheduled function (docs.netlify.com, Functions > Scheduled functions): a file in
// netlify/functions whose `config.schedule` is a cron expression or shortcut, run in UTC; `@daily` is
// 00:00 UTC. It runs on published deploys only, may take 30 s at most, and has no URL: the Functions
// page's "Run now" button runs it by hand. Netlify does not use what it answers, so the counts are
// logged too, for the function's log.

import { cleanupLogs } from '../../src/server/cleanup';
import { serverDeps } from '../../src/server/env';

export default async function cleanupLogsDaily(): Promise<Response> {
  const deps = await serverDeps();
  if (deps === null) return Response.json({ error: 'unconfigured' }, { status: 503 });
  const counts = await cleanupLogs(deps);
  console.log('cleanup-logs', JSON.stringify(counts));
  return Response.json(counts);
}

export const config = { schedule: '@daily' };

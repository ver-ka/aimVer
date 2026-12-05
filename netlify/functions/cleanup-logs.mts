// Netlify scheduled function (docs.netlify.com, Functions > Scheduled functions): a file in
// netlify/functions whose `config.schedule` is a cron expression or shortcut, run in UTC; `@daily` is
// 00:00 UTC. It runs on published deploys only, may take 30 s at most, and has no URL: the Functions
// page's "Run now" button runs it by hand. Netlify does not use what it answers, so the counts are
// logged too, for the function's log. Logs first, then the custom banners, the custom avatars, then
// old submissions, within the same budget. Each stage runs on its own: one that throws is reported as `error` (and
// logged) and the next still runs.

import { cleanupAvatars, cleanupBanners, cleanupLogs, cleanupSubmissions } from '../../src/server/cleanup';
import { serverDeps } from '../../src/server/env';

/** A stage's answer, or `error` when it threw (logged). */
async function stage<T>(name: string, run: () => Promise<T>): Promise<T | 'error'> {
  try {
    return await run();
  } catch (e) {
    console.error('cleanup-logs', name, e instanceof Error ? e.message : String(e));
    return 'error';
  }
}

export default async function cleanupLogsDaily(): Promise<Response> {
  const deps = await serverDeps();
  if (deps === null) return Response.json({ error: 'unconfigured' }, { status: 503 });
  const startedAt = deps.now();
  const logs = await stage('logs', () => cleanupLogs(deps));
  const banners = await stage('banners', () => cleanupBanners(deps, startedAt));
  const avatars = await stage('avatars', () => cleanupAvatars(deps, startedAt));
  const submissions = await stage('submissions', () => cleanupSubmissions(deps, startedAt));
  const counts = { ...(logs === 'error' ? { logs } : logs), banners, avatars, submissions };
  console.log('cleanup-logs', JSON.stringify(counts));
  return Response.json(counts);
}

export const config = { schedule: '@daily' };

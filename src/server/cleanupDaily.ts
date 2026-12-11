// The daily cleanup, shared by the Netlify scheduled function (netlify/functions/cleanup-logs.mts) and
// the Vercel cron route (src/app/api/cron/cleanup/route.ts). Logs first, then the custom
// avatars, the supporters' custom banners, then old submissions, within the same budget, then the rooms (idle ones closed, old
// closed ones deleted: rooms_cleanup), and last the badges (awardDaily, its own budget from the same
// start). Each stage runs on its own: one that throws is reported as `error` (and logged) and the next
// still runs. The counts are answered and logged too, since neither host uses what it is answered: the
// earlier stages' before the badges stage starts (so a host kill during it keeps them), then all of them.
import { awardDaily } from './badges';
import { cleanupAvatars, cleanupBanners, cleanupLogs, cleanupSubmissions } from './cleanup';
import { serverDeps } from './env';

/** A stage's answer, or `error` when it threw (logged). */
async function stage<T>(name: string, run: () => Promise<T>): Promise<T | 'error'> {
  try {
    return await run();
  } catch (e) {
    console.error('cleanup-logs', name, e instanceof Error ? e.message : String(e));
    return 'error';
  }
}

export async function runDailyCleanup(): Promise<Response> {
  const deps = await serverDeps();
  if (deps === null) return Response.json({ error: 'unconfigured' }, { status: 503 });
  const startedAt = deps.now();
  const logs = await stage('logs', () => cleanupLogs(deps));
  const avatars = await stage('avatars', () => cleanupAvatars(deps, startedAt));
  const banners = await stage('banners', () => cleanupBanners(deps, startedAt));
  const submissions = await stage('submissions', () => cleanupSubmissions(deps, startedAt));
  const rooms = await stage('rooms', () => deps.store.roomsCleanup());
  const earlier = { ...(logs === 'error' ? { logs } : logs), avatars, banners, submissions, rooms };
  // Logged before the badges stage, so a host that kills the run during it keeps these.
  console.log('cleanup-logs', JSON.stringify(earlier));
  const badges = await stage('badges', () => awardDaily(deps, startedAt));
  const counts = { ...earlier, badges };
  console.log('cleanup-logs', JSON.stringify(counts));
  return Response.json(counts);
}

import { timingSafeEqual } from 'node:crypto';

// The guard for Vercel's cron route. Vercel sends `Authorization: Bearer <CRON_SECRET>` when the project
// has a CRON_SECRET; anything else, and any host without one (Netlify), is refused.

export const CRON_SECRET_MIN = 16;

/** True only for the exact header `Bearer <secret>` with a secret of at least CRON_SECRET_MIN characters. */
export function cronAuthorized(header: string | null, secret: string | undefined): boolean {
  if (header === null || secret === undefined || secret.length < CRON_SECRET_MIN) return false;
  const given = Buffer.from(header);
  const wanted = Buffer.from(`Bearer ${secret}`);
  if (given.length !== wanted.length) return false;
  return timingSafeEqual(given, wanted);
}

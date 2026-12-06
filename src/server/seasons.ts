// The finished seasons' podiums as the database gives them (season_podiums), read with the
// publishable key alone, as anyone signed out would: the same answer as the browser's own read.
// No secret key.

import { publicDb } from './og';

/**
 * The rows of `season_podiums()`. Null without keys (nothing to read); a read that fails throws,
 * so a failure is never taken (or cached) as "no seasons".
 */
export async function loadSeasonRows(): Promise<unknown[] | null> {
  const db = publicDb();
  if (db === null) return null;
  const { data } = await db.rpc('season_podiums').throwOnError();
  if (!Array.isArray(data)) throw new Error('season_podiums: not a list');
  return data;
}

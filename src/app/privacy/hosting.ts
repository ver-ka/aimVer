import type { hostName } from '../../server/site';

/** The privacy page's first hosting sentence, naming the host that serves the site. */
export function hostingSentence(host: ReturnType<typeof hostName>): string {
  return `aimVer runs on ${host} (the site) and Supabase (database, sign-in and file storage).`;
}

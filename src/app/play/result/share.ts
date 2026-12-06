import type { RunStatus } from '../../../sync/hooks';
import { runHref } from '../../leaderboards/logic';

// The result's `share`: on a verified new all-time best, the run page's link, through the system share
// sheet where there is one, else copied. Pure but for the navigator it is handed.

/** How long the label reads `copied`. */
export const COPIED_MS = 2000;

/** Only a verified new best; a status stored before `newBest` existed has none, which is not one. */
export function shareShown(s: RunStatus | undefined): boolean {
  return s?.state === 'verified' && s.newBest === true;
}

/** The run page's absolute URL. */
export function runShareUrl(origin: string, userId: string, runId: string): string {
  return origin + runHref(userId, runId);
}

/** What shareRun uses of the navigator. */
export type ShareNav = { share?: (d: { url: string }) => Promise<void>; clipboard?: { writeText(t: string): Promise<void> } };

/**
 * The system share sheet when the navigator has one, else the clipboard. `none` when the sheet is
 * dismissed or refuses, the clipboard refuses, or there is neither; never rejects.
 */
export async function shareRun(url: string, nav: ShareNav): Promise<'shared' | 'copied' | 'none'> {
  try {
    if (typeof nav.share === 'function') {
      await nav.share({ url });
      return 'shared';
    }
    if (nav.clipboard && typeof nav.clipboard.writeText === 'function') {
      await nav.clipboard.writeText(url);
      return 'copied';
    }
  } catch {
    // Dismissed (AbortError) or refused: nothing happened.
  }
  return 'none';
}

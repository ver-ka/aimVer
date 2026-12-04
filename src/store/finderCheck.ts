import { parseSetupKey, type SetupKey } from '../finder/setup';

/**
 * The finder's last passed turn check: the dpi, cm/360 and game it was passed at. It is not a finder
 * session, so it is kept in localStorage beside the settings rather than in `aimver-finder`; the
 * finder's `reset` clears it with the sessions.
 */
export const FINDER_CHECK_KEY = 'aimver.finder.check.v1';

/** The last passed check, or null (none passed, storage unavailable, or a value that does not parse). */
export function loadPassedCheck(): SetupKey | null {
  try {
    const text = localStorage.getItem(FINDER_CHECK_KEY);
    return text === null ? null : parseSetupKey(JSON.parse(text));
  } catch {
    return null;
  }
}

export function savePassedCheck(k: SetupKey): boolean {
  try {
    localStorage.setItem(FINDER_CHECK_KEY, JSON.stringify({ dpi: k.dpi, cm360: k.cm360, gameId: k.gameId }));
    return true;
  } catch {
    return false;
  }
}

export function clearPassedCheck(): boolean {
  try {
    localStorage.removeItem(FINDER_CHECK_KEY);
    return true;
  } catch {
    return false;
  }
}

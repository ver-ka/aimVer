import { parseSetupKey, type SetupKey } from '../finder/setup';

/**
 * The finder's last passed turn check: the dpi, cm/360 and game it was passed at. It is not a finder
 * session, so it is kept in localStorage beside the settings rather than in `aimver-finder`; the
 * finder's `reset` clears it with the sessions.
 */
export const FINDER_CHECK_KEY = 'aimver.finder.check.v1';

/**
 * A pass storage refused (a private window, a quota), kept for the page's life so the check is not due
 * again at every session; null once a write succeeds or the pass is cleared.
 */
let unsaved: SetupKey | null = null;

/**
 * The last passed check, or null (none passed, or a value that does not parse). A pass storage refused
 * on this page counts while nothing is stored.
 */
export function loadPassedCheck(): SetupKey | null {
  try {
    const text = localStorage.getItem(FINDER_CHECK_KEY);
    return text === null ? unsaved : parseSetupKey(JSON.parse(text));
  } catch {
    return unsaved;
  }
}

/** Stores the pass. False when storage refuses it; it then holds for this page only. */
export function savePassedCheck(k: SetupKey): boolean {
  const key = { dpi: k.dpi, cm360: k.cm360, gameId: k.gameId };
  try {
    localStorage.setItem(FINDER_CHECK_KEY, JSON.stringify(key));
    unsaved = null;
    return true;
  } catch {
    unsaved = key;
    return false;
  }
}

export function clearPassedCheck(): boolean {
  unsaved = null;
  try {
    localStorage.removeItem(FINDER_CHECK_KEY);
    return true;
  } catch {
    return false;
  }
}

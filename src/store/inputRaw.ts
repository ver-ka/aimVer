/**
 * The last real raw-input result of a pointer lock, on any page (`lockForRun`): whether the browser
 * granted unadjusted movement. Before any lock, the input can only guess from features, so the finder's
 * start screen shows this instead, or no mark until a lock has happened.
 */
export const INPUT_RAW_KEY = 'aimver.input.raw.v1';

/** The last lock's raw result, or null (no lock yet, storage unavailable, or a value that does not parse). */
export function loadLastRaw(): boolean | null {
  try {
    const text = localStorage.getItem(INPUT_RAW_KEY);
    return text === 'true' ? true : text === 'false' ? false : null;
  } catch {
    return null;
  }
}

export function saveLastRaw(raw: boolean): boolean {
  try {
    localStorage.setItem(INPUT_RAW_KEY, raw ? 'true' : 'false');
    return true;
  } catch {
    return false;
  }
}

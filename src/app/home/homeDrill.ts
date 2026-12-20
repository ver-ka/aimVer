import { DRILL_IDS, type DrillId } from '../../sim';

export const HOME_DRILL_KEY = 'aimver.home.drill.v1';

/** The drill home last showed; gridshot when nothing valid is stored or storage is unreadable. */
export function loadHomeDrill(storage?: Pick<Storage, 'getItem'>): DrillId {
  try {
    const v = (storage ?? globalThis.localStorage).getItem(HOME_DRILL_KEY);
    return (DRILL_IDS as readonly string[]).includes(v ?? '') ? (v as DrillId) : 'gridshot';
  } catch {
    return 'gridshot';
  }
}

export function saveHomeDrill(d: DrillId, storage?: Pick<Storage, 'setItem'>): void {
  try {
    (storage ?? globalThis.localStorage).setItem(HOME_DRILL_KEY, d);
  } catch {
    // storage blocked or full: the choice just does not persist
  }
}

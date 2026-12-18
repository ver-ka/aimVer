import type { RoutineId } from '../preset';

/** localStorage key of the level the player last picked for each routine. */
export const ROUTINE_LEVELS_KEY = 'aimver.routineLevels.v1';

export interface RoutineLevelPick {
  level: number;
  at: string;
}

const MAX_LEVEL = 3;
const IDS: readonly RoutineId[] = ['core', 'tracking', 'clicking', 'switching', 'pre-game'];

/** The stored picks, repaired: unknown ids, non-integer or out-of-range levels and bad dates are dropped. A missing or unreadable store gives {}. */
export function loadRoutineLevels(): Partial<Record<RoutineId, RoutineLevelPick>> {
  try {
    const text = localStorage.getItem(ROUTINE_LEVELS_KEY);
    if (text === null) return {};
    const raw: unknown = JSON.parse(text);
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    const out: Partial<Record<RoutineId, RoutineLevelPick>> = {};
    for (const id of IDS) {
      const e = (raw as Record<string, unknown>)[id];
      if (typeof e !== 'object' || e === null) continue;
      const { level, at } = e as { level?: unknown; at?: unknown };
      if (typeof level !== 'number' || !Number.isInteger(level) || level < 1 || level > MAX_LEVEL) continue;
      if (typeof at !== 'string' || !Number.isFinite(Date.parse(at))) continue;
      out[id] = { level, at };
    }
    return out;
  } catch {
    return {};
  }
}

/** Remembers the level picked for a routine, and when. Never throws. */
export function saveRoutineLevel(id: RoutineId, level: number, at: string): void {
  try {
    const all = loadRoutineLevels();
    all[id] = { level, at };
    localStorage.setItem(ROUTINE_LEVELS_KEY, JSON.stringify(all));
  } catch {
    // storage refused; the pick is not kept
  }
}

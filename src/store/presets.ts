import { BUILTIN_PRESETS, MAX_PRESETS, repairPreset, type Preset } from '../preset';

/** localStorage key of the player's presets. */
export const PRESETS_KEY = 'aimver.presets.v1';
/** Fallback for a stored preset with no valid date; fixed so loading never reads the clock. */
const NO_DATE = new Date(0).toISOString();

const builtinIds = new Set(BUILTIN_PRESETS.map((p) => p.id));

/** User presets only. Every entry is repaired under its stored id; failures, duplicate ids and built-in ids are dropped. */
export function loadPresets(): Preset[] {
  try {
    const text = localStorage.getItem(PRESETS_KEY);
    if (text === null) return [];
    const raw: unknown = JSON.parse(text);
    if (!Array.isArray(raw)) return [];
    const out: Preset[] = [];
    const seen = new Set<string>();
    for (const entry of raw) {
      if (typeof entry !== 'object' || entry === null) continue;
      const id = (entry as { id?: unknown }).id;
      if (typeof id !== 'string' || id === '' || builtinIds.has(id) || seen.has(id)) continue;
      const p = repairPreset(entry, id, NO_DATE);
      if (p === null) continue;
      seen.add(id);
      out.push(p);
      if (out.length >= MAX_PRESETS) break;
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Stores the caller's list as given, minus built-in ids and repeated ids (first kept). Saves nothing and
 * returns false when more than MAX_PRESETS remain, or when storage refuses; it never drops a preset silently.
 */
export function savePresets(list: readonly Preset[]): boolean {
  try {
    const seen = new Set<string>();
    const kept: Preset[] = [];
    for (const p of list) {
      if (builtinIds.has(p.id) || seen.has(p.id)) continue;
      seen.add(p.id);
      kept.push(p);
    }
    if (kept.length > MAX_PRESETS) return false;
    localStorage.setItem(PRESETS_KEY, JSON.stringify(kept));
    return true;
  } catch {
    return false;
  }
}

export function allPresets(): Preset[] {
  return [...BUILTIN_PRESETS, ...loadPresets()];
}

export function findPreset(id: string): Preset | null {
  return allPresets().find((p) => p.id === id) ?? null;
}

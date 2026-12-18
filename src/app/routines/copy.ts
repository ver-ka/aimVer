import { repairName, routineOf, type Preset } from '../../preset';

// A routine level copied to custom, from its home card or its result screen. Pure; no DOM.

/** A routine level copied to custom is named `core level 2` (`pre-game` alone); null for any other preset. */
export function copyName(presetId: string): string | null {
  const r = routineOf(presetId);
  if (!r) return null;
  return r.routine.levels.length > 1 ? `${r.routine.name} level ${r.level}` : r.routine.name;
}

/** A routine level as the player's own preset: a new id and dates, its copy name, the steps cloned (warm-ups kept), no builtin mark. */
export function routineCopy(p: Preset, id: string, now: string): Preset {
  return {
    id,
    name: repairName(copyName(p.id) ?? p.name),
    steps: p.steps.map((s) => structuredClone(s)),
    createdAt: now,
    updatedAt: now,
  };
}

import { repairStep } from './repair';
import { ROUTINE_PRESETS } from './routines';
import type { Preset } from './types';

const DATE = '2026-12-01T00:00:00.000Z';

function builtin(id: string, name: string, steps: unknown[]): Preset {
  return { id, name, steps: steps.map(repairStep), createdAt: DATE, updatedAt: DATE, builtin: true };
}

function deepFreeze<T extends object>(o: T): T {
  for (const v of Object.values(o)) if (typeof v === 'object' && v !== null) deepFreeze(v);
  return Object.freeze(o);
}

/** The three built-ins from before routines: no longer listed, but they keep their ids and names for history and bests. */
const RETIRED: Preset[] = [
  builtin('builtin-warmup', 'warm-up', [
    { drill: 'gridshot', durationMs: 30000 },
    { drill: 'flicks', durationMs: 30000 },
    { drill: 'tracking', durationMs: 30000 },
  ]),
  builtin('builtin-precision', 'precision', [
    { drill: 'precision', durationMs: 45000 },
    { drill: 'flicks', durationMs: 45000, params: { radius: 0.25 } },
  ]),
  builtin('builtin-reflex', 'reflex', [
    { drill: 'gridshot', durationMs: 30000, modifiers: { lifetimeMs: 900 } },
    { drill: 'flicks', durationMs: 30000, modifiers: { shrinkTo: 0.4 } },
  ]),
];

export const RETIRED_PRESETS: readonly Preset[] = deepFreeze(RETIRED);

export const BUILTIN_PRESETS: readonly Preset[] = deepFreeze([...ROUTINE_PRESETS, ...RETIRED_PRESETS]);

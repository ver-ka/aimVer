import { DEFAULT_PARAMS } from '../sim';
import { repairStep } from './repair';
import type { Preset } from './types';

/** The same frozen date as the retired built-ins. */
const DATE = '2026-12-01T00:00:00.000Z';

export type RoutineId = 'core' | 'tracking' | 'clicking' | 'switching' | 'pre-game';
export type RoutineSkill = 'all' | 'tracking' | 'clicking' | 'switching';

export interface Routine {
  id: RoutineId;
  name: string;
  skill: RoutineSkill;
  /** levels[0] is level 1. */
  levels: readonly Preset[];
}

/** Level 1 is easier than the drill defaults, level 2 is about them, level 3 is harder (about 15-20% a level). */
const RADIUS_MUL = [1.2, 1, 0.83] as const;
const SPEED_MUL = [0.85, 1, 1.18] as const;
const KILL_MS = [500, 500, 600] as const;
/** Switch flicking's hold time (ms) a level: a longer hold at level 3. */
const HOLD_MS = [200, 200, 250] as const;

/** A step's shape: the drill, its length, and its level-2 values as multiples of the defaults. */
interface Shape {
  drill: 'gridshot' | 'tracking' | 'flicks' | 'precision' | 'switchtrack' | 'switchflick';
  ms: number;
  warmup?: true;
  /** Radius times the drill's default (before the level's factor). */
  r?: number;
  /** Speeds times the drill's default (before the level's factor); not for switch flicking, which has none. */
  s?: number;
  /** switch drills: targets on the line. */
  count?: number;
  /** precision: targets slide at this many degrees a second at level 2. */
  move?: number;
}

/** Warm-ups: bigger, slower targets (a grid only grows 1.2x: a larger one no longer fits the view above the floor). */
const WARM = { r: 1.4, s: 0.6 } as const;
const round = (n: number, places: number): number => Math.round(n * 10 ** places) / 10 ** places;

function build(shape: Shape, level: number): unknown {
  const rm = RADIUS_MUL[level];
  const sm = SPEED_MUL[level];
  const { drill } = shape;
  const base = { drill, durationMs: shape.ms, ...(shape.warmup ? { warmup: true } : {}) };
  const radius = (def: number) => round(def * (shape.r ?? 1) * rm, 3);
  const speed = (def: number) => round(def * (shape.s ?? 1) * sm, 1);
  switch (drill) {
    case 'gridshot': {
      const d = DEFAULT_PARAMS.gridshot;
      const r = radius(d.radius);
      const spacing = round(Math.max(d.spacingX, 2.2 * r), 2);
      return { ...base, params: { radius: r, spacingX: spacing, spacingY: spacing } };
    }
    case 'flicks':
      return { ...base, params: { radius: radius(DEFAULT_PARAMS.flicks.radius) } };
    case 'precision':
      return {
        ...base,
        params: { radius: radius(DEFAULT_PARAMS.precision.radius) },
        ...(shape.move ? { modifiers: { moveDegPerSec: round(shape.move * sm, 1) } } : {}),
      };
    case 'tracking':
      return { ...base, params: { radius: radius(DEFAULT_PARAMS.tracking.radius), speedDegPerSec: speed(DEFAULT_PARAMS.tracking.speedDegPerSec) } };
    case 'switchflick': {
      const d = DEFAULT_PARAMS.switchflick;
      return { ...base, params: { count: shape.count ?? d.count, radius: radius(d.radius), holdMs: HOLD_MS[level] } };
    }
    case 'switchtrack': {
      const d = DEFAULT_PARAMS.switchtrack;
      return {
        ...base,
        params: {
          count: shape.count ?? d.count,
          radius: radius(d.radius),
          minSpeedDegPerSec: speed(d.minSpeedDegPerSec),
          maxSpeedDegPerSec: speed(d.maxSpeedDegPerSec),
          killMs: KILL_MS[level],
        },
      };
    }
  }
}

function make(id: string, name: string, shapes: readonly Shape[], level: number): Preset {
  return { id, name, steps: shapes.map((s) => repairStep(build(s, level))), createdAt: DATE, updatedAt: DATE, builtin: true };
}

function routine(id: RoutineId, name: string, skill: RoutineSkill, shapes: readonly Shape[]): Routine {
  const levels = id === 'pre-game' ? [0] : [0, 1, 2];
  return { id, name, skill, levels: levels.map((l) => make(id === 'pre-game' ? 'routine-pre-game' : `routine-${id}-${l + 1}`, id === 'pre-game' ? name : `${name} · level ${l + 1}`, shapes, id === 'pre-game' ? 1 : l)) };
}

export const ROUTINES: readonly Routine[] = [
  routine('core', 'core', 'all', [
    { drill: 'gridshot', ms: 30000, warmup: true, r: 1.2, s: 0.6 },
    { drill: 'tracking', ms: 30000 },
    { drill: 'flicks', ms: 30000 },
    { drill: 'switchtrack', ms: 30000 },
    { drill: 'tracking', ms: 30000, r: 0.76, s: 1.4 },
    { drill: 'precision', ms: 30000 },
    { drill: 'switchflick', ms: 30000 },
  ]),
  routine('tracking', 'tracking', 'tracking', [
    { drill: 'tracking', ms: 30000, warmup: true, ...WARM },
    { drill: 'tracking', ms: 30000, r: 1.2, s: 0.65 },
    { drill: 'switchtrack', ms: 30000 },
    { drill: 'tracking', ms: 30000 },
    { drill: 'switchtrack', ms: 30000, count: 4 },
    { drill: 'tracking', ms: 30000, r: 0.76, s: 1.45 },
  ]),
  routine('clicking', 'clicking', 'clicking', [
    { drill: 'gridshot', ms: 30000, warmup: true, r: 1.2 },
    { drill: 'gridshot', ms: 30000 },
    { drill: 'flicks', ms: 30000 },
    { drill: 'precision', ms: 30000 },
    { drill: 'flicks', ms: 30000, r: 0.75 },
    { drill: 'precision', ms: 30000, move: 10 },
  ]),
  routine('switching', 'switching', 'switching', [
    { drill: 'switchflick', ms: 30000, warmup: true, ...WARM },
    { drill: 'switchflick', ms: 30000 },
    { drill: 'switchtrack', ms: 30000 },
    { drill: 'switchflick', ms: 30000, count: 4 },
    { drill: 'switchtrack', ms: 30000, count: 4 },
  ]),
  routine('pre-game', 'pre-game', 'all', [
    { drill: 'gridshot', ms: 30000, r: 1.2 },
    { drill: 'tracking', ms: 30000 },
    { drill: 'flicks', ms: 30000 },
    { drill: 'switchflick', ms: 30000 },
  ]),
];

export const ROUTINE_PRESETS: readonly Preset[] = ROUTINES.flatMap((r) => r.levels);

/** The routine a preset id belongs to, and its 1-based level; null for anything else. */
export function routineOf(presetId: string): { routine: Routine; level: number } | null {
  for (const routine of ROUTINES) {
    const i = routine.levels.findIndex((p) => p.id === presetId);
    if (i >= 0) return { routine, level: i + 1 };
  }
  return null;
}

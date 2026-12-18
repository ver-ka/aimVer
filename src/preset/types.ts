import type { DrillId, DrillParamsOf, Modifiers } from '../sim';

/** One drill in a playlist: params and modifiers are always fully resolved. */
/** `warmup` is present only when true: a warm-up step is played and scored but counts toward no total. */
export interface Step { drill: DrillId; durationMs: number; params: DrillParamsOf[DrillId]; modifiers: Modifiers; warmup?: true }

export interface Preset { id: string; name: string; steps: Step[]; createdAt: string; updatedAt: string; builtin?: true }

export const STEP_MIN_MS = 5000;
export const STEP_MAX_MS = 120000;
export const PRESET_MAX_MS = 600000;
export const MAX_STEPS = 12;
export const NAME_MAX = 32;
export const MAX_PRESETS = 50;

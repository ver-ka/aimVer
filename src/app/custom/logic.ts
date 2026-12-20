import {
  MAX_PRESETS,
  MAX_STEPS,
  PRESET_MAX_MS,
  STEP_MAX_MS,
  STEP_MIN_MS,
  defaultStep,
  repairName,
  repairStep,
  type Preset,
  type Step,
} from '../../preset';
import {
  DEFAULT_PARAMS,
  DEFAULT_SHRINK_LIFETIME_MS,
  MODIFIER_BOUNDS,
  PARAM_BOUNDS,
  clustersFit,
  resolveParams,
  type ClustersParams,
  type DrillId,
  type Modifiers,
  type ParamBound,
} from '../../sim';

/** The step editor's plain lowercase labels, one per parameter key of every drill. */
export const PARAM_LABEL: Readonly<Record<string, string>> = {
  cols: 'columns',
  rows: 'rows',
  spacingX: 'spacing x',
  spacingY: 'spacing y',
  radius: 'radius',
  distance: 'distance',
  live: 'live targets',
  minDeg: 'min angle',
  maxDeg: 'max angle',
  maxPitchDeg: 'max pitch',
  spreadYawDeg: 'spread x',
  spreadPitchDeg: 'spread y',
  minSepDeg: 'min gap',
  speedDegPerSec: 'speed',
  rangeYawDeg: 'range x',
  rangePitchDeg: 'range y',
  minHoldMs: 'min hold',
  maxHoldMs: 'max hold',
  total: 'kills',
  radius1: 'wave 1 radius',
  radius2: 'wave 2 radius',
  radius3: 'wave 3 radius',
  count: 'targets',
  minSpeedDegPerSec: 'min speed',
  maxSpeedDegPerSec: 'max speed',
  minSpawnDeg: 'spawn gap',
  killMs: 'kill time',
  lanes: 'lanes',
  laneGapDeg: 'lane gap',
  holdMs: 'hold time',
};

/** Every function here returns a new preset or list and never mutates its argument; a refusal returns the argument itself. */

const touch = (p: Preset, steps: Step[], now: string): Preset => ({ ...p, steps, updatedAt: now });

export const totalMs = (p: Pick<Preset, 'steps'>): number => p.steps.reduce((sum, s) => sum + s.durationMs, 0);

/** `m:ss`. */
export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** A preset's name as shown: the sentence-case default, exactly `Preset`, is shown as `preset` (stored names are never rewritten). */
export function presetLabel(name: string): string {
  return name === 'Preset' ? 'preset' : name;
}

export function newPreset(id: string, now: string): Preset {
  return { id, name: repairName('preset'), steps: [defaultStep('gridshot')], createdAt: now, updatedAt: now };
}

export function duplicatePreset(p: Preset, id: string, now: string): Preset {
  return {
    id,
    name: repairName(`${p.name} copy`),
    steps: p.steps.map((s) => structuredClone(s)),
    createdAt: now,
    updatedAt: now,
  };
}

export function renamePreset(p: Preset, name: string, now: string): Preset {
  return { ...p, name: repairName(name), updatedAt: now };
}

export function addStep(p: Preset, drill: DrillId, now: string): Preset {
  const step = defaultStep(drill);
  if (p.steps.length >= MAX_STEPS || totalMs(p) + step.durationMs > PRESET_MAX_MS) return p;
  return touch(p, [...p.steps, step], now);
}

const has = (p: Preset, index: number): boolean => Number.isInteger(index) && index >= 0 && index < p.steps.length;

export function removeStep(p: Preset, index: number, now: string): Preset {
  if (!has(p, index) || p.steps.length <= 1) return p;
  return touch(p, p.steps.filter((_, i) => i !== index), now);
}

export function moveStep(p: Preset, index: number, dir: -1 | 1, now: string): Preset {
  const to = index + dir;
  if (!has(p, index) || !has(p, to)) return p;
  const steps = [...p.steps];
  [steps[index], steps[to]] = [steps[to], steps[index]];
  return touch(p, steps, now);
}

function replaceStep(p: Preset, index: number, step: Step, now: string): Preset {
  return touch(p, p.steps.map((s, i) => (i === index ? step : s)), now);
}

/**
 * Keeps the step's length, except to or from clusters (whose length is its cap): such a step gets the
 * new drill's default length, refused if that would make the preset too long.
 */
export function setStepDrill(p: Preset, index: number, drill: DrillId, now: string): Preset {
  if (!has(p, index) || p.steps[index].drill === drill) return p;
  const cur = p.steps[index];
  const fresh = defaultStep(drill);
  const durationMs = drill === 'clusters' || cur.drill === 'clusters' ? fresh.durationMs : cur.durationMs;
  if (totalMs(p) - cur.durationMs + durationMs > PRESET_MAX_MS) return p;
  return replaceStep(p, index, { ...fresh, durationMs }, now);
}

/** Refused for clusters: its length is its cap. */
export function setStepDuration(p: Preset, index: number, seconds: number, now: string): Preset {
  if (!has(p, index) || !Number.isInteger(seconds) || p.steps[index].drill === 'clusters') return p;
  const ms = seconds * 1000;
  if (ms < STEP_MIN_MS || ms > STEP_MAX_MS || totalMs(p) - p.steps[index].durationMs + ms > PRESET_MAX_MS) return p;
  return replaceStep(p, index, { ...p.steps[index], durationMs: ms }, now);
}

const isParamKey = (s: Step, key: string): boolean => Object.prototype.hasOwnProperty.call(DEFAULT_PARAMS[s.drill], key);

const inBound = (v: number, b: ParamBound): boolean => v >= b.min && v <= b.max && (!b.integer || Number.isInteger(v)) && (!b.multipleOf || v % b.multipleOf === 0);

/**
 * Clusters' spreads are only ever reduced to what its waves can use, switch tracking's range to the
 * view's yaw limit and its lane gap to what the view and floor allow, and switch flicking's spreads to
 * the view, never reset: the edit is kept, reduced.
 */
const reducedOnly = (s: Step, key: string): boolean =>
  ((s.drill === 'clusters' || s.drill === 'switchflick') && (key === 'spreadYawDeg' || key === 'spreadPitchDeg')) ||
  (s.drill === 'switchtrack' && (key === 'rangeYawDeg' || key === 'laneGapDeg'));

/**
 * The edit goes through repairStep, so other values may move to fit it (a spacing raised for a larger
 * radius) and a value outside its own bounds is stored repaired. A value inside its own bounds that the
 * simulation would not keep beside the step's other values (a maximum below its minimum) is refused:
 * the repair would reset both, and a half-typed number must not undo the field next to it. A clusters
 * spread past what its waves can use, a switching spread, range or lane gap past what fits, is kept at that, and the
 * field shows it. A switching count the line cannot hold beside the radius and range is refused.
 */
export function setStepParam(p: Preset, index: number, key: string, value: number, now: string): Preset {
  if (!has(p, index) || !isParamKey(p.steps[index], key)) return p;
  const s = p.steps[index];
  const repaired = repairStep({ ...s, params: { ...s.params, [key]: value } });
  const bound = (PARAM_BOUNDS[s.drill] as Record<string, ParamBound>)[key];
  const kept = (repaired.params as unknown as Record<string, number>)[key];
  if (inBound(value, bound) && kept !== value && !(reducedOnly(s, key) && kept < value)) return p;
  return replaceStep(p, index, repaired, now);
}

/** Sizes and distance are edited to this many decimals (the field shows 3). */
const FIELD_STEP = 1000;

/**
 * The largest value a clusters field takes beside the step's other values (`params`, which fit): its
 * bound, or below it where the waves would no longer fit (setStepParam refuses those). Kills in whole
 * multiples of 3; sizes and distance to 3 decimals, found by halving between the value now and the
 * bound. A spread: the most its waves can use, which any larger one is reduced to.
 */
export function clustersFieldMax(params: ClustersParams, key: keyof ClustersParams): number {
  const b = PARAM_BOUNDS.clusters[key];
  if (key === 'spreadYawDeg' || key === 'spreadPitchDeg') {
    return Math.floor(resolveParams('clusters', { ...params, [key]: b.max })[key] * FIELD_STEP) / FIELD_STEP;
  }
  const fits = (v: number): boolean => clustersFit({ ...params, [key]: v });
  if (fits(b.max)) return b.max;
  if (key === 'total') {
    const step = b.multipleOf ?? 1;
    let v = b.max;
    while (v - step >= b.min && !fits(v)) v -= step;
    return v;
  }
  let lo = Math.floor(params[key] * FIELD_STEP);
  let hi = Math.round(b.max * FIELD_STEP);
  if (!fits(lo / FIELD_STEP)) return params[key];
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid / FIELD_STEP)) lo = mid;
    else hi = mid;
  }
  return lo / FIELD_STEP;
}

export function resetStepParam(p: Preset, index: number, key: string, now: string): Preset {
  if (!has(p, index) || !isParamKey(p.steps[index], key)) return p;
  const s = p.steps[index];
  const params: Record<string, number> = { ...(s.params as unknown as Record<string, number>) };
  delete params[key];
  return replaceStep(p, index, repairStep({ ...s, params }), now);
}

/** Whether a drill's step takes modifiers (lifetime, shrink, moving, sudden death): not tracking, clusters or the switching drills. */
export function takesModifiers(drill: DrillId): boolean {
  return drill !== 'tracking' && drill !== 'clusters' && drill !== 'switchtrack' && drill !== 'switchflick';
}

/** Refused for a drill that takes none (takesModifiers). */
export function setStepModifier(p: Preset, index: number, patch: Partial<Modifiers>, now: string): Preset {
  if (!has(p, index) || !takesModifiers(p.steps[index].drill)) return p;
  const s = p.steps[index];
  return replaceStep(p, index, repairStep({ ...s, modifiers: { ...s.modifiers, ...patch } }), now);
}

type NumericModifier = 'lifetimeMs' | 'shrinkTo' | 'moveDegPerSec';
const PREFERRED: Record<NumericModifier, number> = { lifetimeMs: DEFAULT_SHRINK_LIFETIME_MS, shrinkTo: 0.5, moveDegPerSec: 10 };

/** The value a modifier gets when switched on: a sensible one, kept inside the simulation's bounds. */
export function modifierOnValue(key: NumericModifier): number {
  const b = MODIFIER_BOUNDS[key];
  return Math.min(b.max, Math.max(b.min, PREFERRED[key]));
}

/** Whether another preset may be saved (new, duplicate or import). */
export const canAdd = (list: readonly unknown[]): boolean => list.length < MAX_PRESETS;

/** Every preset /custom lists: the player's own (routines and the retired built-ins are not custom). Home's custom card counts the same list. */
export function listedPresets(mine: readonly Preset[]): Preset[] {
  return [...mine];
}

/** Replaces the preset with the same id, else appends it; a new preset is refused (same list) at the limit. */
export function upsertPreset(list: readonly Preset[], p: Preset): Preset[] {
  if (list.some((x) => x.id === p.id)) return list.map((x) => (x.id === p.id ? p : x));
  return canAdd(list) ? [...list, p] : (list as Preset[]);
}

export function deletePreset(list: readonly Preset[], id: string): Preset[] {
  return list.filter((p) => p.id !== id);
}

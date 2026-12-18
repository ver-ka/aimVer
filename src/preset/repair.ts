import { CLUSTERS_CAP_MS, DEFAULT_PARAMS, DRILL_IDS, resolveModifiers, resolveParams, type DrillId, type Modifiers } from '../sim';
import { MAX_STEPS, NAME_MAX, PRESET_MAX_MS, STEP_MAX_MS, STEP_MIN_MS, type Preset, type Step } from './types';

const DEFAULT_DURATION_MS = 30000;
const DEFAULT_NAME = 'preset';
const MODIFIER_KEYS = ['lifetimeMs', 'shrinkTo', 'moveDegPerSec', 'suddenDeath'] as const;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

const isPlainObject = (v: unknown): v is object => typeof v === 'object' && v !== null && !Array.isArray(v);

/** An own data property's value; getters, inherited keys and throwing proxies read as undefined. */
function own(obj: unknown, key: string): unknown {
  try {
    if (typeof obj !== 'object' || obj === null) return undefined;
    const d = Object.getOwnPropertyDescriptor(obj, key);
    return d && 'value' in d ? d.value : undefined;
  } catch {
    return undefined;
  }
}

/** A fresh object holding only the listed keys that are own numbers or booleans. */
function pick(obj: unknown, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!isPlainObject(obj)) return out;
  for (const k of keys) {
    const v = own(obj, k);
    if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
  }
  return out;
}

/**
 * Keys only clusters' first rules had (shrinking waves in tight groups, replaced 2026-12-03 under the
 * same RULES_VERSION). A stored step holding any of them was made for those rules, so it takes
 * today's defaults whole rather than a mix of old values that now mean something else; a run whose
 * log's params hold any of them was played under those rules (see the history store).
 */
export const FIRST_CLUSTERS_KEYS: readonly string[] = ['perWave', 'startRadius', 'endRadius', 'clusterDeg'];

/** Whether stored clusters params were made for clusters' first rules: they hold a FIRST_CLUSTERS_KEYS key. */
export function firstClustersParams(params: unknown): boolean {
  return FIRST_CLUSTERS_KEYS.some((k) => own(params, k) !== undefined);
}

/** Clusters plays to its count, so its step's length is always its cap. */
const lengthOf = (drill: DrillId, ms: number): number => (drill === 'clusters' ? CLUSTERS_CAP_MS : ms);

export function defaultStep(drill: DrillId): Step {
  return { drill, durationMs: lengthOf(drill, DEFAULT_DURATION_MS), params: resolveParams(drill), modifiers: resolveModifiers(drill) };
}

export function repairStep(input: unknown): Step {
  try {
    return repairStepUnguarded(input);
  } catch {
    return defaultStep('gridshot');
  }
}

function repairStepUnguarded(input: unknown): Step {
  const d = own(input, 'drill');
  const drill: DrillId = DRILL_IDS.find((id) => id === d) ?? 'gridshot';
  const ms = own(input, 'durationMs');
  const durationMs = lengthOf(
    drill,
    typeof ms === 'number' && Number.isFinite(ms) ? Math.min(STEP_MAX_MS, Math.max(STEP_MIN_MS, Math.round(ms / 1000) * 1000)) : DEFAULT_DURATION_MS,
  );
  const stored = own(input, 'params');
  const firstRules = drill === 'clusters' && firstClustersParams(stored);
  const params = resolveParams(drill, (firstRules ? {} : pick(stored, Object.keys(DEFAULT_PARAMS[drill]))) as never);
  const modifiers = resolveModifiers(drill, pick(own(input, 'modifiers'), MODIFIER_KEYS) as Partial<Modifiers>);
  return own(input, 'warmup') === true ? { drill, durationMs, params, modifiers, warmup: true } : { drill, durationMs, params, modifiers };
}

export function repairName(input: unknown): string {
  if (typeof input !== 'string') return DEFAULT_NAME;
  // Only the head can matter: trim, cap and control-character cleanup never look past it.
  // Control characters become spaces; direction marks and overrides, which can reorder the text around a name, go.
  let s = input.slice(0, 1024).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  if (s.length > NAME_MAX) {
    s = s.slice(0, NAME_MAX);
    const last = s.charCodeAt(s.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) s = s.slice(0, -1);
    s = s.trim();
  }
  // A name with nothing to see (only spaces, zero-width characters and blank fillers) is no name.
  return s.replace(/[\s\u00ad\u034f\u115f\u1160\u180e\u200b-\u200d\u2060-\u2064\u2800\u3164\ufeff\uffa0]/g, '').length > 0 ? s : DEFAULT_NAME;
}

function repairDate(input: unknown, now: string): string {
  return typeof input === 'string' && input.length <= 40 && ISO.test(input) && Number.isFinite(Date.parse(input)) ? input : now;
}

export function repairPreset(input: unknown, id: string, now: string): Preset | null {
  try {
    return repairPresetUnguarded(input, id, now);
  } catch {
    return null;
  }
}

function repairPresetUnguarded(input: unknown, id: string, now: string): Preset | null {
  const raw = own(input, 'steps');
  if (!Array.isArray(raw)) return null;
  const length: unknown = raw.length;
  if (typeof length !== 'number' || !(length >= 1)) return null;
  const steps: Step[] = [];
  let total = 0;
  const count = Math.min(length, MAX_STEPS);
  for (let i = 0; i < count; i++) {
    const step = repairStep(own(raw, String(i)));
    if (total + step.durationMs > PRESET_MAX_MS) break;
    total += step.durationMs;
    steps.push(step);
  }
  if (steps.length === 0) return null;
  return {
    id,
    name: repairName(own(input, 'name')),
    steps,
    createdAt: repairDate(own(input, 'createdAt'), now),
    updatedAt: repairDate(own(input, 'updatedAt'), now),
  };
}

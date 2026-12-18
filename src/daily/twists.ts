// The twists: one rule each that changes a run, played on the daily (all but the flashlight) or any
// time from the funbox. Four are modifiers, two a variant, and the flashlight is visual only (a mask
// over the canvas), so it changes nothing the simulation sees.

import type { DrillId, Modifiers, Variant } from '../sim';

export type TwistId = 'shrinking' | 'moving' | 'short' | 'sudden' | 'tiny' | 'mirrored' | 'flashlight';

export const TWIST_IDS: readonly TwistId[] = ['shrinking', 'moving', 'short', 'sudden', 'tiny', 'mirrored', 'flashlight'];

/** The twists the daily picks from. The flashlight is never on the daily. */
export const DAILY_TWISTS: readonly TwistId[] = TWIST_IDS.slice(0, 6);

export function isTwistId(v: unknown): v is TwistId {
  return typeof v === 'string' && (TWIST_IDS as readonly string[]).includes(v);
}

export const TWIST_NAME: Record<TwistId, string> = {
  shrinking: 'shrinking targets',
  moving: 'moving targets',
  short: 'short-lived targets',
  sudden: 'one miss ends the run',
  tiny: 'tiny targets',
  mirrored: 'mirrored aim',
  flashlight: 'flashlight',
};

const RULES: Record<TwistId, { modifiers?: Partial<Modifiers>; variant?: Partial<Variant> }> = {
  // shrinking without a lifetime takes DEFAULT_SHRINK_LIFETIME_MS (resolveModifiers)
  shrinking: { modifiers: { shrinkTo: 0.4 } },
  moving: { modifiers: { moveDegPerSec: 12 } },
  short: { modifiers: { lifetimeMs: 1200 } },
  sudden: { modifiers: { suddenDeath: true } },
  tiny: { variant: { sizeMul: 0.6 } },
  mirrored: { variant: { mirror: true } },
  flashlight: {},
};

/** The run config parts a twist sets: a fresh copy, so a caller may keep or change it. */
export function twistRules(t: TwistId): { modifiers?: Partial<Modifiers>; variant?: Partial<Variant> } {
  const r = RULES[t];
  return { ...(r.modifiers && { modifiers: { ...r.modifiers } }), ...(r.variant && { variant: { ...r.variant } }) };
}

const VARIANT_ONLY: readonly TwistId[] = ['tiny', 'mirrored', 'flashlight'];

/**
 * The twists a drill takes. Tracking, clusters, switchtrack and switchflick ignore modifiers, so they
 * take only the variant twists and the flashlight.
 */
export function twistsFor(drill: DrillId): readonly TwistId[] {
  return drill === 'tracking' || drill === 'clusters' || drill === 'switchtrack' || drill === 'switchflick' ? VARIANT_ONLY : TWIST_IDS;
}

import { describe, expect, it } from 'vitest';
import { NO_MODIFIERS, NO_VARIANT, resolveModifiers, resolveVariant, type Modifiers, type Variant } from '../sim';
import { labelCaseOk } from '../app/copy';
import { DAILY_TWISTS, TWIST_IDS, TWIST_NAME, isTwistId, twistRules, twistsFor } from './twists';

describe('twists', () => {
  it('names are lowercase labels without sentence marks', () => {
    for (const t of TWIST_IDS) {
      expect(labelCaseOk(TWIST_NAME[t]), t).toBe(true);
      expect(TWIST_NAME[t]).not.toMatch(/[.!?;]/);
    }
    expect(Object.values(TWIST_NAME)).toEqual([
      'shrinking targets',
      'moving targets',
      'short-lived targets',
      'one miss ends the run',
      'tiny targets',
      'mirrored aim',
      'flashlight',
    ]);
  });

  it('the daily never takes the flashlight', () => {
    expect(DAILY_TWISTS).toEqual(TWIST_IDS.slice(0, 6));
    expect(DAILY_TWISTS).not.toContain('flashlight');
  });

  it('every modifier resolves on gridshot and every variant resolves, to a value that is not off', () => {
    for (const t of TWIST_IDS) {
      const { modifiers, variant } = twistRules(t);
      if (modifiers) {
        const m = resolveModifiers('gridshot', modifiers);
        for (const k of Object.keys(modifiers) as (keyof Modifiers)[]) {
          expect(m[k], `${t}.${k}`).toBe(modifiers[k]);
          expect(m[k], `${t}.${k}`).not.toBe(NO_MODIFIERS[k]);
        }
      }
      if (variant) {
        const v = resolveVariant(variant);
        for (const k of Object.keys(variant) as (keyof Variant)[]) {
          expect(v[k], `${t}.${k}`).toBe(variant[k]);
          expect(v[k], `${t}.${k}`).not.toBe(NO_VARIANT[k]);
        }
      }
    }
    expect(twistRules('flashlight')).toEqual({});
  });

  it('tracking and clusters take only tiny, mirrored and the flashlight; the target drills take all', () => {
    expect(twistsFor('tracking')).toEqual(['tiny', 'mirrored', 'flashlight']);
    expect(twistsFor('clusters')).toEqual(['tiny', 'mirrored', 'flashlight']);
    for (const d of ['gridshot', 'flicks', 'precision'] as const) expect(twistsFor(d)).toEqual(TWIST_IDS);
  });

  it('a twist that changes modifiers never pairs with a drill that ignores them', () => {
    for (const d of ['tracking', 'clusters'] as const) {
      for (const t of twistsFor(d)) expect(twistRules(t).modifiers, `${d} ${t}`).toBeUndefined();
    }
  });

  it('isTwistId takes only the ids', () => {
    for (const t of TWIST_IDS) expect(isTwistId(t)).toBe(true);
    for (const v of ['Tiny', 'toString', 'constructor', '', null, undefined, 3, {}]) expect(isTwistId(v)).toBe(false);
  });
});

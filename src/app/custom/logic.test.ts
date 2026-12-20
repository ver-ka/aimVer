import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PRESETS,
  RETIRED_PRESETS,
  MAX_PRESETS,
  MAX_STEPS,
  NAME_MAX,
  PRESET_MAX_MS,
  defaultStep,
  presetHash,
  type Preset,
} from '../../preset';
import { DEFAULT_PARAMS, DRILL_IDS, MODIFIER_BOUNDS, NO_MODIFIERS, PARAM_BOUNDS, VIEW_YAW_DEG, angularRadiusDeg, clustersFit, resolveParams, type ClustersParams } from '../../sim';
import { labelCaseOk } from '../copy';
import {
  addStep,
  canAdd,
  clustersFieldMax,
  deletePreset,
  duplicatePreset,
  formatDuration,
  listedPresets,
  modifierOnValue,
  moveStep,
  PARAM_LABEL,
  takesModifiers,
  newPreset,
  removeStep,
  renamePreset,
  resetStepParam,
  setStepDrill,
  setStepDuration,
  setStepModifier,
  setStepParam,
  totalMs,
  upsertPreset,
  presetLabel,
} from './logic';

const T0 = '2026-12-01T10:00:00.000Z';
const T1 = '2026-12-01T11:00:00.000Z';

const fresh = (): Preset => newPreset('a', T0);
const withSteps = (n: number, ms = 30000): Preset => {
  let p = fresh();
  for (let i = 1; i < n; i++) p = addStep(p, 'flicks', T0);
  return { ...p, steps: p.steps.map((s) => ({ ...s, durationMs: ms })) };
};
const snapshot = (p: unknown): string => JSON.stringify(p);

describe('presetLabel', () => {
  it('shows the sentence-case default name `Preset` as `preset` and leaves every other name', () => {
    expect(presetLabel('Preset')).toBe('preset');
    expect(presetLabel('preset')).toBe('preset');
    expect(presetLabel('PRESET')).toBe('PRESET');
    expect(presetLabel('my preset')).toBe('my preset');
  });
});

describe('listedPresets', () => {
  it('lists only the player\'s own presets', () => {
    expect(listedPresets([])).toEqual([]);
    const mine = [newPreset('a', T0), newPreset('b', T1)];
    expect(listedPresets(mine)).toEqual(mine);
  });
});

describe('newPreset', () => {
  it('has the default name and one default gridshot step', () => {
    const p = fresh();
    expect(p).toEqual({ id: 'a', name: 'preset', steps: [defaultStep('gridshot')], createdAt: T0, updatedAt: T0 });
  });
});

describe('duplicatePreset', () => {
  it('copies a built-in as an editable preset with the same steps', () => {
    const src = RETIRED_PRESETS[2];
    const before = snapshot(src);
    const d = duplicatePreset(src, 'b', T1);
    expect(snapshot(src)).toBe(before);
    expect(d.builtin).toBeUndefined();
    expect('builtin' in d).toBe(false);
    expect(d.id).toBe('b');
    expect(d.name).toBe('reflex copy');
    expect(d.steps).toEqual(src.steps);
    expect(d.steps).not.toBe(src.steps);
    expect(d.steps[0]).not.toBe(src.steps[0]);
    expect(d.steps[0].params).not.toBe(src.steps[0].params);
    expect(Object.isFrozen(d.steps[0])).toBe(false);
    expect(d.createdAt).toBe(T1);
    expect(d.updatedAt).toBe(T1);
    expect(presetHash(d)).toBe(presetHash(src));
    expect(setStepParam(d, 0, 'radius', 0.4, T1).steps[0].params).toMatchObject({ radius: 0.4 });
  });
  it('trims a long name to the limit', () => {
    const p = renamePreset(fresh(), 'x'.repeat(NAME_MAX), T0);
    expect(duplicatePreset(p, 'b', T1).name.length).toBeLessThanOrEqual(NAME_MAX);
    expect(duplicatePreset(p, 'b', T1).name).toBe('x'.repeat(NAME_MAX));
  });
});

describe('renamePreset', () => {
  it('renames, repairs and keeps the hash', () => {
    const p = fresh();
    const r = renamePreset(p, '  speed  ', T1);
    expect(r.name).toBe('speed');
    expect(r.updatedAt).toBe(T1);
    expect(presetHash(r)).toBe(presetHash(p));
    expect(renamePreset(p, '', T1).name).toBe('preset');
  });
});

describe('addStep', () => {
  it('appends a default step of the drill', () => {
    const p = fresh();
    const r = addStep(p, 'tracking', T1);
    expect(r.steps).toHaveLength(2);
    expect(r.steps[1]).toEqual(defaultStep('tracking'));
    expect(r.updatedAt).toBe(T1);
    expect(p.steps).toHaveLength(1);
  });
  it('is refused at the step limit and when the time would exceed the limit', () => {
    const full = withSteps(MAX_STEPS, 5000);
    expect(addStep(full, 'flicks', T1)).toBe(full);
    const long = withSteps(10, 30000);
    expect(totalMs(long)).toBe(300000);
    const tight: Preset = { ...long, steps: [...long.steps.slice(0, 4).map((s) => ({ ...s, durationMs: 120000 })), { ...long.steps[0], durationMs: 110000 }] };
    expect(totalMs(tight)).toBe(590000);
    expect(addStep(tight, 'flicks', T1)).toBe(tight);
  });
});

describe('removeStep and moveStep', () => {
  it('removes a step but never the last', () => {
    const p = withSteps(2);
    const r = removeStep(p, 0, T1);
    expect(r.steps).toHaveLength(1);
    expect(r.steps[0].drill).toBe('flicks');
    expect(removeStep(r, 0, T1)).toBe(r);
    expect(removeStep(p, 5, T1)).toBe(p);
    expect(removeStep(p, -1, T1)).toBe(p);
  });
  it('moves a step and refuses at the ends', () => {
    const p = withSteps(3);
    const r = moveStep(p, 0, 1, T1);
    expect(r.steps.map((s) => s.drill)).toEqual(['flicks', 'gridshot', 'flicks']);
    expect(moveStep(p, 0, -1, T1)).toBe(p);
    expect(moveStep(p, 2, 1, T1)).toBe(p);
    expect(moveStep(p, 9, -1, T1)).toBe(p);
    expect(presetHash(r)).not.toBe(presetHash(p));
  });
});

describe('setStepDrill', () => {
  it('resets the params and modifiers, keeping the duration', () => {
    let p = setStepDuration(fresh(), 0, 45, T0);
    p = setStepParam(p, 0, 'radius', 0.4, T0);
    p = setStepModifier(p, 0, { suddenDeath: true }, T0);
    const r = setStepDrill(p, 0, 'flicks', T1);
    expect(r.steps[0]).toEqual({ ...defaultStep('flicks'), durationMs: 45000 });
    expect(setStepDrill(p, 0, 'gridshot', T1)).toBe(p);
    expect(setStepDrill(p, 3, 'flicks', T1)).toBe(p);
  });
  it('gives tracking no modifiers', () => {
    const p = setStepModifier(fresh(), 0, { suddenDeath: true }, T0);
    expect(setStepDrill(p, 0, 'tracking', T1).steps[0].modifiers.suddenDeath).toBe(false);
  });
});

describe('clusters steps', () => {
  it('a clusters step is its 120 s cap long, both ways when switching drill', () => {
    const p = setStepDuration(fresh(), 0, 45, T0);
    const c = setStepDrill(p, 0, 'clusters', T1);
    expect(c.steps[0]).toEqual(defaultStep('clusters'));
    expect(c.steps[0].durationMs).toBe(120000);
    // Back to a timed drill: its default length, not the cap.
    expect(setStepDrill(c, 0, 'flicks', T1).steps[0]).toEqual(defaultStep('flicks'));
    expect(addStep(fresh(), 'clusters', T1).steps[1]).toEqual(defaultStep('clusters'));
  });
  it('its length cannot be set, nor modifiers; its params can', () => {
    const c = setStepDrill(fresh(), 0, 'clusters', T1);
    expect(setStepDuration(c, 0, 60, T1)).toBe(c);
    expect(setStepModifier(c, 0, { suddenDeath: true }, T1)).toBe(c);
    const k = setStepParam(c, 0, 'total', 60, T1);
    expect(k.steps[0].params).toEqual({ ...DEFAULT_PARAMS.clusters, total: 60 });
    expect(setStepParam(k, 0, 'radius2', 0.6, T1).steps[0].params).toEqual({ ...DEFAULT_PARAMS.clusters, total: 60, radius2: 0.6 });
    // In bounds but too big for a wave of 50 beside the other values: refused.
    expect(setStepParam(c, 0, 'radius2', 0.6, T1)).toBe(c);
    expect(setStepParam(c, 0, 'distance', 6, T1)).toBe(c);
    // Not a multiple of 3: out of its own bounds, so stored repaired.
    expect(setStepParam(k, 0, 'total', 61, T1).steps[0].params).toEqual(DEFAULT_PARAMS.clusters);
  });
  it('a kills edit the waves cannot hold is refused, and never resets the other params', () => {
    const c = setStepDrill(fresh(), 0, 'clusters', T1);
    expect(setStepParam(c, 0, 'total', 300, T1)).toBe(c);
    let k = c;
    for (const [key, v] of [['radius1', 0.1], ['radius2', 0.15], ['radius3', 0.05], ['distance', 12]] as const) k = setStepParam(k, 0, key, v, T1);
    expect(k.steps[0].params).toMatchObject({ radius1: 0.1, radius2: 0.15, radius3: 0.05, distance: 12 });
    for (const total of [3, 15, 99, 150, 300]) {
      expect(setStepParam(k, 0, 'total', total, T1).steps[0].params).toEqual({ ...k.steps[0].params, total });
    }
  });
  it('a spread past what the waves can use is kept at that, and shown so', () => {
    let c = setStepDrill(fresh(), 0, 'clusters', T1);
    for (const [key, v] of [['total', 9], ['distance', 7], ['radius1', 1], ['radius2', 1], ['radius3', 1]] as const) c = setStepParam(c, 0, key, v, T1);
    expect(c.steps[0].params).toMatchObject({ total: 9, distance: 7, radius1: 1, radius2: 1, radius3: 1 });
    const x = setStepParam(c, 0, 'spreadYawDeg', 35, T1).steps[0].params as ClustersParams;
    expect(x.spreadYawDeg).toBeLessThan(35);
    expect(x.spreadYawDeg).toBeGreaterThan(DEFAULT_PARAMS.clusters.spreadYawDeg);
    expect(x).toEqual(resolveParams('clusters', { ...c.steps[0].params, spreadYawDeg: 35 }));
    // Within the room: kept as typed.
    expect(setStepParam(c, 0, 'spreadYawDeg', 20, T1).steps[0].params).toMatchObject({ spreadYawDeg: 20 });
    expect(setStepParam(c, 0, 'spreadPitchDeg', 8, T1).steps[0].params).toMatchObject({ spreadPitchDeg: 8 });
  });
  it('each field\'s max is the largest value the waves still hold beside the others: kept there, refused just past it', () => {
    const d = DEFAULT_PARAMS.clusters;
    const c = setStepDrill(fresh(), 0, 'clusters', T1);
    // At the defaults: 216 kills fill the large wave's lattice; the large size stops short of its bound.
    expect(clustersFieldMax(d, 'total')).toBe(216);
    expect(setStepParam(c, 0, 'total', 216, T1).steps[0].params).toMatchObject({ total: 216 });
    expect(setStepParam(c, 0, 'total', 219, T1)).toBe(c);
    for (const key of ['radius1', 'radius2', 'radius3'] as const) {
      const max = clustersFieldMax(d, key);
      expect(max).toBeGreaterThanOrEqual(d[key]);
      expect(clustersFit({ ...d, [key]: max })).toBe(true);
      if (max < 1) {
        expect(clustersFit({ ...d, [key]: max + 0.001 })).toBe(false);
        expect(setStepParam(c, 0, key, max, T1).steps[0].params).toMatchObject({ [key]: max });
        expect(setStepParam(c, 0, key, max + 0.001, T1)).toBe(c);
      }
    }
    expect(clustersFieldMax(d, 'radius2')).toBeLessThan(1);
    // Fewer kills hold bigger targets.
    expect(clustersFieldMax({ ...d, total: 30 }, 'radius2')).toBeGreaterThan(clustersFieldMax(d, 'radius2'));
    expect(clustersFieldMax(d, 'distance')).toBe(16);
    const near = { ...d, total: 9, radius1: 1, radius2: 1, radius3: 1, distance: 7 };
    expect(clustersFieldMax(near, 'total')).toBe(9);
    // Spreads: what the waves can use, to 3 decimals.
    const yaw = clustersFieldMax(d, 'spreadYawDeg');
    expect(yaw).toBeLessThan(35);
    expect(yaw).toBeGreaterThan(d.spreadYawDeg);
    expect(resolveParams('clusters', { ...d, spreadYawDeg: 35 }).spreadYawDeg - yaw).toBeLessThan(0.001);
  });

  it('switching to clusters is refused when its cap would make the preset too long', () => {
    const big = withSteps(6, 100000);
    expect(setStepDrill(big, 0, 'clusters', T1)).toBe(big);
    expect(addStep(withSteps(5, 100000), 'clusters', T1).steps).toHaveLength(5);
  });
});

describe('setStepDuration', () => {
  it('sets whole seconds', () => {
    expect(setStepDuration(fresh(), 0, 60, T1).steps[0].durationMs).toBe(60000);
  });
  it('refuses a fraction of a second', () => {
    const p = fresh();
    expect(setStepDuration(p, 0, 7.5, T1)).toBe(p);
    expect(setStepDuration(p, 0, Infinity, T1)).toBe(p);
  });
  it('is refused when out of range or when the preset would be too long', () => {
    const p = fresh();
    expect(setStepDuration(p, 0, 4, T1)).toBe(p);
    expect(setStepDuration(p, 0, 121, T1)).toBe(p);
    expect(setStepDuration(p, 0, NaN, T1)).toBe(p);
    expect(setStepDuration(p, 3, 30, T1)).toBe(p);
    const big = withSteps(6, 100000);
    expect(totalMs(big)).toBe(PRESET_MAX_MS);
    expect(setStepDuration(big, 0, 101, T1)).toBe(big);
    expect(setStepDuration(big, 0, 99, T1).steps[0].durationMs).toBe(99000);
  });
});

describe('setStepParam and resetStepParam', () => {
  it('stores a valid value', () => {
    const r = setStepParam(fresh(), 0, 'radius', 0.4, T1);
    expect(r.steps[0].params).toMatchObject({ radius: 0.4 });
    expect(r.updatedAt).toBe(T1);
  });
  it('stores the repaired value for an out-of-range value', () => {
    const r = setStepParam(fresh(), 0, 'radius', 99, T1);
    expect(r.steps[0].params).toMatchObject({ radius: DEFAULT_PARAMS.gridshot.radius });
    const c = setStepParam(fresh(), 0, 'cols', 3.5, T1);
    expect(c.steps[0].params).toMatchObject({ cols: DEFAULT_PARAMS.gridshot.cols });
  });
  it('shows what the simulation repairs relative to other values', () => {
    const r = setStepParam(fresh(), 0, 'radius', 1.2, T1);
    const p = r.steps[0].params as unknown as Record<string, number>;
    expect(p.spacingX).toBeGreaterThanOrEqual(2.2 * p.radius - 1e-9);
  });
  it('refuses a value that is in bounds but would reset its partner, so a half-typed number undoes nothing', () => {
    // flicks: typing 35 into max angle passes through 3, which is below a min angle of 15
    let f = setStepDrill(fresh(), 0, 'flicks', T0);
    f = setStepParam(f, 0, 'minDeg', 15, T0);
    expect(f.steps[0].params).toMatchObject({ minDeg: 15, maxDeg: 28 });
    expect(setStepParam(f, 0, 'maxDeg', 3, T1)).toBe(f);
    expect(setStepParam(f, 0, 'maxDeg', 35, T1).steps[0].params).toMatchObject({ minDeg: 15, maxDeg: 35 });
    // tracking: a min hold above the max hold is refused until the max is raised
    const t = setStepDrill(fresh(), 0, 'tracking', T0);
    expect(setStepParam(t, 0, 'minHoldMs', 2000, T1)).toBe(t);
    const wide = setStepParam(t, 0, 'maxHoldMs', 3000, T1);
    expect(setStepParam(wide, 0, 'maxHoldMs', 50, T1)).toBe(wide);
    expect(setStepParam(wide, 0, 'minHoldMs', 2000, T1).steps[0].params).toMatchObject({ minHoldMs: 2000, maxHoldMs: 3000 });
  });
  it('refuses an unknown key or step', () => {
    const p = fresh();
    expect(setStepParam(p, 0, 'distanceX', 1, T1)).toBe(p);
    expect(setStepParam(p, 0, 'minDeg', 1, T1)).toBe(p);
    expect(setStepParam(p, 2, 'radius', 1, T1)).toBe(p);
  });
  it('resets one param to its default', () => {
    const p = setStepParam(setStepParam(fresh(), 0, 'radius', 0.4, T0), 0, 'distance', 10, T0);
    const r = resetStepParam(p, 0, 'radius', T1);
    expect(r.steps[0].params).toMatchObject({ radius: DEFAULT_PARAMS.gridshot.radius, distance: 10 });
    expect(resetStepParam(p, 0, 'nope', T1)).toBe(p);
  });
  it('changes the hash', () => {
    const p = fresh();
    expect(presetHash(setStepParam(p, 0, 'radius', 0.4, T1))).not.toBe(presetHash(p));
  });
});

describe('setStepModifier', () => {
  it('sets a modifier through repair', () => {
    const r = setStepModifier(fresh(), 0, { moveDegPerSec: MODIFIER_BOUNDS.moveDegPerSec.max + 1 }, T1);
    expect(r.steps[0].modifiers.moveDegPerSec).toBeNull();
    const ok = setStepModifier(fresh(), 0, { moveDegPerSec: MODIFIER_BOUNDS.moveDegPerSec.min }, T1);
    expect(ok.steps[0].modifiers.moveDegPerSec).toBe(MODIFIER_BOUNDS.moveDegPerSec.min);
  });
  it('shrinking also sets the lifetime', () => {
    const r = setStepModifier(fresh(), 0, { shrinkTo: 0.4 }, T1);
    expect(r.steps[0].modifiers.shrinkTo).toBe(0.4);
    expect(r.steps[0].modifiers.lifetimeMs).not.toBeNull();
    const off = setStepModifier(r, 0, { lifetimeMs: null }, T1);
    expect(off.steps[0].modifiers.lifetimeMs).not.toBeNull();
  });
  it('is refused for tracking', () => {
    const p = setStepDrill(fresh(), 0, 'tracking', T0);
    expect(setStepModifier(p, 0, { suddenDeath: true }, T1)).toBe(p);
  });
  it('turning modifiers on uses values inside the bounds', () => {
    for (const k of ['lifetimeMs', 'shrinkTo', 'moveDegPerSec'] as const) {
      const v = modifierOnValue(k);
      expect(v).toBeGreaterThanOrEqual(MODIFIER_BOUNDS[k].min);
      expect(v).toBeLessThanOrEqual(MODIFIER_BOUNDS[k].max);
      expect(setStepModifier(fresh(), 0, { [k]: v }, T1).steps[0].modifiers[k]).toBe(v);
    }
  });
});

describe('totals and lists', () => {
  it('totalMs adds the steps', () => {
    expect(totalMs(withSteps(3, 20000))).toBe(60000);
  });
  it('formats m:ss', () => {
    expect(formatDuration(90000)).toBe('1:30');
    expect(formatDuration(600000)).toBe('10:00');
    expect(formatDuration(5000)).toBe('0:05');
  });
  it('upsertPreset replaces by id or appends, without mutating', () => {
    const a = fresh();
    const list = [a];
    const b = newPreset('b', T0);
    const added = upsertPreset(list, b);
    expect(added.map((p) => p.id)).toEqual(['a', 'b']);
    expect(list).toHaveLength(1);
    const renamed = renamePreset(a, 'z', T1);
    const replaced = upsertPreset(added, renamed);
    expect(replaced.map((p) => p.name)).toEqual(['z', 'preset']);
    expect(added[0].name).toBe('preset');
  });
  it('deletePreset removes by id', () => {
    const list = [fresh(), newPreset('b', T0)];
    expect(deletePreset(list, 'a').map((p) => p.id)).toEqual(['b']);
    expect(list).toHaveLength(2);
    expect(deletePreset(list, 'zz')).toHaveLength(2);
  });
  it('canAdd stops at the limit and upsert refuses a new preset there', () => {
    const list = Array.from({ length: MAX_PRESETS }, (_, i) => newPreset(`p${i}`, T0));
    expect(canAdd(list.slice(1))).toBe(true);
    expect(canAdd(list)).toBe(false);
    expect(upsertPreset(list, newPreset('extra', T0))).toBe(list);
    const edited = renamePreset(list[3], 'z', T1);
    expect(upsertPreset(list, edited)[3].name).toBe('z');
  });
});

describe('refusals not covered above', () => {
  it('a bad step index returns the same object', () => {
    const p = withSteps(2);
    for (const i of [-1, 2, 0.5, NaN]) {
      expect(resetStepParam(p, i, 'radius', T1)).toBe(p);
      expect(setStepModifier(p, i, { suddenDeath: true }, T1)).toBe(p);
      expect(setStepParam(p, i, 'radius', 0.4, T1)).toBe(p);
      expect(setStepDrill(p, i, 'tracking', T1)).toBe(p);
      expect(setStepDuration(p, i, 30, T1)).toBe(p);
      expect(removeStep(p, i, T1)).toBe(p);
      expect(moveStep(p, i, 1, T1)).toBe(p);
    }
  });
  it('a value that is not a finite number is stored as the default', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      const r = setStepParam(setStepParam(fresh(), 0, 'radius', 0.4, T0), 0, 'radius', bad, T1);
      expect(r.steps[0].params).toMatchObject({ radius: DEFAULT_PARAMS.gridshot.radius });
    }
  });
});

describe('immutability', () => {
  /** A deep-frozen copy: a write to it throws (modules are strict), so no function can change it unnoticed. */
  const deepFreeze = <T>(v: T): T => {
    if (typeof v === 'object' && v !== null) {
      for (const k of Object.values(v)) deepFreeze(k);
      Object.freeze(v);
    }
    return v;
  };
  /** Every edit with arguments that succeed, then with arguments that are refused. */
  const everyEdit = (p: Preset): Preset[] => [
    renamePreset(p, 'x', T1),
    duplicatePreset(p, 'copy', T1),
    addStep(p, 'precision', T1),
    removeStep(p, 0, T1),
    moveStep(p, 0, 1, T1),
    setStepDrill(p, 0, 'flicks', T1),
    setStepDuration(p, 0, 60, T1),
    setStepParam(p, 0, 'radius', 0.6, T1),
    resetStepParam(p, 0, 'radius', T1),
    setStepModifier(p, 0, { suddenDeath: true }, T1),
    removeStep(p, 9, T1),
    moveStep(p, 0, -1, T1),
    setStepDrill(p, 9, 'flicks', T1),
    setStepDuration(p, 0, 1, T1),
    setStepParam(p, 0, 'nope', 1, T1),
    resetStepParam(p, 0, 'nope', T1),
    setStepModifier(p, 9, { suddenDeath: true }, T1),
  ];

  it('never changes its argument: a frozen built-in and a frozen copy of a player preset', () => {
    for (const p of [BUILTIN_PRESETS[0], deepFreeze(structuredClone(setStepParam(withSteps(3), 0, 'radius', 0.4, T0)))]) {
      const before = snapshot(p);
      expect(() => everyEdit(p)).not.toThrow();
      expect(snapshot(p)).toBe(before);
    }
  });
  it('an edit leaves an unfrozen preset as it was, whether it succeeds or is refused', () => {
    const p = setStepParam(withSteps(3), 0, 'radius', 0.4, T0);
    const before = snapshot(p);
    const results = everyEdit(p);
    expect(snapshot(p)).toBe(before);
    // the edits that succeed return a new preset, the refused ones the argument itself
    expect(results.slice(0, 10).every((r) => r !== p)).toBe(true);
    expect(results.slice(10).every((r) => r === p)).toBe(true);
  });
  it('a duplicate shares no step with its source', () => {
    const p = setStepModifier(withSteps(2), 0, { suddenDeath: true }, T0);
    const d = duplicatePreset(p, 'b', T1);
    for (let i = 0; i < p.steps.length; i++) {
      expect(d.steps[i]).not.toBe(p.steps[i]);
      expect(d.steps[i].params).not.toBe(p.steps[i].params);
      expect(d.steps[i].modifiers).not.toBe(p.steps[i].modifiers);
    }
  });
  it('the list functions never change the list or its presets', () => {
    const list = deepFreeze([fresh(), newPreset('b', T0)]);
    const before = snapshot(list);
    expect(() => {
      upsertPreset(list, newPreset('c', T0));
      upsertPreset(list, renamePreset(list[0], 'z', T1));
      deletePreset(list, 'a');
      deletePreset(list, 'zz');
    }).not.toThrow();
    expect(snapshot(list)).toBe(before);
  });
});

describe('the switching drills in the editor', () => {
  const STRAFE = {
    count: { min: 1, max: 6, integer: true },
    radius: { min: 0.2, max: 0.8 },
    distance: { min: 8, max: 16 },
    minSpeedDegPerSec: { min: 0, max: 40 },
    maxSpeedDegPerSec: { min: 0, max: 40 },
    rangeYawDeg: { min: 8, max: VIEW_YAW_DEG },
    minSpawnDeg: { min: 0, max: 20 },
  };

  it('every field of every drill has a lowercase label', () => {
    for (const d of DRILL_IDS) {
      for (const key of Object.keys(PARAM_BOUNDS[d])) {
        expect(PARAM_LABEL[key], `${d} ${key}`).toBeDefined();
        expect(labelCaseOk(PARAM_LABEL[key])).toBe(true);
      }
    }
  });

  it("offers the line's fields and bounds, and switch tracking's kill time; the distance stops at 16", () => {
    expect(PARAM_BOUNDS.switchflick).toEqual({
      count: { min: 1, max: 6, integer: true },
      radius: { min: 0.2, max: 0.8 },
      distance: { min: 8, max: 16 },
      spreadYawDeg: { min: 4, max: 35 },
      spreadPitchDeg: { min: 2, max: 25 },
      minSpawnDeg: { min: 0, max: 20 },
      holdMs: { min: 100, max: 1000, integer: true, multipleOf: 2 },
    });
    expect(PARAM_BOUNDS.switchtrack).toEqual({ ...STRAFE, killMs: { min: 100, max: 2000, integer: true, multipleOf: 2 }, lanes: { min: 1, max: 4, integer: true }, laneGapDeg: { min: 0, max: 15 } });
    for (const d of ['switchtrack', 'switchflick'] as const) {
      expect(Object.keys(PARAM_BOUNDS[d]).sort()).toEqual(Object.keys(DEFAULT_PARAMS[d]).sort());
      const p = setStepDrill(fresh(), 0, d, T0);
      expect(p.steps[0]).toEqual(defaultStep(d));
      expect(p.steps[0].durationMs).toBe(30000);
      // at the bounds: kept
      expect(setStepParam(p, 0, 'distance', 16, T1).steps[0].params).toMatchObject({ distance: 16 });
      expect(setStepParam(p, 0, 'distance', 8, T1).steps[0].params).toMatchObject({ distance: 8 });
      expect(setStepParam(p, 0, 'minSpawnDeg', 20, T1).steps[0].params).toMatchObject({ minSpawnDeg: 20 });
      expect(setStepParam(p, 0, 'count', 1, T1).steps[0].params).toMatchObject({ count: 1 });
      // past them: stored repaired (the default)
      expect(setStepParam(p, 0, 'distance', 20, T1).steps[0].params).toMatchObject({ distance: DEFAULT_PARAMS[d].distance });
      expect(setStepParam(p, 0, 'count', 7, T1).steps[0].params).toMatchObject({ count: DEFAULT_PARAMS[d].count });
    }
    const t = setStepDrill(fresh(), 0, 'switchtrack', T0);
    expect(setStepParam(t, 0, 'killMs', 2000, T1).steps[0].params).toMatchObject({ killMs: 2000 });
    expect(setStepParam(t, 0, 'killMs', 100, T1).steps[0].params).toMatchObject({ killMs: 100 });
    expect(setStepParam(t, 0, 'killMs', 501, T1).steps[0].params).toMatchObject({ killMs: 500 });
  });

  it("lists lanes and lane gap for switch tracking only, and hold time and the spreads for switch flicking only", () => {
    const keys = (d: 'switchtrack' | 'switchflick') => Object.keys(PARAM_BOUNDS[d]);
    expect(PARAM_LABEL.lanes).toBe('lanes');
    expect(PARAM_LABEL.laneGapDeg).toBe('lane gap');
    expect(PARAM_LABEL.holdMs).toBe('hold time');
    expect(keys('switchtrack')).toEqual(expect.arrayContaining(['lanes', 'laneGapDeg']));
    expect(keys('switchtrack')).not.toContain('holdMs');
    expect(keys('switchflick')).toEqual(expect.arrayContaining(['holdMs', 'spreadYawDeg', 'spreadPitchDeg']));
    for (const k of ['lanes', 'laneGapDeg', 'rangeYawDeg', 'minSpeedDegPerSec', 'maxSpeedDegPerSec']) expect(keys('switchflick')).not.toContain(k);
  });

  it('a switching spread or lane gap past what fits is kept, reduced; a count the line cannot hold is refused', () => {
    let p = setStepDrill(fresh(), 0, 'switchflick', T0);
    p = setStepParam(p, 0, 'distance', 8, T0);
    p = setStepParam(p, 0, 'radius', 0.8, T0);
    expect(p.steps[0].params).toMatchObject({ distance: 8, radius: 0.8 });
    // the smallest spread cannot hold six of the largest targets: refused
    const small = setStepParam(p, 0, 'spreadYawDeg', 4, T0);
    expect(resolveParams('switchflick', { ...(small.steps[0].params as typeof DEFAULT_PARAMS.switchflick), count: 6 }).count).toBeLessThan(6);
    expect(setStepParam(small, 0, 'count', 6, T1)).toBe(small);
    const wide = setStepParam(p, 0, 'spreadYawDeg', 35, T1);
    expect(wide).not.toBe(p);
    expect((wide.steps[0].params as typeof DEFAULT_PARAMS.switchflick).spreadYawDeg).toBe(VIEW_YAW_DEG - angularRadiusDeg(0.8, 8));
    const tall = setStepParam(p, 0, 'spreadPitchDeg', 25, T1);
    expect(tall).not.toBe(p);
    expect((tall.steps[0].params as typeof DEFAULT_PARAMS.switchflick).spreadPitchDeg).toBeLessThan(25);
    // four lanes at the nearest distance: a gap wider than the view and floor allow is kept, reduced
    let l = setStepDrill(fresh(), 0, 'switchtrack', T0);
    l = setStepParam(setStepParam(l, 0, 'distance', 8, T0), 0, 'lanes', 4, T0);
    const gap = setStepParam(l, 0, 'laneGapDeg', 15, T1);
    expect(gap).not.toBe(l);
    expect((gap.steps[0].params as typeof DEFAULT_PARAMS.switchtrack).laneGapDeg).toBeLessThan(15);
    expect(gap.steps[0].params).toMatchObject({ lanes: 4 });
    // a min speed over the max is refused until the max is raised
    const q = setStepDrill(fresh(), 0, 'switchtrack', T0);
    expect(setStepParam(q, 0, 'minSpeedDegPerSec', 30, T1)).toBe(q);
    expect(setStepParam(setStepParam(q, 0, 'maxSpeedDegPerSec', 35, T1), 0, 'minSpeedDegPerSec', 30, T1).steps[0].params).toMatchObject({ minSpeedDegPerSec: 30, maxSpeedDegPerSec: 35 });
  });

  it('no modifiers for either drill: none offered, none set, none kept from the drill before', () => {
    expect(DRILL_IDS.filter((d) => !takesModifiers(d))).toEqual(['tracking', 'clusters', 'switchtrack', 'switchflick']);
    const before = setStepModifier(fresh(), 0, { suddenDeath: true, lifetimeMs: 900 }, T0);
    for (const d of ['switchtrack', 'switchflick'] as const) {
      const p = setStepDrill(before, 0, d, T0);
      expect(p.steps[0].modifiers).toEqual(NO_MODIFIERS);
      expect(setStepModifier(p, 0, { suddenDeath: true }, T1)).toBe(p);
    }
    // the params are ones the simulation keeps as they are
    for (const d of ['switchtrack', 'switchflick'] as const) expect(resolveParams(d, DEFAULT_PARAMS[d])).toEqual(DEFAULT_PARAMS[d]);
  });
});

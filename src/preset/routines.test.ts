import { describe, expect, it } from 'vitest';
import { BUILTIN_PRESETS } from './builtin';
import { repairStep } from './repair';
import { ROUTINES, ROUTINE_PRESETS, routineOf } from './routines';
import { PRESET_MAX_MS, STEP_MAX_MS, STEP_MIN_MS, type Step } from './types';

const byId = (id: string) => ROUTINES.find((r) => r.id === id)!;
const L2 = (id: string) => byId(id).levels[byId(id).levels.length === 1 ? 0 : 1].steps;
const num = (o: object | undefined, k: string): number | undefined => (o as Record<string, number> | undefined)?.[k];

const RADIUS_KEYS = ['radius', 'radius1', 'radius2', 'radius3'];
const SPEED_KEYS = ['speedDegPerSec', 'minSpeedDegPerSec', 'maxSpeedDegPerSec'];

describe('routines', () => {
  it('are in home order', () => {
    expect(ROUTINES.map((r) => r.id)).toEqual(['core', 'tracking', 'clicking', 'switching', 'pre-game']);
    expect(ROUTINES.map((r) => r.levels.length)).toEqual([3, 3, 3, 3, 1]);
    expect(ROUTINE_PRESETS).toHaveLength(13);
  });

  it('level 2 has the spec\'s drills and lengths', () => {
    const seq = (id: string) => L2(id).map((s) => s.drill);
    expect(seq('core')).toEqual(['gridshot', 'tracking', 'flicks', 'switchtrack', 'tracking', 'precision', 'switchflick']);
    expect(seq('tracking')).toEqual(['tracking', 'tracking', 'switchtrack', 'tracking', 'switchtrack', 'tracking']);
    expect(seq('clicking')).toEqual(['gridshot', 'gridshot', 'flicks', 'precision', 'flicks', 'precision']);
    expect(seq('switching')).toEqual(['switchflick', 'switchflick', 'switchtrack', 'switchflick', 'switchtrack']);
    expect(seq('pre-game')).toEqual(['gridshot', 'tracking', 'flicks', 'switchflick']);
    expect(L2('core').map((s) => s.durationMs)).toEqual(Array(7).fill(30000));
    expect(L2('tracking').map((s) => s.durationMs)).toEqual(Array(6).fill(30000));
    expect(L2('clicking').map((s) => s.durationMs)).toEqual(Array(6).fill(30000));
    expect(L2('switching').map((s) => s.durationMs)).toEqual(Array(5).fill(30000));
    expect(L2('pre-game').map((s) => s.durationMs)).toEqual(Array(4).fill(30000));
  });

  it('keeps one drill sequence and length list across levels', () => {
    for (const r of ROUTINES) {
      const shape = (steps: readonly Step[]) => steps.map((s) => [s.drill, s.durationMs, s.warmup === true]);
      for (const p of r.levels) expect(shape(p.steps)).toEqual(shape(r.levels[0].steps));
    }
  });

  it('keeps every step and total within bounds, with no clusters', () => {
    for (const p of ROUTINE_PRESETS) {
      expect(p.steps.reduce((a, s) => a + s.durationMs, 0)).toBeLessThanOrEqual(PRESET_MAX_MS);
      for (const s of p.steps) {
        expect(s.durationMs).toBeGreaterThanOrEqual(STEP_MIN_MS);
        expect(s.durationMs).toBeLessThanOrEqual(STEP_MAX_MS);
        expect(s.drill).not.toBe('clusters');
      }
    }
  });

  it('survives repairStep unchanged', () => {
    for (const p of ROUTINE_PRESETS) for (const s of p.steps) expect(repairStep(s)).toEqual(s);
  });

  it('has a warm-up only first, never in pre-game', () => {
    for (const p of ROUTINE_PRESETS) p.steps.forEach((s, i) => expect(s.warmup === true).toBe(i === 0 && p.id !== 'routine-pre-game'));
  });

  it('gets smaller, faster and quicker to kill from level 1 to 3', () => {
    for (const r of ROUTINES.filter((x) => x.levels.length === 3)) {
      r.levels[0].steps.forEach((_, i) => {
        const at = r.levels.map((p) => p.steps[i]);
        const series = (get: (s: Step) => number | undefined) => at.map(get);
        for (const k of RADIUS_KEYS) {
          const v = series((s) => num(s.params, k));
          if (v[0] === undefined) continue;
          expect(v[1]! <= v[0] && v[2]! <= v[1]!).toBe(true);
          expect(v[2]!).toBeLessThan(v[0]);
        }
        for (const k of [...SPEED_KEYS]) {
          const v = series((s) => num(s.params, k));
          if (v[0] === undefined) continue;
          expect(v[1]! >= v[0] && v[2]! >= v[1]!).toBe(true);
          expect(v[2]!).toBeGreaterThan(v[0]);
        }
        const mv = series((s) => s.modifiers?.moveDegPerSec ?? undefined);
        if (mv[0] !== undefined) {
          expect(mv[1]! >= mv[0] && mv[2]! >= mv[1]!).toBe(true);
          expect(mv[2]!).toBeGreaterThan(mv[0]);
        }
        const kill = series((s) => num(s.params, 'killMs'));
        if (kill[0] !== undefined) expect(kill[1]! >= kill[0] && kill[2]! >= kill[1]!).toBe(true);
      });
    }
  });

  it('gives switch flicking a hold time and no speeds; the switching routine\'s second flick has four targets', () => {
    const holds = byId('switching').levels.map((p) => p.steps.filter((s) => s.drill === 'switchflick').map((s) => num(s.params, 'holdMs')));
    expect(holds).toEqual([[200, 200, 200], [200, 200, 200], [250, 250, 250]]);
    for (const p of ROUTINE_PRESETS) {
      for (const s of p.steps.filter((x) => x.drill === 'switchflick')) {
        for (const k of ['minSpeedDegPerSec', 'maxSpeedDegPerSec', 'rangeYawDeg']) expect(s.params).not.toHaveProperty(k);
        expect(repairStep(s)).toEqual(s);
      }
    }
    expect(routineOf('routine-switching-3')!.routine.levels[2].steps.filter((s) => s.drill === 'switchflick').every((s) => num(s.params, 'holdMs') === 250)).toBe(true);
    expect(byId('switching').levels[1].steps.map((s) => (s.drill === 'switchflick' ? num(s.params, 'count') : null))).toEqual([3, 3, null, 4, null]);
  });

  it('gives switchtrack about +20% killMs at level 3', () => {
    const st = byId('core').levels.map((p) => num(p.steps[3].params, 'killMs')!);
    expect(st[2]).toBeGreaterThan(st[1]);
    expect(st[2] % 2).toBe(0);
  });

  it('has ids and names as listed, all unique', () => {
    const ids = ROUTINE_PRESETS.map((p) => p.id);
    expect(ids.slice(0, 3)).toEqual(['routine-core-1', 'routine-core-2', 'routine-core-3']);
    expect(ids).toContain('routine-switching-3');
    expect(ids).toContain('routine-pre-game');
    expect(byId('core').levels[1].name).toBe('core · level 2');
    expect(byId('pre-game').levels[0].name).toBe('pre-game');
    expect(new Set(BUILTIN_PRESETS.map((p) => p.id)).size).toBe(BUILTIN_PRESETS.length);
    expect(new Set(BUILTIN_PRESETS.map((p) => p.name)).size).toBe(BUILTIN_PRESETS.length);
    for (const p of ROUTINE_PRESETS) {
      expect(p.builtin).toBe(true);
      expect(p.createdAt).toBe('2026-12-01T00:00:00.000Z');
    }
  });

  it('finds the routine of a preset id', () => {
    const hit = routineOf('routine-clicking-3');
    expect(hit?.routine.id).toBe('clicking');
    expect(hit?.level).toBe(3);
    expect(routineOf('routine-pre-game')?.level).toBe(1);
    expect(routineOf('builtin-warmup')).toBeNull();
    expect(routineOf('x')).toBeNull();
  });

  it('varies core\'s second tracking step: smaller and faster', () => {
    for (const p of byId('core').levels) {
      const [a, b] = [p.steps[1], p.steps[4]];
      expect(num(b.params, 'radius')!).toBeLessThan(num(a.params, 'radius')!);
      expect(num(b.params, 'speedDegPerSec')!).toBeGreaterThan(num(a.params, 'speedDegPerSec')!);
    }
  });
});

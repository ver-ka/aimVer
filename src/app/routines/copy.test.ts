import { describe, expect, it } from 'vitest';
import { ROUTINES, repairPreset, type Preset } from '../../preset';
import { copyName, routineCopy } from './copy';

const core = ROUTINES.find((r) => r.id === 'core')!;
const preGame = ROUTINES.find((r) => r.id === 'pre-game')!;

describe('copyName', () => {
  it('is the routine and level without the dot, and pre-game alone', () => {
    expect(copyName('routine-core-2')).toBe('core level 2');
    expect(copyName('routine-tracking-1')).toBe('tracking level 1');
    expect(copyName('routine-pre-game')).toBe('pre-game');
  });

  it('is null for anything but a routine level', () => {
    expect(copyName('builtin-warmup')).toBeNull();
    expect(copyName('abc')).toBeNull();
  });
});

describe('routineCopy', () => {
  it('is a player preset: new id and dates, the copy name, warm-ups kept, no builtin mark', () => {
    const level = core.levels[1];
    const copy = routineCopy(level, 'new-id', '2026-12-18T10:00:00.000Z');
    expect(copy.id).toBe('new-id');
    expect(copy.name).toBe('core level 2');
    expect(copy.createdAt).toBe('2026-12-18T10:00:00.000Z');
    expect(copy.updatedAt).toBe('2026-12-18T10:00:00.000Z');
    expect('builtin' in copy).toBe(false);
    expect(copy.steps).toEqual(level.steps);
    expect(copy.steps.some((s) => s.warmup === true)).toBe(true);
    expect(copy.steps[0].warmup).toBe(level.steps[0].warmup);
  });

  it('clones the steps: editing the copy leaves the routine as it was', () => {
    const level = core.levels[0];
    const before = structuredClone(level.steps);
    const copy = routineCopy(level, 'x', '2026-12-18T10:00:00.000Z');
    expect(copy.steps[0]).not.toBe(level.steps[0]);
    copy.steps[0].durationMs = 1;
    expect(level.steps).toEqual(before);
  });

  it('names pre-game pre-game', () => {
    expect(routineCopy(preGame.levels[0], 'x', '2026-12-18T10:00:00.000Z').name).toBe('pre-game');
  });

  it('a custom copy of an old 45 s level keeps its lengths', () => {
    const old: Preset = { ...core.levels[1], steps: core.levels[1].steps.map((s, i) => ({ ...s, durationMs: i === 0 ? 60000 : 45000 })) };
    const copy = routineCopy(old, 'mine', '2026-12-18T10:00:00.000Z');
    expect(copy.steps.map((s) => s.durationMs)).toEqual([60000, 45000, 45000, 45000, 45000, 45000, 45000]);
    const repaired = repairPreset(copy, 'mine', '2026-12-18T10:00:00.000Z');
    expect(repaired).toEqual(copy);
  });
});

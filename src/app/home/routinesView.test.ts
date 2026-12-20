import { describe, expect, it } from 'vitest';
import { ROUTINES } from '../../preset';
import { RULES_VERSION, SWITCH_RULES, isSwitchDrill } from '../../sim';
import type { PlaylistResult } from '../../store';
import { routinesLineView, routinesView } from './routinesView';

const NOW = Date.parse('2026-12-18T17:00:00.000Z');
let seq = 0;

/** A result of one routine level, every step at this accuracy (tracking at this share on target). */
function result(routineId: string, level: number, at: string, acc = 0.9): PlaylistResult {
  const routine = ROUTINES.find((r) => r.id === routineId)!;
  const preset = routine.levels[level - 1];
  seq++;
  const id = `p${String(seq).padStart(4, '0')}`;
  return {
    id,
    at,
    rules: RULES_VERSION,
    ...(preset.steps.some((s) => isSwitchDrill(s.drill)) && { switchRules: SWITCH_RULES }),
    presetId: preset.id,
    presetHash: `h-${preset.id}`,
    presetName: preset.name,
    preset,
    seed: 1,
    steps: preset.steps.map((s, i) => ({
      runId: `${id}-s${i}`,
      drill: s.drill,
      plannedMs: s.durationMs,
      endedAtMs: s.durationMs,
      score: s.drill === 'tracking' ? acc * 100 : 100,
      hits: 1,
      shots: 1,
      accuracy: s.drill === 'tracking' ? 0 : acc,
    })),
    mouseId: 'm',
    mouseName: 'mouse',
    dpi: 800,
    cm360: 34,
    gameId: null,
    raw: true,
  } as PlaylistResult;
}

describe('routinesView', () => {
  it('lists the five routines in order with their level counts and minutes', () => {
    const v = routinesView([], [], {}, NOW);
    expect(v.map((c) => c.id)).toEqual(['core', 'tracking', 'clicking', 'switching', 'pre-game']);
    expect(v.map((c) => c.name)).toEqual(['core', 'tracking', 'clicking', 'switching', 'pre-game']);
    expect(v.map((c) => c.levels)).toEqual(ROUTINES.map((r) => r.levels.length));
    expect(v.find((c) => c.id === 'pre-game')!.levels).toBe(1);
    expect(v.map((c) => c.minutes)).toEqual([3.5, 3, 3, 2.5, 2]);
    for (const c of v) {
      const ms = ROUTINES.find((r) => r.id === c.id)!.levels[0].steps.reduce((s, x) => s + x.durationMs, 0);
      expect(c.minutes).toBe(Math.round((ms / 60000) * 2) / 2);
    }
  });

  it('with no history every card is level 1, has no last, and core is suggested', () => {
    const v = routinesView([], [], {}, NOW);
    expect(v.every((c) => c.level === 1 && c.last === null && c.hint === null)).toBe(true);
    expect(v.filter((c) => c.mark === 'suggested').map((c) => c.id)).toEqual(['core']);
    expect(v[0].reason).toBe('not done today');
    expect(v.slice(1).every((c) => c.reason === null)).toBe(true);
  });

  it('links to the preset of the shown level', () => {
    const picks = { core: { level: 2, at: '2026-12-17T10:00:00.000Z' } };
    const core = routinesView([], [], picks, NOW)[0];
    expect(core.level).toBe(2);
    expect(core.href).toBe(`/play/custom/${ROUTINES[0].levels[1].id}`);
    expect(routinesView([], [], {}, NOW)[0].href).toBe(`/play/custom/${ROUTINES[0].levels[0].id}`);
  });

  it('marks played routines done today, and suggests the next focus', () => {
    const v = routinesView([result('core', 1, '2026-12-18T15:00:00.000Z')], [], {}, NOW);
    expect(v[0].mark).toBe('done today');
    expect(v[0].reason).toBeNull();
    expect(v.filter((c) => c.mark === 'suggested')).toHaveLength(1);
    expect(v.filter((c) => c.mark === 'suggested')[0].reason).toBe('least played this week');
  });

  it('shows the newest result at the shown level as last', () => {
    const v = routinesView([result('core', 1, '2026-12-18T15:00:00.000Z')], [], {}, NOW);
    expect(v[0].last).not.toBeNull();
    expect(v[0].last!.total).toMatch(/^\d+\.\d$/);
    expect(v[0].last!.ago).toBe('2h');
    const other = routinesView([result('core', 1, '2026-12-18T15:00:00.000Z')], [], { core: { level: 2, at: '2026-12-18T16:00:00.000Z' } }, NOW)[0];
    expect(other.level).toBe(2);
    expect(other.last).toBeNull();
  });

  it('a result of older rules sets the level, done today and the last time, with no total', () => {
    const old = { ...result('core', 2, '2026-12-18T15:00:00.000Z'), rules: RULES_VERSION - 1 };
    const core = routinesView([old], [], {}, NOW)[0];
    expect(core.level).toBe(2);
    expect(core.mark).toBe('done today');
    expect(core.last).toEqual({ total: null, ago: '2h' });
    expect(core.hint).toBeNull();
  });

  it('odd stored results (an unparsable at, steps not a list, an unknown drill) never throw', () => {
    const badAt = result('core', 1, 'nope');
    const noSteps = result('core', 1, '2026-12-18T14:00:00.000Z');
    (noSteps as { steps: unknown }).steps = undefined;
    const oddDrill = result('core', 1, '2026-12-18T13:00:00.000Z');
    oddDrill.steps = oddDrill.steps.map((s) => ({ ...s, drill: 'nosuchdrill' as never }));
    const three = [result('core', 1, '2026-12-18T12:00:00.000Z'), oddDrill, noSteps, badAt];
    expect(() => routinesView(three, [], {}, NOW)).not.toThrow();
    expect(routinesView(three, [], {}, NOW)[0].mark).toBe('done today');
  });

  it('hints up after three strong runs at the level', () => {
    const three = [1, 2, 3].map((n) => result('core', 1, `2026-12-1${n}T10:00:00.000Z`, 0.95));
    expect(routinesView(three, [], {}, NOW)[0].hint).toEqual({ kind: 'up', to: 2 });
    expect(routinesView(three.slice(0, 2), [], {}, NOW)[0].hint).toBeNull();
  });

  it('clamps a stored pick to the routine level count', () => {
    const v = routinesView([], [], { 'pre-game': { level: 3, at: '2026-12-17T10:00:00.000Z' } }, NOW);
    const pre = v.find((c) => c.id === 'pre-game')!;
    expect(pre.level).toBe(1);
    expect(pre.href).toBe(`/play/custom/${ROUTINES[4].levels[0].id}`);
  });
});

describe('routinesLineView', () => {
  it('the line names the suggested routine and its level', () => {
    expect(routinesLineView([], [], {}, NOW)).toMatchObject({ kind: 'suggested', name: 'core', level: 1, href: '/play/custom/routine-core-1' });
  });

  it('the line says done today when nothing is suggested', () => {
    const played = [result('core', 1, '2026-12-18T15:00:00.000Z'), result('tracking', 1, '2026-12-18T15:30:00.000Z')];
    expect(routinesLineView(played, [], {}, NOW)).toEqual({ kind: 'done' });
  });

  it('the line follows the level pick', () => {
    const picks = { core: { level: 2, at: '2026-12-17T10:00:00.000Z' } };
    expect(routinesLineView([], [], picks, NOW)).toMatchObject({ kind: 'suggested', name: 'core', level: 2 });
  });
});

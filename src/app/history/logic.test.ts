import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS, NO_MODIFIERS, RULES_VERSION, SWITCH_RULES, type DrillId } from '../../sim';
import type { PlaylistResult, RunSummary } from '../../store';
import { ROUTINES, presetHash, type Step } from '../../preset';
import { TWIST_IDS, type TwistId } from '../../daily/twists';
import { labelCaseOk } from '../copy';
import {
  averageOfLast,
  bestsAtTime,
  bestsTable,
  buildModel,
  clustersTotalOf,
  compactScore,
  dateLabel,
  defaultSelection,
  graphPoints,
  keyOf,
  lengthOptionLabel,
  lengthOptions,
  niceRange,
  presetNameOf,
  rollingAverage,
  historyTabLabel,
  rowText,
  runTag,
  runTicks,
  runningBest,
  timeLabel,
  totalOf,
} from './logic';

let seq = 0;
function run(over: Partial<RunSummary> & { at: string }): RunSummary {
  seq++;
  return {
    id: `r${String(seq).padStart(4, '0')}`,
    drill: 'gridshot',
    durationMs: 30000,
    seed: 1,
    score: 1000,
    hits: 90,
    shots: 100,
    accuracy: 0.9,
    mouseId: 'm',
    mouseName: 'mouse',
    dpi: 800,
    cm360: 34,
    gameId: null,
    raw: true,
    rules: RULES_VERSION,
    ...over,
  };
}

function playlist(over: Partial<PlaylistResult> & { at: string; id: string }): PlaylistResult {
  return {
    rules: RULES_VERSION,
    presetId: 'p',
    presetHash: 'h1',
    presetName: 'warmup',
    preset: { id: 'p', name: 'warmup', steps: [], createdAt: '', updatedAt: '' },
    seed: 1,
    steps: [
      { runId: `${over.id}-a`, drill: 'gridshot', plannedMs: 30000, endedAtMs: 30000, score: 3000, hits: 180, shots: 200, accuracy: 0.9 },
      { runId: `${over.id}-b`, drill: 'tracking', plannedMs: 30000, endedAtMs: 12000, score: 60, hits: 0, shots: 0, accuracy: 0 },
    ],
    mouseId: 'm',
    mouseName: 'mouse',
    dpi: 800,
    cm360: 34,
    gameId: null,
    raw: true,
    ...over,
  };
}

/** Newest first, as the store gives them. */
const newest = <T extends { at: string }>(xs: T[]): T[] => [...xs].sort((a, b) => (a.at < b.at ? 1 : -1));
const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 12, minute)).toISOString();

describe('series helpers', () => {
  it('rolling average over the last 10, fewer at the start', () => {
    expect(rollingAverage([2, 4, 6])).toEqual([2, 3, 4]);
    const xs = Array.from({ length: 12 }, (_, i) => i + 1);
    const avg = rollingAverage(xs);
    expect(avg[9]).toBe(5.5);
    expect(avg[10]).toBe(6.5);
    expect(avg[11]).toBe(7.5);
    expect(rollingAverage([])).toEqual([]);
  });

  it('running best', () => {
    expect(runningBest([3, 1, 4, 1, 5])).toEqual([3, 3, 4, 4, 5]);
  });

  it('best at the time of play: the first always, later ones only by beating it', () => {
    expect(bestsAtTime([10, 8, 10, 12, 11])).toEqual({ previous: [null, 10, 10, 10, 12], pb: [true, false, false, true, false] });
  });

  it('average of the last 10', () => {
    expect(averageOfLast([])).toBeNull();
    expect(averageOfLast([1, 2, 3])).toBe(2);
    expect(averageOfLast(Array.from({ length: 20 }, (_, i) => i))).toBe(14.5);
  });

  it('graph points: numbered from 1, newest 200 only, average and best from the whole series', () => {
    const xs = Array.from({ length: 250 }, (_, i) => i);
    const pts = graphPoints(xs);
    expect(pts).toHaveLength(200);
    expect(pts[0]).toEqual({ n: 51, value: 50, avg: 45.5, best: 50 });
    expect(pts[199].n).toBe(250);
    expect(graphPoints([7])).toEqual([{ n: 1, value: 7, avg: 7, best: 7 }]);
  });
});

describe('buildModel', () => {
  const runs = [
    run({ at: at(1), score: 100 }),
    run({ at: at(2), score: 120 }),
    run({ at: at(3), score: 110 }),
    run({ at: at(4), score: 999, rules: RULES_VERSION - 1 }),
    run({ at: at(5), score: 5000, playlistId: 'pl1' }),
    run({ at: at(6), drill: 'flicks', durationMs: 45000, score: 4.2 }),
  ];
  const pls = [playlist({ id: 'pl1', at: at(5) }), playlist({ id: 'pl0', at: at(0), rules: RULES_VERSION - 1 })];
  const m = buildModel(newest(runs), newest(pls));

  it('counts every run and sums played time, playlist steps by when they ended', () => {
    expect(m.runCount).toBe(6);
    // 4 x 30 s single runs + 45 s + the playlist step's run (30 s planned, but the step's own end counts)
    expect(m.playedMs).toBe(4 * 30000 + 45000 + 30000);
    const withSteps = buildModel(newest([...runs, run({ id: 'pl1-b', at: at(5), drill: 'tracking', playlistId: 'pl1' })]), newest(pls));
    expect(withSteps.playedMs - m.playedMs).toBe(12000);
  });

  it('series per drill and length: current rules, single drill only, oldest first', () => {
    expect(m.byKey.get(keyOf('gridshot', 30000))?.values).toEqual([100, 120, 110]);
    expect(m.byKey.get(keyOf('flicks', 45000))?.values).toEqual([4.2]);
    expect(m.byKey.size).toBe(2);
  });

  it('marks bests at the time of play and the best before each', () => {
    const ids = m.byKey.get(keyOf('gridshot', 30000))!.ids;
    expect(ids.map((id) => m.played.get(id))).toEqual([
      { previous: null, pb: true },
      { previous: 100, pb: true },
      { previous: 120, pb: false },
    ]);
    // older rules: no entry, so never a best
    expect(m.played.get(runs[3].id)).toBeUndefined();
  });

  it('recent: single runs and playlists interleaved, newest first; playlist steps left out', () => {
    expect(m.recent.map((e) => (e.kind === 'run' ? e.run.id : e.result.id))).toEqual([runs[5].id, 'pl1', runs[3].id, runs[2].id, runs[1].id, runs[0].id, 'pl0']);
  });

  it('playlist groups: current rules by preset hash, numbered names when two share one', () => {
    expect(m.groups.map((g) => [g.hash, g.name, g.series.ids])).toEqual([['h1', 'warmup', ['pl1']]]);
    const two = buildModel([], newest([playlist({ id: 'a', at: at(1) }), playlist({ id: 'b', at: at(2), presetHash: 'h2' })]));
    expect(two.groups.map((g) => [g.hash, g.name])).toEqual([
      ['h2', 'warmup'],
      ['h1', 'warmup 2'],
    ]);
  });

  it('total of a playlist rated now; a corrupt one is null and left out of the groups', () => {
    expect(totalOf(pls[0])).toBeCloseTo(((100 / (1 + 250 / 100)) * 30000 + 60 * 30000) / 60000, 6);
    const bad = { ...playlist({ id: 'x', at: at(1) }), steps: null } as unknown as PlaylistResult;
    expect(totalOf(bad)).toBeNull();
    expect(buildModel([], [bad]).groups).toEqual([]);
  });

  it('total of a playlist with clusters: the step rated on the kill count of the preset as played', () => {
    const step = (total: number) => ({ drill: 'clusters' as const, durationMs: 120000, params: { ...DEFAULT_PARAMS.clusters, total }, modifiers: NO_MODIFIERS });
    const p = (total: number) =>
      playlist({
        id: `c${total}`,
        at: at(1),
        preset: { id: 'p', name: 'c', steps: [step(total)], createdAt: '', updatedAt: '' },
        steps: [{ runId: `c${total}-a`, drill: 'clusters', plannedMs: 120000, endedAtMs: 30000, score: 240, hits: 30, shots: 30, accuracy: 1 }],
      });
    // 240 of 300 at 30 kills, 240 of 1500 at the default 150.
    expect(totalOf(p(30))).toBeCloseTo(80, 12);
    expect(totalOf(p(150))).toBeCloseTo(16, 12);
  });

  it('lengths: 15, 30, 60 and any other played, per drill or over all', () => {
    expect(lengthOptions(m, 'gridshot')).toEqual([15000, 30000, 60000]);
    expect(lengthOptions(m, 'flicks')).toEqual([15000, 30000, 45000, 60000]);
    expect(lengthOptions(m, null)).toEqual([15000, 30000, 45000, 60000]);
  });

  it('default selection: the newest current-rules single run, else gridshot at the settings length', () => {
    expect(defaultSelection(m, 15000)).toEqual({ tab: 'flicks', ms: 45000 });
    expect(defaultSelection(buildModel([], []), 15000)).toEqual({ tab: 'gridshot', ms: 15000 });
    const onlyOld = buildModel([run({ at: at(1), rules: 1, drill: 'tracking' })], []);
    expect(defaultSelection(onlyOld, 60000)).toEqual({ tab: 'gridshot', ms: 60000 });
  });

  it('bests table: a row per drill, a cell per length, null without a run', () => {
    const t = bestsTable(m);
    expect(t.lengths).toEqual([15000, 30000, 45000, 60000]);
    const row = (d: DrillId) => t.rows.find((r) => r.drill === d)!.cells;
    expect(row('gridshot')).toEqual([null, 120, null, null]);
    expect(row('flicks')).toEqual([null, null, 4.2, null]);
    expect(row('tracking')).toEqual([null, null, null, null]);
  });
});

describe('clusters', () => {
  const runs = [
    run({ at: at(1), drill: 'clusters', durationMs: 120000, score: 840, hits: 150, shots: 160, endedAtMs: 61000, total: 150 }),
    run({ at: at(2), drill: 'clusters', durationMs: 120000, score: 900, hits: 150, shots: 166, endedAtMs: 52000, total: 150 }),
    run({ at: at(3), drill: 'clusters', durationMs: 120000, score: 85 }), // not cleared: ran to the cap
    run({ at: at(4), score: 700 }),
  ];
  const m = buildModel(newest(runs), []);

  it('counts the time each run took: to its last kill, or the cap', () => {
    expect(m.playedMs).toBe(61000 + 52000 + 120000 + 30000);
  });

  it('offers its one length, labelled by its count, and keeps it out of the timed columns', () => {
    expect(lengthOptions(m, 'clusters')).toEqual([120000]);
    expect(lengthOptions(buildModel([], []), 'clusters')).toEqual([120000]);
    expect(lengthOptions(m, null)).toEqual([15000, 30000, 60000]);
    expect(lengthOptions(m, 'gridshot')).toEqual([15000, 30000, 60000]);
    expect(lengthOptionLabel('clusters', 120000)).toBe('150 kills');
    expect(lengthOptionLabel('gridshot', 30000)).toBe('30');
    expect(lengthOptionLabel('gridshot', 1500)).toBe('1.5');
    // An e2e run with its cap overridden is shown by its seconds.
    expect(lengthOptionLabel('clusters', 4000)).toBe('4');
  });

  it('bests table: the timed drills by length, clusters on its own row at its cap', () => {
    const t = bestsTable(m);
    expect(t.rows.map((r) => r.drill)).toEqual(['gridshot', 'flicks', 'precision', 'tracking', 'switchtrack', 'switchflick']);
    expect(t.clusters).toEqual({ ms: 120000, best: 900 });
    expect(bestsTable(buildModel([], [])).clusters).toEqual({ ms: 120000, best: null });
  });

  it('row text: its count for the length, points bare', () => {
    const now = new Date(2026, 11, 3, 18, 0);
    const r = rowText({ kind: 'run', run: runs[1] }, new Map([[runs[1].id, { previous: 840, pb: true }]]), now);
    expect([r.name, r.length, r.figure, r.unit, r.acc, r.pb]).toEqual(['clusters', '150 kills', '900', '', '90.0%', true]);
    expect(compactScore('clusters', 1152.4)).toBe('1152');
  });

  it('row text: a run keeps its own count, whatever the default is now', () => {
    const now = new Date(2026, 11, 3, 18, 0);
    const length = (over: Partial<RunSummary>) => rowText({ kind: 'run', run: run({ at: at(5), drill: 'clusters', durationMs: 120000, ...over }) }, new Map(), now).length;
    expect(length({ total: 60, hits: 60, endedAtMs: 20000 })).toBe('60 kills');
    expect(length({ total: 300, hits: 12 })).toBe('300 kills');
    // Saved before the count was stored: a cleared run ended on its count; one at the cap was played at 150.
    expect(clustersTotalOf(run({ at: at(5), drill: 'clusters', hits: 150, endedAtMs: 40000 }))).toBe(150);
    expect(clustersTotalOf(run({ at: at(5), drill: 'clusters', hits: 37, endedAtMs: 40000 }))).toBe(37);
    expect(clustersTotalOf(run({ at: at(5), drill: 'clusters', hits: 90 }))).toBe(150);
  });

  it('default selection: a newest clusters run opens clusters at its cap', () => {
    expect(defaultSelection(buildModel(newest(runs.slice(0, 3)), []), 30000)).toEqual({ tab: 'clusters', ms: 120000 });
  });

  it("a run under clusters' first rules counts as older rules: dim, no best, no series, not the latest", () => {
    const first = run({ at: at(6), drill: 'clusters', durationMs: 120000, score: 2000, hits: 150, shots: 151, endedAtMs: 40000, total: 150, firstClusters: true });
    const mm = buildModel(newest([...runs, first]), []);
    expect(mm.byKey.get(keyOf('clusters', 120000))?.values).toEqual([840, 900, 85]);
    expect(bestsTable(mm).clusters.best).toBe(900);
    expect(mm.played.has(first.id)).toBe(false);
    expect(mm.latest?.id).toBe(runs[3].id);
    expect(mm.runCount).toBe(5);
    const r = rowText({ kind: 'run', run: first }, mm.played, new Date(2026, 11, 3, 18, 0));
    expect([r.old, r.pb]).toEqual([true, false]);
  });

  it("a playlist with a clusters step made for the first rules counts as older rules", () => {
    const step = (params: Record<string, number>) => ({ drill: 'clusters' as const, durationMs: 120000, params, modifiers: NO_MODIFIERS }) as never;
    const firstPreset = { id: 'p', name: 'c', steps: [step({ total: 150, perWave: 25, clusterDeg: 12 })], createdAt: '', updatedAt: '' };
    const nowPreset = { ...firstPreset, steps: [step({ ...DEFAULT_PARAMS.clusters })] };
    const first = playlist({ id: 'pf', at: at(1), presetHash: 'hf', preset: firstPreset });
    const now = playlist({ id: 'pn', at: at(2), presetHash: 'hn', preset: nowPreset });
    const mm = buildModel([], newest([first, now]));
    expect(mm.groups.map((g) => g.hash)).toEqual(['hn']);
    expect(rowText({ kind: 'playlist', result: first, total: 50 }, mm.played, new Date(2026, 11, 3, 18, 0)).old).toBe(true);
    expect(rowText({ kind: 'playlist', result: now, total: 50 }, mm.played, new Date(2026, 11, 3, 18, 0)).old).toBe(false);
  });
});

describe('switch flicking scores of before the new rules', () => {
  const now = new Date(2026, 11, 3, 18, 0);
  it('an old run keeps its points, a new one reads in kills', () => {
    const old = rowText({ kind: 'run', run: run({ at: at(1), drill: 'switchflick', score: 7500, hits: 50, shots: 55, accuracy: 0.9 }) }, new Map(), now);
    expect([old.figure, old.unit, old.old]).toEqual(['7500', '', true]);
    const cur = rowText({ kind: 'run', run: run({ at: at(2), drill: 'switchflick', score: 12, hits: 12, shots: 12, accuracy: 0.3, switchRules: SWITCH_RULES }) }, new Map(), now);
    expect([cur.figure, cur.unit, cur.old]).toEqual(['12', ' kills', false]);
  });
  it('an old playlist with a switching step has no total; a new one has', () => {
    const steps: PlaylistResult['steps'] = [{ runId: 'a', drill: 'switchflick', plannedMs: 30000, endedAtMs: 30000, score: 7500, hits: 1, shots: 1, accuracy: 0.9 }];
    const old = playlist({ id: 'po', at: at(1), steps });
    expect(totalOf(old)).toBeNull();
    expect(totalOf({ ...old, switchRules: SWITCH_RULES })).not.toBeNull();
    expect(totalOf(playlist({ id: 'pn', at: at(2) }))).not.toBeNull();
    expect(buildModel([], [old]).recent.map((e) => (e.kind === 'playlist' ? e.total : 0))).toEqual([null]);
  });
});

describe('a playlist row accuracy', () => {
  it('counts the clicking steps only: no switching step, whose hits are its kills', () => {
    const step = (drill: PlaylistResult['steps'][number]['drill'], hits: number, shots: number) => ({ runId: `${drill}-${hits}`, drill, plannedMs: 30000, endedAtMs: 30000, score: 1, hits, shots, accuracy: 1 });
    const r = playlist({ id: 'acc', at: at(1), switchRules: SWITCH_RULES, steps: [step('gridshot', 80, 100), step('switchflick', 20, 20), step('switchtrack', 20, 20)] });
    expect(rowText({ kind: 'playlist', result: r, total: 50 }, new Map(), new Date(2026, 11, 3, 18, 0)).acc).toBe('80.0%');
  });
});

describe('a switching routine result of before the switching rules', () => {
  it('is no routine group and its row is older rules', () => {
    const level = ROUTINES.find((r) => r.id === 'switching')!.levels[1];
    const hash = presetHash(level);
    const steps = (id: string): PlaylistResult['steps'] =>
      level.steps.map((s, i) => ({ runId: `${id}-${i}`, drill: s.drill, plannedMs: s.durationMs, endedAtMs: s.durationMs, score: 50, hits: 10, shots: 12, accuracy: 0.8 }));
    const old = playlist({ id: 'sw-old', at: at(1), presetId: level.id, presetName: level.name, presetHash: hash, preset: level, steps: steps('sw-old') });
    const now = playlist({ id: 'sw-now', at: at(2), presetId: level.id, presetName: level.name, presetHash: hash, preset: level, switchRules: SWITCH_RULES, steps: steps('sw-now') });
    expect(buildModel([], newest([old])).routineGroups).toEqual([]);
    const mm = buildModel([], newest([old, now]));
    expect(mm.routineGroups.map((g) => g.hash)).toEqual([hash]);
    expect(mm.routineGroups[0].series.ids).toEqual(['sw-now']);
    expect(rowText({ kind: 'playlist', result: old, total: 50 }, mm.played, new Date(2026, 11, 3, 18, 0)).old).toBe(true);
    expect(rowText({ kind: 'playlist', result: now, total: 50 }, mm.played, new Date(2026, 11, 3, 18, 0)).old).toBe(false);
  });
});

describe('formatting', () => {
  it('time played', () => {
    expect(timeLabel(0)).toBe('0:00:00');
    expect(timeLabel(65000)).toBe('0:01:05');
    expect(timeLabel(6440000)).toBe('1:47:20');
    expect(timeLabel(NaN)).toBe('0:00:00');
  });

  it('dates: local, compact; the year only when it is not this one', () => {
    const now = new Date(2026, 11, 3, 18, 0);
    expect(dateLabel(new Date(2026, 11, 3, 14, 2).toISOString(), now)).toBe('12-03 14:02');
    expect(dateLabel(new Date(2025, 0, 9, 8, 5).toISOString(), now)).toBe('2025-01-09 08:05');
    expect(dateLabel('nonsense', now)).toBe('-');
  });

  it('compact bests: figures, tracking with %', () => {
    expect(compactScore('gridshot', 4120.4)).toBe('4120');
    expect(compactScore('flicks', 4.314)).toBe('4.31');
    expect(compactScore('tracking', 71.24)).toBe('71.2%');
  });

  it('row text: run and playlist', () => {
    const now = new Date(2026, 11, 3, 18, 0);
    const r = run({ at: new Date(2026, 11, 3, 14, 2).toISOString(), drill: 'flicks', score: 4.183, accuracy: 0.88, cm360: 34 });
    const played = new Map([[r.id, { previous: null, pb: true }]]);
    expect(rowText({ kind: 'run', run: r }, played, now)).toEqual({
      date: '12-03 14:02',
      name: 'flicks',
      player: false,
      length: '30 s',
      figure: '4.18',
      unit: ' bits/s',
      acc: '88.0%',
      cm360: '34.0',
      pb: true,
      old: false,
      tag: null,
    });
    const tr = rowText({ kind: 'run', run: run({ at: at(1), drill: 'tracking', score: 71.2, rules: 3 }) }, played, now);
    expect([tr.figure, tr.unit, tr.acc, tr.pb, tr.old]).toEqual(['71.2', '%', '-', false, true]);
    const p = playlist({ id: 'p9', at: new Date(2026, 11, 3, 9, 30).toISOString() });
    const pt = rowText({ kind: 'playlist', result: p, total: 59.04 }, new Map([['p9', { previous: 50, pb: true }]]), now);
    expect(pt).toEqual({ date: '12-03 09:30', name: 'warmup', player: true, length: '1:00', figure: '59.0', unit: '', acc: '90.0%', cm360: '34.0', pb: true, old: false, tag: null });
  });
});

describe('the switching drills', () => {
  const now = new Date(2026, 11, 3, 18, 0);
  const played = new Map<string, { previous: number | null; pb: boolean }>();

  it('row text: switch tracking with its kills and its held accuracy; switch flicking likewise', () => {
    const t = rowText({ kind: 'run', run: run({ at: at(1), drill: 'switchtrack', score: 41, hits: 41, shots: 41, accuracy: 0.734 }) }, played, now);
    expect([t.name, t.length, t.figure, t.unit, t.acc]).toEqual(['switch tracking', '30 s', '41', ' kills', '73.4%']);
    expect(labelCaseOk(t.name)).toBe(true);
    const f = rowText({ kind: 'run', run: run({ at: at(2), drill: 'switchflick', durationMs: 15000, score: 12, hits: 12, shots: 12, accuracy: 0.31, switchRules: SWITCH_RULES }) }, played, now);
    expect([f.name, f.length, f.figure, f.unit, f.acc]).toEqual(['switch flicking', '15 s', '12', ' kills', '31.0%']);
  });

  it('a playlist\'s accuracy leaves out the switching drills (their hits are their kills) as it does tracking', () => {
    const p = playlist({ id: 'p7', at: at(3) });
    p.steps = [...p.steps, { runId: 'p7-c', drill: 'switchtrack', plannedMs: 30000, endedAtMs: 30000, score: 40, hits: 40, shots: 40, accuracy: 0.6 }];
    p.steps = [...p.steps, { runId: 'p7-d', drill: 'switchflick', plannedMs: 30000, endedAtMs: 30000, score: 20, hits: 20, shots: 20, accuracy: 0.3 }];
    expect(rowText({ kind: 'playlist', result: p, total: 50 }, played, now).acc).toBe('90.0%');
  });

  it('compact bests: figures, the unit is the table\'s', () => {
    expect(compactScore('switchtrack', 41)).toBe('41');
    expect(compactScore('switchflick', 41.4)).toBe('41');
  });

  it('their own series and lengths, as the timed drills', () => {
    const m = buildModel(newest([run({ at: at(1), drill: 'switchtrack', score: 30, switchRules: SWITCH_RULES }), run({ at: at(2), drill: 'switchtrack', score: 35, switchRules: SWITCH_RULES }), run({ at: at(3), drill: 'switchflick', durationMs: 60000, score: 9000, switchRules: SWITCH_RULES })]), []);
    expect(m.byKey.get(keyOf('switchtrack', 30000))?.values).toEqual([30, 35]);
    expect(m.byKey.get(keyOf('switchflick', 60000))?.values).toEqual([9000]);
    expect(lengthOptions(m, 'switchtrack')).toEqual([15000, 30000, 60000]);
    const t = bestsTable(m);
    expect(t.rows.find((r) => r.drill === 'switchtrack')?.cells).toEqual([null, 35, null]);
    expect(t.rows.find((r) => r.drill === 'switchflick')?.cells).toEqual([null, null, 9000]);
  });
});

describe('funbox and daily runs', () => {
  const runs = [
    run({ at: at(1), score: 100 }),
    run({ at: at(2), score: 900, twist: 'tiny' }),
    run({ at: at(3), score: 800, twist: 'tiny', daily: 12 }),
    run({ at: at(4), score: 700, daily: 12 }),
  ];
  const m = buildModel(newest(runs), []);

  it('daily and funbox runs are not in byKey series, nor bests', () => {
    expect(m.byKey.get(keyOf('gridshot', 30000))?.values).toEqual([100]);
    expect(m.byKey.size).toBe(1);
    for (const r of runs.slice(1)) expect(m.played.get(r.id)).toBeUndefined();
    expect(m.latest?.id).toBe(runs[0].id);
  });

  it('funbox runs keep a series of their own, by their twisted key, with their best at the time; daily runs none', () => {
    const more = [...runs, run({ at: at(5), score: 950, twist: 'tiny' }), run({ at: at(6), score: 920, twist: 'tiny' }), run({ at: at(7), score: 40, twist: 'mirrored' })];
    const mm = buildModel(newest(more), []);
    expect(mm.funbox.get('gridshot:30000:tiny')?.values).toEqual([900, 950, 920]);
    expect(mm.funbox.get('gridshot:30000:mirrored')?.values).toEqual([40]);
    expect(mm.funbox.size).toBe(2);
    expect(mm.funboxPlayed.get(more[1].id)).toEqual({ previous: null, pb: true });
    expect(mm.funboxPlayed.get(more[4].id)).toEqual({ previous: 900, pb: true });
    expect(mm.funboxPlayed.get(more[5].id)).toEqual({ previous: 950, pb: false });
    expect(mm.funboxPlayed.get(more[2].id)).toBeUndefined(); // a daily
    // the row's best dot stays the plain runs'
    expect(mm.played.get(more[4].id)).toBeUndefined();
  });

  it('they stay in recent, tagged', () => {
    expect(m.recent.map((e) => (e.kind === 'run' ? e.run.id : ''))).toEqual([runs[3].id, runs[2].id, runs[1].id, runs[0].id]);
    const now = new Date(2026, 11, 3, 18, 0);
    expect(rowText({ kind: 'run', run: runs[2] }, m.played, now)).toMatchObject({ tag: 'daily #12 · tiny targets', pb: false });
    expect(rowText({ kind: 'run', run: runs[1] }, m.played, now).tag).toBe('tiny targets');
    expect(rowText({ kind: 'run', run: runs[0] }, m.played, now).tag).toBeNull();
  });
});

describe('runTag', () => {
  const r = (over: Partial<RunSummary>) => run({ at: at(1), ...over });
  it('daily #n · twist, the twist alone, or null', () => {
    expect(runTag(r({ twist: 'tiny', daily: 12 }))).toBe('daily #12 · tiny targets');
    expect(runTag(r({ twist: 'tiny' }))).toBe('tiny targets');
    expect(runTag(r({ daily: 3 }))).toBe('daily #3');
    expect(runTag(r({}))).toBeNull();
    expect(runTag(r({ playlistId: 'p' }))).toBeNull();
  });
  it('runTag of a room run is `room`', () => {
    const room = { id: '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e', round: 1 };
    expect(runTag(r({ room }))).toBe('room');
    expect(runTag(r({ room, twist: 'tiny' }))).toBe('room');
  });
  it('a stored twist id this build does not know: no tag, not `undefined`', () => {
    expect(runTag(r({ twist: 'gone' as TwistId }))).toBeNull();
    expect(runTag(r({ twist: '' as TwistId }))).toBeNull();
    expect(runTag(r({ twist: 'gone' as TwistId, daily: 4 }))).toBe('daily #4');
  });
  it('every tag passes labelCaseOk', () => {
    for (const twist of TWIST_IDS) {
      for (const tag of [runTag(r({ twist })), runTag(r({ twist, daily: 12 }))]) expect(labelCaseOk(tag!), tag!).toBe(true);
    }
  });
});

describe('axes', () => {
  it('nice y range around the data', () => {
    expect(niceRange(3120, 4480)).toEqual({ min: 3000, max: 4500, ticks: [3000, 3500, 4000, 4500], digits: 0 });
    expect(niceRange(3.9, 4.6)).toMatchObject({ min: 3.8, max: 4.6, digits: 1 });
    // a single value is widened around itself
    const one = niceRange(50, 50);
    expect(one.min).toBeLessThan(50);
    expect(one.max).toBeGreaterThan(50);
    // never below zero for non-negative data
    expect(niceRange(0.5, 90).min).toBe(0);
    expect(niceRange(NaN, NaN)).toEqual({ min: 0, max: 1, ticks: [0, 1], digits: 0 });
  });

  it('run ticks: at most six, the first run kept unless crowded', () => {
    expect(runTicks(1, 1)).toEqual([1]);
    expect(runTicks(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(runTicks(1, 80)).toEqual([1, 20, 40, 60, 80]);
    expect(runTicks(51, 250)).toEqual([51, 100, 150, 200, 250]);
    for (const [a, b] of [[1, 7], [1, 1000], [3, 17], [101, 300]]) expect(runTicks(a, b).length).toBeLessThanOrEqual(6);
  });
});

describe('built-in presets in stored playlists', () => {
  it('an old lowercase name shows the built-in current name, not as player text; a custom name stays as saved', () => {
    const old = playlist({ id: 'b1', at: new Date(2026, 11, 3, 9, 30).toISOString(), presetId: 'builtin-warmup', presetName: 'warmup', presetHash: 'hb' });
    const custom = playlist({ id: 'c1', at: new Date(2026, 11, 3, 10, 30).toISOString(), presetHash: 'hc' });
    const m = buildModel([], [custom, old]);
    expect(m.groups.map((g) => [g.name, g.player])).toEqual([['warmup', true], ['warm-up', false]]);
    const row = (r: PlaylistResult) => rowText({ kind: 'playlist', result: r, total: 50 }, m.played, new Date(2026, 11, 3, 18, 0));
    expect([row(old).name, row(old).player]).toEqual(['warm-up', false]);
    expect([row(custom).name, row(custom).player]).toEqual(['warmup', true]);
  });
});

describe('presetNameOf', () => {
  it('a custom preset saved under the sentence-case default `Preset` shows as `preset`; other names stay as saved', () => {
    const old = playlist({ id: 'o1', at: at(1), presetName: 'Preset' });
    expect(presetNameOf(old)).toEqual({ name: 'preset', player: true });
    expect(presetNameOf(playlist({ id: 'o2', at: at(2), presetName: 'my preset' }))).toEqual({ name: 'my preset', player: true });
  });
});

describe('historyTabLabel', () => {
  it('a drill by its name, the presets tab as custom', () => {
    expect(historyTabLabel('gridshot')).toBe('gridshot');
    expect(historyTabLabel('playlists')).toBe('custom');
  });
});

describe('routine results', () => {
  const rt = (id: string, presetId: string, presetHash: string, m: number) =>
    playlist({ id, at: at(m), presetId, presetHash, presetName: 'stale name', switchRules: SWITCH_RULES });

  it('routine results land in routineGroups under the preset name, not in groups', () => {
    const m = buildModel([], newest([rt('r1', 'routine-core-2', 'hc2', 1), playlist({ id: 'c1', at: at(2), presetHash: 'hx' })]));
    expect(m.routineGroups.map((g) => [g.hash, g.name, g.player])).toEqual([['hc2', 'core \u00b7 level 2', false]]);
    expect(m.groups.map((g) => g.hash)).toEqual(['hx']);
  });

  it('routine results at an older length get their own group named with the step length', () => {
    const level = ROUTINES.find((r) => r.id === 'core')!.levels[0];
    const at45: Step[] = [
      { ...level.steps[0], durationMs: 45000, warmup: true },
      ...level.steps.slice(1).map((s) => ({ ...s, durationMs: 45000 })),
    ];
    const old = rt('old', 'routine-core-1', 'old-hash', 1);
    old.preset = { ...level, steps: at45 };
    const cur = rt('cur', 'routine-core-1', presetHash(level), 2);
    cur.preset = level;
    const m = buildModel([], newest([old, cur]));
    expect(m.routineGroups.map((g) => [g.name, g.series.ids])).toEqual([
      ['core \u00b7 level 1', ['cur']],
      ['core \u00b7 level 1 \u00b7 45 s', ['old']],
    ]);
  });

  it('an old-hash routine result with unreadable steps keeps the plain name', () => {
    const old = rt('old', 'routine-core-1', 'old-hash', 1);
    (old.preset as { steps: unknown }).steps = undefined;
    expect(buildModel([], [old]).routineGroups.map((g) => g.name)).toEqual(['core \u00b7 level 1']);
  });

  it('a retired built-in stays in groups under its name', () => {
    const m = buildModel([], [playlist({ id: 'w1', at: at(1), presetId: 'builtin-warmup', presetHash: 'hw' })]);
    expect(m.routineGroups).toEqual([]);
    expect(m.groups.map((g) => g.name)).toEqual(['warm-up']);
  });

  it('two levels of core make two groups, newest first, with no numbering suffix', () => {
    const m = buildModel([], newest([rt('a', 'routine-core-1', 'h1', 1), rt('b', 'routine-core-2', 'h2', 2), rt('c', 'routine-core-1', 'h1', 3)]));
    expect(m.routineGroups.map((g) => g.name)).toEqual(['core \u00b7 level 1', 'core \u00b7 level 2']);
    expect(m.routineGroups[0].series.ids).toEqual(['a', 'c']);
  });

  it('a total ignores the warm-up step score', () => {
    const base = playlist({ id: 'p', at: at(1) });
    const pstep = (drill: DrillId) => ({ drill, durationMs: 30000, params: { ...DEFAULT_PARAMS }, modifiers: { ...NO_MODIFIERS } }) as unknown as Step;
    const preset = { ...base.preset, steps: [{ ...pstep('gridshot'), warmup: true as const }, pstep('tracking')] };
    const warm = { ...base, preset, steps: [{ ...base.steps[0], score: 99999 }, base.steps[1]] };
    const without = { ...base, preset: { ...base.preset, steps: [pstep('tracking')] }, steps: [base.steps[1]] };
    expect(totalOf(warm)).toBe(totalOf(without));
  });

  it('bests at the time of play cover routine groups', () => {
    const m = buildModel([], newest([rt('a', 'routine-core-1', 'h1', 1), rt('b', 'routine-core-1', 'h1', 2)]));
    expect(m.played.get('a')?.pb).toBe(true);
  });

  it('a copy of a routine level (same hash) groups apart from the routine', () => {
    const r = rt('r', 'routine-core-1', 'same', 1);
    const c = playlist({ id: 'c', at: at(2), presetId: 'custom-1', presetHash: 'same', presetName: 'my core' });
    const m = buildModel([], newest([r, c]));
    expect(m.routineGroups.map((g) => [g.name, g.series.ids])).toEqual([['core \u00b7 level 1', ['r']]]);
    expect(m.groups.map((g) => [g.name, g.series.ids])).toEqual([['my core', ['c']]]);
    expect(m.played.get('c')?.pb).toBe(true);
  });

  it('the routines tab label', () => {
    expect(historyTabLabel('routines')).toBe('routines');
  });
});

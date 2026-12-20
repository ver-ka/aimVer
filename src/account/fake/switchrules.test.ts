// The boards' switching rule (migration 20261204000028): a switching run counts only when its summary
// carries switchRules: SWITCH_RULES; every other drill is unaffected. The fake keeps the same rule.

import { describe, expect, it } from 'vitest';
import { RULES_VERSION, SWITCH_RULES } from '../../sim';
import type { RunSummary } from '../../store';
import type { Res } from '../backend';
import type { Board } from '../boards';
import { FAKE_STATE_KEY } from '../client';
import { FakeBackend } from './backend';
import { FIXTURE_NOW, fixtureState } from './fixtures';
import { FakeServerStore } from './server';
import { counted, type FakeRun, type FakeState } from './state';

const FLICK30: Board = { drill: 'switchflick', durationMs: 30000 };
const TRACK30: Board = { drill: 'switchtrack', durationMs: 30000 };
const GRID30: Board = { drill: 'gridshot', durationMs: 30000 };

const data = <T,>(r: Res<T, string>): T => {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r.data;
};

function run(userId: string, id: string, board: Board, score: number, over: Partial<RunSummary> = {}): FakeRun {
  return {
    userId,
    summary: {
      id,
      at: new Date(FIXTURE_NOW - 1000).toISOString(),
      drill: board.drill,
      durationMs: board.durationMs,
      seed: 1,
      score,
      hits: 10,
      shots: 10,
      accuracy: 1,
      mouseId: 'mouse-1',
      mouseName: 'mouse',
      dpi: 800,
      cm360: 30,
      gameId: null,
      raw: true,
      rules: RULES_VERSION,
      ...over,
    },
    verified: true,
    held: false,
    hidden: false,
    logPath: null,
    updatedAt: new Date(FIXTURE_NOW - 1000).toISOString(),
  };
}

/** A fixture world without any switching or gridshot-30 rows of its own, plus `extra` runs. */
function world(extra: FakeRun[]): { state: FakeState; fake: FakeBackend } {
  const base = fixtureState(FIXTURE_NOW);
  const runs = [...base.runs.filter((r) => r.summary.drill !== 'switchflick' && r.summary.drill !== 'switchtrack'), ...extra];
  const state: FakeState = { ...base, runs };
  const map = new Map([[FAKE_STATE_KEY, JSON.stringify(state)]]);
  const fake = new FakeBackend({ getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) });
  return { state, fake };
}

const [A, B, C] = fixtureState(FIXTURE_NOW).profiles.filter((p) => !p.banned).slice(0, 3).map((p) => p.id);
const OLD = '00000000-0000-4000-8000-0000000000a1';
const NEW = '00000000-0000-4000-8000-0000000000a2';
const OLDTRACK = '00000000-0000-4000-8000-0000000000a3';
const GRIDOLD = '00000000-0000-4000-8000-0000000000a4';

describe('boards: switching runs of older rules', () => {
  const extra = [
    run(A, OLD, FLICK30, 4200),
    run(B, NEW, FLICK30, 31, { switchRules: SWITCH_RULES }),
    run(C, OLDTRACK, TRACK30, 9000, { switchRules: SWITCH_RULES - 1 }),
    // A gridshot run never carries switchRules, and one that did would not matter.
    run(A, GRIDOLD, GRID30, 1, { switchRules: 1 }),
  ];

  it('counted() leaves out an old-rules switching run and keeps a new one', () => {
    const { state } = world(extra);
    const live = counted(state).map((r) => r.summary.id);
    expect(live).not.toContain(OLD);
    expect(live).not.toContain(OLDTRACK);
    expect(live).toContain(NEW);
  });

  it('a gridshot run is unaffected by the rule', () => {
    const { state } = world(extra);
    expect(counted(state).map((r) => r.summary.id)).toContain(GRIDOLD);
  });

  it('the boards, the profile series and the bests read it', async () => {
    const { fake } = world(extra);
    const flick = data(await fake.board(FLICK30, null, 1));
    expect(flick.rows.map((r) => r.runId)).toEqual([NEW]);
    expect(flick.total).toBe(1);
    expect(data(await fake.board(TRACK30, null, 1)).rows).toEqual([]);
    expect(data(await fake.series(A, FLICK30))).toEqual([]);
    expect(data(await fake.series(B, FLICK30)).map((p) => p.score)).toEqual([31]);
    expect(data(await fake.bests(A)).some((b) => b.board.drill === 'switchflick')).toBe(false);
    expect(data(await fake.bests(B)).some((b) => b.board.drill === 'switchflick' && b.runId === NEW)).toBe(true);
  });

  it('an old best does not hide a new run: bestOf and staleLogs skip older-rules switching runs', async () => {
    const { state } = world([
      { ...run(A, OLD, FLICK30, 4200), logPath: `${A}/${OLD}.avl.gz` },
      { ...run(A, NEW, FLICK30, 31, { switchRules: SWITCH_RULES }), logPath: `${A}/${NEW}.avl.gz` },
    ]);
    let cur = state;
    const store = new FakeServerStore(() => cur, (s) => void (cur = s));
    expect(await store.bestOf(A, FLICK30, null)).toBe(31);
    const stale = await store.staleLogs(new Date(FIXTURE_NOW - 7 * 86_400_000).toISOString(), 100);
    // The new best keeps its log; the old run's log is not listed (hidden from the boards, not deleted).
    expect(stale.filter((s) => s.userId === A).map((s) => s.runId)).toEqual([]);
  });

  it('the recent list leaves out an old-rules switching run, so every listed run opens', async () => {
    const { fake } = world(extra);
    expect(data(await fake.recent(A)).map((r) => r.runId)).not.toContain(OLD);
    expect(data(await fake.recent(A)).map((r) => r.runId)).toContain(GRIDOLD);
    expect(data(await fake.recent(B)).map((r) => r.runId)).toContain(NEW);
    expect(data(await fake.recent(C)).map((r) => r.runId)).not.toContain(OLDTRACK);
  });

  it('log retention: new switching and gridshot non-bests are still stale; gridshot bestOf ignores old switching runs', async () => {
    const day = 86_400_000;
    const at = (d: number) => new Date(FIXTURE_NOW - d * day).toISOString();
    const withLog = (r: FakeRun): FakeRun => ({ ...r, logPath: `${r.userId}/${r.summary.id}.avl.gz` });
    const LOW = '00000000-0000-4000-8000-0000000000b1';
    const GLOW = '00000000-0000-4000-8000-0000000000b2';
    const { state } = world([
      withLog(run(A, OLD, FLICK30, 4200)),
      withLog(run(A, NEW, FLICK30, 31, { switchRules: SWITCH_RULES })),
      withLog(run(A, LOW, FLICK30, 5, { switchRules: SWITCH_RULES, at: at(30) })),
      withLog(run(A, GRIDOLD, GRID30, 1e9)),
      withLog(run(A, GLOW, GRID30, 10, { at: at(30) })),
    ]);
    let cur = state;
    const store = new FakeServerStore(() => cur, (s) => void (cur = s));
    const stale = await store.staleLogs(at(7), 100);
    expect(stale.filter((x) => [OLD, NEW, LOW, GRIDOLD, GLOW].includes(x.runId)).map((x) => x.runId).sort()).toEqual([LOW, GLOW].sort());
    expect(await store.bestOf(A, GRID30, null)).toBe(1e9);
  });
});

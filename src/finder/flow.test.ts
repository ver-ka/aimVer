import { describe, expect, it } from 'vitest';
import { LogWriter } from '../sim';
import { FINDER_RULES, FinderBlock, type BlockConfig } from './block';
import { usableBlock, usableSessions, type FinderBlockData, type FinderEstimate } from './estimate';
import {
  DEFAULT_LENGTHS,
  POOLED_SESSIONS,
  abandonStep,
  blockCm360,
  blockLabel,
  blocksDone,
  currentStep,
  finishStep,
  logIds,
  newProgress,
  planFor,
  pooledSessions,
  sessionRecord,
  stepConfig,
  stepSeed,
  type FinderProgress,
  type FinderStep,
} from './flow';
import { BLOCK_FLICKS, BLOCKS_PER_SESSION, UNSCORED_FLICKS, WARMUP_MS, firstPlan, nextPlan } from './plan';
import { blockRecord } from './record';
import { blockScript, peakedPlayer } from './scripted';
import type { BlockLog } from './trials';

const dpc = (cm: number) => 360 / ((cm / 2.54) * 800);
const PLAYER = peakedPlayer(31, 2.5);
const SHORT = { warmupMs: 2000, flicks: 6, unscored: 2 };

/** The log of a step played by the scripted player; `stopAfter` clicks cuts it short. */
function played(cfg: BlockConfig, cm: number, stopAfter = Infinity): { log: BlockLog; complete: boolean } {
  const w = new LogWriter<BlockConfig>(cfg);
  const b = new FinderBlock(cfg);
  let clicks = 0;
  for (const [t, kind, dx, dy] of blockScript(cfg, cm, PLAYER)) {
    if (kind === 0) {
      w.move(t, dx, dy);
      b.move(t, dx, dy);
    } else {
      if (clicks++ >= stopAfter) break;
      w.down(t);
      b.down(t);
    }
  }
  b.advance(cfg.durationMs);
  return { log: w.finish(), complete: b.result().complete };
}

/** Plays the current step to its end; returns the step. */
function playStep(p: FinderProgress, raw = true): FinderStep {
  const step = currentStep(p);
  if (!step) throw new Error('done');
  const cfg = stepConfig(p, step, dpc);
  const cm = step.kind === 'warmup' ? p.warmupCm360 : blockCm360(p.plan, step.index);
  const { log, complete } = played(cfg, cm);
  finishStep(p, step, log, complete, raw);
  return step;
}

describe('session steps', () => {
  it('plays the warm-up, then every block in play order, then is done', () => {
    const p = newProgress(firstPlan(34, 7), 34, SHORT);
    const seen: string[] = [];
    for (let i = 0; i < 1 + BLOCKS_PER_SESSION; i++) {
      const s = playStep(p);
      seen.push(s.kind === 'warmup' ? 'w' : String(s.index));
    }
    expect(seen).toEqual(['w', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
    expect(currentStep(p)).toBeNull();
    expect(blocksDone(p)).toBe(BLOCKS_PER_SESSION);
  });

  it('the warm-up plays at the current cm/360 for its length; each block at its own tested value, with its plan seed and the block lengths', () => {
    const plan = firstPlan(34, 7);
    const p = newProgress(plan, 40, SHORT);
    const w = stepConfig(p, { kind: 'warmup' }, dpc);
    expect(w).toMatchObject({ kind: 'finder-warmup', seed: plan.warmupSeed, durationMs: 2000, rules: FINDER_RULES });
    expect(w.degPerCount).toBeCloseTo(dpc(40), 15);
    for (let i = 0; i < BLOCKS_PER_SESSION; i++) {
      const b = stepConfig(p, { kind: 'block', index: i }, dpc);
      expect(b).toMatchObject({ kind: 'finder-block', seed: plan.blockSeeds[i], flicks: 6, unscored: 2, rules: FINDER_RULES });
      expect(b.degPerCount).toBeCloseTo(dpc(plan.values[plan.order[i]]), 15);
    }
    const d = newProgress(plan, 34);
    expect(d.lengths).toEqual({ warmupMs: WARMUP_MS, flicks: BLOCK_FLICKS, unscored: UNSCORED_FLICKS });
    expect(stepConfig(d, { kind: 'block', index: 0 }, dpc)).toMatchObject({ flicks: 20, unscored: 4 });
    expect(DEFAULT_LENGTHS).toEqual(d.lengths);
  });

  it('a paused step starts again with a fresh seed, never one of the plan, the same every time; finished blocks are kept', () => {
    const plan = firstPlan(34, 7);
    const p = newProgress(plan, 34, SHORT);
    playStep(p);
    playStep(p);
    playStep(p);
    const kept = [...p.logs];
    const step: FinderStep = { kind: 'block', index: 2 };
    expect(currentStep(p)).toEqual(step);
    abandonStep(p, step);
    const s1 = stepConfig(p, step, dpc).seed;
    abandonStep(p, step);
    const s2 = stepConfig(p, step, dpc).seed;
    const planSeeds = new Set([plan.warmupSeed, ...plan.blockSeeds]);
    expect(planSeeds.has(s1)).toBe(false);
    expect(planSeeds.has(s2)).toBe(false);
    expect(s1).not.toBe(s2);
    expect(stepSeed(plan, step, 1)).toBe(s1);
    expect(stepSeed(plan, step, 2)).toBe(s2);
    expect(stepSeed(plan, { kind: 'block', index: 3 }, 1)).not.toBe(s1);
    // Still block 2 next, at the same sens; blocks 0 and 1 untouched.
    expect(currentStep(p)).toEqual(step);
    expect(stepConfig(p, step, dpc).degPerCount).toBe(dpc(blockCm360(plan, 2)));
    expect(p.logs[0]).toBe(kept[0]);
    expect(p.logs[1]).toBe(kept[1]);
    // A paused warm-up likewise.
    const q = newProgress(plan, 34, SHORT);
    abandonStep(q, { kind: 'warmup' });
    expect(stepConfig(q, { kind: 'warmup' }, dpc).seed).toBe(stepSeed(plan, { kind: 'warmup' }, 1));
    expect(stepSeed(plan, { kind: 'warmup' }, 1)).not.toBe(plan.warmupSeed);
  });

  it('a block stopped at its time cap is not kept and is played again with a fresh seed', () => {
    const plan = firstPlan(34, 7);
    const p = newProgress(plan, 34, SHORT);
    playStep(p);
    const step = currentStep(p)!;
    const cfg = stepConfig(p, step, dpc);
    const cut = played(cfg, blockCm360(plan, 0), 5);
    expect(cut.complete).toBe(false);
    expect(finishStep(p, step, cut.log, cut.complete, true)).toBe(false);
    expect(currentStep(p)).toEqual(step);
    expect(stepConfig(p, step, dpc).seed).not.toBe(cfg.seed);
    expect(p.logs[0]).toBeNull();
  });

  it('raw holds only if every step was played with raw input', () => {
    const p = newProgress(firstPlan(34, 7), 34, SHORT);
    playStep(p);
    expect(p.raw).toBe(true);
    playStep(p, false);
    playStep(p);
    expect(p.raw).toBe(false);
  });

  it('labels a block by its place: block 3 / 10', () => {
    expect(blockLabel(2)).toBe('3 / 10');
    expect(blockLabel(9)).toBe('10 / 10');
  });
});

describe('what a session saves', () => {
  it('its rules, plan, raw flag, player, and every block record from its log, logs under the session id', () => {
    const plan = firstPlan(34, 11);
    const p = newProgress(plan, 34, SHORT);
    playStep(p);
    playStep(p);
    abandonStep(p, { kind: 'block', index: 1 }); // block 2 restarted once
    while (currentStep(p)) playStep(p, true);
    const meta = { id: 'abc', at: '2026-12-03T10:00:00.000Z', mouseId: 'm1', dpi: 800, gameId: 'valorant' };
    const s = sessionRecord(p, meta);
    const ids = logIds('abc', BLOCKS_PER_SESSION);
    expect(ids.warmup).toBe('abc-w');
    expect(ids.blocks[3]).toBe('abc-b3');
    expect(s).toMatchObject({
      id: 'abc',
      at: meta.at,
      rules: FINDER_RULES,
      seed: plan.seed,
      centre: plan.centre,
      ratio: plan.ratio,
      values: plan.values,
      order: plan.order,
      warmupLogId: 'abc-w',
      result: null,
      mouseId: 'm1',
      dpi: 800,
      raw: true,
      gameId: 'valorant',
    });
    expect(s.blocks).toHaveLength(BLOCKS_PER_SESSION);
    s.blocks.forEach((b, i) => {
      expect(b.index).toBe(i);
      expect(b.cm360).toBe(plan.values[plan.order[i]]);
      expect(b.logId).toBe(`abc-b${i}`);
      expect(b.complete).toBe(true);
      expect(b.unscored).toBe(2);
      expect(b.distanceDeg).toHaveLength(6);
      expect(b).toEqual(blockRecord(p.logs[i]!, i, b.cm360, `abc-b${i}`));
    });
    // The restarted block records the seed it was played with.
    expect(s.blocks[1].seed).toBe(stepSeed(plan, { kind: 'block', index: 1 }, 1));
    expect(s.blocks[0].seed).toBe(plan.blockSeeds[0]);
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });

  it('refuses an unfinished session', () => {
    const p = newProgress(firstPlan(34, 11), 34, SHORT);
    playStep(p);
    playStep(p);
    expect(() => sessionRecord(p, { id: 'x', at: '', mouseId: 'm', dpi: 800, gameId: null })).toThrow();
  });
});

describe('pooling', () => {
  const flicks = () => ({ distanceDeg: [10, 12, 14], mtMs: [300, 320, 340], errDeg: [0.1, -0.1, 0], hit: [1, 1, 1] });
  const block = (index: number, complete = true): FinderBlockData => ({ index, cm360: 30, unscored: 1, ...flicks(), returns: flicks(), complete });
  const full = (n: number, complete = true) => Array.from({ length: n }, (_, i) => block(i, complete));
  const s = (id: string, rules = FINDER_RULES, blocks = full(BLOCKS_PER_SESSION), dpi = 800, gameId: string | null = null) => ({ id, rules, blocks, dpi, gameId });
  const K = { dpi: 800, gameId: null };

  it(`pools only the newest ${POOLED_SESSIONS} complete sessions of the current rules, oldest first`, () => {
    const list = [s('a'), s('b'), s('old', FINDER_RULES + 1), s('c'), s('short', FINDER_RULES, full(7)), s('d'), s('cut', FINDER_RULES, [...full(9), block(9, false)]), s('e'), s('f'), s('g'), s('h'), s('i'), s('j')];
    expect(POOLED_SESSIONS).toBe(8);
    expect(pooledSessions(list, null).map((x) => x.id)).toEqual(['c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']);
    expect(pooledSessions(list, null, 5).map((x) => x.id)).toEqual(['f', 'g', 'h', 'i', 'j']);
    expect(pooledSessions(list.slice(0, 4), null).map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(pooledSessions([], null)).toEqual([]);
  });

  it('with a key only sessions of that dpi and game pool (newest max); with null every key does; an old ratio still pools', () => {
    const list = [s('a'), s('b', FINDER_RULES, full(BLOCKS_PER_SESSION), 1600), s('c', FINDER_RULES, full(BLOCKS_PER_SESSION), 800, 'valorant'), s('d'), s('e'), s('f', FINDER_RULES, full(BLOCKS_PER_SESSION), 1600)];
    expect(pooledSessions(list, K).map((x) => x.id)).toEqual(['a', 'd', 'e']);
    expect(pooledSessions(list, K, 2).map((x) => x.id)).toEqual(['d', 'e']);
    expect(pooledSessions(list, { dpi: 1600, gameId: null }).map((x) => x.id)).toEqual(['b', 'f']);
    expect(pooledSessions(list, { dpi: 800, gameId: 'valorant' }).map((x) => x.id)).toEqual(['c']);
    expect(pooledSessions(list, null).map((x) => x.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(pooledSessions(list, null, 5).map((x) => x.id)).toEqual(['b', 'c', 'd', 'e', 'f']);
    // A record from a finder with another step ratio stores its own values and pools like any other.
    const old = { ...s('old'), blocks: full(BLOCKS_PER_SESSION).map((b) => ({ ...b, cm360: 30 * 1.24 })) };
    expect(pooledSessions([old], K).map((x) => x.id)).toEqual(['old']);
  });

  it('a session pools only if the estimate would use every block of it: a block without a return for every flick keeps its session out', () => {
    const bare = (i: number): FinderBlockData => ({ ...block(i), returns: undefined });
    const shortReturns = (i: number): FinderBlockData => ({ ...block(i), returns: { ...flicks(), mtMs: [300, 320] } });
    const oneScored = (i: number): FinderBlockData => ({ ...block(i), unscored: 2 });
    const list = [
      s('a'),
      s('none', FINDER_RULES, full(BLOCKS_PER_SESSION).map((_, i) => bare(i))),
      s('one', FINDER_RULES, [...full(9), bare(9)]),
      s('short', FINDER_RULES, [...full(9), shortReturns(9)]),
      s('thin', FINDER_RULES, [...full(9), oneScored(9)]),
      s('b'),
    ];
    expect(pooledSessions(list, null).map((x) => x.id)).toEqual(['a', 'b']);
    // The same rule as the estimate's: what pools is exactly what the estimate keeps whole.
    for (const x of list) expect(pooledSessions([x], null).length === 1, x.id).toBe(usableSessions([x])[0]?.blocks.length === BLOCKS_PER_SESSION);
    for (const x of list) for (const b of x.blocks) expect(usableBlock(b, x.rules), x.id).toBe(usableSessions([{ rules: x.rules, blocks: [b] }]).length === 1);
    // A session left out takes none of the newest places.
    const ids = Array.from({ length: POOLED_SESSIONS }, (_, i) => `s${i}`);
    const many = [...ids.map((id) => s(id)), s('none', FINDER_RULES, full(BLOCKS_PER_SESSION).map((_, i) => bare(i)))];
    expect(pooledSessions(many, null).map((x) => x.id)).toEqual(ids);
  });

  it('plans around the current cm/360 with nothing pooled, else where the latest result points', () => {
    expect(planFor(40, [], 3)).toEqual(firstPlan(40, 3));
    const found = { next: { state: 'found', estimate: 31 } } as unknown as FinderEstimate;
    const edge = { next: { state: 'edge', edge: 'slower', edgeCm: 52 } } as unknown as FinderEstimate;
    expect(planFor(40, [{ result: edge }, { result: found }], 3)).toEqual(nextPlan({ state: 'found', estimate: 31 }, 3));
    expect(planFor(40, [{ result: found }, { result: edge }], 3)).toEqual(nextPlan({ state: 'edge', edge: 'slower', edgeCm: 52 }, 3));
    expect(planFor(40, [{ result: null }], 3)).toEqual(firstPlan(40, 3));
  });
});

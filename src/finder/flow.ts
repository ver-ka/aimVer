import { mulberry32 } from '../sim/rng';
import { FINDER_RULES, blockConfig, warmupConfig, type BlockConfig } from './block';
import { usableBlock, type FinderBlockData, type FinderEstimate } from './estimate';
import { BLOCK_FLICKS, BLOCKS_PER_SESSION, UNSCORED_FLICKS, WARMUP_MS, firstPlan, nextPlan, type SessionPlan } from './plan';
import { blockRecord } from './record';
import { poolKeyOf, samePool, type PoolKey } from './setup';
import type { BlockLog } from './trials';
import type { FinderSession } from '../store/finder';

/**
 * A sens finder session's progress, outside any timing: which step comes next, the logs of the steps
 * done, and how often each step was restarted. The session runner (src/game/finder.ts) plays the steps;
 * the page saves what `sessionRecord` builds once every block is done.
 *
 * Steps: the warm-up, then the plan's blocks in play order. A step that does not finish (the lock was
 * lost, or a block hit its time cap) is played again from its start with a fresh seed, so the player
 * never sees the same targets twice; finished blocks are kept.
 */
export type FinderStep = { kind: 'warmup' } | { kind: 'block'; index: number };

/** Lengths a session plays with: the spec's, or shorter in browser tests. */
export interface FinderLengths {
  warmupMs: number;
  flicks: number;
  unscored: number;
}

export const DEFAULT_LENGTHS: FinderLengths = { warmupMs: WARMUP_MS, flicks: BLOCK_FLICKS, unscored: UNSCORED_FLICKS };

export interface FinderProgress {
  plan: SessionPlan;
  /** cm/360 the warm-up plays at: the player's current one. */
  warmupCm360: number;
  lengths: FinderLengths;
  warmupLog: BlockLog | null;
  /** Per block in play order: its finished log, or null. */
  logs: (BlockLog | null)[];
  /** Times each step was started and not finished: [warm-up, block 0, block 1, ...]. */
  restarts: number[];
  /** Raw input held for every lock the session was played under. */
  raw: boolean;
}

export function newProgress(plan: SessionPlan, warmupCm360: number, lengths: FinderLengths = DEFAULT_LENGTHS): FinderProgress {
  return {
    plan,
    warmupCm360,
    lengths,
    warmupLog: null,
    logs: plan.order.map(() => null),
    restarts: [0, ...plan.order.map(() => 0)],
    raw: true,
  };
}

/** The next step to play, or null once every block is done. */
export function currentStep(p: FinderProgress): FinderStep | null {
  if (p.warmupLog === null) return { kind: 'warmup' };
  const index = p.logs.indexOf(null);
  return index < 0 ? null : { kind: 'block', index };
}

/** Finished blocks. */
export function blocksDone(p: FinderProgress): number {
  let n = 0;
  for (const l of p.logs) if (l !== null) n++;
  return n;
}

const slot = (step: FinderStep): number => (step.kind === 'warmup' ? 0 : step.index + 1);

/**
 * The seed of a step's attempt: the plan's own for the first, then one drawn from the session seed,
 * the step and the attempt, distinct from every plan seed of the session.
 */
export function stepSeed(plan: SessionPlan, step: FinderStep, attempt: number): number {
  const first = step.kind === 'warmup' ? plan.warmupSeed : plan.blockSeeds[step.index];
  if (attempt === 0) return first;
  const taken = new Set([plan.warmupSeed, ...plan.blockSeeds]);
  const rng = mulberry32((plan.seed ^ Math.imul(slot(step) + 1, 0x9e3779b1) ^ Math.imul(attempt, 0x85ebca6b)) >>> 0);
  for (;;) {
    const s = Math.floor(rng() * 4294967296);
    if (!taken.has(s)) return s;
  }
}

/** The tested cm/360 of block `index` (play order). */
export function blockCm360(plan: SessionPlan, index: number): number {
  return plan.values[plan.order[index]];
}

/** The config of a step's current attempt; `dpc` turns a cm/360 into degrees per count for the player's mouse. */
export function stepConfig(p: FinderProgress, step: FinderStep, dpc: (cm360: number) => number): BlockConfig {
  const seed = stepSeed(p.plan, step, p.restarts[slot(step)]);
  if (step.kind === 'warmup') return warmupConfig(seed, dpc(p.warmupCm360), p.lengths.warmupMs);
  return blockConfig(seed, dpc(blockCm360(p.plan, step.index)), p.lengths.flicks, p.lengths.unscored);
}

/**
 * A step's session ended with this log. A complete block or a warm-up is kept; a block stopped at its
 * time cap is not, and will be played again with a fresh seed. True when kept.
 */
export function finishStep(p: FinderProgress, step: FinderStep, log: BlockLog, complete: boolean, raw: boolean): boolean {
  p.raw = p.raw && raw;
  if (step.kind === 'warmup') {
    p.warmupLog = log;
    return true;
  }
  if (!complete) {
    p.restarts[slot(step)]++;
    return false;
  }
  p.logs[step.index] = log;
  return true;
}

/** A step stopped before its end (a pause): it starts again from the beginning, with a fresh seed. */
export function abandonStep(p: FinderProgress, step: FinderStep): void {
  p.restarts[slot(step)]++;
}

/** `block 3 / 10` and the like, for the HUD and the pause: 1-based, of the session's blocks. */
export function blockLabel(index: number, total = BLOCKS_PER_SESSION): string {
  return `${index + 1} / ${total}`;
}

/** What the page knows about the player and the save when a session ends. */
export interface SessionMeta {
  id: string;
  at: string;
  mouseId: string;
  dpi: number;
  gameId: string | null;
}

/** Ids the step logs are saved under. */
export function logIds(id: string, blocks: number): { warmup: string; blocks: string[] } {
  const out: string[] = [];
  for (let i = 0; i < blocks; i++) out.push(`${id}-b${i}`);
  return { warmup: `${id}-w`, blocks: out };
}

/**
 * The stored session (store/finder.ts FinderSession) for a finished progress: plan, rules, raw flag,
 * the player's mouse and game, and every block's record from its log (a replay and diagnostics; run
 * it after play, never in a frame). `result` is filled in once the estimate is known.
 */
export function sessionRecord(p: FinderProgress, meta: SessionMeta): FinderSession {
  if (p.warmupLog === null || p.logs.some((l) => l === null)) throw new Error('session not finished');
  const ids = logIds(meta.id, p.logs.length);
  const blocks = p.logs.map((log, i) => blockRecord(log as BlockLog, i, blockCm360(p.plan, i), ids.blocks[i]));
  return {
    id: meta.id,
    at: meta.at,
    rules: FINDER_RULES,
    seed: p.plan.seed,
    centre: p.plan.centre,
    ratio: p.plan.ratio,
    values: [...p.plan.values],
    order: [...p.plan.order],
    warmupLogId: ids.warmup,
    blocks,
    result: null,
    mouseId: meta.mouseId,
    dpi: meta.dpi,
    raw: p.raw,
    gameId: meta.gameId,
  };
}

/**
 * The newest completed sessions of the current FINDER_RULES that pool into an estimate (weighted, see
 * SESSION_DECAY). A larger pool failed the coverage bar on the simulated players (rolling.long.test.ts).
 */
export const POOLED_SESSIONS = 5;

/**
 * The sessions to pool, oldest first: of the current FINDER_RULES, complete (every block there, and
 * every block one the estimate uses: played to its end, with its returns, see `usableBlock`), the
 * newest POOLED_SESSIONS. Only sessions of `key` (the same dpi and game) pool; null keeps every key. `sessions` must be oldest first, as the store lists them. A player's best
 * sens moves once they adopt a new one, so older sessions stop counting.
 */
export function pooledSessions<T extends { rules: number; blocks: readonly FinderBlockData[]; dpi: number; gameId: string | null }>(
  sessions: readonly T[],
  key: PoolKey | null,
  max = POOLED_SESSIONS,
): T[] {
  const ok = sessions.filter((s) => (key === null || samePool(poolKeyOf(s), key)) && s.rules === FINDER_RULES && s.blocks.length === BLOCKS_PER_SESSION && s.blocks.every((b) => usableBlock(b, s.rules)));
  return ok.slice(Math.max(0, ok.length - max));
}

/**
 * The plan for the next session: after a pooled session with a result, centred where that result
 * points (nextPlan: the estimate, or the edge for an edge result); else around the current cm/360.
 */
export function planFor(currentCm360: number, pooled: readonly { result: FinderEstimate | null }[], seed: number): SessionPlan {
  const last = pooled.length > 0 ? pooled[pooled.length - 1].result : null;
  return last ? nextPlan(last.next, seed) : firstPlan(currentCm360, seed);
}

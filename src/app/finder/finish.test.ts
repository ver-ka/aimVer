import { describe, expect, it } from 'vitest';
import { LogWriter } from '../../sim';
import {
  FinderBlock,
  blockCm360,
  currentStep,
  estimate,
  finishStep,
  firstPlan,
  newProgress,
  pooledSessions,
  sensRows,
  stepConfig,
  type BlockConfig,
  type BlockLog,
  type FinderProgress,
} from '../../finder';
import { blockScript, peakedPlayer } from '../../finder/scripted';
import type { FinderSession } from '../../store';
import { SaveQueue, computeResult, type FinderSaver } from './finish';

const dpc = (cm: number) => 360 / ((cm / 2.54) * 800);
const META = { id: 's1', at: '2026-12-03T10:00:00.000Z', mouseId: 'm', dpi: 800, gameId: null };

function finished(seed = 3): FinderProgress {
  const p = newProgress(firstPlan(34, seed), 34, { warmupMs: 500, flicks: 8, unscored: 2 });
  for (let step = currentStep(p); step; step = currentStep(p)) {
    const cfg = stepConfig(p, step, dpc);
    const cm = step.kind === 'warmup' ? 34 : blockCm360(p.plan, step.index);
    const w = new LogWriter<BlockConfig>(cfg);
    const b = new FinderBlock(cfg);
    for (const [t, kind, dx, dy] of blockScript(cfg, cm, peakedPlayer(31, 2.5))) {
      if (kind === 0) {
        w.move(t, dx, dy);
        b.move(t, dx, dy);
      } else {
        w.down(t);
        b.down(t);
      }
    }
    b.advance(cfg.durationMs);
    finishStep(p, step, w.finish(), b.result().complete, true);
  }
  return p;
}

/** A store that records the order of writes, with a gate to hold them open. */
function fakeStore(ok = { session: true, log: true, clear: true }) {
  const order: string[] = [];
  let release: () => void = () => {};
  let gate: Promise<void> = Promise.resolve();
  const store: FinderSaver = {
    async session(s: FinderSession) {
      await gate;
      order.push(`session:${s.id}`);
      return ok.session;
    },
    async log(id: string, log: BlockLog) {
      void log;
      await gate;
      order.push(`log:${id}`);
      return ok.log;
    },
    async clear() {
      order.push('clear');
      return ok.clear;
    },
  };
  return {
    store,
    order,
    hold() {
      gate = new Promise((r) => (release = r));
    },
    release: () => release(),
  };
}

describe('computeResult', () => {
  it('builds the record, pools it with the stored sessions and gives its own rows; the record carries the result', () => {
    const p = finished();
    const r = computeResult(p, META, []);
    expect(r).not.toBeNull();
    expect(r!.rec.id).toBe('s1');
    expect(r!.rec.result).toBe(r!.est);
    expect(r!.pooled).toBe(1);
    expect(r!.rows.map((x) => x.cm360)).toEqual(p.plan.values);
    // Pooled with an earlier stored session of the same rules.
    const again = computeResult(finished(5), { ...META, id: 's2' }, [r!.rec]);
    expect(again!.pooled).toBe(2);
    expect(again!.rows).toHaveLength(5);
  });

  it('a stored session of rules 1 (no returns in its blocks) is passed over: nothing pooled from it, nothing thrown', () => {
    const first = computeResult(finished(), META, [])!;
    const old: FinderSession = {
      ...first.rec,
      id: 'old',
      rules: 1,
      blocks: first.rec.blocks.map((b) => {
        const rest = { ...b };
        delete rest.returns;
        return rest;
      }),
    };
    expect(pooledSessions([old], null)).toEqual([]);
    expect(estimate([old])).toBeNull();
    expect(sensRows([old])).toEqual([]);
    const r = computeResult(finished(5), { ...META, id: 's2' }, [old])!;
    expect(r.pooled).toBe(1);
    expect(r.est).toEqual(computeResult(finished(5), { ...META, id: 's2' }, [])!.est);
    // Its returns gone but its rules claimed current (no record the app writes): its blocks are left out, not scored on their flicks alone.
    expect(estimate([{ ...old, rules: first.rec.rules }])).toBeNull();
    expect(computeResult(finished(5), { ...META, id: 's2' }, [{ ...old, rules: first.rec.rules }])!.est).toEqual(r.est);
  });

  it('marks raw off when a pooled session was played without raw input', () => {
    const first = computeResult(finished(), META, [])!;
    expect(first.marks).toEqual({ rawOff: false });
    const noRaw = finished(5);
    noRaw.raw = false;
    const second = computeResult(noRaw, { ...META, id: 's2' }, [first.rec])!;
    expect(second.rec.raw).toBe(false);
    expect(second.marks).toEqual({ rawOff: true });
    // Only the pooled sessions count: a session of other rules is not a raw-off mark.
    const old: FinderSession = { ...second.rec, id: 'old', rules: 1 };
    expect(computeResult(finished(9), { ...META, id: 's4' }, [old])!.marks).toEqual({ rawOff: false });
  });

  it('a stored session at another dpi or game does not enter the pool', () => {
    const first = computeResult(finished(), META, [])!;
    const other = computeResult(finished(5), { ...META, id: 's2', dpi: 1600 }, [first.rec])!;
    expect(other.pooled).toBe(1);
    const game = computeResult(finished(7), { ...META, id: 's3', gameId: 'valorant' }, [first.rec, other.rec])!;
    expect(game.pooled).toBe(1);
    // Back at the first setup: its own session pools, the others do not.
    expect(computeResult(finished(9), { ...META, id: 's4' }, [first.rec, other.rec, game.rec])!.pooled).toBe(2);
  });

  it('gives null rather than throwing when the session cannot be built', () => {
    const p = finished();
    p.logs[3] = null;
    expect(computeResult(p, META, [])).toBeNull();
  });
});

describe('SaveQueue', () => {
  it('writes the session record first, then its logs, and resolves whether the record was saved', async () => {
    const p = finished();
    const r = computeResult(p, META, [])!;
    const f = fakeStore();
    const q = new SaveQueue(f.store);
    expect(await q.save(r.rec, p)).toBe(true);
    expect(f.order[0]).toBe('session:s1');
    expect(f.order.slice(1)).toEqual(['log:s1-w', ...p.logs.map((_, i) => `log:s1-b${i}`)]);
  });

  it('a failed record save resolves false (the page then does not count the session)', async () => {
    const p = finished();
    const r = computeResult(p, META, [])!;
    const f = fakeStore({ session: false, log: true, clear: true });
    expect(await new SaveQueue(f.store).save(r.rec, p)).toBe(false);
  });

  it('reset waits for a pending save, then clears, so nothing comes back after it', async () => {
    const p = finished();
    const r = computeResult(p, META, [])!;
    const f = fakeStore();
    const q = new SaveQueue(f.store);
    f.hold();
    const saving = q.save(r.rec, p);
    const resetting = q.reset();
    await Promise.resolve();
    expect(f.order).toEqual([]);
    f.release();
    expect(await resetting).toBe(true);
    await saving;
    expect(f.order[f.order.length - 1]).toBe('clear');
    expect(f.order.filter((o) => o.startsWith('log:'))).toHaveLength(11);
  });
});

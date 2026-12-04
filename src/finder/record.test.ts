import { describe, expect, it } from 'vitest';
import { LogWriter, anglesTo } from '../sim';
import { FinderBlock, blockConfig, type BlockConfig } from './block';
import { blockDiagnostics } from './diagnostics';
import { blockScores } from './estimate';
import { blockRecord } from './record';
import { blockThroughput, blockTrials, scoredThroughput } from './trials';

function played(cfg: BlockConfig) {
  const b = new FinderBlock(cfg);
  const w = new LogWriter<BlockConfig>(cfg);
  const k = cfg.degPerCount;
  let t = 0;
  const glide = (off: number) => {
    const tg = b.targets()[0];
    const a = anglesTo(tg.x, tg.y, tg.z);
    for (let s = 10; s >= 1; s--) {
      const yaw = b.aim.yaw + (a.yaw + off - b.aim.yaw) / s;
      const pitch = b.aim.pitch + (a.pitch - b.aim.pitch) / s;
      const dx = Math.round(-(yaw - b.aim.yaw) / k);
      const dy = Math.round(-(pitch - b.aim.pitch) / k);
      w.move((t += 5), dx, dy);
      b.move(t, dx, dy);
    }
  };
  for (let i = 0; i <= cfg.flicks; i++) {
    // The centre click is the return from the flick before, 190 ms after its click.
    t += 100;
    glide(i === 0 ? 0 : 0.05 * ((i % 4) - 1));
    w.down((t += 40));
    b.down(t);
    if (i === cfg.flicks) break;
    t += 100;
    glide(0.1 * ((i % 5) - 2));
    w.down((t += 40 + i));
    b.down(t);
  }
  return w.finish();
}

describe('block record', () => {
  it('keeps what the estimate needs from a block log: sens, place, every flick and its return, and the scored flicks diagnostics', () => {
    const cfg = blockConfig(5, 0.012);
    const log = played(cfg);
    const r = blockRecord(log, 3, 41.5, 'blk-1');
    const ex = blockTrials(log);
    expect(r.index).toBe(3);
    expect(r.cm360).toBe(41.5);
    expect(r.seed).toBe(5);
    expect(r.degPerCount).toBe(0.012);
    expect(r.logId).toBe('blk-1');
    expect(r.unscored).toBe(cfg.unscored);
    expect(r.complete).toBe(true);
    expect(r.distanceDeg).toEqual(Array.from(ex.trials.distanceDeg.subarray(0, ex.trials.count)));
    expect(r.mtMs).toEqual(Array.from(ex.trials.mtMs.subarray(0, ex.trials.count)));
    expect(r.errDeg).toEqual(Array.from(ex.trials.errDeg.subarray(0, ex.trials.count)));
    expect(r.hit).toEqual(Array.from(ex.trials.hit.subarray(0, ex.trials.count)));
    expect(r.diag).toEqual(blockDiagnostics(log, ex, cfg.unscored).perFlick);
    const rt = ex.returns;
    expect(rt.count).toBe(cfg.flicks);
    expect(r.returns).toEqual({
      distanceDeg: Array.from(rt.distanceDeg.subarray(0, rt.count)),
      mtMs: Array.from(rt.mtMs.subarray(0, rt.count)),
      errDeg: Array.from(rt.errDeg.subarray(0, rt.count)),
      hit: Array.from(rt.hit.subarray(0, rt.count)),
    });
    // The estimate scores the record as the block is scored: flicks and returns, weighted.
    expect(blockScores([{ blocks: [r] }])[0].throughput).toBeCloseTo(blockThroughput(ex, cfg.unscored), 12);
    expect(blockThroughput(ex, cfg.unscored)).not.toBeCloseTo(scoredThroughput(ex.trials, cfg.unscored), 3);
    // Without the returns (synthetic data), the flicks alone.
    expect(blockScores([{ blocks: [{ ...r, returns: undefined }] }])[0].throughput).toBeCloseTo(scoredThroughput(ex.trials, cfg.unscored), 12);
    // Plain arrays and numbers: structured-clone and JSON safe.
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });
});

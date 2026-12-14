import { describe, expect, it } from 'vitest';
import { LogWriter, anglesTo } from '../sim';
import { finderThroughput } from './throughput';
import { FINDER_RULES, FinderBlock, blockConfig, warmupConfig, type BlockConfig } from './block';
import { blockThroughput, blockTrials, scoredMisses, scoredThroughput } from './trials';

const K = 0.01;

/** Plays a block through a LogWriter as a session would: log first, then the block. */
function playLogged(cfg: BlockConfig, count: number, off: (i: number) => number, back: (i: number) => number = () => 0) {
  const b = new FinderBlock(cfg);
  const w = new LogWriter<BlockConfig>(cfg);
  const move = (t: number, dx: number, dy: number) => {
    w.move(t, dx, dy);
    b.move(t, dx, dy);
  };
  const down = (t: number) => {
    w.down(t);
    b.down(t);
  };
  /** Moves onto the target (+ off deg along the flick) in `steps` moves 4 ms apart. */
  const glide = (t: number, o: number, steps: number): number => {
    const tg = b.targets()[0];
    const a = anglesTo(tg.x, tg.y, tg.z);
    const ay = a.yaw - b.aim.yaw;
    const ap = a.pitch - b.aim.pitch;
    const d = Math.hypot(ay, ap) || 1;
    const goalYaw = a.yaw + (ay / d) * o;
    const goalPitch = a.pitch + (ap / d) * o;
    for (let s = 1; s <= steps; s++) {
      const yaw = b.aim.yaw + (goalYaw - b.aim.yaw) / (steps - s + 1);
      const pitch = b.aim.pitch + (goalPitch - b.aim.pitch) / (steps - s + 1);
      move((t += 4), Math.round(-(yaw - b.aim.yaw) / K), Math.round(-(pitch - b.aim.pitch) / K));
    }
    return t;
  };
  // Each centre click is the return from the flick before, 150 ms and more after its click; `back`
  // is how far past the centre it lands. A block's last return ends it.
  let t = 0;
  for (let i = 0; i <= count; i++) {
    t = glide(t + 100, i === 0 ? 0 : back(i - 1), 5);
    down((t += 30));
    if (i === count) break;
    if (!b.outerShown) {
      // A missed return: onto the centre, and click it.
      t = glide(t + 50, 0, 5);
      down((t += 30));
    }
    t = glide(t + 100, off(i), 40);
    down((t += 20 + i));
  }
  return { block: b, log: w.finish() };
}

describe('per-trial extraction', () => {
  it('replays a block log to the same trials as the live block', () => {
    const cfg = blockConfig(21, K);
    const { block, log } = playLogged(cfg, cfg.flicks, (i) => (i % 3 === 0 ? 3 : 0.1 * (i % 5)), (i) => (i % 4 === 0 ? 2 : 0.1 * (i % 3)));
    const ex = blockTrials(log);
    const live = block.trials;
    expect(ex.trials.count).toBe(cfg.flicks);
    for (const key of ['spawnT', 'clickT', 'mtMs', 'distanceDeg', 'errDeg', 'hit', 'targetYaw', 'clickYaw'] as const) {
      expect(Array.from(ex.trials[key].subarray(0, ex.trials.count))).toEqual(Array.from(live[key].subarray(0, live.count)));
    }
    expect(ex.result).toEqual(block.result());
    expect(ex.result.complete).toBe(true);
  });

  it('takes only kind 1 as a click: a stray arcade kind is skipped, never a click', () => {
    const cfg = blockConfig(21, K);
    const { log } = playLogged(cfg, cfg.flicks, (i) => (i % 3 === 0 ? 3 : 0.1 * (i % 5)));
    // After every move, an event of kind 2, 3 or 4 at its time: as a click, each would shoot mid-glide.
    const evs: [t: number, kind: number, dx: number, dy: number][] = [];
    for (let i = 0; i < log.n; i++) {
      evs.push([log.t[i], log.kind[i], log.dx[i], log.dy[i]]);
      if (log.kind[i] === 0) evs.push([log.t[i], 2 + (i % 3), 0, 0]);
    }
    const stray = {
      cfg,
      n: evs.length,
      t: Float64Array.from(evs, (e) => e[0]),
      dx: Int32Array.from(evs, (e) => e[2]),
      dy: Int32Array.from(evs, (e) => e[3]),
      kind: Uint8Array.from(evs, (e) => e[1]),
    };
    const a = blockTrials(log);
    const b = blockTrials(stray);
    expect(b.trials.count).toBe(a.trials.count);
    for (const key of ['spawnT', 'clickT', 'mtMs', 'distanceDeg', 'errDeg', 'hit'] as const) {
      expect(Array.from(b.trials[key].subarray(0, b.trials.count))).toEqual(Array.from(a.trials[key].subarray(0, a.trials.count)));
    }
    expect(b.result).toEqual(a.result);
  });

  it('replays the returns too: one per flick, from the flick click to the next click', () => {
    const cfg = blockConfig(21, K);
    const { block, log } = playLogged(cfg, cfg.flicks, (i) => (i % 3 === 0 ? 3 : 0.1 * (i % 5)), (i) => (i % 4 === 0 ? 2 : 0.1 * (i % 3)));
    const ex = blockTrials(log);
    const rt = ex.returns;
    expect(rt.count).toBe(cfg.flicks);
    for (const key of ['spawnT', 'clickT', 'mtMs', 'distanceDeg', 'errDeg', 'hit', 'fromYaw', 'clickYaw'] as const) {
      expect(Array.from(rt[key].subarray(0, rt.count))).toEqual(Array.from(block.returns[key].subarray(0, rt.count)));
    }
    for (let i = 0; i < rt.count; i++) {
      expect(rt.spawnT[i]).toBe(ex.trials.clickT[i]);
      expect(rt.mtMs[i]).toBe(rt.clickT[i] - ex.trials.clickT[i]);
      expect(rt.fromYaw[i]).toBe(ex.trials.clickYaw[i]);
      expect(rt.targetYaw[i]).toBe(0);
      expect(rt.hit[i]).toBe(i % 4 === 0 ? 0 : 1);
    }
    expect(rt.errDeg[4]).toBeCloseTo(2, 1);
    // The missed returns were followed by a second click on the centre, which is no trial.
    expect(ex.returns.clickT[4]).toBeLessThan(ex.trials.spawnT[5]);
  });

  it('gives each trial its log span: the centre click that showed the target, and the click that ended it', () => {
    const cfg = blockConfig(4, K);
    const { log } = playLogged(cfg, cfg.flicks, () => 0);
    const ex = blockTrials(log);
    for (let i = 0; i < ex.trials.count; i++) {
      const s = ex.startIdx[i];
      const e = ex.endIdx[i];
      expect(log.kind[s]).toBe(1);
      expect(log.kind[e]).toBe(1);
      expect(log.t[s]).toBe(ex.trials.spawnT[i]);
      expect(log.t[e]).toBe(ex.trials.clickT[i]);
      for (let j = s + 1; j < e; j++) expect(log.kind[j]).toBe(0);
    }
  });

  it('movement time runs from appearance to click; misses carry their error', () => {
    const cfg = blockConfig(8, K);
    const { log } = playLogged(cfg, cfg.flicks, (i) => (i === 6 ? 4 : 0));
    const ex = blockTrials(log).trials;
    for (let i = 0; i < ex.count; i++) expect(ex.mtMs[i]).toBe(ex.clickT[i] - ex.spawnT[i]);
    expect(ex.hit[6]).toBe(0);
    expect(ex.errDeg[6]).toBeCloseTo(4, 1);
    expect(scoredMisses(ex, cfg.unscored)).toBe(1);
    expect(scoredMisses(ex, 7)).toBe(0);
  });

  it('a click too soon after the target appears is in the log but no trial, live and in replay', () => {
    const cfg = blockConfig(6, K);
    const b = new FinderBlock(cfg);
    const w = new LogWriter<BlockConfig>(cfg);
    const down = (t: number) => {
      w.down(t);
      return b.down(t);
    };
    down(10); // centre: the target appears
    expect(down(90)).toBe(false); // a double click
    const tg = b.targets()[0];
    const a = anglesTo(tg.x, tg.y, tg.z);
    const dx = Math.round(-a.yaw / K);
    const dy = Math.round(-a.pitch / K);
    w.move(200, dx, dy);
    b.move(200, dx, dy);
    expect(down(300)).toBe(true);
    const ex = blockTrials(w.finish());
    expect(ex.trials.count).toBe(1);
    expect(ex.trials.mtMs[0]).toBe(290);
    expect(ex.startIdx[0]).toBe(0);
    expect(ex.endIdx[0]).toBe(3);
    expect(Array.from(ex.trials.errDeg.subarray(0, 1))).toEqual(Array.from(b.trials.errDeg.subarray(0, 1)));
  });

  it('refuses a log played under other finder rules, which would replay to other trials', () => {
    const cfg = blockConfig(21, K);
    const { log } = playLogged(cfg, cfg.flicks, () => 0);
    expect(FINDER_RULES).toBeGreaterThan(1);
    expect(() => blockTrials({ ...log, cfg: { ...log.cfg, rules: 1 } })).toThrow('finder log of rules 1 cannot be replayed under rules 2');
    expect(() => blockTrials({ ...log, cfg: { ...log.cfg, rules: FINDER_RULES + 1 } })).toThrow();
    expect(blockTrials(log).result.complete).toBe(true);
  });

  it('a warm-up log replays too', () => {
    const cfg = warmupConfig(2, K, 45000);
    const { block, log } = playLogged(cfg, 12, () => 0);
    expect(blockTrials(log).trials.count).toBe(12);
    expect(blockTrials(log).result).toEqual({ ...block.result(), endedAtMs: 45000, complete: true });
  });
});

describe('block throughput', () => {
  it('is finderThroughput over the trials after the first K', () => {
    const cfg = blockConfig(9, K);
    const { log } = playLogged(cfg, cfg.flicks, (i) => 0.05 * ((i * 7) % 11) - 0.25);
    const tr = blockTrials(log).trials;
    const k = cfg.unscored;
    const n = tr.count - k;
    const expected = finderThroughput(n, tr.distanceDeg.subarray(k), tr.mtMs.subarray(k), tr.errDeg.subarray(k));
    expect(scoredThroughput(tr, k)).toBe(expected);
    expect(expected).toBeGreaterThan(0);
    // The unscored flicks change nothing.
    tr.mtMs[0] = 99999;
    expect(scoredThroughput(tr, k)).toBe(expected);
  });

  it('a block scores its flicks and its returns, each with its own spread and times, the returns at 0.3', () => {
    const cfg = blockConfig(9, K);
    const { log } = playLogged(cfg, cfg.flicks, (i) => 0.05 * ((i * 7) % 11) - 0.25, (i) => 0.08 * ((i * 5) % 7) - 0.24);
    const ex = blockTrials(log);
    const out = scoredThroughput(ex.trials, cfg.unscored);
    const back = scoredThroughput(ex.returns, cfg.unscored);
    expect(back).toBeGreaterThan(0);
    expect(back).not.toBe(out);
    expect(blockThroughput(ex, cfg.unscored)).toBe(0.7 * out + 0.3 * back);
    // The returns of the unscored flicks change nothing.
    ex.returns.mtMs[0] = 99999;
    expect(blockThroughput(ex, cfg.unscored)).toBe(0.7 * out + 0.3 * back);
  });

  it('is 0 with fewer than two scored trials', () => {
    const cfg = blockConfig(9, K);
    const { log } = playLogged(cfg, 5, () => 0);
    const tr = blockTrials(log).trials;
    expect(scoredThroughput(tr, 4)).toBe(0);
  });
});

import { describe, expect, it } from 'vitest';
import { blockConfig, warmupConfig } from './block';
import { PROFILES, SimPlayer, cmOf, dpcOf, reachFraction, type PlayerProfile } from './player';
import { blockTrials, scoredThroughput, type BlockLog } from './trials';

/** Mean of `f` over the scored flicks of `blocks` ideal blocks at `cm`. */
function ideal(p: PlayerProfile, cm: number, blocks: number): { mtMs: number; hit: number } {
  let mt = 0;
  let hit = 0;
  let n = 0;
  for (let seed = 1; seed <= blocks; seed++) {
    const { block } = new SimPlayer(p, seed, true).play(blockConfig(seed, dpcOf(p, cm)), { log: false });
    const tr = block.trials;
    for (let i = 0; i < tr.count; i++) {
      mt += tr.mtMs[i];
      hit += tr.hit[i];
      n++;
    }
  }
  return { mtMs: mt / n, hit: hit / n };
}

describe('simulated player', () => {
  it('plays the real block to its end at the mouse rate, to a log that replays to the same trials', () => {
    const p = PROFILES.arm;
    const cfg = blockConfig(5, dpcOf(p, 40));
    expect(cmOf(cfg, p.dpi)).toBeCloseTo(40, 9);
    const { block, log, endMs } = new SimPlayer(p, 3).play(cfg);
    expect(block.finished).toBe(true);
    expect(block.result()).toMatchObject({ flicks: cfg.flicks, complete: true });
    expect(endMs).toBe(block.result().endedAtMs);
    const l = log as BlockLog;
    // Times never go back; moves are whole counts on the 1 ms report grid; there are thousands of them.
    let moves = 0;
    let first = -1;
    for (let i = 0; i < l.n; i++) {
      if (i > 0) expect(l.t[i]).toBeGreaterThanOrEqual(l.t[i - 1]);
      if (l.kind[i] !== 0) continue;
      moves++;
      if (first < 0) first = l.t[i];
      const steps = (l.t[i] - first) / (1000 / p.pollHz);
      expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-6);
      expect(l.dx[i] !== 0 || l.dy[i] !== 0).toBe(true);
    }
    expect(moves).toBeGreaterThan(2000);
    const ex = blockTrials(l).trials;
    expect(ex.count).toBe(block.trials.count);
    expect(Array.from(ex.errDeg.subarray(0, ex.count))).toEqual(Array.from(block.trials.errDeg.subarray(0, ex.count)));
    expect(Array.from(ex.mtMs.subarray(0, ex.count))).toEqual(Array.from(block.trials.mtMs.subarray(0, ex.count)));
    // The returns replay too, every field: one per flick, from the flick's click (or a later click ignored as not yet a return).
    const rt = blockTrials(l).returns;
    expect(rt.count).toBe(cfg.flicks);
    for (const key of ['spawnT', 'clickT', 'mtMs', 'distanceDeg', 'errDeg', 'hit', 'fromYaw', 'fromPitch', 'targetYaw', 'targetPitch', 'clickYaw', 'clickPitch', 'radius'] as const) {
      expect(Array.from(rt[key].subarray(0, rt.count)), key).toEqual(Array.from(block.returns[key].subarray(0, rt.count)));
    }
    for (let i = 0; i < rt.count; i++) expect(rt.spawnT[i]).toBeGreaterThanOrEqual(block.trials.clickT[i]);
  });

  it('on a 125 Hz mouse reports every 8 ms, and still finishes the block', () => {
    const p = PROFILES.office;
    expect(p.pollHz).toBe(125);
    const { block, log } = new SimPlayer(p, 3).play(blockConfig(5, dpcOf(p, 34)));
    const l = log as BlockLog;
    expect(block.result().complete).toBe(true);
    let first = -1;
    let gap = Infinity;
    let last = -1;
    for (let i = 0; i < l.n; i++) {
      if (l.kind[i] !== 0) continue;
      if (first < 0) first = l.t[i];
      const steps = (l.t[i] - first) / 8;
      expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-6);
      if (last >= 0 && l.t[i] > last) gap = Math.min(gap, l.t[i] - last);
      last = l.t[i];
    }
    expect(gap).toBeCloseTo(8, 6);
  });

  it('is deterministic by profile and seed', () => {
    const p = PROFILES.wrist;
    const cfg = blockConfig(9, dpcOf(p, 30));
    const run = (seed: number) => Array.from((new SimPlayer(p, seed).play(cfg).log as BlockLog).t);
    expect(run(4)).toEqual(run(4));
    expect(run(4)).not.toEqual(run(5));
  });

  it('a fast sens costs accuracy and time: the floor in cm is a larger angle', () => {
    const fast = ideal(PROFILES.arm, 14, 40);
    const mid = ideal(PROFILES.arm, 60, 40);
    expect(fast.hit).toBeLessThan(mid.hit - 0.08);
    expect(fast.mtMs).toBeGreaterThan(mid.mtMs * 1.15);
  });

  it('a slow sens costs time once the hand runs out of pad, and little on a large pad', () => {
    const small = ideal(PROFILES.smallPad, 110, 40).mtMs / ideal(PROFILES.smallPad, 44, 40).mtMs;
    const large = ideal(PROFILES.largePad, 110, 40).mtMs / ideal(PROFILES.largePad, 44, 40).mtMs;
    expect(small).toBeGreaterThan(1.2);
    expect(large).toBeLessThan(1.1);
    expect(large).toBeGreaterThan(1);
  });

  it('starts a new sens degraded and recovers over the first flicks', () => {
    const p = PROFILES.arm;
    const early = { mt: 0, hit: 0 };
    const late = { mt: 0, hit: 0 };
    const blocks = 120;
    for (let seed = 1; seed <= blocks; seed++) {
      const player = new SimPlayer(p, seed);
      player.play(warmupConfig(seed + 500, dpcOf(p, p.currentCm), 8000), { log: false });
      const tr = player.play(blockConfig(seed, dpcOf(p, p.currentCm * 1.54)), { log: false }).block.trials;
      early.mt += tr.mtMs[0];
      early.hit += tr.hit[0];
      for (let i = 10; i < 20; i++) {
        late.mt += tr.mtMs[i] / 10;
        late.hit += tr.hit[i] / 10;
      }
    }
    expect(early.hit / blocks).toBeLessThan(late.hit / blocks - 0.1);
    expect(early.mt).toBeGreaterThan(late.mt * 1.03);
  });

  it('is better at its own sens than the same player without the familiarity bonus', () => {
    const p = PROFILES.pro;
    const plain: PlayerProfile = { ...p, familiarity: 0 };
    let own = 0;
    let none = 0;
    const blocks = 150;
    for (let seed = 1; seed <= blocks; seed++) {
      const cfg = blockConfig(seed, dpcOf(p, p.currentCm));
      own += scoredThroughput(new SimPlayer(p, seed).play(cfg, { log: false }).block.trials, cfg.unscored);
      none += scoredThroughput(new SimPlayer(plain, seed).play(cfg, { log: false }).block.trials, cfg.unscored);
    }
    expect(own / none).toBeGreaterThan(1.015);
    expect(own / none).toBeLessThan(1.1);
  });

  it('an ideal player ignores the session effects, so two seeds differ only by their noise', () => {
    const p = PROFILES.beginner;
    const a = ideal(p, 60, 20);
    const b = ideal({ ...p, familiarity: 0.5, warmGain: 0.5, lapseP: 0.5, strayP: 0.5, blockSigma: 0.5 }, 60, 20);
    expect(b).toEqual(a);
  });
});

describe('reachFraction', () => {
  it('is how far along a movement the hand meets its reach', () => {
    expect(reachFraction(0, 0, 10, 0, 5)).toBeCloseTo(0.5, 12);
    expect(reachFraction(3, 0, 4, 0, 5)).toBeCloseTo(0.5, 12);
    expect(reachFraction(0, 0, 3, 0, 5)).toBe(1);
    expect(reachFraction(5, 0, 1, 0, 5)).toBe(0);
    expect(reachFraction(0, 0, 0, 0, 5)).toBe(0);
    // Moving back inside from the limit is free.
    expect(reachFraction(4.9, 0, -3, 0, 5)).toBe(1);
  });
});

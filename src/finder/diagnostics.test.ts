import { describe, expect, it } from 'vitest';
import { LogWriter, mulberry32 } from '../sim';
import { turnAim } from '../sim/math';
import { FinderBlock, blockConfig, type BlockConfig } from './block';
import { PRIMARY_FROM_MS, SPREAD_MAX_MS, analyzeFlick, blockDiagnostics, type Movement } from './diagnostics';
import { blockTrials } from './trials';

/** One minimum-jerk submovement: `amp` deg along the flick, starting at `start` ms, lasting `dur` ms. */
interface Sub { start: number; dur: number; amp: number }

/** Position along the flick at time t (ms after spawn) for a sum of submovements. */
function along(subs: readonly Sub[], t: number): number {
  let p = 0;
  for (const s of subs) {
    const u = (t - s.start) / s.dur;
    const c = u <= 0 ? 0 : u >= 1 ? 1 : u;
    p += s.amp * (10 * c ** 3 - 15 * c ** 4 + 6 * c ** 5);
  }
  return p;
}

/**
 * A movement sampled every `pollMs` from spawn (t = 0) to `clickMs`, the aim moving along direction
 * `dirDeg` from (0, 0), quantised to whole counts of `k` deg as a mouse would; `tail` adds a constant
 * speed (deg/s) along the flick over the last `tailMs`.
 */
function synth(subs: readonly Sub[], clickMs: number, opts: { k?: number; pollMs?: number; phaseMs?: number; dirDeg?: number; tail?: number; tailMs?: number } = {}): Movement {
  const { k = 0.02, pollMs = 1, phaseMs = 0, dirDeg = 30, tail = 0, tailMs = 0 } = opts;
  const ux = Math.cos((dirDeg * Math.PI) / 180);
  const uy = Math.sin((dirDeg * Math.PI) / 180);
  const t = [0];
  const yaw = [0];
  const pitch = [0];
  let cx = 0;
  let cy = 0;
  for (let ms = phaseMs + pollMs; ms <= clickMs; ms += pollMs) {
    const extra = tail > 0 && ms > clickMs - tailMs ? (tail * (ms - (clickMs - tailMs))) / 1000 : 0;
    const p = along(subs, ms) + extra;
    // Whole counts so far, as LogWriter rounds each event.
    const nx = Math.round((p * ux) / k);
    const ny = Math.round((p * uy) / k);
    if (nx === cx && ny === cy) continue;
    cx = nx;
    cy = ny;
    t.push(ms);
    yaw.push(cx * k);
    pitch.push(cy * k);
  }
  return { n: t.length, t, yaw, pitch };
}

/** Target `dist` deg out along direction `dirDeg`. */
function target(dist: number, dirDeg = 30): { yaw: number; pitch: number } {
  return { yaw: dist * Math.cos((dirDeg * Math.PI) / 180), pitch: dist * Math.sin((dirDeg * Math.PI) / 180) };
}

function run(m: Movement, dist: number, clickMs: number, k = 0.02, dirDeg = 30) {
  const tg = target(dist, dirDeg);
  return analyzeFlick(m, 0, 0, tg.yaw, tg.pitch, clickMs, k);
}

describe('flick diagnostics on synthetic profiles', () => {
  it('one smooth primary that falls short: no correction, no overshoot, settle from its end to the click', () => {
    const subs = [{ start: 120, dur: 250, amp: 19.6 }];
    const d = run(synth(subs, 450), 20, 450);
    expect(d.moved).toBe(true);
    expect(d.corrections).toBe(0);
    expect(d.overshoot).toBe(false);
    // Minimum-jerk speed falls to 10% of its peak at 91.4% of the movement: 120 + 228 = 348 ms.
    expect(d.primaryEndMs).toBeGreaterThan(335);
    expect(d.primaryEndMs).toBeLessThan(365);
    expect(d.settleMs).toBeCloseTo(450 - d.primaryEndMs, 9);
    expect(d.peakSpeed).toBeGreaterThan(0.9 * ((1.875 * 19.6) / 0.25));
    expect(d.peakSpeed).toBeLessThan(1.02 * ((1.875 * 19.6) / 0.25));
    expect(d.clickSpeed).toBeLessThan(1);
  });

  it('an overshooting primary and one correction back', () => {
    const subs = [{ start: 100, dur: 240, amp: 21.2 }, { start: 400, dur: 150, amp: -1.2 }];
    const d = run(synth(subs, 600), 20, 600);
    expect(d.corrections).toBe(1);
    expect(d.overshoot).toBe(true);
    expect(d.primaryEndMs).toBeLessThan(400);
  });

  it('an undershoot and two corrections forward', () => {
    const subs = [{ start: 100, dur: 260, amp: 17.5 }, { start: 400, dur: 160, amp: 1.8 }, { start: 600, dur: 140, amp: 0.6 }];
    const d = run(synth(subs, 800), 20, 800);
    expect(d.corrections).toBe(2);
    expect(d.overshoot).toBe(false);
  });

  it('a correction that starts before the primary has stopped still counts (a speed minimum above zero)', () => {
    const subs = [{ start: 100, dur: 240, amp: 18 }, { start: 290, dur: 200, amp: 2 }];
    const d = run(synth(subs, 560), 20, 560);
    expect(d.corrections).toBe(1);
    expect(d.overshoot).toBe(false);
  });

  it('counts a correction the click cuts short', () => {
    const subs = [{ start: 100, dur: 240, amp: 18.5 }, { start: 420, dur: 200, amp: 1.5 }];
    const d = run(synth(subs, 530), 20, 530);
    expect(d.corrections).toBe(1);
    expect(d.clickSpeed).toBeGreaterThan(5);
  });

  it('click speed: the aim speed over the moves just before the click, deg/s', () => {
    const subs = [{ start: 50, dur: 200, amp: 15 }];
    const d = run(synth(subs, 400, { tail: 60, tailMs: 60, k: 0.005 }), 15, 400, 0.005);
    expect(d.clickSpeed).toBeGreaterThan(54);
    expect(d.clickSpeed).toBeLessThan(66);
  });

  it('click speed is right when the click falls part-way through a bin', () => {
    const subs = [{ start: 50, dur: 200, amp: 15 }];
    for (const click of [401, 402.5, 403.9]) {
      const d = run(synth(subs, click, { tail: 60, tailMs: 60, k: 0.005 }), 15, click, 0.005);
      expect(d.clickSpeed).toBeGreaterThan(56);
      expect(d.clickSpeed).toBeLessThan(64);
    }
  });

  it('leftover motion from the return, in the first 100 ms, is not taken for the primary', () => {
    expect(PRIMARY_FROM_MS).toBe(100);
    // The hand is still settling from the return (1.5 deg back, fast) when a 3 deg target appears.
    const subs = [{ start: 0, dur: 70, amp: -1.5 }, { start: 160, dur: 220, amp: 4.4 }];
    const d = run(synth(subs, 520, { k: 0.005 }), 3, 520, 0.005);
    expect(d.corrections).toBe(0);
    expect(d.primaryEndMs).toBeGreaterThan(300);
  });

  it('the same counts at 125 Hz polling and in another direction', () => {
    const subs = [{ start: 100, dur: 240, amp: 21.2 }, { start: 400, dur: 150, amp: -1.2 }];
    const d = run(synth(subs, 600, { pollMs: 8, dirDeg: 200 }), 20, 600, 0.02, 200);
    expect(d.corrections).toBe(1);
    expect(d.overshoot).toBe(true);
  });

  it('coarse counts at a high sens make no false corrections', () => {
    for (const k of [0.05, 0.11]) {
      const subs = [{ start: 100, dur: 250, amp: 19.6 }];
      const d = run(synth(subs, 480, { k }), 20, 480, k);
      expect(d.corrections).toBe(0);
    }
  });

  it('small slow corrections at a low sens are still seen', () => {
    const subs = [{ start: 80, dur: 220, amp: 9.4 }, { start: 380, dur: 150, amp: 0.6 }];
    const d = run(synth(subs, 600, { k: 0.004 }), 10, 600, 0.004);
    expect(d.corrections).toBe(1);
  });

  it('no movement at all: nothing moved, zero corrections, no overshoot', () => {
    const d = run({ n: 1, t: [0], yaw: [0], pitch: [0] }, 20, 300);
    expect(d.moved).toBe(false);
    expect(d.corrections).toBe(0);
    expect(d.overshoot).toBe(false);
    expect(d.clickSpeed).toBe(0);
  });
});

describe('flick diagnostics over a seeded sweep of sens and polling rates', () => {
  it('spreads a move over up to 20 ms, so one move per frame at 60-75 Hz is still one smooth flick', () => {
    expect(SPREAD_MAX_MS).toBe(20);
  });

  it('never finds a correction in one smooth movement, and finds every clear one (peak >= max(8, 150 x degPerCount) deg/s, after the primary)', () => {
    const rng = mulberry32(1);
    let total = 0;
    for (const k of [0.004, 0.01, 0.03, 0.06, 0.11]) {
      // 1 kHz, 500 Hz, 125 Hz, and one move per frame at 75 Hz and 60 Hz, at a random phase.
      for (const pollMs of [1, 2, 8, 13.333, 16.667]) {
        let clear = 0;
        let found = 0;
        for (let i = 0; i < 40; i++) {
          const dist = 3 * Math.exp(Math.log(35 / 3) * rng());
          const dur = 150 + 200 * rng() * (0.4 + dist / 35);
          const one = [{ start: 80, dur, amp: dist * (0.95 + 0.04 * rng()) }];
          const click1 = 80 + dur + 100;
          const phaseMs = pollMs > 2 ? pollMs * rng() : 0;
          expect(run(synth(one, click1, { k, pollMs, phaseMs, dirDeg: 360 * rng() }), dist, click1, k).corrections).toBe(0);
          const amp = Math.max(0.2, dist * 0.05 * (0.5 + rng()));
          const cDur = 100 + 100 * rng();
          const after = 40 * rng();
          const peak = (1.875 * amp) / (cDur / 1000);
          if (peak < Math.max(8, 150 * k)) continue;
          const two = [{ start: 80, dur, amp: dist - amp }, { start: 80 + dur + after, dur: cDur, amp }];
          const click2 = 80 + dur + after + cDur + 60;
          clear++;
          if (run(synth(two, click2, { k, pollMs, phaseMs, dirDeg: 0 }), dist, click2, k, 0).corrections === 1) found++;
        }
        expect(found).toBe(clear);
        total += clear;
      }
    }
    expect(total).toBeGreaterThan(100);
  });
});

describe('block diagnostics', () => {
  it('reads the move stream of a block log and averages the scored flicks', () => {
    const k = 0.01;
    const cfg: BlockConfig = blockConfig(31, k, 8, 2);
    const block = new FinderBlock(cfg);
    const w = new LogWriter<BlockConfig>(cfg);
    let t = 0;
    for (let i = 0; i < cfg.flicks; i++) {
      w.down((t += 50));
      block.down(t);
      const tg = block.targets()[0];
      const yaw = Math.atan2(-tg.x, -tg.z) * (180 / Math.PI);
      const pitch = Math.asin((tg.y - 2.6) / 14) * (180 / Math.PI);
      const fromYaw = block.aim.yaw;
      const fromPitch = block.aim.pitch;
      const dy = yaw - fromYaw;
      const dp = pitch - fromPitch;
      const dist = Math.hypot(dy, dp);
      // Odd flicks: overshoot by 0.6 deg then come back (one correction); even: land short and click.
      const over = i % 2 === 1;
      const subs = over ? [{ start: 80, dur: 220, amp: dist + 0.6 }, { start: 360, dur: 140, amp: -0.6 }] : [{ start: 80, dur: 220, amp: dist - 0.2 }];
      const spawn = t;
      const end = over ? 560 : 400;
      const aim = { yaw: fromYaw, pitch: fromPitch };
      let ms = 0;
      for (ms = 1; ms <= end; ms++) {
        const p = along(subs, ms);
        const goalYaw = fromYaw + (dy / dist) * p;
        const goalPitch = fromPitch + (dp / dist) * p;
        const mx = Math.round(-(goalYaw - aim.yaw) / k);
        const my = Math.round(-(goalPitch - aim.pitch) / k);
        if (mx === 0 && my === 0) continue;
        w.move(spawn + ms, mx, my);
        block.move(spawn + ms, mx, my);
        turnAim(aim, mx, my, k);
      }
      t = spawn + end;
      w.down(t);
      block.down(t);
      // Back to the centre for the next one.
      const back = { x: Math.round(block.aim.yaw / k), y: Math.round(block.aim.pitch / k) };
      w.move((t += 100), back.x, back.y);
      block.move(t, back.x, back.y);
    }
    const log = w.finish();
    const ex = blockTrials(log);
    expect(ex.trials.count).toBe(cfg.flicks);
    const d = blockDiagnostics(log, ex, cfg.unscored);
    expect(d.flicks).toBe(6);
    expect(d.corrections).toBeCloseTo(0.5, 9);
    expect(d.overshootShare).toBeCloseTo(0.5, 9);
    expect(d.clickSpeed).toBeLessThan(2);
    expect(d.settleMs).toBeGreaterThan(50);
    expect(d.perFlick).toHaveLength(6);
    expect(d.perFlick.map((f) => f.corrections)).toEqual([0, 1, 0, 1, 0, 1]);
  });
});

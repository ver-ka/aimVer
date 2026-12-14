import { describe, expect, it } from 'vitest';
import { gridMoveRangeDeg } from '../drills/gridshot';
import { anglesTo } from '../math';
import { resolveParams, waveRadius } from '../params';
import { Run } from '../run';
import { TICK_MS, type DrillId, type DrillLogic, type RunConfig, type RunResult, type Target } from '../types';
import { goldTarget } from './streams';
import {
  BIG_MS,
  BIG_MUL,
  KO_LIFETIME_MS,
  LEVEL_MS,
  MIN_WARN_MS,
  MIRROR_SCALE,
  MISS_DAMAGE,
  OVERTIME_DAMAGE_MUL,
  SHRINK_LIFETIME_MS,
  SHRINK_TO,
  SIZE_FLOOR,
  STANDING_ALIVE,
  TELEGRAPH_MS,
  TINY_MUL,
} from './tuning';
import { ATTACK_KINDS, attacksFor, type ArcadeWin, type AttackKind, type Incoming, type Level, type PowerUp } from './types';

const SEED = 11;
const EPS = 1e-9;

/** A 20 s arcade run of `drill` with default params, as a room's round makes it. */
const arcadeCfg = (drill: DrillId, win: ArcadeWin, slot = 0, roster = 2): RunConfig => ({
  drill,
  seed: SEED,
  durationMs: 20000,
  degPerCount: 0.001,
  params: resolveParams(drill),
  arcade: { v: 1, win, slot, roster },
});

const atk = (kind: AttackKind, sentMs: number, seq = 1, level: Level = 1, from = 1): Incoming => ({ from, seq, kind, level, sentMs });

/** Counts that turn `run`'s aim onto (yaw, pitch), the horizontal ones reversed while mirrored. */
function countsTo(run: Run, yaw: number, pitch: number): [dx: number, dy: number] {
  const k = run.cfg.degPerCount;
  const sign = run.arcade?.mirrored() ? -1 : 1;
  return [sign * Math.round(-(yaw - run.aim.yaw) / k), Math.round(-(pitch - run.aim.pitch) / k)];
}

/** Brings `run` to `t` and turns its aim onto target `tg` (the first listed if none), offset by `up` degrees of pitch. */
function aimOn(run: Run, t: number, tg?: Target, up = 0): void {
  run.advance(t);
  const target = tg ?? run.targets()[0];
  const a = anglesTo(target.x, target.y, target.z);
  const [dx, dy] = countsTo(run, a.yaw, a.pitch + up);
  run.move(t, dx, dy);
}

/** Aims at `tg` (the first listed if none) at `t` and clicks. True if it hit. */
function shoot(run: Run, t: number, tg?: Target): boolean {
  aimOn(run, t, tg);
  return run.down(t);
}

const yawOf = (tg: Target): number => anglesTo(tg.x, tg.y, tg.z).yaw;

/**
 * The first seed from SEED on whose first gold hit rolls `want` (any power-up if null), with the run
 * stopped just after that hit: targets()[0] is shot every 50 ms.
 */
function goldRun(drill: DrillId, win: ArcadeWin, want: PowerUp | null, params?: RunConfig['params']): { run: Run; t: number } {
  for (let seed = SEED; seed < SEED + 400; seed++) {
    const run = new Run({ ...arcadeCfg(drill, win), seed, durationMs: 60000, ...(params ? { params } : {}) });
    const a = run.arcade!;
    for (let t = 50; t < 30000 && !run.finished; t += 50) {
      shoot(run, t);
      if (a.counts.golds === 0) continue;
      if (want === null || a.lastPowerUp === want) return { run, t };
      break;
    }
  }
  throw new Error(`no seed rolls ${want} on ${drill}`);
}

/** One logged event, as a session would log it. */
type Ev =
  | { t: number; kind: 'move'; dx: number; dy: number }
  | { t: number; kind: 'down' }
  | { t: number; kind: 'target'; slot: number }
  | { t: number; kind: 'incoming'; a: Incoming }
  | { t: number; kind: 'stop' };

function apply(run: Run, ev: Ev): void {
  switch (ev.kind) {
    case 'move':
      run.move(ev.t, ev.dx, ev.dy);
      break;
    case 'down':
      run.down(ev.t);
      break;
    case 'target':
      run.target(ev.t, ev.slot);
      break;
    case 'incoming':
      run.incoming(ev.t, ev.a);
      break;
    case 'stop':
      run.stop(ev.t);
      break;
  }
}

/**
 * A live arcade run with a frame loop: before each event the run is advanced to a frame time at or
 * before it, as the play page does. Clicking drills shoot the first listed target every 152 ms (every
 * fifth 3 deg high); tracking follows its target every 8 ms with a 600 ms slip every 3 s. Six attacks
 * of the drill's kinds arrive, the target changes once, and a knockout stops at 15 s.
 */
function liveRun(cfg: RunConfig): { run: Run; evs: Ev[] } {
  const run = new Run(cfg);
  const evs: Ev[] = [];
  const log = (ev: Ev): void => {
    run.advance(ev.t - 1.5);
    evs.push(ev);
    apply(run, ev);
  };
  const kinds = attacksFor(cfg.drill);
  const arrivals = new Map<number, Incoming>();
  for (let i = 0; i < 6; i++) {
    // On the 8 ms grid the script runs on.
    const sentMs = 1000 + i * 1704;
    arrivals.set(sentMs + 400, atk(kinds[i % kinds.length], sentMs, i + 1, ((i % 4) + 1) as Level, 1 + (i % 2)));
  }
  const tracking = cfg.drill === 'tracking';
  let clicks = 0;
  for (let t = 8; t < cfg.durationMs && !run.finished; t += 8) {
    const a = arrivals.get(t);
    if (a) log({ t, kind: 'incoming', a });
    if (t === 7000) log({ t: 7001, kind: 'target', slot: 2 });
    if (t === 15000 && cfg.arcade!.win === 'knockout') {
      log({ t, kind: 'stop' });
      break;
    }
    run.advance(t);
    const tg = run.targets()[0];
    if (!tg) continue;
    if (tracking) {
      const g = anglesTo(tg.x, tg.y, tg.z);
      const [dx, dy] = countsTo(run, g.yaw, g.pitch + (t % 3000 >= 2400 ? 6 : 0));
      log({ t, kind: 'move', dx, dy });
    } else if (t % 152 === 0) {
      clicks++;
      const g = anglesTo(tg.x, tg.y, tg.z);
      const [dx, dy] = countsTo(run, g.yaw, g.pitch + (clicks % 5 === 0 ? 3 : 0));
      log({ t, kind: 'move', dx, dy });
      log({ t, kind: 'down' });
    }
  }
  run.advance(cfg.durationMs);
  return { run, evs };
}

/** The logged events alone, then the end, as the server's replay applies them. */
function replayed(cfg: RunConfig, evs: readonly Ev[]): Run {
  const run = new Run(cfg);
  for (const ev of evs) apply(run, ev);
  run.advance(cfg.durationMs);
  return run;
}

const snapshot = (run: Run): { result: RunResult } & Record<string, unknown> => {
  const a = run.arcade!;
  return {
    result: run.result(),
    sends: a.sends.map((s) => ({ ...s })),
    counts: { ...a.counts },
    health: a.health,
    combo: a.combo,
    bestCombo: a.bestCombo,
  };
};

describe('Run with the arcade layer', () => {
  it('the same events replay to the same result, sends and standing twice', () => {
    for (const win of ['score', 'knockout'] as const) {
      for (const drill of ['gridshot', 'flicks', 'precision', 'tracking', 'clusters'] as const) {
        if (win === 'knockout' && drill === 'clusters') continue;
        const cfg = arcadeCfg(drill, win, 0, 3);
        const { run, evs } = liveRun(cfg);
        const live = snapshot(run);
        const first = snapshot(replayed(cfg, evs));
        const second = snapshot(replayed(cfg, evs));
        expect(first).toStrictEqual(live);
        expect(second).toStrictEqual(first);
        // The script did something: attacks went out, and some arrived and counted.
        expect(run.arcade!.counts.sends + run.arcade!.counts.blocks).toBeGreaterThan(0);
        expect(run.arcade!.counts.lands + run.arcade!.counts.blocks + run.arcade!.counts.shrugs).toBeGreaterThan(0);
        expect(run.arcade!.sends.every((s) => s.to === (s.sentMs < 7001 ? 1 : 2))).toBe(true);
        if (win === 'knockout') {
          expect(live.result.standing).toBeTypeOf('number');
          expect(live.result.endedAtMs).toBeLessThanOrEqual(15000);
        } else expect('standing' in live.result).toBe(false);
      }
    }
  });

  it('mirror flips the horizontal turn only while active', () => {
    const run = new Run(arcadeCfg('gridshot', 'score'));
    const k = run.cfg.degPerCount;
    const land = TELEGRAPH_MS;
    const until = land + LEVEL_MS[0] * MIRROR_SCALE;
    run.incoming(0, atk('mirror', 0));
    const turn = (t: number): number => {
      const yaw = run.aim.yaw;
      run.move(t, 10, 0);
      return run.aim.yaw - yaw;
    };
    expect(turn(land - 2)).toBeCloseTo(-10 * k, 12);
    expect(turn(land)).toBeCloseTo(10 * k, 12);
    expect(turn(until - 2)).toBeCloseTo(10 * k, 12);
    expect(turn(until)).toBeCloseTo(-10 * k, 12);
    expect(turn(until + 1000)).toBeCloseTo(-10 * k, 12);
    // Pitch is never mirrored.
    const pitch = run.aim.pitch;
    run.incoming(until + 1000, atk('mirror', until + 1000, 2));
    run.move(until + 1000 + TELEGRAPH_MS, 0, 10);
    expect(run.arcade!.mirrored()).toBe(true);
    expect(run.aim.pitch - pitch).toBeCloseTo(-10 * k, 12);
  });

  it('tiny and big change the radius of targets spawned during them, not live ones', () => {
    // Radius 0.4 keeps big under the gridshot cap (1.3 / 2.2), so its full effect shows.
    const params = { ...resolveParams('gridshot'), radius: 0.4 };
    const run = new Run({ ...arcadeCfg('gridshot', 'score'), params });
    run.incoming(0, atk('tiny', 0));
    run.advance(TELEGRAPH_MS);
    expect(run.targets().map((tg) => tg.r)).toEqual([0.4, 0.4, 0.4]);
    const live = run.targets().map((tg) => tg.id);
    expect(shoot(run, TELEGRAPH_MS + 100)).toBe(true);
    const sizes = (): Map<number, number> => new Map(run.targets().map((tg) => [tg.id, tg.r]));
    const check = (tiny: readonly number[]): void => {
      for (const [id, r] of sizes()) expect(r).toBeCloseTo(tiny.includes(id) ? 0.4 * TINY_MUL : 0.4, 12);
    };
    // The new target is tiny at once and stays so; the two that were live keep their size.
    const tinyId = run.targets().find((tg) => !live.includes(tg.id))!.id;
    check([tinyId]);
    run.advance(TELEGRAPH_MS + 500);
    check([tinyId]);
    // After tiny ends, a new target is full size; the tiny one stays tiny until it goes.
    const end = TELEGRAPH_MS + LEVEL_MS[0];
    expect(shoot(run, end + 10, run.targets().find((tg) => tg.id !== tinyId))).toBe(true);
    check([tinyId]);

    // Big: a target spawned after the gold hit that rolled it is BIG_MUL times; the earlier ones are not.
    const { run: b, t } = goldRun('gridshot', 'score', 'big', params);
    expect(b.arcade!.bigUntil).toBe(t + BIG_MS);
    const before = b.targets().map((tg) => tg.id);
    expect(b.targets().every((tg) => tg.r === 0.4)).toBe(true);
    expect(shoot(b, t + 50)).toBe(true);
    for (const tg of b.targets()) expect(tg.r).toBeCloseTo(before.includes(tg.id) ? 0.4 : 0.4 * BIG_MUL, 12);
  });

  it('tiny scales the live tracking target and the live clusters wave', () => {
    const tp = resolveParams('tracking');
    const tr = new Run(arcadeCfg('tracking', 'score'));
    tr.incoming(0, atk('tiny', 0));
    tr.advance(TELEGRAPH_MS - TICK_MS);
    expect(tr.targets()[0].r).toBe(tp.radius);
    tr.advance(TELEGRAPH_MS);
    expect(tr.targets()[0].r).toBeCloseTo(tp.radius * TINY_MUL, 12);
    tr.advance(TELEGRAPH_MS + LEVEL_MS[0] - TICK_MS);
    expect(tr.targets()[0].r).toBeCloseTo(tp.radius * TINY_MUL, 12);
    tr.advance(TELEGRAPH_MS + LEVEL_MS[0]);
    expect(tr.targets()[0].r).toBe(tp.radius);

    // Clusters: the live wave shrinks, and so does the next wave when it shows during tiny.
    const cp = resolveParams('clusters');
    const cl = new Run(arcadeCfg('clusters', 'score'));
    cl.incoming(0, atk('tiny', 0, 1, 4));
    cl.advance(TELEGRAPH_MS - TICK_MS);
    for (const tg of cl.targets()) expect(tg.r).toBe(waveRadius(cp, 0));
    cl.advance(TELEGRAPH_MS);
    for (const tg of cl.targets()) expect(tg.r).toBeCloseTo(waveRadius(cp, 0) * TINY_MUL, 12);
    let t = TELEGRAPH_MS + 10;
    for (let n = cl.targets().length; n > 0; n--, t += 10) expect(shoot(cl, t)).toBe(true);
    expect(cl.liveHits()).toBe(cp.total / 3);
    for (const tg of cl.targets()) expect(tg.r).toBeCloseTo(waveRadius(cp, 1) * TINY_MUL, 12);
    cl.advance(TELEGRAPH_MS + LEVEL_MS[3]);
    for (const tg of cl.targets()) expect(tg.r).toBe(waveRadius(cp, 1));
  });

  it('tiny with shrink never goes below 0.5×', () => {
    const p = resolveParams('gridshot');
    /** The smallest and the last radius of the target spawned by a hit at 3100, over its life, under `kinds` (all landing at 3000). */
    const lifeOf = (kinds: readonly AttackKind[]): { min: number; last: number; lifeMs: number } => {
      const run = new Run(arcadeCfg('gridshot', 'score'));
      kinds.forEach((kind, i) => run.incoming(0, atk(kind, 0, i + 1, 4)));
      run.advance(TELEGRAPH_MS + 100);
      const old = run.targets().map((tg) => tg.id);
      expect(shoot(run, TELEGRAPH_MS + 100)).toBe(true);
      const id = run.targets().find((tg) => !old.includes(tg.id))!.id;
      let min = Infinity;
      let last = 0;
      let t = TELEGRAPH_MS + 100;
      for (;;) {
        const tg = run.targets().find((x) => x.id === id);
        if (!tg) break;
        min = Math.min(min, tg.r);
        last = tg.r;
        t += TICK_MS;
        run.advance(t);
      }
      return { min, last, lifeMs: t - (TELEGRAPH_MS + 100) };
    };
    const both = lifeOf(['tiny', 'shrink']);
    expect(both.min).toBeGreaterThanOrEqual(p.radius * SIZE_FLOOR - EPS);
    expect(both.last).toBeCloseTo(p.radius * SIZE_FLOOR, 12);
    expect(Math.abs(both.lifeMs - SHRINK_LIFETIME_MS)).toBeLessThanOrEqual(TICK_MS);
    // Shrink alone has no floor: it reaches SHRINK_TO of full size.
    const alone = lifeOf(['shrink']);
    expect(alone.last).toBeCloseTo(p.radius * (1 - ((1 - SHRINK_TO) * (Math.ceil(SHRINK_LIFETIME_MS / TICK_MS) - 1)) / Math.ceil(SHRINK_LIFETIME_MS / TICK_MS)), 12);
    expect(alone.last).toBeLessThan(p.radius * SIZE_FLOOR);
  });

  it('big never makes a gridshot target overlap a neighbour', () => {
    for (const radius of [0.5, 0.59]) {
      const p = { ...resolveParams('gridshot'), radius };
      const cap = Math.min(p.spacingX, p.spacingY) / 2.2;
      expect(radius * BIG_MUL).toBeGreaterThan(cap);
      const { run, t } = goldRun('gridshot', 'score', 'big', p);
      let big = 0;
      for (let at = t + 50; at < t + BIG_MS + 1000; at += 50) {
        shoot(run, at);
        for (const tg of run.targets()) {
          expect(tg.r).toBeLessThanOrEqual(cap);
          if (tg.r > radius) big++;
        }
      }
      expect(big).toBeGreaterThan(0);
    }
  });

  it('drift moves targets spawned during it, within gridMoveRangeDeg on gridshot', () => {
    const p = resolveParams('gridshot');
    const range = gridMoveRangeDeg(p);
    expect(range).toBeGreaterThan(0);
    const run = new Run(arcadeCfg('gridshot', 'score'));
    run.incoming(0, atk('drift', 0, 1, 4));
    run.advance(TELEGRAPH_MS + 100);
    const still = new Map(run.targets().map((tg) => [tg.id, yawOf(tg)]));
    expect(shoot(run, TELEGRAPH_MS + 100)).toBe(true);
    const mover = run.targets().find((tg) => !still.has(tg.id))!;
    const from = yawOf(mover);
    let moved = 0;
    for (let t = TELEGRAPH_MS + 100; t < TELEGRAPH_MS + 2000; t += TICK_MS) {
      run.advance(t);
      const off = Math.abs(yawOf(mover) - from);
      expect(off).toBeLessThanOrEqual(range + EPS);
      moved = Math.max(moved, off);
      for (const tg of run.targets()) if (still.has(tg.id)) expect(yawOf(tg)).toBeCloseTo(still.get(tg.id)!, 9);
    }
    expect(moved).toBeCloseTo(range, 6);
    // Spawned after drift ended: still, while the drifting target keeps sliding.
    const end = TELEGRAPH_MS + LEVEL_MS[3];
    run.advance(end + 10);
    const before = new Set(run.targets().map((tg) => tg.id));
    expect(shoot(run, end + 10, run.targets().find((tg) => tg.id !== mover.id))).toBe(true);
    const late = run.targets().find((tg) => !before.has(tg.id))!;
    const span = (tg: Target): { lo: number; hi: number } => ({ lo: yawOf(tg), hi: yawOf(tg) });
    const l = span(late);
    const m = span(mover);
    for (let t = end + 10; t < end + 1000; t += TICK_MS) {
      run.advance(t);
      l.lo = Math.min(l.lo, yawOf(late));
      l.hi = Math.max(l.hi, yawOf(late));
      m.lo = Math.min(m.lo, yawOf(mover));
      m.hi = Math.max(m.hi, yawOf(mover));
    }
    expect(l.hi - l.lo).toBeLessThan(EPS);
    expect(m.hi - m.lo).toBeCloseTo(2 * range, 6);
  });

  it('drift never makes two gridshot targets overlap, with big or without', () => {
    const p = resolveParams('gridshot');
    /** The least gap between two live targets' surfaces (centre distance less both radii). */
    const leastGap = (list: readonly Target[]): number => {
      let gap = Infinity;
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i];
          const b = list[j];
          gap = Math.min(gap, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) - (a.r + b.r));
        }
      }
      return gap;
    };
    /**
     * At `from` a level-4 drift arrives past its telegraph, so it lands MIN_WARN_MS later (nothing is
     * shot meanwhile, so no full meter blocks it) and lasts all of the shooting: from its landing every
     * live slot is shot in turn every 40 ms for 6 s, then the run goes on 2 s. Every tick and every
     * spawn is checked. Returns the least gap and how many big targets spawned.
     */
    const play = (run: Run, from: number): { gap: number; big: number } => {
      let gap = Infinity;
      let big = 0;
      let k = 0;
      const a = run.arcade!;
      const lands = a.counts.lands;
      run.incoming(from, atk('drift', from - TELEGRAPH_MS, 100, 4));
      const landed = from + MIN_WARN_MS;
      for (let t = from; t < landed + 8000; t += TICK_MS) {
        run.advance(t);
        if (t === landed) {
          expect(a.counts.lands).toBe(lands + 1);
          expect(a.activeUntil[ATTACK_KINDS.indexOf('drift')]).toBe(landed + LEVEL_MS[3]);
        }
        gap = Math.min(gap, leastGap(run.targets()));
        if (t >= landed && t - landed < 6000 && (t - landed) % 40 === 0) {
          const list = run.targets();
          expect(shoot(run, t, list[k++ % list.length])).toBe(true);
          gap = Math.min(gap, leastGap(run.targets()));
          for (const tg of run.targets()) if (tg.r > p.radius) big++;
        }
      }
      expect(a.counts.blocks).toBe(0);
      return { gap, big };
    };

    // Drift and big together, over every seed below SEED + 300 whose first gold rolls big.
    let runs = 0;
    let bigs = 0;
    let closest = Infinity;
    for (let seed = 1; seed < SEED + 300 && runs < 12; seed++) {
      const run = new Run({ ...arcadeCfg('gridshot', 'score'), seed, durationMs: 60000 });
      const a = run.arcade!;
      let t = 50;
      for (; t < 20000 && a.counts.golds === 0; t += 50) shoot(run, t);
      if (a.lastPowerUp !== 'big') continue;
      runs++;
      const { gap, big } = play(run, t);
      expect(gap).toBeGreaterThanOrEqual(0);
      closest = Math.min(closest, gap);
      bigs += big;
    }
    expect(runs).toBe(12);
    expect(bigs).toBeGreaterThan(1000);
    // Big drifting neighbours do come close: the check has teeth.
    expect(closest).toBeLessThan(0.05);

    // Drift alone: the runs whose gold hits never rolled big (every run is checked all the same).
    let alone = 0;
    for (let seed = 1; seed <= 200 && alone < 6; seed++) {
      const run = new Run({ ...arcadeCfg('gridshot', 'score'), seed, durationMs: 60000 });
      const { gap, big } = play(run, 1000);
      expect(gap).toBeGreaterThanOrEqual(0);
      if (run.arcade!.bigUntil === 0) {
        expect(big).toBe(0);
        alone++;
      }
    }
    expect(alone).toBe(6);
  });

  it('knockout: expiries are misses that cost health, and the run ends at 0 with endedAtMs on that tick', () => {
    const cfg: RunConfig = { ...arcadeCfg('gridshot', 'knockout'), durationMs: 2_000_000 };
    const run = new Run(cfg);
    const a = run.arcade!;
    const n = resolveParams('gridshot').live;
    // The staggered slot n - 1 goes first, at its lifetime less its head start.
    const life = Math.ceil(KO_LIFETIME_MS.gridshot / TICK_MS);
    const first = (life - Math.floor(((n - 1) * life) / n)) * TICK_MS;
    let shots = 0;
    let health = a.health;
    let firstAt = -1;
    let T = 0;
    while (!run.finished) {
      T += TICK_MS;
      run.advance(T);
      const s = run.liveShots();
      if (s > shots && firstAt < 0) firstAt = T;
      const lost = (s - shots) * MISS_DAMAGE.gridshot * (T >= cfg.durationMs / 2 ? OVERTIME_DAMAGE_MUL : 1);
      expect(a.health).toBeCloseTo(Math.max(0, health - lost), 9);
      shots = s;
      health = a.health;
    }
    expect(firstAt).toBe(first);
    expect(a.over).toBe(true);
    expect(a.health).toBe(0);
    expect(T).toBeLessThan(cfg.durationMs / 2);
    const r = run.result();
    expect(r.endedAtMs).toBe(T);
    expect(r.standing).toBe(T);
    expect(r.hits).toBe(0);
    expect(r.shots).toBe(shots);
    let h = 100;
    let misses = 1;
    while (h - MISS_DAMAGE.gridshot > 0) {
      h -= MISS_DAMAGE.gridshot;
      misses++;
    }
    expect(shots).toBe(misses);
    // Nothing after the knockout reaches the run.
    expect(run.down(T + 10)).toBe(false);
    expect(run.result()).toEqual(r);
  });

  it('stop(t) ends the run at the tick at or before t, and result().standing is alive', () => {
    const run = new Run(arcadeCfg('gridshot', 'knockout'));
    shoot(run, 1000);
    aimOn(run, 1500, undefined, 3.1);
    expect(run.down(1500)).toBe(false);
    run.stop(5001);
    expect(run.finished).toBe(true);
    expect(run.arcade!.stopped).toBe(true);
    const r = run.result();
    expect(r.endedAtMs).toBe(5000);
    expect(run.arcade!.health).toBeLessThan(100);
    expect(r.standing).toBe(STANDING_ALIVE + Math.round(run.arcade!.health * 100));
    expect(run.down(5002)).toBe(false);
    expect(run.result()).toEqual(r);

    // A stop is the end even in score race, where there is no standing.
    const s = new Run(arcadeCfg('flicks', 'score'));
    s.stop(4999.5);
    expect(s.finished).toBe(true);
    expect(s.result().endedAtMs).toBe(4998);
    expect('standing' in s.result()).toBe(false);
  });

  it('gold: isGold(id) equals goldTarget(seed, drill, id); a gold hit fires a power-up', () => {
    for (const drill of ['gridshot', 'flicks', 'precision', 'clusters'] as const) {
      // A seed with a gold target among the first 100 (clusters has only 150 in all).
      let seed = SEED;
      while (!Array.from({ length: 100 }, (_, i) => i + 1).some((id) => goldTarget(seed, drill, id))) seed++;
      const run = new Run({ ...arcadeCfg(drill, 'score'), seed });
      const a = run.arcade!;
      let golds = 0;
      for (let t = 50; t < 19000 && a.counts.golds === 0; t += 50) {
        run.advance(t);
        for (const tg of run.targets()) expect(run.isGold(tg.id)).toBe(goldTarget(seed, drill, tg.id));
        const tg = run.targets()[0];
        if (!tg) continue;
        const gold = run.isGold(tg.id);
        expect(shoot(run, t, tg)).toBe(true);
        if (gold) golds++;
        expect(a.counts.golds).toBe(golds);
      }
      expect(golds).toBe(1);
      expect(a.lastPowerUp).not.toBeNull();
    }
    // Tracking: gold while in an uncollected window, whatever the id; plain runs have none.
    const tr = new Run(arcadeCfg('tracking', 'score'));
    let seen = false;
    for (let t = 100; t < 19000; t += 100) {
      tr.advance(t);
      expect(tr.isGold(0)).toBe(tr.arcade!.isGold(123));
      seen ||= tr.isGold(0);
    }
    expect(seen).toBe(true);
    const plain = new Run({ drill: 'gridshot', seed: SEED, durationMs: 5000, degPerCount: 0.001 });
    for (let id = 0; id < 200; id++) expect(plain.isGold(id)).toBe(false);
  });

  it("incoming before the sim time is applied at the sim's current time", () => {
    const run = new Run(arcadeCfg('gridshot', 'score'));
    run.advance(5000);
    run.incoming(4000, atk('tiny', 1500));
    // Past its telegraph: MIN_WARN_MS after the sim's time, not after 4000.
    expect(run.arcade!.queue[0].landAt).toBe(5000 + MIN_WARN_MS);
    run.advance(6000 + TICK_MS);
    expect(run.arcade!.activeUntil[0]).toBe(6000 + LEVEL_MS[0]);

    // A click between ticks moves the sim's time to the click.
    const c = new Run(arcadeCfg('gridshot', 'score'));
    c.down(5001);
    c.incoming(5000.5, atk('tiny', 1500));
    expect(c.arcade!.queue[0].landAt).toBe(5001 + MIN_WARN_MS);
    // A later one waits for its own landing; the first landed once the sim's time passed its landAt.
    c.incoming(6002, atk('fog', 4500, 2));
    expect(c.arcade!.queue).toHaveLength(1);
    expect(c.arcade!.queue[0].landAt).toBe(7500);
    expect(c.arcade!.activeUntil[0]).toBe(6001 + LEVEL_MS[0]);
  });

  it('target/incoming/stop after the run finished change nothing', () => {
    const state = (run: Run): unknown => {
      const a = run.arcade!;
      return { result: run.result(), target: a.target, queue: a.queue.map((q) => ({ ...q })), stopped: a.stopped, health: a.health, finished: run.finished };
    };
    // Finished at the cap.
    const capped = new Run({ ...arcadeCfg('gridshot', 'knockout', 0, 3), durationMs: 2000 });
    capped.advance(2000);
    // Stopped.
    const stopped = new Run(arcadeCfg('gridshot', 'knockout', 0, 3));
    stopped.stop(1000);
    // Knocked out by attacks landing.
    const out = new Run(arcadeCfg('flicks', 'knockout', 0, 3));
    for (let t = 10; !out.finished; t += 10) {
      out.move(t, 0, -1e9);
      out.down(t);
    }
    expect(out.arcade!.over).toBe(true);
    for (const run of [capped, stopped, out]) {
      expect(run.finished).toBe(true);
      const t = run.result().endedAtMs + 10;
      const before = state(run);
      run.target(t, 2);
      run.incoming(t, atk('tiny', t, 999));
      run.stop(t);
      expect(state(run)).toStrictEqual(before);
    }

    // On a plain run all three do nothing: not even advance.
    let ticks = 0;
    const plain = new Run({ drill: 'gridshot', seed: SEED, durationMs: 5000, degPerCount: 0.001 }, (): DrillLogic => ({
      targets: () => [],
      onDown: () => false,
      onTick: () => {
        ticks++;
      },
      over: () => false,
      liveScore: () => 0,
      liveHits: () => 0,
      liveShots: () => 0,
      result: (durationMs) => ({ drill: 'gridshot', durationMs, score: 0, hits: 0, shots: 0, accuracy: 0 }),
    }));
    expect(plain.arcade).toBeNull();
    plain.target(1000, 1);
    plain.incoming(2000, atk('tiny', 0));
    plain.stop(3000);
    expect(ticks).toBe(0);
    expect(plain.finished).toBe(false);
    expect(plain.result()).toStrictEqual({ drill: 'gridshot', durationMs: 5000, score: 0, hits: 0, shots: 0, accuracy: 0, endedAtMs: 5000 });
  });
});

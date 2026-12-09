import { describe, expect, it } from 'vitest';
import { FINDER_RULES, TARGET_RADII, blockConfig } from './block';
import { BLOCKS_PER_SESSION, RATIO, planSession } from './plan';
import { PROFILES, SimPlayer, dpcOf, type ProfileName } from './player';
import { blockRecord } from './record';
import type { BlockLog } from './trials';
import { TRUTHS, TRUTH_GRID, accuracy, logGrid, playSession, referenceThroughput, simulate, truthCurve, truthOf, truthPeak, type Accuracy, type SimulatedSession, type TruthPoint } from './playerSim';

const NAMES = Object.keys(PROFILES) as ProfileName[];

describe('reference throughput', () => {
  it('is ISO 9241-9 per condition: each distance band and size has its own effective width, then the mean', () => {
    // Two conditions: 4 deg flicks at the small target (errors +-0.2), 30 deg flicks at the large one (errors +-1).
    const n = 40;
    const tr = { count: n, distanceDeg: new Float64Array(n), mtMs: new Float64Array(n), errDeg: new Float64Array(n), radius: new Float64Array(n) };
    for (let i = 0; i < n; i++) {
      const far = i % 2 === 1;
      tr.distanceDeg[i] = far ? 30 : 4;
      tr.mtMs[i] = far ? 600 : 300;
      tr.errDeg[i] = (far ? 1 : 0.2) * (i % 4 < 2 ? 1 : -1);
      tr.radius[i] = far ? TARGET_RADII[2] : TARGET_RADII[0];
    }
    const sd = (e: number) => Math.sqrt((20 * e * e) / 19);
    const tp = (d: number, e: number, mt: number) => Math.log2(d / (4.133 * sd(e)) + 1) / mt;
    expect(referenceThroughput(tr)).toBeCloseTo((tp(4, 0.2, 0.3) + tp(30, 1, 0.6)) / 2, 9);
  });
});

describe('truth', () => {
  const curve = (peak: number, cms: readonly number[]): TruthPoint[] =>
    cms.map((cm) => ({ cm360: cm, throughput: 5 * (1 - 0.3 * Math.log(cm / peak) ** 2), flicks: 1, hitRate: 1, mtMs: 1, cycleMs: 1 }));

  it('the grid runs 10 to 120 cm/360, evenly in log', () => {
    expect(TRUTH_GRID).toHaveLength(30);
    expect(TRUTH_GRID[0]).toBeCloseTo(10, 9);
    expect(TRUTH_GRID[29]).toBeCloseTo(120, 9);
    expect(TRUTH_GRID[1] / TRUTH_GRID[0]).toBeCloseTo(TRUTH_GRID[29] / TRUTH_GRID[28], 9);
    expect(logGrid(20, 80, 3)).toEqual([20, expect.closeTo(40, 9), expect.closeTo(80, 9)]);
  });

  it('the peak is read between grid points, with the loss 1.54x either side and the values within 1%', () => {
    const pk = truthPeak(curve(47, TRUTH_GRID));
    expect(pk.cm360).toBeCloseTo(47, 0);
    expect(pk.throughput).toBeCloseTo(5, 2);
    expect(pk.lossFast).toBeCloseTo(0.3 * Math.log(1.5376) ** 2, 2);
    expect(pk.lossSlow).toBeCloseTo(0.3 * Math.log(1.5376) ** 2, 2);
    const t = truthOf(curve(47, TRUTH_GRID));
    // Within 1%: |ln(cm / 47)| <= sqrt(0.01 / 0.3) = 0.18, to the grid points inside that.
    expect(t.low).toBeGreaterThan(47 * Math.exp(-0.19));
    expect(t.low).toBeLessThan(47 * Math.exp(-0.09));
    expect(t.high).toBeLessThan(47 * Math.exp(0.19));
    expect(t.high).toBeGreaterThan(47 * Math.exp(0.09));
  });

  it('every profile has a pinned truth inside the finder range, and the profiles cover both directions', () => {
    let slower = 0;
    let faster = 0;
    for (const name of NAMES) {
      const t = TRUTHS[name];
      expect(t.cm360).toBeGreaterThan(20);
      expect(t.cm360).toBeLessThan(110);
      expect(t.low).toBeLessThanOrEqual(t.cm360);
      expect(t.high).toBeGreaterThanOrEqual(t.cm360);
      const off = Math.log(t.cm360 / PROFILES[name].currentCm);
      if (off > 0.3) slower++;
      if (off < -0.3) faster++;
    }
    // Players whose best is well away from what they use, both ways.
    expect(slower).toBeGreaterThanOrEqual(2);
    expect(faster).toBeGreaterThanOrEqual(2);
  });

  it('a short truth run already shows the shape: the small-pad player is best in the middle, worst fast', () => {
    const pts = truthCurve(PROFILES.smallPad, [16, 44, 110], 1500, 3);
    expect(pts.map((p) => p.flicks)).toEqual([1500, 1500, 1500]);
    expect(pts[1].throughput).toBeGreaterThan(pts[0].throughput * 1.1);
    expect(pts[1].throughput).toBeGreaterThan(pts[2].throughput * 1.05);
    // Fast costs hits; slow costs time (lifts).
    expect(pts[0].hitRate).toBeLessThan(pts[1].hitRate - 0.05);
    expect(pts[2].mtMs).toBeGreaterThan(pts[1].mtMs * 1.1);
  });
});

describe('accuracy summary', () => {
  it('counts states, right edges, covering ranges and the estimate error against a truth', () => {
    const truth = { cm360: 50, low: 45, high: 60, lossFast: 0, lossSlow: 0 };
    const base = { testedMin: 22, testedMax: 52, lowOpen: false, highOpen: false, edge: null };
    const results = [
      { ...base, state: 'found', cm360: 50, low: 46, high: 54 },
      { ...base, state: 'found', cm360: 40, low: 36, high: 44 },
      { ...base, state: 'flat', cm360: 34, low: 30, high: 52, highOpen: true },
      { ...base, state: 'edge', edge: 'slower', cm360: 52, low: 40, high: 52, highOpen: true },
      { ...base, state: 'edge', edge: 'faster', cm360: 22, low: 22, high: 30, lowOpen: true },
      null,
    ] as unknown as Parameters<typeof accuracy>[0];
    const a = accuracy(results, truth);
    expect(a).toMatchObject({ n: 5, found: 2, flat: 1, edge: 2, edgeRight: 1, covered: 2, nearBest: 2 });
    const offs = [50, 40, 34, 52, 22].map((v) => Math.log(v / 50));
    expect(a.bias).toBeCloseTo(offs.reduce((x, y) => x + y, 0) / 5, 12);
    expect(a.rms).toBeCloseTo(Math.sqrt(offs.reduce((x, y) => x + y * y, 0) / 5), 12);
  });
});

describe('a simulated session', () => {
  it('goes through the app flow: a warm-up and ten complete blocks at the plan values, each with a return per flick, in about five minutes', () => {
    const p = PROFILES.arm;
    const plan = planSession(p.currentCm, RATIO, 11);
    const { session, playMs } = playSession(p, 5, plan);
    expect(session.rules).toBe(FINDER_RULES);
    expect(session.blocks).toHaveLength(BLOCKS_PER_SESSION);
    session.blocks.forEach((b, i) => {
      expect(b.complete).toBe(true);
      expect(b.cm360).toBeCloseTo(plan.values[plan.order[i]], 9);
      expect(b.mtMs).toHaveLength(20);
      expect(b.returns!.mtMs).toHaveLength(20);
    });
    expect(playMs).toBeGreaterThan(240000);
    expect(playMs).toBeLessThan(330000);
  });

  it('a block as the player played it is what its stored record holds: every flick and every return', () => {
    const p = PROFILES.wrist;
    const cfg = blockConfig(31, dpcOf(p, 30));
    const { block, log } = new SimPlayer(p, 6).play(cfg);
    // The record is built from a replay of the log alone; the live block never reaches it.
    const rec = blockRecord(log as BlockLog, 0, 30, null);
    expect(rec.complete).toBe(true);
    const n = cfg.flicks;
    const live = (tr: typeof block.trials) => ({
      distanceDeg: Array.from(tr.distanceDeg.subarray(0, n)),
      mtMs: Array.from(tr.mtMs.subarray(0, n)),
      errDeg: Array.from(tr.errDeg.subarray(0, n)),
      hit: Array.from(tr.hit.subarray(0, n)),
    });
    expect(block.trials.count).toBe(n);
    expect(block.returns.count).toBe(n);
    expect({ distanceDeg: rec.distanceDeg, mtMs: rec.mtMs, errDeg: rec.errDeg, hit: rec.hit }).toEqual(live(block.trials));
    expect(rec.returns).toEqual(live(block.returns));
  });

  it('is deterministic: the same seeds give the same session and the same estimate', () => {
    const p = PROFILES.wrist;
    const plan = planSession(p.currentCm, RATIO, 4);
    const a = playSession(p, 9, plan);
    const b = playSession(p, 9, plan);
    expect(b.session.blocks).toEqual(a.session.blocks);
    expect(b.playMs).toBe(a.playMs);
    expect(playSession(p, 10, plan).session.blocks[0].mtMs).not.toEqual(a.session.blocks[0].mtMs);
    const [first] = simulate(p, 3, 1, { refits: 50 });
    expect(first.est).toEqual(simulate(p, 3, 1, { refits: 50 })[0].est);
    expect(first.session.result).toBe(first.est);
  });

  it('a chain takes the decay and pool given, and with adopt the player takes the use value (the profile untouched)', () => {
    const p = PROFILES.wrist;
    const before = { ...p };
    const kept = simulate(p, 3, 3, { refits: 50 });
    const rolled = simulate(p, 3, 3, { refits: 50, decay: 0.5, pooled: 2 });
    expect(rolled[2].est!.fit.offsets).toHaveLength(2);
    expect(rolled[2].est!.sessionWeights).toEqual([0.5, 1]);
    expect(kept[2].est!.fit.offsets).toHaveLength(3);
    const adopted = simulate(p, 3, 3, { refits: 50, adopt: true });
    expect(p).toEqual(before);
    expect(adopted[0].session.blocks).toEqual(kept[0].session.blocks);
    // The first result moved the player's sens, so the next session plays differently (familiarity follows it).
    expect(kept[0].useCm360).not.toBeNull();
    expect(kept[0].useCm360).not.toBe(p.currentCm);
    expect(adopted[1].session.blocks[0].mtMs).not.toEqual(kept[1].session.blocks[0].mtMs);
  });
});

/**
 * The finder end to end on simulated players: SEEDS chains of two sessions per profile, each estimate
 * against the profile's true best. Few seeds, so this pins where each profile's results fall today and
 * bounds the errors loosely; `FINDER_LONG=1` runs the long version (playerSim.long.test.ts).
 *
 * The pins hold to a tolerance (PIN_COUNT on every count, PIN_BIAS on the bias): the simulation is
 * deterministic, but one last-digit change in any sum can move one session across a state boundary.
 * A change that moves them further is a change in behaviour: run with PRINT_PINS=1 to print the
 * current values, and replace PINNED with them knowingly.
 *
 * Per profile and session: [found, flat, edge], right edges, ranges that hold the true best, ranges
 * that reach a value within 1% of the best (both of found + flat), and the bias of the estimate in ln units.
 */
const SEEDS = 12;
/** How far a count (of SEEDS sessions) and a bias (ln units) may sit from its pin. */
const PIN_COUNT = 1;
const PIN_BIAS = 0.03;
type Pin = { states: [number, number, number]; edgeRight: number; covered: number; nearBest: number; bias: number };
const PINNED: Record<ProfileName, [Pin, Pin]> = {
  // Re-pinned 2026-12-09 for RATIO 1.65 (1.35 before): a session spans 7.4x, so far fewer first sessions are edges.
  arm: [{ states: [3, 9, 0], edgeRight: 0, covered: 9, nearBest: 12, bias: -0.09 }, { states: [7, 5, 0], edgeRight: 0, covered: 5, nearBest: 12, bias: -0.15 }],
  wrist: [{ states: [2, 10, 0], edgeRight: 0, covered: 9, nearBest: 12, bias: -0.21 }, { states: [9, 3, 0], edgeRight: 0, covered: 6, nearBest: 12, bias: -0.14 }],
  beginner: [{ states: [0, 0, 12], edgeRight: 12, covered: 0, nearBest: 0, bias: -0.01 }, { states: [0, 9, 3], edgeRight: 3, covered: 9, nearBest: 9, bias: 0.18 }],
  pro: [{ states: [1, 10, 1], edgeRight: 0, covered: 9, nearBest: 11, bias: 0.24 }, { states: [2, 10, 0], edgeRight: 0, covered: 10, nearBest: 12, bias: 0.16 }],
  largePad: [{ states: [2, 10, 0], edgeRight: 0, covered: 10, nearBest: 12, bias: -0.03 }, { states: [3, 9, 0], edgeRight: 0, covered: 11, nearBest: 12, bias: 0.03 }],
  smallPad: [{ states: [8, 4, 0], edgeRight: 0, covered: 8, nearBest: 12, bias: 0.05 }, { states: [11, 1, 0], edgeRight: 0, covered: 8, nearBest: 12, bias: 0.06 }],
  office: [{ states: [2, 10, 0], edgeRight: 0, covered: 11, nearBest: 12, bias: -0.02 }, { states: [1, 11, 0], edgeRight: 0, covered: 11, nearBest: 12, bias: 0.04 }],
};
/**
 * Per profile, what must hold whatever the pins become: the second session's estimate within `bias`
 * (ln units) of the true best on average, and at least `near` of the ranges of both sessions reaching a
 * value within 1% of the best. The bias bounds are wide where the best is far from what the player uses
 * (a session re-centres by one tested range at most, and familiarity pulls back); see the long test.
 * The pro's bound is 0.2 since RATIO 1.65: its curve is a plateau 1.8x wide, and over the wider set the
 * fit's peak sits toward the slow side of it (still within 1% of the best; the screen says keep).
 */
const BOUNDS: Record<ProfileName, { bias: number; near: number }> = {
  arm: { bias: 0.35, near: 0.7 },
  wrist: { bias: 0.45, near: 0.6 },
  beginner: { bias: 0.55, near: 1 },
  pro: { bias: 0.2, near: 0.9 },
  largePad: { bias: 0.2, near: 0.8 },
  smallPad: { bias: 0.2, near: 0.8 },
  office: { bias: 0.35, near: 0.75 },
};

function pinOf(a: Accuracy): Pin {
  return { states: [a.found, a.flat, a.edge], edgeRight: a.edgeRight, covered: a.covered, nearBest: a.nearBest, bias: +a.bias.toFixed(2) || 0 };
}

describe('the finder on simulated players', { timeout: 120000 }, () => {
  const runs = new Map<ProfileName, [Accuracy, Accuracy]>();
  const run = (name: ProfileName): [Accuracy, Accuracy] => {
    let r = runs.get(name);
    if (!r) {
      const chains: SimulatedSession[][] = [];
      for (let seed = 1; seed <= SEEDS; seed++) chains.push(simulate(PROFILES[name], seed, 2));
      r = [accuracy(chains.map((c) => c[0].est), TRUTHS[name]), accuracy(chains.map((c) => c[1].est), TRUTHS[name])];
      runs.set(name, r);
    }
    return r;
  };

  it.each(NAMES)('%s: states, coverage and bias over two sessions, within a session or two of the pins', (name) => {
    const got = run(name).map(pinOf);
    if (process.env.PRINT_PINS === '1') console.log(`  ${name}: [${got.map((g) => JSON.stringify(g)).join(', ')}],`);
    got.forEach((g, k) => {
      const want = PINNED[name][k];
      g.states.forEach((n, i) => expect(Math.abs(n - want.states[i]), `session ${k + 1} state ${i}`).toBeLessThanOrEqual(PIN_COUNT));
      for (const key of ['edgeRight', 'covered', 'nearBest'] as const) expect(Math.abs(g[key] - want[key]), `session ${k + 1} ${key}`).toBeLessThanOrEqual(PIN_COUNT);
      expect(Math.abs(g.bias - want.bias), `session ${k + 1} bias`).toBeLessThanOrEqual(PIN_BIAS);
    });
  });

  it.each(NAMES)('%s: bias and coverage inside its bounds', (name) => {
    const [first, second] = run(name);
    expect(Math.abs(second.bias)).toBeLessThanOrEqual(BOUNDS[name].bias);
    const ranged = first.found + first.flat + second.found + second.flat;
    expect((first.nearBest + second.nearBest) / ranged).toBeGreaterThanOrEqual(BOUNDS[name].near);
  });

  it('overall: most ranges hold the true best, edges point at it, and a first session is called found for a minority', () => {
    let covered = 0;
    let near = 0;
    let ranged = 0;
    let edges = 0;
    let right = 0;
    let found = 0;
    for (const name of NAMES) {
      for (const a of run(name)) {
        covered += a.covered;
        near += a.nearBest;
        ranged += a.found + a.flat;
        edges += a.edge;
        right += a.edgeRight;
      }
      found += run(name)[0].found;
    }
    // The 80% range holds the true best about as often as it says, over every profile.
    expect(covered / ranged).toBeGreaterThanOrEqual(0.75);
    expect(near / ranged).toBeGreaterThanOrEqual(0.85);
    expect(right / edges).toBeGreaterThanOrEqual(0.85);
    // 7 x SEEDS first sessions: about a fifth are found at RATIO 1.65 (a twentieth at 1.35), most of them on the small pad, whose curve is sharp.
    expect(found).toBeLessThanOrEqual(2 * SEEDS);
  });

  it('a player who takes each result holds a value within 1% of their best after two sessions, most of the time', () => {
    // What the wider set and the offered values are for: `use` after every session (adopt), then where the player stands.
    let held = 0;
    let all = 0;
    for (const name of NAMES) {
      const t = TRUTHS[name];
      for (let seed = 1; seed <= SEEDS; seed++) {
        const chain = simulate(PROFILES[name], seed, 2, { adopt: true });
        let cm = PROFILES[name].currentCm;
        for (const s of chain) if (s.useCm360 !== null) cm = s.useCm360;
        all++;
        if (cm >= t.low && cm <= t.high) held++;
      }
    }
    // 88% over 100 seeds a profile (2026-12-09); at RATIO 1.35 with no value offered on an edge it was 41%.
    expect(held / all).toBeGreaterThanOrEqual(0.75);
  });

  it('the second session moves the estimate toward the best where the first was far off (more than 0.2 in ln units)', () => {
    const far = NAMES.filter((name) => Math.abs(run(name)[0].bias) > 0.2);
    // at RATIO 1.65 few first sessions are that far off: the wrist (pulled to the sens it uses) and the pro (toward the slow side of its plateau)
    expect(far.length).toBeGreaterThan(0);
    for (const name of far) {
      const [first, second] = run(name);
      expect(Math.abs(second.bias), name).toBeLessThan(Math.abs(first.bias));
    }
  });
});

import { describe, expect, it } from 'vitest';
import { anglesTo } from './math';
import { resolveParams, type ClustersParams } from './params';
import { planClusters } from './drills/clusters';
import { mulberry32 } from './rng';
import { Run } from './run';
import type { Target } from './types';

/**
 * Clusters runs must not change: literal layouts and a scripted run's result, captured from the drill
 * under its 3-wave rules (rules version 5, 2026-12-03; they replaced a first version that only ever
 * ran on test machines). Recaptured once, the same day and before release, when every target was
 * confined to the back wall as seen from the eye and the fallback lattice got its own pin. Never
 * regenerate these: stored clusters logs are replayed for history, so a failure means a change would
 * move the targets of every saved run. A deliberate change needs a new RULES_VERSION, not new literals.
 */

/** The defaults at capture, written out so a later retune of DEFAULT_PARAMS does not touch the fixture. */
const PARAMS: ClustersParams = { total: 150, radius1: 0.3, radius2: 0.45, radius3: 0.09, distance: 14, spreadYawDeg: 22, spreadPitchDeg: 13 };
/** A custom set: 3 waves of 7, near, big then small, in a narrower spread. */
const CUSTOM: ClustersParams = { total: 21, radius1: 0.4, radius2: 0.2, radius3: 0.6, distance: 10, spreadYawDeg: 15, spreadPitchDeg: 6 };
/** Waves as full as their lattice allows. */
const FULL: ClustersParams = { total: 216, radius1: 0.3, radius2: 0.45, radius3: 0.09, distance: 14, spreadYawDeg: 22, spreadPitchDeg: 13 };
/** Waves as full as their lattice in a thin strip: with seed 10 the large wave's pushes cannot clear it, and it takes points of its lattice. */
const FALLBACK: ClustersParams = { total: 72, radius1: 0.3, radius2: 0.45, radius3: 0.09, distance: 14, spreadYawDeg: 22, spreadPitchDeg: 2 };

/** `sum`: the whole wave's sum of x + 3y + 7z, in full precision; `rows`: its first 8 targets. */
interface Layout { seed: number; params: ClustersParams; wave: number; sum: number; rows: number[] }

/** A wave's x + 3y + 7z summed in order: any target of it moving changes this. */
function checksum(wave: readonly Target[]): number {
  let sum = 0;
  for (const t of wave) sum += t.x + 3 * t.y + 7 * t.z;
  return sum;
}

/** A wave's first 8 targets as rows of id, x, y, z, r. */
function rows(wave: readonly Target[]): number[] {
  const out: number[] = [];
  for (const t of wave.slice(0, 8)) out.push(t.id, t.x, t.y, t.z, t.r);
  return out;
}

/** Scripted input: aims at a rotating target of the wave (1.7 deg high every ninth step) and clicks, until the run ends. */
function drive(params: ClustersParams): Run {
  const run = new Run({ drill: 'clusters', seed: 13, durationMs: 120000, degPerCount: 0.01, params });
  let t = 0;
  for (let i = 0; i < 400 && !run.finished; i++) {
    t += 151 + ((i * 7) % 13);
    const ts = run.targets();
    const tg = ts[(i * 5) % ts.length];
    const { yaw, pitch } = anglesTo(tg.x, tg.y, tg.z);
    const off = i % 9 === 4 ? 1.7 : 0;
    run.move(t, Math.round(-(yaw - run.aim.yaw) / 0.01), Math.round(-(pitch + off - run.aim.pitch) / 0.01));
    run.down(t + 1);
  }
  run.advance(120000);
  return run;
}

describe('clusters runs match the pinned fixture', () => {
  it('the captured params resolve to themselves', () => {
    expect(resolveParams('clusters', PARAMS)).toEqual(PARAMS);
    expect(resolveParams('clusters', CUSTOM)).toEqual(CUSTOM);
    expect(resolveParams('clusters', FULL)).toEqual(FULL);
    expect(resolveParams('clusters', FALLBACK)).toEqual(FALLBACK);
  });

  it.each(LAYOUTS.map((_, i) => i))('layout %i: a wave, target by target', (i) => {
    const c = LAYOUTS[i];
    const plan = planClusters(mulberry32(c.seed), resolveParams('clusters', c.params));
    expect(rows(plan.waves[c.wave])).toEqual(c.rows);
    expect(checksum(plan.waves[c.wave])).toBe(c.sum);
  });

  it('a scripted run: score, hits, shots and when it ended', () => {
    expect(drive(PARAMS).result()).toEqual({ drill: 'clusters', ...RUN });
  });
});

/**
 * Seeds 7 and 4242 with PARAMS (every wave), seed 99 with CUSTOM (the first and last wave), seed 5
 * with FULL (the large wave), and seed 10 with FALLBACK (the large wave, laid on its lattice).
 */
const LAYOUTS: Layout[] = [
  {
    seed: 7,
    params: PARAMS,
    wave: 0,
    sum: -4231.063791227871,
    rows: [
      1, 5.107054662925568, 1.3478477127824338, -12.97498005083268, 0.3,
      2, -4.9741449877946335, 4.350432928411781, -12.96895779172441, 0.3,
      3, -0.2304725599556911, 2.968763509249383, -13.993244651379234, 0.3,
      4, 0.36284182018837013, 2.1867617120847855, -13.98919511376274, 0.3,
      5, -0.5678827532456249, 4.494630331095436, -13.8595773776497, 0.3,
      6, 2.584464413546809, 1.7905347977003747, -13.73554912558563, 0.3,
      7, -2.814017211880596, 3.501313359912138, -13.684624268078524, 0.3,
      8, 3.2265676630254707, 2.791391475221162, -13.621770458318958, 0.3,
    ],
  },
  {
    seed: 7,
    params: PARAMS,
    wave: 1,
    sum: -4202.015124519201,
    rows: [
      51, 4.297117412817579, 4.327453434125759, -13.211763189422792, 0.45,
      52, -2.425120324591134, 5.591822391895001, -13.459858475727398, 0.45,
      53, 1.9563490698681814, 2.3976157778059553, -13.861159365054311, 0.45,
      54, -4.445626617305455, 4.782624820901259, -13.094752875510519, 0.45,
      55, -3.4170361335847574, 5.583389746987651, -13.24474422853628, 0.45,
      56, 2.8484425278248895, 5.6547796586103996, -13.362436020539768, 0.45,
      57, 2.3197645912680764, 3.668932875324052, -13.765030866262173, 0.45,
      58, 1.1590940436422483, 4.463674000189274, -13.826902047060706, 0.45,
    ],
  },
  {
    seed: 7,
    params: PARAMS,
    wave: 2,
    sum: -4247.617565853751,
    rows: [
      101, 3.049704020037836, 5.396272448071272, -13.374608995642548, 0.09,
      102, 1.7040245422282496, 2.9050393881438037, -13.892561006926142, 0.09,
      103, 2.4140429568168797, 2.045829727034522, -13.779161509729255, 0.09,
      104, -1.157342001759719, 3.4672861909166324, -13.925098712540898, 0.09,
      105, 1.966388373406199, 5.022032407614635, -13.647969657842786, 0.09,
      106, -4.784860891136767, 1.1231575010110948, -13.073792199880266, 0.09,
      107, -3.692466851694601, 1.0138807543123454, -13.410813334305857, 0.09,
      108, 2.835141779488457, 3.4674435664024177, -13.682452731484442, 0.09,
    ],
  },
  {
    seed: 4242,
    params: PARAMS,
    wave: 0,
    sum: -4240.163402044858,
    rows: [
      1, -0.5019725371170993, 2.369412946136017, -13.98909765433677, 0.3,
      2, -4.543674591542407, 3.4486136265174174, -13.214948963921914, 0.3,
      3, -1.8093363550206312, 2.4131907046396663, -13.881332941816776, 0.3,
      4, 2.5681981075190774, 2.9494110124990884, -13.757989330744511, 0.3,
      5, 1.6650954558134095, 3.827754975130323, -13.846301847210766, 0.3,
      6, -2.44710748465907, 4.6098300232593985, -13.637164230005103, 0.3,
      7, -1.1264918445954588, 5.722428945361673, -13.600788712616174, 0.3,
      8, 1.7286555304310143, 4.594625961837254, -13.748935134383139, 0.3,
    ],
  },
  {
    seed: 4242,
    params: PARAMS,
    wave: 1,
    sum: -4211.242323701973,
    rows: [
      51, -0.8341958064031882, 4.153107171883298, -13.888555557336552, 0.45,
      52, -1.2115178042749888, 1.4488748206401212, -13.89989695758096, 0.45,
      53, -2.7731861265317663, 4.0334173390735595, -13.647518215399273, 0.45,
      54, -0.06964564344405894, 2.2555702550285472, -13.995589220719797, 0.45,
      55, 3.008353970442821, 3.734662996622756, -13.62579708760614, 0.45,
      56, -1.3816874471785248, 4.89677774099642, -13.741024408928642, 0.45,
      57, 1.9423863845849827, 2.156544602031641, -13.85750635731377, 0.45,
      58, 4.588345330948101, 2.535304307129818, -13.226598262262705, 0.45,
    ],
  },
  {
    seed: 4242,
    params: PARAMS,
    wave: 2,
    sum: -4305.172276914798,
    rows: [
      101, -1.26328014434354, 2.536794711866346, -13.94274464976173, 0.09,
      102, 4.199118986484786, 5.731024135046317, -12.98322331330323, 0.09,
      103, 4.327703328052921, 3.154726839029487, -13.302753926853642, 0.09,
      104, 3.7886287633600166, 4.77260803426754, -13.301355811453105, 0.09,
      105, 1.2483977824944277, 1.6210661688284085, -13.909823562175427, 0.09,
      106, -4.594578127310392, 5.179454370987713, -12.970592391253119, 0.09,
      107, -4.293163119922315, 3.9203165191197624, -13.259921369113709, 0.09,
      108, -0.23630620078568051, 4.885191748581077, -13.810215713437906, 0.09,
    ],
  },
  {
    seed: 99,
    params: CUSTOM,
    wave: 0,
    sum: -423.1549411019625,
    rows: [
      1, 1.2482415022391207, 3.253145265127796, -9.900267391072271, 0.4,
      2, -0.21379551220964904, 3.0224284582776146, -9.988785996135677, 0.4,
      3, 2.5764755528510035, 3.2787396349669407, -9.638520956738438, 0.4,
      4, 2.5234944665714396, 1.843976797760259, -9.646782084967944, 0.4,
      5, 0.6975787687352498, 1.7614632444481602, -9.940333996953946, 0.4,
      6, -2.443027876973172, 2.676762423982886, -9.696686151598197, 0.4,
      7, -0.983608859149932, 2.4196345538120876, -9.949873462412635, 0.4,
    ],
  },
  {
    seed: 99,
    params: CUSTOM,
    wave: 2,
    sum: -423.5391662337818,
    rows: [
      15, 2.480443353469863, 3.008076385452003, -9.67888807838295, 0.6,
      16, -2.537324039022941, 2.823819561642298, -9.67015467946726, 0.6,
      17, 1.0618394726947955, 3.1443912748757095, -9.928551509362602, 0.6,
      18, -1.0425599545282125, 2.300037672158458, -9.94098040150417, 0.6,
      19, -1.5279604867705276, 3.538139657590272, -9.837948502290727, 0.6,
      20, 0.7410000777892939, 1.8846856830660268, -9.946820814345935, 0.6,
      21, -0.2626193864175384, 3.4071233886348224, -9.963914034825688, 0.6,
    ],
  },
  {
    seed: 5,
    params: FULL,
    wave: 1,
    sum: -6072.91949148628,
    rows: [
      73, -0.3000645503805475, 5.5962456773469444, -13.67232508048959, 0.45,
      74, 1.3870623783059128, 5.340430889003661, -13.658920034222431, 0.45,
      75, -3.7903752941740874, 5.322068310115188, -13.199371168520921, 0.45,
      76, 0.10159136160652266, 3.6779113703265223, -13.958072441170653, 0.45,
      77, 3.0910294661347204, 5.704384034177675, -13.296929593249326, 0.45,
      78, 3.543225315423888, 2.434106097802374, -13.543191410349074, 0.45,
      79, -1.2977585613431333, 1.2149323036781057, -13.870739352791045, 0.45,
      80, -2.7057435856374625, 2.3263987551012617, -13.733320574703395, 0.45,
    ],
  },
  {
    seed: 10,
    params: FALLBACK,
    wave: 1,
    sum: -2104.8605680075448,
    rows: [
      25, -0.4545356535695305, 3.0544984262825974, -13.985236090968959, 0.45,
      26, 2.2630937786710867, 3.0544984262825974, -13.808397362816834, 0.45,
      27, -4.03348369201826, 2.145501573717403, -13.39867308679219, 0.45,
      28, 4.894995756488985, 3.0544984262825974, -13.108487621555032, 0.45,
      29, -4.894995756488985, 2.145501573717403, -13.108487621555032, 0.45,
      30, 2.2630937786710867, 2.145501573717403, -13.808397362816834, 0.45,
      31, 3.1549469815971767, 2.145501573717403, -13.632305040741183, 0.45,
      32, 0.45453565356952963, 2.145501573717403, -13.985236090968959, 0.45,
    ],
  },
];

const RUN = { score: 1186, hits: 150, shots: 162, accuracy: 0.9259259259259259, endedAtMs: 25426, durationMs: 120000 };

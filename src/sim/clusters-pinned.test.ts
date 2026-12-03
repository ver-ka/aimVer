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
 * ran on test machines). Never regenerate these: stored clusters logs are replayed for history, so a
 * failure means a change would move the targets of every saved run. A deliberate change needs a new
 * RULES_VERSION, not new literals.
 */

/** The defaults at capture, written out so a later retune of DEFAULT_PARAMS does not touch the fixture. */
const PARAMS: ClustersParams = { total: 150, radius1: 0.3, radius2: 0.45, radius3: 0.09, distance: 14, spreadYawDeg: 22, spreadPitchDeg: 13 };
/** A custom set: 3 waves of 7, near, big then small, in a narrower spread. */
const CUSTOM: ClustersParams = { total: 21, radius1: 0.4, radius2: 0.2, radius3: 0.6, distance: 10, spreadYawDeg: 15, spreadPitchDeg: 6 };
/** Waves as full as their lattice allows. */
const FULL: ClustersParams = { total: 216, radius1: 0.3, radius2: 0.45, radius3: 0.09, distance: 14, spreadYawDeg: 22, spreadPitchDeg: 13 };

interface Layout { seed: number; params: ClustersParams; wave: number; rows: number[] }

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
  });

  it.each(LAYOUTS.map((_, i) => i))('layout %i: a wave, target by target', (i) => {
    const c = LAYOUTS[i];
    const plan = planClusters(mulberry32(c.seed), resolveParams('clusters', c.params));
    expect(rows(plan.waves[c.wave])).toEqual(c.rows);
  });

  it('a scripted run: score, hits, shots and when it ended', () => {
    expect(drive(PARAMS).result()).toEqual({ drill: 'clusters', ...RUN });
  });
});

/** Seeds 7 and 4242 with PARAMS (every wave), seed 99 with CUSTOM (the first and last wave), seed 5 with FULL (the large wave). */
const LAYOUTS: Layout[] = [
  {
    seed: 7,
    params: PARAMS,
    wave: 0,
    rows: [
      1, 5.08166386617608, 0.7301337677293835, -12.910472207654314, 0.3,
      2, -4.982570340002679, 4.152372593644447, -12.990924991601913, 0.3,
      3, -0.23055218132765654, 2.5748436955880054, -13.998078898621532, 0.3,
      4, 0.36222158181596315, 1.6836534802732985, -13.965282116070965, 0.3,
      5, -0.5688282801418418, 4.317079701491251, -13.88265362552987, 0.3,
      6, 2.576423099324779, 1.2329096651769427, -13.692812276143243, 0.3,
      7, -2.8174242477805826, 3.182612830413451, -13.701192754569057, 0.3,
      8, 3.226443332303046, 2.3725517910450504, -13.621245564766843, 0.3,
    ],
  },
  {
    seed: 7,
    params: PARAMS,
    wave: 1,
    rows: [
      51, -2.0706076629066015, 2.5880237130140804, -13.846026161858227, 0.45,
      52, -1.1605458694585327, 5.010889650752322, -13.741933793203126, 0.45,
      53, 1.2466080766872782, 2.088723043444042, -13.935012169956398, 0.45,
      54, 4.304718655228525, 4.116783875240186, -13.235133696912127, 0.45,
      55, -2.4255241844031485, 5.572031148953721, -13.464169609765179, 0.45,
      56, -4.452636870942581, 4.639671480713178, -13.115401829387004, 0.45,
      57, -3.418359834281522, 5.558991073574916, -13.24987501336804, 0.45,
      58, 2.8490885460901385, 5.640887621170238, -13.36546658115427, 0.45,
    ],
  },
  {
    seed: 7,
    params: PARAMS,
    wave: 2,
    rows: [
      101, 1.4679975135806025, 1.778147599521641, -13.898544597617015, 0.09,
      102, -2.539742148278086, 0.8623355652616864, -13.657607115908165, 0.09,
      103, 0.2006109604166905, 5.415275261121489, -13.712548284205894, 0.09,
      104, 5.103389840645381, 0.886180306232389, -12.923553466119596, 0.09,
      105, -0.4170551468874401, 2.294337017046086, -13.990447996590618, 0.09,
      106, 2.204570136784061, 4.5750239535059904, -13.683535759995568, 0.09,
      107, 0.24119987968313406, 1.54272390985271, -13.957936448029978, 0.09,
      108, -3.828466173503036, 1.136270434452836, -13.386573217865957, 0.09,
    ],
  },
  {
    seed: 4242,
    params: PARAMS,
    wave: 0,
    rows: [
      1, -0.5013975909848252, 1.8916370892810697, -13.973074910071599, 0.3,
      2, -4.54887415400614, 3.122447729695905, -13.230071515330161, 0.3,
      3, -1.8074947371870165, 1.9415035579474655, -13.867203943508056, 0.3,
      4, 2.568983724633609, 2.5527685578932866, -13.762197928145206, 0.3,
      5, 1.6676389497781938, 3.5553739263348447, -13.8674525776749, 0.3,
      6, -2.451068097814, 4.448659576090838, -13.659235811406365, 0.3,
      7, -1.1265630622148541, 5.718655479996968, -13.601648564197575, 0.3,
      8, 1.7314660251334415, 4.431294026661532, -13.771288523290856, 0.3,
    ],
  },
  {
    seed: 4242,
    params: PARAMS,
    wave: 1,
    rows: [
      51, -5.01581737362539, 0.6090090190554476, -12.918108645937112, 0.45,
      52, -2.3587134410433706, 1.5313563888174468, -13.758432749965385, 0.45,
      53, 4.8256207247958285, 2.543475695897036, -13.14192488273566, 0.45,
      54, 1.5045857082755107, 4.717127370603654, -13.756961639224482, 0.45,
      55, 4.112753296138268, 5.300977226620871, -13.106867754974077, 0.45,
      56, 4.275654079903811, 1.3475518956328225, -13.272157169611463, 0.45,
      57, -4.733681703277923, 2.539365357144275, -13.175301930966803, 0.45,
      58, 0.5237724352077393, 1.9246754961611114, -13.973889911210524, 0.45,
    ],
  },
  {
    seed: 4242,
    params: PARAMS,
    wave: 2,
    rows: [
      101, 0.7673633009294889, 0.32631619712635196, -13.79280665886884, 0.09,
      102, 3.285820826780736, 1.3693991463399051, -13.553191617964567, 0.09,
      103, -4.607315629733175, 4.179781819183557, -13.125430739285987, 0.09,
      104, 4.268159332897778, 0.237613586087714, -13.122573922076425, 0.09,
      105, -0.3859324158163491, 5.146393160472103, -13.761066021305293, 0.09,
      106, -3.6124910209241983, 0.43650335539308793, -13.351748608048187, 0.09,
      107, -0.9402155062648271, 0.9001460073319674, -13.86457684912849, 0.09,
      108, 0.0151239006864856, 0.48588111893790265, -13.839446254253266, 0.09,
    ],
  },
  {
    seed: 99,
    params: CUSTOM,
    wave: 0,
    rows: [
      1, 1.248364178481535, 3.237985718184141, -9.90124038195605, 0.4,
      2, -0.21381668419176697, 2.998339480166112, -9.989775176854694, 0.4,
      3, 2.5767218726796006, 3.264570529306941, -9.639442432134299, 0.4,
      4, 2.5221011469218557, 1.7745683598295834, -9.641455720590177, 0.4,
      5, 0.6971328045836306, 1.6889210520955147, -9.933979112292246, 0.4,
      6, -2.4430809836726377, 2.639307322604907, -9.696896938794739, 0.4,
      7, -0.9835137479424048, 2.372263964873808, -9.948911347776363, 0.4,
    ],
  },
  {
    seed: 99,
    params: CUSTOM,
    wave: 2,
    rows: [
      15, 2.4813448939401677, 2.906500110633921, -9.682405961304166, 0.6,
      16, -2.5378503619526245, 2.692872066441352, -9.672160581773435, 0.6,
      17, 1.0622682964463088, 3.0645589230065866, -9.932561153771973, 0.6,
      18, -1.0416502017859772, 2.085930789434128, -9.932305759684779, 0.6,
      19, -1.528204840856525, 3.52108665830355, -9.839521804045045, 0.6,
      20, 1.8783927676489374, 1.7124775307104239, -9.781817033504067, 0.6,
      21, -0.2626983957501227, 3.369194987709119, -9.966911689372665, 0.6,
    ],
  },
  {
    seed: 5,
    params: FULL,
    wave: 1,
    rows: [
      73, 1.8380461059535174, 2.264218557346782, -13.87475539730913, 0.45,
      74, 2.7341324146821413, 2.63368670513259, -13.730381828080445, 0.45,
      75, -4.0906445199842185, 4.559488575312532, -13.24488701100703, 0.45,
      76, 0.4986724836483375, 3.8094741899111266, -13.938740902175878, 0.45,
      77, -3.9200281025912, 1.8891818810577605, -13.421181664692519, 0.45,
      78, 5.231751011494892, 3.575290916647797, -12.949038148898415, 0.45,
      79, 5.165175980286489, 0.802362274506222, -12.887569813605399, 0.45,
      80, -3.603113530143955, 5.390810362052267, -13.237407239031189, 0.45,
    ],
  },
];

const RUN = { score: 1186, hits: 150, shots: 162, accuracy: 0.9259259259259259, endedAtMs: 25426, durationMs: 120000 };

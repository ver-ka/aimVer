import { describe, expect, it } from 'vitest';
import { SESSION_DECAY } from './estimate';
import { POOLED_SESSIONS } from './flow';
import { PROFILES, type ProfileName } from './player';
import { TRUTHS, accuracy, simulate } from './playerSim';

/**
 * The acceptance run for rolling weights (spec: Decisions, Finder: rolling weights, Acceptance), off
 * unless FINDER_LONG=1 (`FINDER_LONG=1 npx vitest run src/finder/rolling.long.test.ts`; about twenty
 * minutes). Chains of SESSIONS sessions, SEEDS seeds, every profile, in two scenarios: `stationary`
 * (the player keeps their own cm/360) and `adopt` (after each session they take what `use` sets). Each
 * variant is a session decay and a pool size; `today` is equal weights over the newest five.
 *
 * The bars were set before the run. The kept variant, pooled over profiles, must (a) in stationary have
 * rms at most RMS_SLACK above today's at every session and coverage and near-best shares at most
 * SHARE_SLACK below; (b) in adopt have rms at or below today's at sessions 4 to 6. Among the candidates
 * passing both, the lowest adopt rms at the last session is kept, 0.8 / 8 winning a tie. The
 * pre-registered fallback, decay 1 over a pool of 8 (LARGER_POOL), is played too: it failed covered at
 * session 6, so with no candidate passing, today's equal weights over the newest 5 are kept (controller
 * ruling, 2026-12-05). The exported SESSION_DECAY and POOLED_SESSIONS must be that pick.
 */
const LONG = process.env.FINDER_LONG === '1';
const NAMES = Object.keys(PROFILES) as ProfileName[];
const SEEDS = 40;
const SESSIONS = 6;
const RMS_SLACK = 0.005;
const SHARE_SLACK = 0.02;
/** Sessions (1-based) where adopt's rms must not exceed today's. */
const ADOPT_SESSIONS = [4, 5, 6];

interface Variant {
  decay: number;
  pooled: number;
}
const TODAY: Variant = { decay: 1, pooled: 5 };
const DEFAULT: Variant = { decay: 0.8, pooled: 8 };
const CANDIDATES: readonly Variant[] = [{ decay: 0.7, pooled: 8 }, DEFAULT, { decay: 0.9, pooled: 8 }, { decay: 0.8, pooled: 6 }];
/** Equal weights over a larger pool: kept only if it passes the bars like any candidate. */
const LARGER_POOL: Variant = { decay: 1, pooled: 8 };
const KEPT: Variant = { decay: SESSION_DECAY, pooled: POOLED_SESSIONS };
const same = (a: Variant, b: Variant) => a.decay === b.decay && a.pooled === b.pooled;
const label = (v: Variant) => `${v.decay}/${v.pooled}`;

type Scenario = 'stationary' | 'adopt';
const SCENARIOS: readonly Scenario[] = ['stationary', 'adopt'];

/** One session index, pooled over profiles: counts summed, rms over every result. */
interface Pooled {
  rms: number;
  covered: number;
  nearBest: number;
  edgeRight: number;
  /** Found share of all results. */
  found: number;
}

function pooledRows(v: Variant, scenario: Scenario): Pooled[] {
  const perSession = Array.from({ length: SESSIONS }, () => ({ n: 0, sq: 0, covered: 0, nearBest: 0, ranged: 0, edge: 0, edgeRight: 0, found: 0 }));
  for (const name of NAMES) {
    const chains = [];
    for (let seed = 1; seed <= SEEDS; seed++) chains.push(simulate(PROFILES[name], seed, SESSIONS, { decay: v.decay, pooled: v.pooled, adopt: scenario === 'adopt' }));
    for (let k = 0; k < SESSIONS; k++) {
      const a = accuracy(chains.map((c) => c[k].est), TRUTHS[name]);
      const p = perSession[k];
      p.n += a.n;
      p.sq += a.rms * a.rms * a.n;
      p.covered += a.covered;
      p.nearBest += a.nearBest;
      p.ranged += a.found + a.flat;
      p.edge += a.edge;
      p.edgeRight += a.edgeRight;
      p.found += a.found;
    }
  }
  return perSession.map((p) => ({
    rms: Math.sqrt(p.sq / p.n),
    covered: p.covered / p.ranged,
    nearBest: p.nearBest / p.ranged,
    edgeRight: p.edge === 0 ? 1 : p.edgeRight / p.edge,
    found: p.found / p.n,
  }));
}

/** Why `v` fails the bars against today, or nothing when it passes. */
function failures(v: Variant, rows: (v: Variant, s: Scenario) => Pooled[]): string[] {
  const out: string[] = [];
  const st = rows(v, 'stationary');
  const stToday = rows(TODAY, 'stationary');
  for (let k = 0; k < SESSIONS; k++) {
    if (st[k].rms > stToday[k].rms + RMS_SLACK) out.push(`stationary rms, session ${k + 1}`);
    if (st[k].covered < stToday[k].covered - SHARE_SLACK) out.push(`stationary covered, session ${k + 1}`);
    if (st[k].nearBest < stToday[k].nearBest - SHARE_SLACK) out.push(`stationary near best, session ${k + 1}`);
  }
  const ad = rows(v, 'adopt');
  const adToday = rows(TODAY, 'adopt');
  for (const s of ADOPT_SESSIONS) if (ad[s - 1].rms > adToday[s - 1].rms) out.push(`adopt rms, session ${s}`);
  return out;
}

describe.runIf(LONG)('long: rolling weights on the simulated players', { timeout: 3_600_000 }, () => {
  const variants = [TODAY, ...CANDIDATES, LARGER_POOL];
  if (!variants.some((v) => same(v, KEPT))) variants.push(KEPT);
  const cache = new Map<string, Pooled[]>();
  const rows = (v: Variant, s: Scenario): Pooled[] => {
    const key = `${s} ${label(v)}`;
    let r = cache.get(key);
    if (!r) {
      r = pooledRows(v, s);
      cache.set(key, r);
      r.forEach((p, k) =>
        console.log(`${s} ${label(v)} session ${k + 1}: rms ${p.rms.toFixed(3)} covered ${p.covered.toFixed(3)} nearBest ${p.nearBest.toFixed(3)} edgeRight ${p.edgeRight.toFixed(3)}${k === 0 ? ` found ${p.found.toFixed(3)}` : ''}`),
      );
    }
    return r;
  };

  it('plays every variant in both scenarios; a first session is the same whatever the weights', () => {
    for (const s of SCENARIOS) for (const v of variants) rows(v, s);
    for (const s of SCENARIOS) for (const v of variants) expect(rows(v, s)[0]).toEqual(rows(TODAY, s)[0]);
  });

  it(same(KEPT, TODAY) ? 'kept today (1/5): every decay and the larger pool fail a bar' : `the kept variant (${label(KEPT)}) passes the bars set before the run`, () => {
    for (const v of [...CANDIDATES, LARGER_POOL]) console.log(`${label(v)}: ${failures(v, rows).join(', ') || 'passes'}; adopt rms at session ${SESSIONS} ${rows(v, 'adopt')[SESSIONS - 1].rms.toFixed(4)}`);
    if (same(KEPT, TODAY)) {
      for (const v of [...CANDIDATES, LARGER_POOL]) expect(failures(v, rows), label(v)).not.toEqual([]);
    } else {
      expect(failures(KEPT, rows)).toEqual([]);
    }
  });

  it('the kept variant is the passing candidate with the lowest adopt rms at the last session, or today with none passing', () => {
    const passing = [...CANDIDATES, LARGER_POOL].filter((v) => failures(v, rows).length === 0);
    const last = (v: Variant) => rows(v, 'adopt')[SESSIONS - 1].rms;
    const pick = passing.length === 0 ? TODAY : passing.reduce((best, v) => (last(v) < last(best) || (last(v) === last(best) && same(v, DEFAULT)) ? v : best));
    expect(KEPT).toEqual(pick);
  });
});

import { expect, test, type Page } from '@playwright/test';
import { BOARDS } from '../src/account/boards';
import { humanRun, runCfg } from '../src/account/testing';
import { analysisOf, mathBits, plainOf, replayAim, timeBits, type PlainLog, type ProbeWindow } from '../src/app/dev/replay/probe';
import { analyzeRun } from '../src/stats';
import { Run, mulberry32, replay, trackingAim, type RunLog } from '../src/sim';
import { K, countsTo, logOf, microEvs, moveTo, scriptFor, type Ev } from './scripts';
import { funboxConfig } from '../src/app/play/funbox';

// The server verifies a ranked run by replaying its log in Node. A run played in another engine ranks
// only if that engine replays it to the very same numbers: each fixture is replayed in the page
// (/dev/replay) and in this process, and the result and final aim must be bit-identical (the analysis
// close, see below). Each test's annotations count what is not bit-identical.
// Run by the chromium project of the default suite; `npm run e2e:engines` (chromium, webkit) and
// `npm run e2e:engines:firefox` run it in the other engines.

/**
 * Tracking that follows the target, then spins two turns left, follows there (yaw near +720), spins
 * four turns right and follows at -720: yaw sweeps past ±180 (and ±540) both ways.
 */
function yawSweeps(): RunLog {
  const cfg = runCfg('tracking', 15000, 16);
  const knots: [t: number, deg: number][] = [[0, 0], [3000, 0], [6000, 720], [8000, 720], [11000, -720], [15000, -720]];
  const offset = (t: number): number => {
    for (let i = 1; i < knots.length; i++) {
      const [t1, d1] = knots[i];
      const [t0, d0] = knots[i - 1];
      if (t <= t1) return d0 + ((d1 - d0) * (t - t0)) / (t1 - t0);
    }
    return knots[knots.length - 1][1];
  };
  const run = new Run(cfg);
  const evs: Ev[] = [];
  for (let t = 4.125; t < 14980; t += 8) {
    const a = trackingAim(cfg.seed, Math.max(0, t - 30), cfg.params);
    moveTo(run, evs, t, a.yaw + offset(t) + 0.8 * Math.sin(t / 610), a.pitch + 0.5 * Math.sin(t / 940));
  }
  return logOf(cfg, microEvs(evs)).log;
}

/** Flicks where every third shot first drives pitch past +89, then past -89, clicking at each clamp. */
function pitchClamps(): RunLog {
  const cfg = runCfg('flicks', 15000, 17);
  const run = new Run(cfg);
  const evs: Ev[] = [];
  for (let i = 0, t = 300.5; t < 14800; i++, t += 290.25) {
    if (i % 3 === 0) {
      for (const [at, dy] of [[0, -8000], [20, 16000]]) {
        run.move(t + at, 0, dy);
        evs.push([t + at, 0, 0, dy]);
        run.down(t + at + 6);
        evs.push([t + at + 6, 1, 0, 0]);
      }
      t += 40;
    }
    run.advance(t);
    const tg = run.targets()[0];
    if (!tg) continue;
    const [dx, dy] = countsTo(run.aim, tg, K);
    run.move(t, dx, dy);
    evs.push([t, 0, dx, dy]);
    run.down(t + 8);
    evs.push([t + 8, 1, 0, 0]);
  }
  expect(run.aim.pitch).not.toBe(89); // it came back down
  return logOf(cfg, microEvs(evs)).log;
}

/** Gridshot for 60 s with an 8 kHz mouse: each move of the script spread over 125 µs reports up to it. */
function at8kHz(): RunLog {
  const cfg = runCfg('gridshot', 60000, 18);
  const evs: Ev[] = [];
  let prev = 0;
  for (const ev of scriptFor(cfg, 18).evs) {
    const [t, kind, dx, dy] = ev;
    if (kind === 1) {
      evs.push(ev);
      prev = t;
      continue;
    }
    const steps = Math.max(1, Math.floor((t - prev - 1) / 0.125));
    let doneX = 0;
    let doneY = 0;
    for (let j = 1; j <= steps; j++) {
      const x = Math.round((dx * j) / steps);
      const y = Math.round((dy * j) / steps);
      evs.push([t - (steps - j) * 0.125, 0, x - doneX, y - doneY]);
      doneX = x;
      doneY = y;
    }
    prev = t;
  }
  return logOf(cfg, microEvs(evs)).log;
}

const FIXTURES: { name: string; log: RunLog }[] = [
  ...BOARDS.map((b, i) => ({ name: `${b.drill} ${b.durationMs}`, log: humanRun(runCfg(b.drill, b.durationMs, 3 + i), 3 + i).log })),
  { name: 'tracking, yaw past ±180', log: yawSweeps() },
  { name: 'flicks, pitch at both clamps', log: pitchClamps() },
  { name: 'gridshot 60000 at 8 kHz', log: at8kHz() },
];

async function open(page: Page): Promise<void> {
  await page.goto('/dev/replay');
  await page.waitForFunction(() => typeof (window as unknown as Partial<ProbeWindow>).__aimverReplay === 'function');
}

/**
 * Where two analyses differ: `exact` lists every path whose value is not identical, `beyond` those
 * that are not numbers within `rel` of each other (relative). Booleans, strings, nulls, keys and
 * lengths must match exactly.
 */
function differences(a: unknown, b: unknown, rel: number, path = '', out = { exact: [] as string[], beyond: [] as string[] }) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (!Object.is(a, b)) {
      out.exact.push(path);
      if (!(Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b)))) out.beyond.push(`${path}: ${a} (node: ${b})`);
    }
  } else if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) differences((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], rel, `${path}.${k}`, out);
  } else if (!Object.is(a, b)) out.beyond.push(`${path}: ${String(a)} (node: ${String(b)})`);
  return out;
}

/** Distance in units in the last place between two `bits` strings; 0 for two NaNs, Infinity for one. */
function ulps(a: string, b: string): number {
  if (a === 'nan' || b === 'nan') return a === b ? 0 : Infinity;
  const key = (h: string) => {
    const n = BigInt(`0x${h}`);
    // Sign-magnitude to a line: negative doubles below zero.
    return n >> 63n ? -(n & 0x7fffffffffffffffn) : n;
  };
  const d = key(a) - key(b);
  return Number(d < 0n ? -d : d);
}

test.describe('determinism', () => {
  test.beforeEach(async ({ page }) => open(page));

  for (const { name, log } of FIXTURES) {
    test(`replay: ${name}`, async ({ page }, info) => {
      const plain: PlainLog = plainOf(log);
      const node = replayAim(plain);
      // The probe is the verifier's replay, plus the final aim.
      const { yaw, pitch, ...result } = node;
      expect(result).toEqual(replay(log));
      expect(result).toEqual(analyzeRun(log).result);
      expect([yaw, pitch].every(Number.isFinite)).toBe(true);

      // What verification compares (score, hits, shots, accuracy, endedAtMs), the rest of the result
      // and the final aim: bit for bit (toEqual compares numbers with Object.is).
      const inPage = await page.evaluate((p) => (window as unknown as ProbeWindow).__aimverReplay(p), plain);
      expect(inPage).toEqual(node);

      // The analysis (the profile's and the result screen's details) uses sin, cos and atan2 on every
      // click, where engines differ in the last bits (see the Math test): every discrete value must
      // match and every number agree to 1e-9; the count of numbers not bit-identical is annotated.
      const analysis = await page.evaluate((p) => (window as unknown as ProbeWindow).__aimverAnalysis(p), plain);
      const diff = differences(analysis, analysisOf(plain), 1e-9);
      info.annotations.push({ type: 'analysis', description: `${diff.exact.length} numbers not bit-identical to node's${diff.exact.length ? `, first ${diff.exact[0]}` : ''}` });
      expect(diff.beyond).toEqual([]);
    });
  }

  test('the fixtures cover what ranks: every board, hits and misses, an end on count', () => {
    for (const { name, log } of FIXTURES) {
      const r = replay(log);
      if (r.drill === 'tracking') {
        expect(r.onTargetPct, name).toBeGreaterThan(0);
        expect(r.onTargetPct, name).toBeLessThan(100);
      } else if (r.drill === 'switchtrack' || r.drill === 'switchflick') {
        // hold drills, no misses (their hits are their kills): the held-on-target ratio is what is partial
        expect(r.hits, name).toBeGreaterThan(0);
        expect(r.accuracy, name).toBeGreaterThan(0);
        expect(r.accuracy, name).toBeLessThan(1);
      } else {
        expect(r.hits, name).toBeGreaterThan(0);
        expect(r.shots, name).toBeGreaterThan(r.hits);
      }
    }
    const clusters = replay(FIXTURES[BOARDS.findIndex((b) => b.drill === 'clusters')].log);
    expect(clusters.drill).toBe('clusters');
    expect(clusters.endedAtMs).toBeLessThan(clusters.durationMs);
    expect(FIXTURES[FIXTURES.length - 1].log.n).toBeGreaterThan(400_000);
  });

  // Chromium 159 and WebKit 26 already differ from Node 24 in the last bit of sin, cos, tan, asin,
  // acos, atan2, tanh and log2 (WebKit also hypot) on a few percent of inputs, so this cannot ask for
  // identical bits: it bounds the difference at 2 ulps and attaches every input that differs, by
  // function. The replays above are what must be identical.
  test('Math functions: 2000 seeded inputs, within 2 ulps of node, differences attached', async ({ page }, info) => {
    const rand = mulberry32(23);
    const xs = Array.from({ length: 2000 }, (_, i) => {
      const u = rand() * 2 - 1;
      // Unit range (asin, acos), one turn, many turns of unwrapped yaw, a degree count in radians.
      return [u, u * Math.PI, u * 40, (Math.round(u * 72000) / 100) * (Math.PI / 180)][i % 4];
    });
    const node = mathBits(xs);
    const inPage = await page.evaluate((x) => (window as unknown as ProbeWindow).__aimverMath(x), xs);
    expect(inPage.length).toBe(node.length);
    // Each entry is `function input-bits result-bits`: a difference names its function and input.
    const differ = inPage.flatMap((s, i) => (s === node[i] ? [] : [{ page: s, node: node[i] }]));
    const perFunction: Record<string, number> = {};
    for (const d of differ) {
      const name = d.page.slice(0, d.page.lastIndexOf(' ', d.page.lastIndexOf(' ') - 1));
      perFunction[name] = (perFunction[name] ?? 0) + 1;
    }
    info.annotations.push({ type: 'math', description: `${differ.length} of ${node.length} not bit-identical to node's ${JSON.stringify(perFunction)}` });
    await info.attach('math-differences', { body: differ.map((d) => `${d.page} (node: ${d.node.slice(d.node.lastIndexOf(' ') + 1)})`).join('\n'), contentType: 'text/plain' });
    expect(differ.filter((d) => ulps(d.page.slice(d.page.lastIndexOf(' ') + 1), d.node.slice(d.node.lastIndexOf(' ') + 1)) > 2)).toEqual([]);
  });

  test('timestamps: timeOf and Date.parse of a microsecond time', async ({ page }) => {
    const s = '2026-12-01T00:00:01.250999+00:00';
    const node = timeBits(s);
    expect(node.timeOf).toBe(Date.UTC(2026, 11, 1, 0, 0, 1, 250));
    expect(await page.evaluate((x) => (window as unknown as ProbeWindow).__aimverTime(x), s)).toEqual(node);
  });
});

/** Tracking with its horizontal input mirrored: the script of the plain run with every x count turned, so it aims the same way. */
function mirroredTracking(): RunLog {
  const plain = runCfg('tracking', 30000, 21);
  const cfg = funboxConfig({ twist: 'mirrored', durationMs: 30000 }, plain);
  const evs = scriptFor(plain, 21).evs.map(([t, kind, dx, dy]): Ev => [t, kind, -dx, dy]);
  return logOf(cfg, microEvs(evs)).log;
}

// The funbox twists change what the simulation does (a size, a sign, modifiers), so their runs must
// replay the same in the page as in node too. Built with funboxConfig, as the play page builds them.
const FUNBOX_FIXTURES: { name: string; log: RunLog }[] = [
  { name: 'tiny gridshot', log: humanRun(funboxConfig({ twist: 'tiny', durationMs: 30000 }, runCfg('gridshot', 30000, 19)), 19).log },
  { name: 'mirrored tracking', log: mirroredTracking() },
  { name: 'shrinking precision', log: humanRun(funboxConfig({ twist: 'shrinking', durationMs: 60000 }, runCfg('precision', 60000, 20)), 20).log },
];

test.describe('determinism: funbox twists', () => {
  test.beforeEach(async ({ page }) => open(page));

  for (const { name, log } of FUNBOX_FIXTURES) {
    test(`replay: ${name}`, async ({ page }, info) => {
      const plain: PlainLog = plainOf(log);
      const node = replayAim(plain);
      const { yaw, pitch, ...result } = node;
      expect(result).toEqual(replay(log));
      expect(result).toEqual(analyzeRun(log).result);
      expect([yaw, pitch].every(Number.isFinite)).toBe(true);
      expect(await page.evaluate((p) => (window as unknown as ProbeWindow).__aimverReplay(p), plain)).toEqual(node);
      const analysis = await page.evaluate((p) => (window as unknown as ProbeWindow).__aimverAnalysis(p), plain);
      const diff = differences(analysis, analysisOf(plain), 1e-9);
      info.annotations.push({ type: 'analysis', description: `${diff.exact.length} numbers not bit-identical to node's${diff.exact.length ? `, first ${diff.exact[0]}` : ''}` });
      expect(diff.beyond).toEqual([]);
    });
  }

  test('the funbox fixtures carry their twist and play like runs: hits and misses', () => {
    const [tiny, mirrored, shrinking] = FUNBOX_FIXTURES.map((f) => f.log);
    expect(tiny.cfg.variant).toEqual({ sizeMul: 0.6 });
    expect(mirrored.cfg.variant).toEqual({ mirror: true });
    expect(shrinking.cfg.modifiers).toEqual({ shrinkTo: 0.4 });
    for (const { name, log } of FUNBOX_FIXTURES) {
      const r = replay(log);
      if (r.drill === 'tracking') {
        expect(r.onTargetPct, name).toBeGreaterThan(0);
        expect(r.onTargetPct, name).toBeLessThan(100);
      } else {
        expect(r.hits, name).toBeGreaterThan(0);
        expect(r.shots, name).toBeGreaterThan(r.hits);
      }
    }
    // the twist changed the run: the same script without it scores otherwise
    const unmirrored = { ...mirrored, cfg: { ...mirrored.cfg, variant: undefined } };
    expect(replay(unmirrored).onTargetPct).not.toBe(replay(mirrored).onTargetPct);
  });
});

import { Run, type RunConfig, type RunLog, type RunResult } from '../../../sim';
import { analyzeRun, type RunAnalysis } from '../../../stats';
import { timeOf } from '../../../sync/merge';

// What /dev/replay runs in a browser and the determinism e2e runs in Node, the same code on both sides:
// a run log replayed, the analysis of it, and the Math functions the simulation and the analysis use,
// each as exact bits, so a difference between engines names its field or function.

/** A RunLog as plain arrays, as it crosses into a page. */
export interface PlainLog {
  cfg: RunConfig;
  n: number;
  t: number[];
  dx: number[];
  dy: number[];
  kind: number[];
}

export function plainOf(log: RunLog): PlainLog {
  return { cfg: log.cfg, n: log.n, t: Array.from(log.t), dx: Array.from(log.dx), dy: Array.from(log.dy), kind: Array.from(log.kind) };
}

export function logOfPlain(p: PlainLog): RunLog {
  return { cfg: p.cfg, n: p.n, t: Float64Array.from(p.t), dx: Int32Array.from(p.dx), dy: Int32Array.from(p.dy), kind: Uint8Array.from(p.kind) };
}

/** replay(log)'s loop, also giving the final aim. */
export function replayAim(p: PlainLog): RunResult & { yaw: number; pitch: number } {
  const log = logOfPlain(p);
  const run = new Run(log.cfg);
  for (let i = 0; i < log.n; i++) {
    if (log.kind[i] === 0) run.move(log.t[i], log.dx[i], log.dy[i]);
    else run.down(log.t[i]);
  }
  run.advance(log.cfg.durationMs);
  return { ...run.result(), yaw: run.aim.yaw, pitch: run.aim.pitch };
}

const view = new DataView(new ArrayBuffer(8));

/** The float64 bits in hex; every NaN is `nan`, since engines may keep different NaN bits. */
export function bits(x: number): string {
  if (x !== x) return 'nan';
  view.setFloat64(0, x);
  return view.getBigUint64(0).toString(16).padStart(16, '0');
}

export function analysisOf(p: PlainLog): RunAnalysis {
  return analyzeRun(logOfPlain(p));
}

const MATH: readonly [name: string, f: (x: number) => number][] = [
  ['sin', Math.sin],
  ['cos', Math.cos],
  ['tan', Math.tan],
  ['asin', Math.asin],
  ['acos', Math.acos],
  ['atan2(x, 1 - x)', (x) => Math.atan2(x, 1 - x)],
  ['hypot(x, 1)', (x) => Math.hypot(x, 1)],
  ['hypot(x, 1, 1 - x)', (x) => Math.hypot(x, 1, 1 - x)],
  ['sqrt', Math.sqrt],
  ['log2', Math.log2],
  ['tanh', Math.tanh],
];

/** For each x and each function: `name x-bits result-bits`. */
export function mathBits(xs: readonly number[]): string[] {
  return xs.flatMap((x) => MATH.map(([name, f]) => `${name} ${bits(x)} ${bits(f(x))}`));
}

/** timeOf and Date.parse of one string. */
export function timeBits(s: string): { timeOf: number; dateParse: number } {
  return { timeOf: timeOf(s), dateParse: Date.parse(s) };
}

/** What /dev/replay puts on window outside production. */
export interface ProbeWindow {
  __aimverReplay: typeof replayAim;
  __aimverAnalysis: typeof analysisOf;
  __aimverMath: typeof mathBits;
  __aimverTime: typeof timeBits;
}

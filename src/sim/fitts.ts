export interface Trial { distanceDeg: number; mtMs: number; errDeg: number }

const WE_FACTOR = 4.133;
const WE_FLOOR = 0.05;

/** Effective-width throughput in bits/s; 0 for fewer than 2 trials. */
export function throughput(trials: readonly Trial[]): number {
  const n = trials.length;
  const dist = new Float64Array(n);
  const mt = new Float64Array(n);
  const err = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    dist[i] = trials[i].distanceDeg;
    mt[i] = trials[i].mtMs;
    err[i] = trials[i].errDeg;
  }
  return throughputOf(n, dist, mt, err);
}

/** Effective-width throughput over the first `n` entries of parallel arrays, allocating nothing. */
export function throughputOf(n: number, distanceDeg: ArrayLike<number>, mtMs: ArrayLike<number>, errDeg: ArrayLike<number>): number {
  if (n < 2) return 0;
  let errSum = 0;
  for (let i = 0; i < n; i++) errSum += errDeg[i];
  const errMean = errSum / n;
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const d = errDeg[i] - errMean;
    ss += d * d;
  }
  const we = Math.max(WE_FACTOR * Math.sqrt(ss / (n - 1)), WE_FLOOR);
  let idSum = 0;
  let mtSum = 0;
  for (let i = 0; i < n; i++) {
    idSum += Math.log2(distanceDeg[i] / we + 1);
    mtSum += mtMs[i] / 1000;
  }
  if (!(mtSum > 0)) return 0;
  return idSum / n / (mtSum / n);
}

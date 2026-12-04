/**
 * The finder's effective throughput (bits/s): as the drills' `throughputOf` (ISO 9241-9 effective
 * width, 4.133 x the SD of the endpoint errors), except that the errors are winsorised at WINSOR_MADS
 * scaled MADs around their median before the SD is taken. A miss still widens the spread; one wild
 * click (a double click back on the centre, a bounce) no longer sets the whole block. The drills'
 * `throughputOf` is unchanged.
 */
export const WINSOR_MADS = 3;
const MAD_SCALE = 1.4826;
const WE_FACTOR = 4.133;
const WE_FLOOR = 0.05;

function sortPrefix(a: Float64Array, n: number): void {
  for (let i = 1; i < n; i++) {
    const v = a[i];
    let j = i - 1;
    while (j >= 0 && a[j] > v) {
      a[j + 1] = a[j];
      j--;
    }
    a[j + 1] = v;
  }
}

function medianPrefix(a: Float64Array, n: number): number {
  sortPrefix(a, n);
  const h = n >> 1;
  return n % 2 === 1 ? a[h] : (a[h - 1] + a[h]) / 2;
}

/** Over the first `n` entries of parallel arrays; with `scratch` (length >= n) it allocates nothing. */
export function finderThroughput(
  n: number, distanceDeg: ArrayLike<number>, mtMs: ArrayLike<number>, errDeg: ArrayLike<number>, scratch: Float64Array = new Float64Array(n),
): number {
  if (n < 2) return 0;
  for (let i = 0; i < n; i++) scratch[i] = errDeg[i];
  const med = medianPrefix(scratch, n);
  for (let i = 0; i < n; i++) scratch[i] = Math.abs(errDeg[i] - med);
  const lim = WINSOR_MADS * MAD_SCALE * medianPrefix(scratch, n);
  const lo = med - lim;
  const hi = med + lim;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const e = errDeg[i];
    sum += e < lo ? lo : e > hi ? hi : e;
  }
  const mean = sum / n;
  let ss = 0;
  let idSum = 0;
  let mtSum = 0;
  for (let i = 0; i < n; i++) {
    const e = errDeg[i];
    const d = (e < lo ? lo : e > hi ? hi : e) - mean;
    ss += d * d;
  }
  const we = Math.max(WE_FACTOR * Math.sqrt(ss / (n - 1)), WE_FLOOR);
  for (let i = 0; i < n; i++) {
    idSum += Math.log2(distanceDeg[i] / we + 1);
    mtSum += mtMs[i] / 1000;
  }
  if (!(mtSum > 0)) return 0;
  return idSum / n / (mtSum / n);
}

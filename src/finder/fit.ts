/**
 * The finder's fit: score = a.x^2 + b.x + c_s + d.blockIndex, where x = ln(cm/360) less its mean over
 * the blocks, c_s is one offset per pooled session, and blockIndex is the block's place in its own
 * session's order (less its mean). Weighted least squares, solved with a small Gauss-Jordan inverse.
 */

export interface Coeffs {
  a: number;
  b: number;
  /** Drift per block. */
  d: number;
  /** One per session. */
  offsets: Float64Array;
}

/** A flagged block's weight in the fit. */
export const BAD_BLOCK_WEIGHT = 0.5;
/** A block this many (normal-consistent) MADs of residual below the fit is flagged. */
export const BAD_MADS = 3;
/** A block with more than this share of its scored flicks missed is flagged. */
export const BAD_MISS_SHARE = 0.5;
/** MAD scaled to estimate a normal standard deviation. */
const MAD_SCALE = 1.4826;

/** Inverse of the p x p row-major matrix `m` (Gauss-Jordan, partial pivoting); null if singular. `m` is left unchanged. */
export function invert(m: ArrayLike<number>, p: number): Float64Array | null {
  const a = Float64Array.from(m as ArrayLike<number>);
  const inv = new Float64Array(p * p);
  for (let i = 0; i < p; i++) inv[i * p + i] = 1;
  let scale = 0;
  for (let i = 0; i < p * p; i++) scale = Math.max(scale, Math.abs(a[i]));
  const tiny = scale * 1e-12;
  for (let col = 0; col < p; col++) {
    let piv = col;
    for (let r = col + 1; r < p; r++) if (Math.abs(a[r * p + col]) > Math.abs(a[piv * p + col])) piv = r;
    if (!(Math.abs(a[piv * p + col]) > tiny)) return null;
    if (piv !== col) {
      for (let k = 0; k < p; k++) {
        let t = a[col * p + k];
        a[col * p + k] = a[piv * p + k];
        a[piv * p + k] = t;
        t = inv[col * p + k];
        inv[col * p + k] = inv[piv * p + k];
        inv[piv * p + k] = t;
      }
    }
    const d = a[col * p + col];
    for (let k = 0; k < p; k++) {
      a[col * p + k] /= d;
      inv[col * p + k] /= d;
    }
    for (let r = 0; r < p; r++) {
      if (r === col) continue;
      const f = a[r * p + col];
      if (f === 0) continue;
      for (let k = 0; k < p; k++) {
        a[r * p + k] -= f * a[col * p + k];
        inv[r * p + k] -= f * inv[col * p + k];
      }
    }
  }
  return inv;
}

/**
 * A weighted least-squares fit over fixed blocks: the design (sens, session, order) and weights are
 * fixed at construction, so every fit (the bootstrap's thousand) is one p x n product into a
 * reused `Coeffs`, allocating nothing.
 */
export class Fitter {
  readonly n: number;
  readonly p: number;
  readonly sessions: number;
  /** Mean ln(cm/360) over the blocks: x is centred on it. */
  readonly xMean: number;
  readonly indexMean: number;
  /** False when the design is singular (fewer than three distinct sens values, say). */
  readonly ok: boolean;
  /** The lowest and highest ln(cm/360) tested. */
  readonly xMin: number;
  readonly xMax: number;
  // (X'WX)^-1 X'W, p x n: coefficients = h . y.
  private readonly h: Float64Array;

  constructor(x: ArrayLike<number>, session: ArrayLike<number>, index: ArrayLike<number>, w: ArrayLike<number>, sessions: number) {
    const n = x.length;
    const p = 3 + sessions;
    this.n = n;
    this.p = p;
    this.sessions = sessions;
    let xs = 0;
    let is = 0;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < n; i++) {
      xs += x[i];
      is += index[i];
      if (x[i] < lo) lo = x[i];
      if (x[i] > hi) hi = x[i];
    }
    this.xMean = n === 0 ? 0 : xs / n;
    this.indexMean = n === 0 ? 0 : is / n;
    this.xMin = lo;
    this.xMax = hi;
    // Design rows: [x^2, x, d, one-hot session...].
    const X = new Float64Array(n * p);
    for (let i = 0; i < n; i++) {
      const xc = x[i] - this.xMean;
      X[i * p] = xc * xc;
      X[i * p + 1] = xc;
      X[i * p + 2] = index[i] - this.indexMean;
      X[i * p + 3 + session[i]] = 1;
    }
    const xtwx = new Float64Array(p * p);
    for (let i = 0; i < n; i++) {
      for (let r = 0; r < p; r++) {
        const v = w[i] * X[i * p + r];
        if (v === 0) continue;
        for (let c = 0; c < p; c++) xtwx[r * p + c] += v * X[i * p + c];
      }
    }
    const inv = n >= p ? invert(xtwx, p) : null;
    this.ok = inv !== null;
    this.h = new Float64Array(p * n);
    if (inv) {
      for (let r = 0; r < p; r++) {
        for (let i = 0; i < n; i++) {
          let s = 0;
          for (let k = 0; k < p; k++) s += inv[r * p + k] * X[i * p + k];
          this.h[r * n + i] = s * w[i];
        }
      }
    }
  }

  /** Fits scores `y` (one per block) into `out`; false if the design is singular. */
  fit(y: ArrayLike<number>, out: Coeffs): boolean {
    if (!this.ok) return false;
    const { n, h } = this;
    for (let r = 0; r < this.p; r++) {
      let s = 0;
      const base = r * n;
      for (let i = 0; i < n; i++) s += h[base + i] * y[i];
      if (r === 0) out.a = s;
      else if (r === 1) out.b = s;
      else if (r === 2) out.d = s;
      else out.offsets[r - 3] = s;
    }
    return true;
  }

  /** The fitted score at ln(cm/360) `x` for a session and block index. */
  predict(c: Coeffs, x: number, session: number, index: number): number {
    const xc = x - this.xMean;
    return c.a * xc * xc + c.b * xc + c.offsets[session] + c.d * (index - this.indexMean);
  }

  /** The ln(cm/360) of the curve's peak, -b / 2a, uncentred; NaN unless a < 0. */
  vertex(c: Coeffs): number {
    return c.a < 0 ? this.xMean - c.b / (2 * c.a) : NaN;
  }
}

function median(xs: Float64Array): number {
  const a = Float64Array.from(xs).sort();
  const h = a.length >> 1;
  return a.length === 0 ? 0 : a.length % 2 === 1 ? a[h] : (a[h - 1] + a[h]) / 2;
}

/**
 * Bad blocks: a block is flagged when its score is more than BAD_MADS MADs (scaled to a normal SD)
 * below the unweighted fit at its sens, or when more than BAD_MISS_SHARE of its scored flicks missed.
 * Flagged blocks stay in the fit at BAD_BLOCK_WEIGHT.
 */
export function flagBlocks(
  x: ArrayLike<number>, session: ArrayLike<number>, index: ArrayLike<number>, y: ArrayLike<number>, missShare: ArrayLike<number>, sessions: number,
): boolean[] {
  const n = x.length;
  const flags: boolean[] = [];
  for (let i = 0; i < n; i++) flags.push(missShare[i] > BAD_MISS_SHARE);
  const f = new Fitter(x, session, index, new Float64Array(n).fill(1), sessions);
  const c: Coeffs = { a: 0, b: 0, d: 0, offsets: new Float64Array(sessions) };
  if (!f.fit(y, c)) return flags;
  const r = new Float64Array(n);
  let scale = 0;
  for (let i = 0; i < n; i++) {
    r[i] = y[i] - f.predict(c, x[i], session[i], index[i]);
    scale = Math.max(scale, Math.abs(y[i]));
  }
  const med = median(r);
  const dev = new Float64Array(n);
  for (let i = 0; i < n; i++) dev[i] = Math.abs(r[i] - med);
  const mad = MAD_SCALE * median(dev);
  // Noiseless data has a MAD of rounding error: flag nothing on throughput then.
  if (!(mad > scale * 1e-9)) return flags;
  for (let i = 0; i < n; i++) if (r[i] < -BAD_MADS * mad) flags[i] = true;
  return flags;
}

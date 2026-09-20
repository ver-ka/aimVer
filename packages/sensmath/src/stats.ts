import { createRng, type Rng } from "@sens/sim";

export function median(values: number[]): number {
  if (values.length === 0) return NaN;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function mean(values: number[]): number {
  if (values.length === 0) return NaN;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function percentile(sorted: number[], p: number): number {
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export interface BootstrapCI {
  point: number;
  low: number;
  high: number;
}

/** Percentile bootstrap CI of the median, seeded for reproducibility. Default is a 90% CI — every UI label calling this says "90% interval". */
export function bootstrapMedianCI(
  values: number[],
  opts: { iterations?: number; alpha?: number; seed?: string } = {},
): BootstrapCI {
  const iterations = opts.iterations ?? 2000;
  const alpha = opts.alpha ?? 0.1;
  const rng: Rng = createRng(opts.seed ?? "bootstrap");

  const point = median(values);
  if (values.length === 0) return { point: NaN, low: NaN, high: NaN };

  const resampleMedians: number[] = [];
  const n = values.length;
  for (let i = 0; i < iterations; i++) {
    const sample: number[] = new Array(n);
    for (let j = 0; j < n; j++) {
      sample[j] = values[Math.floor(rng() * n)];
    }
    resampleMedians.push(median(sample));
  }
  resampleMedians.sort((a, b) => a - b);

  return {
    point,
    low: percentile(resampleMedians, alpha / 2),
    high: percentile(resampleMedians, 1 - alpha / 2),
  };
}

export interface LinearFit {
  slope: number;
  intercept: number;
  r: number;
}

/** Ordinary least squares fit of y on x, plus Pearson r. */
export function linearRegression(xs: number[], ys: number[]): LinearFit {
  const n = xs.length;
  if (n < 2) return { slope: 0, intercept: ys[0] ?? 0, r: 0 };
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  const intercept = my - slope * mx;
  const r = sxx === 0 || syy === 0 ? 0 : sxy / Math.sqrt(sxx * syy);
  return { slope, intercept, r };
}

/** Quadratic (y = a*x^2 + b*x + c) least-squares fit via normal equations. */
export interface QuadraticFit {
  a: number;
  b: number;
  c: number;
  vertexX: number;
}

export function quadraticRegression(xs: number[], ys: number[]): QuadraticFit {
  const n = xs.length;
  let s0 = n,
    s1 = 0,
    s2 = 0,
    s3 = 0,
    s4 = 0,
    t0 = 0,
    t1 = 0,
    t2 = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i];
    const y = ys[i];
    const x2 = x * x;
    s1 += x;
    s2 += x2;
    s3 += x2 * x;
    s4 += x2 * x2;
    t0 += y;
    t1 += x * y;
    t2 += x2 * y;
  }
  // Solve the 3x3 normal-equation system [s4 s3 s2; s3 s2 s1; s2 s1 s0] * [a b c]' = [t2 t1 t0]'
  const A = [
    [s4, s3, s2, t2],
    [s3, s2, s1, t1],
    [s2, s1, s0, t0],
  ];
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(A[row][col]) > Math.abs(A[pivot][col])) pivot = row;
    }
    [A[col], A[pivot]] = [A[pivot], A[col]];
    const pv = A[col][col] || 1e-9;
    for (let row = 0; row < 3; row++) {
      if (row === col) continue;
      const factor = A[row][col] / pv;
      for (let c = col; c < 4; c++) A[row][c] -= factor * A[col][c];
    }
  }
  const a = A[0][3] / (A[0][0] || 1e-9);
  const b = A[1][3] / (A[1][1] || 1e-9);
  const c = A[2][3] / (A[2][2] || 1e-9);
  const vertexX = a === 0 ? 0 : -b / (2 * a);
  return { a, b, c, vertexX };
}

export interface QuadraticVertexCI {
  vertexX: number;
  low: number;
  high: number;
  fit: QuadraticFit;
}

/**
 * Bootstrap CI on a quadratic fit's vertex, resampling each group's y
 * values with replacement (the x design points — e.g. sweep candidates —
 * are fixed by construction and never resampled).
 *
 * A resample that comes out non-concave (a >= 0, no interior maximum) has
 * no real vertex to report. Rather than leave it at quadraticRegression's
 * a=0 default of x=0 — which would silently collapse the CI toward that
 * point and understate uncertainty exactly when the data says "we don't
 * know" — it's pushed to the edge of a wide bound in whichever direction
 * the resample's linear trend (b) points. That correctly widens the CI
 * whenever a meaningful share of resamples fail to find a real peak.
 */
export function bootstrapQuadraticVertexCI(
  groups: { x: number; ys: number[] }[],
  opts: { iterations?: number; alpha?: number; seed?: string } = {},
): QuadraticVertexCI {
  const iterations = opts.iterations ?? 2000;
  const alpha = opts.alpha ?? 0.1;
  const rng: Rng = createRng(opts.seed ?? "bootstrap-vertex");

  const xs = groups.map((g) => g.x);
  const pointYs = groups.map((g) => median(g.ys));
  const fit = quadraticRegression(xs, pointYs);

  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const xMid = (xMin + xMax) / 2;
  const clampBound = (xMax - xMin) * 5;

  const vertices: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const resampledYs = groups.map((g) => {
      const n = g.ys.length;
      const sample: number[] = new Array(n);
      for (let j = 0; j < n; j++) sample[j] = g.ys[Math.floor(rng() * n)];
      return median(sample);
    });
    const resampleFit = quadraticRegression(xs, resampledYs);
    const v =
      resampleFit.a < 0
        ? Math.max(xMid - clampBound, Math.min(xMid + clampBound, resampleFit.vertexX))
        : xMid + (resampleFit.b >= 0 ? clampBound : -clampBound);
    vertices.push(v);
  }
  vertices.sort((a, b) => a - b);

  return {
    vertexX: fit.a < 0 ? fit.vertexX : xMid,
    low: percentile(vertices, alpha / 2),
    high: percentile(vertices, 1 - alpha / 2),
    fit,
  };
}

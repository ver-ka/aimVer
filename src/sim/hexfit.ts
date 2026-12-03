// A cluster's layout: target centres on a hexagonal lattice around the cluster's centre, in degrees
// of yaw and pitch. Pure arithmetic shared by the clusters drill and its parameter rules.

/** The gap a cluster keeps between neighbouring targets, as a fraction of their angular diameter. */
export const CLUSTER_GAP = 0.2;

const H = Math.sqrt(3) / 2;
// Lattice points exactly on the rim count as inside.
const RIM = 1e-12;
const SEARCH_STEPS = 48;

/**
 * Points of a hexagonal lattice with spacing `step`, one point at the origin, within `radius` of the
 * origin: written to `xs`, `ys` (in row order) when given, and counted. Allocation-free.
 */
export function hexPoints(step: number, radius: number, xs: Float64Array | null = null, ys: Float64Array | null = null): number {
  const lim = radius / step + RIM;
  const rows = Math.floor(lim / H);
  let n = 0;
  for (let k = -rows; k <= rows; k++) {
    const y = k * H;
    const w = Math.sqrt(Math.max(0, lim * lim - y * y));
    const shift = k / 2;
    const last = Math.floor(w - shift);
    for (let i = Math.ceil(-w - shift); i <= last; i++) {
      if (xs && ys) {
        xs[n] = (i + shift) * step;
        ys[n] = y * step;
      }
      n++;
    }
  }
  return n;
}

/** How one wave of a cluster is laid out, degrees. */
export interface ClusterFit {
  /** Least distance between two target centres: the angular diameter plus CLUSTER_GAP of it. */
  sep: number;
  /** Lattice spacing. */
  step: number;
  /** Each centre moves at most this far from its lattice point: (step - sep) / 2, so sep always holds. */
  jitter: number;
  /** Every centre lies within this of the cluster's centre: clusterDeg, or more when n targets need it. */
  extent: number;
}

/**
 * The layout of `n` targets of angular radius `angRadiusDeg` in a cluster of radius `clusterDeg`.
 * When the cluster holds 2n lattice points at spacing `sep`, the spacing is the largest that still
 * leaves 2n sites, so the n targets take about half of them, with clumps and gaps, and the slack
 * becomes jitter. When it holds n but not 2n, the spacing is the largest that still fits n (the
 * targets fill the cluster). Otherwise the spacing is `sep` and the extent grows to the smallest
 * radius that holds n. Deterministic; writes `out`.
 */
export function fitCluster(angRadiusDeg: number, n: number, clusterDeg: number, out: ClusterFit): ClusterFit {
  const sep = 2 * angRadiusDeg * (1 + CLUSTER_GAP);
  let step = sep;
  let extent = clusterDeg;
  const room = hexPoints(sep, clusterDeg);
  if (room >= n) {
    const sites = room >= 2 * n ? 2 * n : n;
    // Largest spacing with that many points inside: the count only falls as the spacing grows.
    let lo = sep;
    let hi = 2 * clusterDeg + sep;
    if (hexPoints(hi, clusterDeg) >= sites) lo = hi;
    else {
      for (let s = 0; s < SEARCH_STEPS; s++) {
        const mid = (lo + hi) / 2;
        if (hexPoints(mid, clusterDeg) >= sites) lo = mid;
        else hi = mid;
      }
    }
    step = lo;
  } else {
    // Smallest radius holding n points at spacing sep; a row through the origin alone holds 2n + 1 within sep * n.
    let lo = clusterDeg;
    let hi = sep * n;
    for (let s = 0; s < SEARCH_STEPS; s++) {
      const mid = (lo + hi) / 2;
      if (hexPoints(sep, mid) >= n) hi = mid;
      else lo = mid;
    }
    extent = hi;
  }
  out.sep = sep;
  out.step = step;
  out.jitter = (step - sep) / 2;
  out.extent = extent;
  return out;
}

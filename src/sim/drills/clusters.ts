import { fitCluster, hexPoints, type ClusterFit } from '../hexfit';
import { aimDir, rayHitsSphere } from '../math';
import { CLUSTERS_CAP_MS, angularRadiusDeg, minPitchDeg, viewPitchLimitDeg, viewYawLimitDeg, type ClustersParams } from '../params';
import { EYE, TICK_MS, type Aim, type DrillLogic, type DrillResult, type RunConfig, type Target, type Vec3 } from '../types';

/** Tries for a wave centre at least one cluster across from the previous one; then the farthest try is kept. */
const CENTRE_ATTEMPTS = 32;
/** Tries to jitter a target off its lattice point and stay inside the cluster; then it keeps the lattice point. */
const JITTER_ATTEMPTS = 4;

/** Score: hits x accuracy per minute to the end, rounded; 0 with no hits. An end within the first tick counts as one tick. */
export function clustersScore(hits: number, shots: number, elapsedMs: number): number {
  if (hits === 0 || shots === 0) return 0;
  return Math.round((hits * (hits / shots) * 60000) / Math.max(elapsedMs, TICK_MS));
}

/** Wave k's target radius: geometric from startRadius (first wave) to endRadius (last). */
export function waveRadius(p: ClustersParams, k: number): number {
  const waves = Math.ceil(p.total / p.perWave);
  if (waves <= 1 || k <= 0) return p.startRadius;
  if (k >= waves - 1) return p.endRadius;
  return p.startRadius * Math.pow(p.endRadius / p.startRadius, k / (waves - 1));
}

/** The whole run's layout, made before the first frame: the waves in order and each one's centre and extent (degrees). */
export interface ClusterPlan {
  waves: Target[][];
  yaw: Float64Array;
  pitch: Float64Array;
  extent: Float64Array;
}

/**
 * Lays out every wave, drawing from `rng` in order. A wave's centre is drawn within the spread,
 * capped so the whole cluster stays in the view and above the floor for its targets' size (the
 * floor wins over the spread), and at least the two clusters' extents from the previous centre
 * when one of CENTRE_ATTEMPTS tries is (else the farthest try). Its targets are `n` points of a
 * hexagonal lattice (see fitCluster) chosen at random, the lattice turned by a random angle, each
 * point jittered by up to the fit's jitter within the extent, so no two targets of a wave come
 * closer than the fit's sep. Targets lie on the sphere of radius `distance` around the eye.
 */
export function planClusters(rng: () => number, p: ClustersParams): ClusterPlan {
  const count = Math.ceil(p.total / p.perWave);
  const fit: ClusterFit = { sep: 0, step: 0, jitter: 0, extent: 0 };
  let capacity = 0;
  for (let k = 0; k < count; k++) {
    fitCluster(angularRadiusDeg(waveRadius(p, k), p.distance), sizeOf(p, k), p.clusterDeg, fit);
    capacity = Math.max(capacity, hexPoints(fit.step, fit.extent));
  }
  const xs = new Float64Array(capacity);
  const ys = new Float64Array(capacity);
  const order = new Int32Array(capacity);
  const plan: ClusterPlan = { waves: [], yaw: new Float64Array(count), pitch: new Float64Array(count), extent: new Float64Array(count) };
  const aim: Aim = { yaw: 0, pitch: 0 };
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  let id = 1;
  for (let k = 0; k < count; k++) {
    const r = waveRadius(p, k);
    const n = sizeOf(p, k);
    fitCluster(angularRadiusDeg(r, p.distance), n, p.clusterDeg, fit);
    const ext = fit.extent;

    const yawRoom = Math.max(0, Math.min(p.spreadYawDeg, viewYawLimitDeg(r, p.distance) - ext));
    const lo = Math.max(-p.spreadPitchDeg, minPitchDeg(r, p.distance) + ext);
    const hi = Math.max(lo, Math.min(p.spreadPitchDeg, viewPitchLimitDeg(r, p.distance) - ext));
    const need = k === 0 ? 0 : ext + plan.extent[k - 1];
    let far = -1;
    for (let a = 0; a < CENTRE_ATTEMPTS; a++) {
      const cy = (rng() * 2 - 1) * yawRoom;
      const cp = lo + rng() * (hi - lo);
      const gap = k === 0 ? 0 : Math.hypot(cy - plan.yaw[k - 1], cp - plan.pitch[k - 1]);
      if (gap > far) {
        far = gap;
        plan.yaw[k] = cy;
        plan.pitch[k] = cp;
      }
      if (gap >= need) break;
    }
    plan.extent[k] = ext;

    const points = hexPoints(fit.step, ext, xs, ys);
    for (let i = 0; i < points; i++) order[i] = i;
    const turn = rng() * (Math.PI / 3);
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const wave: Target[] = [];
    for (let m = 0; m < n; m++) {
      const pick = m + Math.floor(rng() * (points - m));
      const q = order[pick];
      order[pick] = order[m];
      order[m] = q;
      let ox = xs[q] * c - ys[q] * s;
      let oy = xs[q] * s + ys[q] * c;
      if (fit.jitter > 0) {
        for (let a = 0; a < JITTER_ATTEMPTS; a++) {
          const th = rng() * 2 * Math.PI;
          const rho = fit.jitter * Math.sqrt(rng());
          const jx = ox + rho * Math.cos(th);
          const jy = oy + rho * Math.sin(th);
          if (jx * jx + jy * jy <= ext * ext) {
            ox = jx;
            oy = jy;
            break;
          }
        }
      }
      aim.yaw = plan.yaw[k] + ox;
      aim.pitch = plan.pitch[k] + oy;
      aimDir(aim, dir);
      wave.push({ id: id++, x: EYE.x + dir.x * p.distance, y: EYE.y + dir.y * p.distance, z: EYE.z + dir.z * p.distance, r });
    }
    plan.waves.push(wave);
  }
  return plan;
}

/** Targets in wave k: perWave, the last wave what is left of total. */
function sizeOf(p: ClustersParams, k: number): number {
  return Math.min(p.perWave, p.total - k * p.perWave);
}

/**
 * Clusters: a race to `total` kills. One wave is up at a time; hitting its last target shows the
 * next. The run ends at the last kill or at CLUSTERS_CAP_MS, whichever is first; the score is
 * clustersScore over the time to that end. Every wave is laid out up front (planClusters), so a
 * click or a tick only reads and removes. No modifiers.
 */
export function createClusters(cfg: RunConfig, rng: () => number, p: ClustersParams): DrillLogic {
  const plan = planClusters(rng, p);
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  let wave = 0;
  let list = plan.waves[0];
  let hits = 0;
  let shots = 0;
  // Time of the latest tick, and when the drill ended itself (-1 while it runs).
  let now = 0;
  let endMs = -1;

  return {
    targets: () => list,
    onDown(_t: number, aim: Aim): boolean {
      shots++;
      aimDir(aim, dir);
      for (let i = 0; i < list.length; i++) {
        if (!rayHitsSphere(dir, list[i])) continue;
        hits++;
        // Remove in place, keeping the order.
        for (let j = i; j < list.length - 1; j++) list[j] = list[j + 1];
        list.pop();
        if (hits >= p.total) endMs = now;
        else if (list.length === 0) list = plan.waves[++wave];
        return true;
      }
      return false;
    },
    onTick(t: number): void {
      now = t;
      if (endMs < 0 && t >= CLUSTERS_CAP_MS) endMs = CLUSTERS_CAP_MS;
    },
    over: () => endMs >= 0,
    liveScore: () => clustersScore(hits, shots, endMs >= 0 ? endMs : now),
    liveHits: () => hits,
    liveShots: () => shots,
    result(durationMs: number): DrillResult {
      const accuracy = shots === 0 ? 0 : hits / shots;
      return { drill: cfg.drill, durationMs, score: clustersScore(hits, shots, endMs >= 0 ? endMs : durationMs), hits, shots, accuracy };
    },
  };
}

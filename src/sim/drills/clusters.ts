import { aimDir, rayHitsSphere } from '../math';
import { CLUSTERS_CAP_MS, CLUSTERS_WAVES, MIN_TARGET_RADIUS, roomGrid, waveRadius, waveRoom, waveSize, type ClustersParams, type RoomGrid, type WaveRoom } from '../params';
import { EYE, type Aim, type DrillLogic, type DrillResult, type RunConfig, type Target, type Vec3 } from '../types';

// The rules follow a community mass-clicking scenario (3 waves of 50: medium, large, small; +10 a
// hit, -5 a miss, -10 a second); see docs/superpowers/specs/2026-12-03-clusters-design.md.

/** Random tries per target for a spot clear of the others; then it takes the try that overlaps least. */
const PLACE_ATTEMPTS = 64;
/** Sweeps of pushing overlapping pairs apart before a wave falls back to points of its lattice. */
const RELAX_SWEEPS = 500;
/** A push leaves a pair this much over two angular radii apart, so float noise cannot keep it overlapping. */
const PUSH_MARGIN = 1.0005;

const DEG = Math.PI / 180;

/**
 * Score: +10 a hit, -5 a miss, -10 a second to `elapsedMs`, rounded (half up), never below 0.
 * Whole numbers throughout: 1000 hits - 500 misses - elapsedMs, in hundredths of a point.
 */
export function clustersScore(hits: number, misses: number, elapsedMs: number): number {
  const s = Math.round((1000 * hits - 500 * misses - elapsedMs) / 100);
  return s > 0 ? s : 0;
}

export { waveRadius };

/** The whole run's layout, made before the first frame: the waves in order. */
export interface ClusterPlan {
  waves: Target[][];
}

/**
 * Lays out every wave, drawing from `rng` in order. Wave k has waveSize(p) targets of radius
 * waveRadius(p, k) on the sphere of radius `distance` around the eye, centres within the wave's
 * room (waveRoom: the spread, the view and the floor), and no two closer than twice their angular
 * radius (touching is fine). Each target is drawn uniformly over the room, retried up to
 * PLACE_ATTEMPTS times to land clear of the ones before it, else kept where it overlaps least; a wave
 * left with overlaps then has its overlapping pairs pushed apart (within the room) for up to
 * RELAX_SWEEPS sweeps. A wave still overlapping after that (only near the fit limit) takes random
 * points of its lattice (roomGrid), which clustersFit guarantees there are enough of.
 */
export function planClusters(rng: () => number, p: ClustersParams): ClusterPlan {
  const n = waveSize(p);
  const yaw = new Float64Array(n);
  const pitch = new Float64Array(n);
  const ux = new Float64Array(n);
  const uy = new Float64Array(n);
  const uz = new Float64Array(n);
  const room: WaveRoom = { ang: 0, yaw: 0, low: 0, high: 0 };
  const grid: RoomGrid = { cols: 0, rows: 0, yawStep: 0, pitchStep: 0, yaw0: 0, pitch0: 0 };
  const aim: Aim = { yaw: 0, pitch: 0 };
  const dir: Vec3 = { x: 0, y: 0, z: 0 };

  const set = (i: number, y: number, q: number): void => {
    yaw[i] = y;
    pitch[i] = q;
    aim.yaw = y;
    aim.pitch = q;
    aimDir(aim, dir);
    ux[i] = dir.x;
    uy[i] = dir.y;
    uz[i] = dir.z;
  };
  /** Cosine of the angle between centres i and j. */
  const dot = (i: number, j: number): number => ux[i] * ux[j] + uy[i] * uy[j] + uz[i] * uz[j];
  const overlapping = (limit: number): boolean => {
    for (let i = 1; i < n; i++) for (let j = 0; j < i; j++) if (dot(i, j) > limit) return true;
    return false;
  };

  const plan: ClusterPlan = { waves: [] };
  let id = 1;
  for (let k = 0; k < CLUSTERS_WAVES; k++) {
    const r = waveRadius(p, k);
    waveRoom(p, k, room);
    const sep = 2 * room.ang;
    // Two centres overlap when the cosine of their angle is above this.
    const limit = Math.cos(sep * DEG);
    const span = room.high - room.low;

    for (let m = 0; m < n; m++) {
      let bestY = 0;
      let bestP = 0;
      let bestDot = Infinity;
      for (let a = 0; a < PLACE_ATTEMPTS; a++) {
        set(m, (rng() * 2 - 1) * room.yaw, room.low + rng() * span);
        let near = -Infinity;
        for (let j = 0; j < m; j++) near = Math.max(near, dot(m, j));
        if (near <= limit) {
          bestDot = -Infinity;
          break;
        }
        if (near < bestDot) {
          bestDot = near;
          bestY = yaw[m];
          bestP = pitch[m];
        }
      }
      if (bestDot !== -Infinity) set(m, bestY, bestP);
    }

    for (let s = 0; s < RELAX_SWEEPS && overlapping(limit); s++) {
      for (let i = 1; i < n; i++) {
        for (let j = 0; j < i; j++) {
          const c = dot(i, j);
          if (c <= limit) continue;
          // Apart along their separation in yaw (scaled to the sphere) and pitch, half the shortfall each.
          const cos = Math.cos(((pitch[i] + pitch[j]) / 2) * DEG);
          let dy = (yaw[i] - yaw[j]) * cos;
          let dp = pitch[i] - pitch[j];
          let len = Math.hypot(dy, dp);
          if (len < 1e-9) {
            dy = 1;
            dp = 0;
            len = 1;
          }
          const push = (sep * PUSH_MARGIN - Math.acos(Math.min(1, c)) / DEG) / 2;
          const sy = (dy / len) * (push / cos);
          const sp = (dp / len) * push;
          set(i, clamp(yaw[i] + sy, -room.yaw, room.yaw), clamp(pitch[i] + sp, room.low, room.high));
          set(j, clamp(yaw[j] - sy, -room.yaw, room.yaw), clamp(pitch[j] - sp, room.low, room.high));
        }
      }
    }

    if (overlapping(limit)) {
      roomGrid(room, grid);
      const points = grid.cols * grid.rows;
      if (points >= n) {
        const order = new Int32Array(points);
        for (let i = 0; i < points; i++) order[i] = i;
        for (let m = 0; m < n; m++) {
          const pick = m + Math.floor(rng() * (points - m));
          const q = order[pick];
          order[pick] = order[m];
          order[m] = q;
          set(m, grid.yaw0 + (q % grid.cols) * grid.yawStep, grid.pitch0 + Math.floor(q / grid.cols) * grid.pitchStep);
        }
      }
    }

    const wave: Target[] = [];
    for (let m = 0; m < n; m++) {
      wave.push({ id: id++, x: EYE.x + ux[m] * p.distance, y: EYE.y + uy[m] * p.distance, z: EYE.z + uz[m] * p.distance, r });
    }
    plan.waves.push(wave);
  }
  return plan;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Clusters: a race to `total` kills over CLUSTERS_WAVES waves. One wave is up at a time; hitting its
 * last target shows the next. The run ends at the last kill or at CLUSTERS_CAP_MS, whichever is
 * first. The score (clustersScore) drains with time, so the live number falls between hits: it is
 * worked out from the hits, the misses and the latest tick. Every wave is laid out up front
 * (planClusters), so a click or a tick only reads and removes. No modifiers. Arcade's tiny scales the
 * live wave (`scale`), and a wave that shows while it lasts.
 */
export function createClusters(cfg: RunConfig, rng: () => number, p: ClustersParams): DrillLogic {
  const plan = planClusters(rng, p);
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  let wave = 0;
  let list = plan.waves[0];
  let lastHit = 0;
  // Arcade: the live size multiplier, applied to each wave from its base radius.
  let sizeMul = 1;
  let hits = 0;
  let shots = 0;

  const sizeWave = (): void => {
    const scaled = waveRadius(p, wave) * sizeMul;
    const r = scaled < MIN_TARGET_RADIUS ? MIN_TARGET_RADIUS : scaled;
    for (let i = 0; i < list.length; i++) list[i].r = r;
  };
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
        lastHit = list[i].id;
        // Remove in place, keeping the order.
        for (let j = i; j < list.length - 1; j++) list[j] = list[j + 1];
        list.pop();
        if (hits >= p.total) endMs = now;
        else if (list.length === 0) {
          list = plan.waves[++wave];
          if (sizeMul !== 1) sizeWave();
        }
        return true;
      }
      return false;
    },
    onTick(t: number): void {
      now = t;
      if (endMs < 0 && t >= CLUSTERS_CAP_MS) endMs = CLUSTERS_CAP_MS;
    },
    over: () => endMs >= 0,
    liveScore: () => clustersScore(hits, shots - hits, endMs >= 0 ? endMs : now),
    liveHits: () => hits,
    liveShots: () => shots,
    lastHitId: () => lastHit,
    scale(mul: number): void {
      sizeMul = mul;
      sizeWave();
    },
    result(durationMs: number): DrillResult {
      const accuracy = shots === 0 ? 0 : hits / shots;
      return { drill: cfg.drill, durationMs, score: clustersScore(hits, shots - hits, endMs >= 0 ? endMs : durationMs), hits, shots, accuracy };
    },
  };
}

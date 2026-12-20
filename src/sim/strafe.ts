import { aimDir } from './math';
import { angularRadiusDeg } from './params';
import { EYE, TICK_MS, type Target, type Vec3 } from './types';

/**
 * A line of targets moving only left and right, all at one distance. Yaw and speed are in degrees;
 * `minSpawnDeg` is how far a respawn keeps from the aim (the 2D angle between the two directions).
 * Without lanes the line is at eye level (pitch 0).
 */
export interface StrafeParams {
  count: number;
  radius: number;
  distance: number;
  minSpeedDegPerSec: number;
  maxSpeedDegPerSec: number;
  rangeYawDeg: number;
  minSpawnDeg: number;
}

/** A strafe line stacked in `lanes` height lanes, `laneGapDeg` apart in pitch and centred on eye level. */
export interface LanedStrafeParams extends StrafeParams {
  lanes: number;
  laneGapDeg: number;
}

/** How many lanes the line has: `lanes`, or 1 for a line without them. */
export function laneCount(p: Partial<LanedStrafeParams>): number {
  return p.lanes ?? 1;
}

/** Lane `lane`'s pitch (degrees): (lane - (lanes - 1) / 2) * laneGapDeg, so 0 for a single lane. */
export function lanePitchDeg(p: Partial<LanedStrafeParams>, lane: number): number {
  return (lane - (laneCount(p) - 1) / 2) * (p.laneGapDeg ?? 0);
}

const DEG = 180 / Math.PI;

/** The least edge-to-edge gap (degrees) a spawn keeps from a live target. */
export const SPAWN_GAP_DEG = 1;
/** Spawn attempts by draw before the deterministic scan takes over. */
const SPAWN_TRIES = 16;
/** Candidates the fallback scan tests, evenly across the line, ends included. */
const SCAN_STEPS = 800;

/** `count` targets fit on one lane of the line: each needs its width and a spawn gap inside the 2 * rangeYawDeg of centres. */
export function strafeFits(p: StrafeParams): boolean {
  const a = angularRadiusDeg(p.radius, p.distance);
  return p.count * (2 * a + SPAWN_GAP_DEG) <= 2 * p.rangeYawDeg;
}

/**
 * Targets on one line per lane, moving at constant signed speed (degrees per tick, `vel`); a target
 * keeps its lane's pitch and only a respawn changes its lane. Targets in different lanes never
 * interact. Per tick: move, then up to `count` passes over neighbours in yaw order within each lane; two closer than 2a exchange velocities
 * when closing (an equal-mass bounce: head-on both reverse, a catch-up hands the speeds over) and are
 * pushed apart symmetrically to exactly 2a, shifting the free one when the other is pinned on an
 * edge; then each is clamped to +-rangeYawDeg, an outward velocity flipping. Two final sweeps
 * (left to right, right to left), per lane, guarantee that no pair in a lane is closer than 2a after
 * any tick whenever the lane can hold them. Nothing is allocated after the constructor.
 */
export class StrafeLine {
  readonly targets: readonly Target[];
  readonly yaw: Float64Array;
  /** Each target's lane, 0 (lowest) to laneCount - 1. */
  readonly lane: Int32Array;
  private readonly list: Target[];
  private readonly vel: Float64Array;
  private readonly order: Int32Array;
  private readonly live: Uint8Array;
  private readonly p: StrafeParams & Partial<LanedStrafeParams>;
  private readonly lanes: number;
  private readonly rng: () => number;
  private readonly a: number;
  private readonly w: number;
  private readonly stepDeg: (speed: number) => number;
  private readonly angles = { yaw: 0, pitch: 0 };
  private readonly dir: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly aimVec: Vec3 = { x: 0, y: 0, z: 0 };
  private nextId = 1;

  constructor(p: StrafeParams & Partial<LanedStrafeParams>, rng: () => number) {
    this.p = p;
    this.lanes = laneCount(p);
    this.rng = rng;
    this.a = angularRadiusDeg(p.radius, p.distance);
    this.w = 2 * this.a;
    this.stepDeg = (s) => (s * TICK_MS) / 1000;
    const n = p.count;
    this.yaw = new Float64Array(n);
    this.vel = new Float64Array(n);
    this.order = new Int32Array(n);
    this.live = new Uint8Array(n);
    this.lane = new Int32Array(n);
    this.list = [];
    for (let i = 0; i < n; i++) {
      this.list.push({ id: 0, x: 0, y: 0, z: 0, r: p.radius });
      this.order[i] = i;
    }
    this.targets = this.list;
    // The first targets take distinct lanes in seeded order (a shuffle of the lanes, drawn only with more than one).
    const L = this.lanes;
    const shuffle = new Int32Array(L);
    for (let k = 0; k < L; k++) shuffle[k] = k;
    for (let k = L - 1; k > 0; k--) {
      const j = Math.floor(rng() * (k + 1));
      const t = shuffle[k];
      shuffle[k] = shuffle[j];
      shuffle[j] = t;
    }
    for (let i = 0; i < n; i++) this.spawn(i, i < L ? shuffle[i] : L > 1 ? Math.floor(rng() * L) : 0, 0, 0);
    this.settle();
  }

  /** One TICK_MS tick. */
  step(): void {
    const n = this.p.count;
    const { yaw, vel, order } = this;
    for (let i = 0; i < n; i++) yaw[i] += vel[i];
    this.sortOrder();
    const w = this.w;
    const lim = this.p.rangeYawDeg;
    for (let pass = 0; pass < n; pass++) {
      let changed = false;
      for (let ln = 0; ln < this.lanes; ln++) {
        let l = -1;
        for (let k = 0; k < n; k++) {
          const r = order[k];
          if (this.lane[r] !== ln) continue;
          const left = l;
          l = r;
          if (left < 0 || yaw[r] - yaw[left] >= w) continue;
          changed = true;
          if (vel[left] > vel[r]) {
            const t = vel[left];
            vel[left] = vel[r];
            vel[r] = t;
          }
          const mid = (yaw[left] + yaw[r]) / 2;
          let yl = mid - this.a;
          let yr = mid + this.a;
          if (yl < -lim) {
            yl = -lim;
            yr = yl + w;
          } else if (yr > lim) {
            yr = lim;
            yl = yr - w;
          }
          yaw[left] = yl;
          yaw[r] = yr;
        }
      }
      for (let i = 0; i < n; i++) this.clamp(i);
      if (!changed) break;
    }
    this.settle();
  }

  /**
   * Replace target `i` with a new one (next id) in another lane than the one it leaves (with more
   * than one lane), at least minSpawnDeg (the 2D angle) from the aim (`aimYaw`, `aimPitch`) and
   * SPAWN_GAP_DEG clear of the live targets in its lane. Draws: the lane (only with more than one),
   * yaw attempts (one each, at most 16), then speed, then direction. With no valid attempt, a fixed
   * scan picks the clear spot farthest from the aim.
   */
  respawn(i: number, aimYaw: number, aimPitch: number): void {
    const L = this.lanes;
    let ln = 0;
    if (L > 1) {
      ln = Math.floor(this.rng() * (L - 1));
      if (ln >= this.lane[i]) ln++;
    }
    this.spawn(i, ln, aimYaw, aimPitch);
    this.settle();
  }

  private spawn(i: number, ln: number, aimYaw: number, aimPitch: number): void {
    const { p, rng, yaw } = this;
    this.live[i] = 0;
    this.lane[i] = ln;
    const lim = p.rangeYawDeg;
    let y = 0;
    let found = false;
    for (let t = 0; t < SPAWN_TRIES && !found; t++) {
      y = (rng() * 2 - 1) * lim;
      found = this.farFromAim(y, ln, aimYaw, aimPitch) >= p.minSpawnDeg && this.clearance(y, ln) >= this.w + SPAWN_GAP_DEG;
    }
    if (!found) y = this.scan(ln, aimYaw, aimPitch);
    yaw[i] = y;
    const speed = p.minSpeedDegPerSec + rng() * (p.maxSpeedDegPerSec - p.minSpeedDegPerSec);
    this.vel[i] = (rng() < 0.5 ? -1 : 1) * this.stepDeg(speed);
    this.list[i].id = this.nextId++;
    this.live[i] = 1;
    this.sortOrder();
  }

  /** Guarantee: whatever overlap is left (a crowded respawn, a pile-up) is resolved by two monotone sweeps, then placed. */
  private settle(): void {
    const { yaw, order } = this;
    const n = this.p.count;
    const lim = this.p.rangeYawDeg;
    const w = this.w;
    for (let ln = 0; ln < this.lanes; ln++) {
      let prev = -lim - w;
      for (let k = 0; k < n; k++) {
        const i = order[k];
        if (this.lane[i] !== ln) continue;
        if (yaw[i] < prev + w) yaw[i] = prev + w;
        prev = yaw[i];
      }
      let next = lim + w;
      for (let k = n - 1; k >= 0; k--) {
        const i = order[k];
        if (this.lane[i] !== ln) continue;
        if (yaw[i] > next - w) yaw[i] = next - w;
        next = yaw[i];
      }
    }
    for (let i = 0; i < n; i++) {
      this.clamp(i);
      this.place(i);
    }
  }

  /** Smallest centre distance in yaw from `y` to a live target in lane `ln` (Infinity with none). */
  private clearance(y: number, ln: number): number {
    let c = Infinity;
    for (let j = 0; j < this.p.count; j++) {
      if (!this.live[j] || this.lane[j] !== ln) continue;
      const d = Math.abs(y - this.yaw[j]);
      if (d < c) c = d;
    }
    return c;
  }

  /** The angle (degrees) between the aim direction and a centre at yaw `y` in lane `ln`. */
  private farFromAim(y: number, ln: number, aimYaw: number, aimPitch: number): number {
    const { angles, dir, aimVec } = this;
    angles.yaw = y;
    angles.pitch = lanePitchDeg(this.p, ln);
    aimDir(angles, dir);
    angles.yaw = aimYaw;
    angles.pitch = aimPitch;
    aimDir(angles, aimVec);
    const dot = dir.x * aimVec.x + dir.y * aimVec.y + dir.z * aimVec.z;
    return Math.acos(Math.min(1, Math.max(-1, dot))) * DEG;
  }

  /**
   * Deterministic fallback: of 801 evenly spaced yaws in lane `ln`, the farthest from the aim that
   * keeps the gap; else the farthest that merely does not touch; else the one with the most room.
   */
  private scan(ln: number, aimYaw: number, aimPitch: number): number {
    const lim = this.p.rangeYawDeg;
    let gapY = 0, gapD = -1, touchY = 0, touchD = -1, roomY = 0, roomC = -1;
    for (let s = 0; s <= SCAN_STEPS; s++) {
      const y = -lim + (2 * lim * s) / SCAN_STEPS;
      const c = this.clearance(y, ln);
      const d = this.farFromAim(y, ln, aimYaw, aimPitch);
      if (c >= this.w + SPAWN_GAP_DEG && d > gapD) { gapD = d; gapY = y; }
      if (c >= this.w && d > touchD) { touchD = d; touchY = y; }
      if (c > roomC) { roomC = c; roomY = y; }
    }
    return gapD >= 0 ? gapY : touchD >= 0 ? touchY : roomY;
  }

  private sortOrder(): void {
    const { order, yaw } = this;
    for (let k = 1; k < order.length; k++) {
      const v = order[k];
      let j = k - 1;
      while (j >= 0 && yaw[order[j]] > yaw[v]) {
        order[j + 1] = order[j];
        j--;
      }
      order[j + 1] = v;
    }
  }

  private clamp(i: number): void {
    const lim = this.p.rangeYawDeg;
    if (this.yaw[i] >= lim) {
      this.yaw[i] = lim;
      if (this.vel[i] > 0) this.vel[i] = -this.vel[i];
    } else if (this.yaw[i] <= -lim) {
      this.yaw[i] = -lim;
      if (this.vel[i] < 0) this.vel[i] = -this.vel[i];
    }
  }

  private place(i: number): void {
    const { angles, dir } = this;
    angles.yaw = this.yaw[i];
    angles.pitch = lanePitchDeg(this.p, this.lane[i]);
    aimDir(angles, dir);
    const t = this.list[i];
    t.x = EYE.x + dir.x * this.p.distance;
    t.y = EYE.y + dir.y * this.p.distance;
    t.z = EYE.z + dir.z * this.p.distance;
  }
}

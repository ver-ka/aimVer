import { aimDir } from './math';
import { angularRadiusDeg, flickGrid, flickRoom, type FlickGrid, type FlickRoom, type SwitchFlickParams } from './params';
import { SPAWN_GAP_DEG } from './strafe';
import { EYE, type Aim, type Target, type Vec3 } from './types';

const RAD = Math.PI / 180;
/** Spawn attempts by draw before the deterministic scan takes over. */
const SPAWN_TRIES = 16;
/** The fallback scan tests a SCAN_YAW + 1 by SCAN_PITCH + 1 grid across the room, edges included. */
const SCAN_YAW = 64;
const SCAN_PITCH = 32;

/**
 * `count` still targets at one distance, spread over the room flickRoom gives (centres within the
 * yaw and pitch extents, above the floor, in view). Targets never move; only a respawn changes one.
 * A spawn is at least minSpawnDeg (the 2D angle) from the aim and SPAWN_GAP_DEG clear (edge to edge)
 * of every live target, and the initial targets take the aim at rest (0, 0). Draws per attempt: yaw,
 * then pitch, at most 16 attempts. With no valid attempt, a fixed scan of the room picks the clear spot
 * farthest from the aim: gap-clear, else merely not touching, else the roomiest. Nothing is allocated
 * after the constructor.
 */
export class FlickField {
  readonly targets: readonly Target[];
  private readonly list: Target[];
  private readonly p: SwitchFlickParams;
  private readonly rng: () => number;
  private readonly room: FlickRoom = { yaw: 0, low: 0, high: 0 };
  /** The lattice flickFits counts; the scan visits its points, so a fitting count always has a gap-clear one. */
  private readonly grid: FlickGrid = { cols: 0, rows: 0, yawStep: 0, pitchStep: 0 };
  /** Each live target's unit direction from the eye. */
  private readonly ux: Float64Array;
  private readonly uy: Float64Array;
  private readonly uz: Float64Array;
  private readonly live: Uint8Array;
  private readonly angles: Aim = { yaw: 0, pitch: 0 };
  private readonly dir: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly aimVec: Vec3 = { x: 0, y: 0, z: 0 };
  /** cos of the least centre angle: touching (2a), with the gap (2a + SPAWN_GAP_DEG), and minSpawnDeg from the aim. */
  private readonly cosTouch: number;
  private readonly cosGap: number;
  private readonly cosAim: number;
  /** The scan's choice. */
  private pickY = 0;
  private pickP = 0;
  private nextId = 1;

  constructor(p: SwitchFlickParams, rng: () => number) {
    this.p = p;
    this.rng = rng;
    flickRoom(p, this.room);
    flickGrid(p, this.room, this.grid);
    const w = 2 * angularRadiusDeg(p.radius, p.distance);
    this.cosTouch = Math.cos(w * RAD);
    this.cosGap = Math.cos((w + SPAWN_GAP_DEG) * RAD);
    this.cosAim = Math.cos(p.minSpawnDeg * RAD);
    const n = p.count;
    this.ux = new Float64Array(n);
    this.uy = new Float64Array(n);
    this.uz = new Float64Array(n);
    this.live = new Uint8Array(n);
    this.list = [];
    for (let i = 0; i < n; i++) this.list.push({ id: 0, x: 0, y: 0, z: 0, r: p.radius });
    this.targets = this.list;
    for (let i = 0; i < n; i++) this.spawn(i, 0, 0);
  }

  /** Replaces target `i` with a new one (next id), clear of the others and at least minSpawnDeg from the aim (`aimYaw`, `aimPitch`). */
  respawn(i: number, aimYaw: number, aimPitch: number): void {
    this.spawn(i, aimYaw, aimPitch);
  }

  private spawn(i: number, aimYaw: number, aimPitch: number): void {
    const { rng, room, angles, dir, aimVec } = this;
    this.live[i] = 0;
    angles.yaw = aimYaw;
    angles.pitch = aimPitch;
    aimDir(angles, aimVec);
    let yaw = 0;
    let pitch = 0;
    let found = false;
    for (let t = 0; t < SPAWN_TRIES && !found; t++) {
      yaw = (rng() * 2 - 1) * room.yaw;
      pitch = room.low + rng() * (room.high - room.low);
      angles.yaw = yaw;
      angles.pitch = pitch;
      aimDir(angles, dir);
      found = this.dotAim(dir) <= this.cosAim && this.nearest(dir) <= this.cosGap;
    }
    if (!found) {
      this.scan();
      yaw = this.pickY;
      pitch = this.pickP;
    }
    this.put(i, yaw, pitch);
    this.list[i].id = this.nextId++;
    this.live[i] = 1;
  }

  /** Largest dot between direction `d` and a live target's direction (the smallest angle); -Infinity with none. */
  private nearest(d: Vec3): number {
    let m = -Infinity;
    for (let j = 0; j < this.live.length; j++) {
      if (!this.live[j]) continue;
      const dot = d.x * this.ux[j] + d.y * this.uy[j] + d.z * this.uz[j];
      if (dot > m) m = dot;
    }
    return m;
  }

  private dotAim(d: Vec3): number {
    return d.x * this.aimVec.x + d.y * this.aimVec.y + d.z * this.aimVec.z;
  }

  /**
   * Deterministic fallback over the room's scan grid and the flickFits lattice: the candidate farthest
   * from the aim that keeps the gap; else the farthest that merely does not touch; else the one with
   * the most room. With a count flickFits accepts, the lattice always holds a gap-clear point, so the
   * last two tiers are unreachable there (they only serve a hand-built, unresolved count). Leaves its
   * choice in pickY / pickP.
   */
  private scan(): void {
    const { room, grid } = this;
    this.best = Infinity;
    this.bestTier = 0;
    this.bestRoom = Infinity;
    for (let sy = 0; sy <= SCAN_YAW; sy++) {
      const y = -room.yaw + (2 * room.yaw * sy) / SCAN_YAW;
      for (let sp = 0; sp <= SCAN_PITCH; sp++) this.consider(y, room.low + ((room.high - room.low) * sp) / SCAN_PITCH);
    }
    for (let c = 0; c < grid.cols; c++) {
      for (let r = 0; r < grid.rows; r++) this.consider(-room.yaw + c * grid.yawStep, room.low + r * grid.pitchStep);
    }
  }

  private best = Infinity;
  private bestTier = 0;
  private bestRoom = Infinity;

  /** Scores candidate (y, q): tier 3 gap-clear, 2 not touching, 1 neither; within a tier the smaller dot to the aim (farther) wins, in tier 1 the smaller nearest dot. */
  private consider(y: number, q: number): void {
    const { angles, dir } = this;
    angles.yaw = y;
    angles.pitch = q;
    aimDir(angles, dir);
    const c = this.nearest(dir);
    const d = this.dotAim(dir);
    const tier = c <= this.cosGap ? 3 : c <= this.cosTouch ? 2 : 1;
    const key = tier === 1 ? c : d;
    if (tier > this.bestTier || (tier === this.bestTier && key < (tier === 1 ? this.bestRoom : this.best))) {
      this.bestTier = tier;
      if (tier === 1) this.bestRoom = key;
      else this.best = key;
      this.pickY = y;
      this.pickP = q;
    }
  }

  private put(i: number, yaw: number, pitch: number): void {
    const { angles, dir } = this;
    angles.yaw = yaw;
    angles.pitch = pitch;
    aimDir(angles, dir);
    this.ux[i] = dir.x;
    this.uy[i] = dir.y;
    this.uz[i] = dir.z;
    const t = this.list[i];
    t.x = EYE.x + dir.x * this.p.distance;
    t.y = EYE.y + dir.y * this.p.distance;
    t.z = EYE.z + dir.z * this.p.distance;
  }
}

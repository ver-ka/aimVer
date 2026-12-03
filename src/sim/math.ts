import { EYE, type Aim, type Target, type Vec3 } from './types';

const DEG = Math.PI / 180;

export function aimDir(aim: Aim, out: Vec3): Vec3 {
  const yaw = aim.yaw * DEG;
  const pitch = aim.pitch * DEG;
  const cp = Math.cos(pitch);
  out.x = -Math.sin(yaw) * cp;
  out.y = Math.sin(pitch);
  out.z = -Math.cos(yaw) * cp;
  return out;
}

/** Whole mouse counts: nearest integer, NaN to 0, clamped to int32. */
export function normCounts(n: number): number {
  if (n !== n) return 0;
  const r = Math.round(n);
  return r > 2147483647 ? 2147483647 : r < -2147483648 ? -2147483648 : r;
}

/**
 * One mouse movement applied to an aim, in place: whole counts times `degPerCount`, mouse right
 * turns yaw down (unwrapped), mouse down turns pitch down, pitch clamped to [-89, 89]. The simulation's
 * own turn (Run.move); the turn check uses it too, so both turn exactly alike.
 */
export function turnAim(aim: Aim, dx: number, dy: number, degPerCount: number): void {
  const pitch = aim.pitch - normCounts(dy) * degPerCount;
  aim.yaw -= normCounts(dx) * degPerCount;
  aim.pitch = pitch > 89 ? 89 : pitch < -89 ? -89 : pitch;
}

/** Ray from EYE along unit vector `dir` against the target sphere. */
export function rayHitsSphere(dir: Vec3, t: Target): boolean {
  const cx = t.x - EYE.x;
  const cy = t.y - EYE.y;
  const cz = t.z - EYE.z;
  const proj = dir.x * cx + dir.y * cy + dir.z * cz;
  if (proj < 0) return false;
  const d2 = cx * cx + cy * cy + cz * cz - proj * proj;
  return d2 <= t.r * t.r;
}

/** Aim that points from EYE at a point. */
export function anglesTo(x: number, y: number, z: number): Aim {
  const dx = x - EYE.x;
  const dy = y - EYE.y;
  const dz = z - EYE.z;
  const len = Math.hypot(dx, dy, dz);
  return {
    yaw: Math.atan2(-dx, -dz) / DEG,
    pitch: len === 0 ? 0 : Math.asin(dy / len) / DEG,
  };
}

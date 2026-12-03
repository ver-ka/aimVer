import { fitCluster, type ClusterFit } from './hexfit';
import { EYE, NO_MODIFIERS, type DrillId, type Modifiers } from './types';

/** World units for sizes and distances; the grid is centred on the crosshair's rest direction. */
export interface GridshotParams { cols: number; rows: number; spacingX: number; spacingY: number; radius: number; distance: number; live: number }
/** Degrees for angles. */
export interface FlicksParams { radius: number; distance: number; minDeg: number; maxDeg: number; maxPitchDeg: number }
export interface PrecisionParams { live: number; radius: number; distance: number; spreadYawDeg: number; spreadPitchDeg: number; minSepDeg: number }
/**
 * The target moves in a box of yaw within +-rangeYawDeg and pitch from -min(rangePitchDeg, floor limit)
 * to +rangePitchDeg. rangePitchDeg 0 is a pure side-to-side strafe.
 */
export interface TrackingParams { radius: number; distance: number; speedDegPerSec: number; rangeYawDeg: number; rangePitchDeg: number; minHoldMs: number; maxHoldMs: number }

/**
 * Waves of `perWave` targets (the last holds what is left of `total`) in a cluster of radius
 * clusterDeg around a centre within the spread; the radius goes geometrically from startRadius on
 * the first wave to endRadius on the last. World units for sizes and distance, degrees for angles.
 */
export interface ClustersParams {
  total: number;
  perWave: number;
  startRadius: number;
  endRadius: number;
  clusterDeg: number;
  distance: number;
  spreadYawDeg: number;
  spreadPitchDeg: number;
}

export interface DrillParamsOf { gridshot: GridshotParams; flicks: FlicksParams; precision: PrecisionParams; tracking: TrackingParams; clusters: ClustersParams }

export interface ParamBound { min: number; max: number; integer?: boolean }

export const DEFAULT_PARAMS: DrillParamsOf = {
  gridshot: { cols: 3, rows: 3, spacingX: 1.3, spacingY: 1.3, radius: 0.5, distance: 12, live: 3 },
  flicks: { radius: 0.35, distance: 14, minDeg: 8, maxDeg: 28, maxPitchDeg: 12 },
  precision: { live: 6, radius: 0.14, distance: 14, spreadYawDeg: 22, spreadPitchDeg: 9, minSepDeg: 2 },
  tracking: { radius: 0.5, distance: 14, speedDegPerSec: 22, rangeYawDeg: 24, rangePitchDeg: 9, minHoldMs: 350, maxHoldMs: 1400 },
  clusters: { total: 150, perWave: 25, startRadius: 0.22, endRadius: 0.08, clusterDeg: 12, distance: 14, spreadYawDeg: 16, spreadPitchDeg: 9 },
};

/** Clusters is a race to its kill count: a run ends at this time cap if the count is not reached first. */
export const CLUSTERS_CAP_MS = 120000;

/** Smallest radius any target has, shrinking included. */
export const MIN_TARGET_RADIUS = 0.05;

// distance + radius <= 17.5 keeps every target in front of the arena's back wall (z = -18).
const RADIUS: ParamBound = { min: MIN_TARGET_RADIUS, max: 1.5 };
const DISTANCE: ParamBound = { min: 4, max: 16 };

const DEG = 180 / Math.PI;
const DEG_RAD = Math.PI / 180;

/** Minimum gap between a target's lowest point and the floor (y = 0), world units. */
export const FLOOR_CLEARANCE = 0.1;

/**
 * The reference view (103 deg horizontal at 16:9): every target centre stays within this many
 * degrees of yaw and pitch from the crosshair's rest direction, less the target's angular radius.
 */
export const VIEW_YAW_DEG = 40;
export const VIEW_PITCH_DEG = 28;

/** Gridshot spacing is at least this many radii, so grid targets never touch. */
const GRID_MIN_SPACING = 2.2;

/** Half the angle a sphere of radius `r` at `distance` from EYE covers, in degrees. */
export function angularRadiusDeg(r: number, distance: number): number {
  return Math.asin(Math.min(1, r / distance)) * DEG;
}

/** Lowest pitch (degrees, negative) at which a target of radius `r` at `distance` from EYE stays FLOOR_CLEARANCE above the floor. */
export function minPitchDeg(r: number, distance: number): number {
  return -Math.asin(Math.min(1, (EYE.y - r - FLOOR_CLEARANCE) / distance)) * DEG;
}

/** Largest |yaw| (degrees) a centre of a target of radius `r` at `distance` may have. */
export function viewYawLimitDeg(r: number, distance: number): number {
  return VIEW_YAW_DEG - angularRadiusDeg(r, distance);
}

/** Largest |pitch| (degrees) a centre of a target of radius `r` at `distance` may have. */
export function viewPitchLimitDeg(r: number, distance: number): number {
  return VIEW_PITCH_DEG - angularRadiusDeg(r, distance);
}

export const PARAM_BOUNDS: { [D in DrillId]: { [K in keyof DrillParamsOf[D]]: ParamBound } } = {
  gridshot: {
    cols: { min: 2, max: 8, integer: true },
    rows: { min: 2, max: 8, integer: true },
    spacingX: { min: 0.3, max: 4 },
    spacingY: { min: 0.3, max: 4 },
    radius: RADIUS,
    distance: DISTANCE,
    live: { min: 1, max: 12, integer: true },
  },
  flicks: {
    radius: RADIUS,
    distance: DISTANCE,
    minDeg: { min: 1, max: 38 },
    maxDeg: { min: 2, max: 40 },
    maxPitchDeg: { min: 0, max: 28 },
  },
  precision: {
    live: { min: 1, max: 12, integer: true },
    radius: RADIUS,
    distance: DISTANCE,
    spreadYawDeg: { min: 1, max: 35 },
    spreadPitchDeg: { min: 1, max: 25 },
    minSepDeg: { min: 0, max: 20 },
  },
  tracking: {
    radius: RADIUS,
    distance: DISTANCE,
    speedDegPerSec: { min: 1, max: 200 },
    rangeYawDeg: { min: 2, max: 40 },
    rangePitchDeg: { min: 0, max: 28 },
    minHoldMs: { min: 50, max: 10000 },
    maxHoldMs: { min: 50, max: 10000 },
  },
  // Clusters are many small targets close together: radius and distance bounds are tighter than the
  // other drills', so each bound alone, with the other defaults, still fits the view.
  clusters: {
    total: { min: 10, max: 500, integer: true },
    perWave: { min: 2, max: 40, integer: true },
    startRadius: { min: MIN_TARGET_RADIUS, max: 0.5 },
    endRadius: { min: MIN_TARGET_RADIUS, max: 0.5 },
    clusterDeg: { min: 2, max: 15 },
    distance: { min: 6, max: 16 },
    spreadYawDeg: { min: 1, max: 35 },
    spreadPitchDeg: { min: 1, max: 25 },
  },
};

/**
 * The drill's full parameter set: each field from `partial` if it is a finite number within its
 * bounds (and whole where required), else the default. Then the cross-field rules, so every result
 * is playable and every target centre stays in the reference view (viewYawLimitDeg,
 * viewPitchLimitDeg); the defaults already satisfy all of them:
 * - flicks: minDeg < maxDeg, else both defaults. maxDeg is reduced to the view's yaw limit; if that
 *   puts it at or below minDeg, minDeg becomes maxDeg - 1. The outer ring must clear the whole
 *   centre target, since the aim after hitting it can be anywhere on it: minDeg is raised to twice
 *   the target's angular radius + 1 deg if it is not above that; if that reaches maxDeg, radius,
 *   distance, minDeg and maxDeg all fall back to the defaults. Then maxPitchDeg is reduced to the view's pitch limit.
 * - precision: spreadYawDeg and spreadPitchDeg are reduced to the view's limits.
 * - tracking: minHoldMs <= maxHoldMs, else both defaults. rangeYawDeg and rangePitchDeg are reduced
 *   to the view's limits.
 * - gridshot: the bottom row clears the floor by FLOOR_CLEARANCE, reducing spacingY if needed; if
 *   that would take spacingY below its bound, rows, spacingY and radius fall back to the defaults.
 *   Next, spacingX and spacingY are reduced to the largest that keeps the outer centres in view,
 *   then raised to 2.2 radius if below it; if that raise breaks the view or the floor, cols, rows,
 *   spacingX, spacingY and radius fall back to the defaults together. Then live is clamped to
 *   cols * rows - 1 so a hit target always has a free cell to move to.
 * - clusters: the largest wave (the larger of the two radii, with perWave targets) must fit the view
 *   and the floor wherever it is centred (see clusterFits); if not, perWave, startRadius, endRadius,
 *   clusterDeg and distance fall back to the defaults together. total plays no part, so a kills edit
 *   never resets the others. Each wave caps its own centre to the room its size leaves (see
 *   waveRoom); spreadYawDeg and spreadPitchDeg are then reduced to the most any wave can use, which
 *   moves no wave.
 */
export function resolveParams<D extends DrillId>(drill: D, partial?: Partial<DrillParamsOf[D]>): DrillParamsOf[D] {
  const def = DEFAULT_PARAMS[drill] as unknown as Record<string, number>;
  const bounds = PARAM_BOUNDS[drill] as Record<string, ParamBound>;
  const given = (partial ?? {}) as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const key of Object.keys(def)) {
    const v = given[key];
    const b = bounds[key];
    const ok = typeof v === 'number' && Number.isFinite(v) && v >= b.min && v <= b.max && (!b.integer || Number.isInteger(v));
    out[key] = ok ? v : def[key];
  }
  if (drill === 'flicks') {
    if (!(out.minDeg < out.maxDeg)) {
      out.minDeg = def.minDeg;
      out.maxDeg = def.maxDeg;
    }
    const yawLimit = viewYawLimitDeg(out.radius, out.distance);
    if (out.maxDeg > yawLimit) {
      out.maxDeg = yawLimit;
      // Only the view cap put minDeg at or above maxDeg: keep radius and distance if a 1 deg band still clears the ring.
      if (!(out.minDeg < out.maxDeg)) out.minDeg = out.maxDeg - 1;
    }
    const ring = 2 * angularRadiusDeg(out.radius, out.distance) + 1;
    if (!(out.minDeg > ring)) out.minDeg = ring;
    if (!(out.minDeg < out.maxDeg)) {
      out.radius = def.radius;
      out.distance = def.distance;
      out.minDeg = def.minDeg;
      out.maxDeg = def.maxDeg;
    }
    out.maxPitchDeg = Math.min(out.maxPitchDeg, viewPitchLimitDeg(out.radius, out.distance));
  }
  if (drill === 'precision') {
    out.spreadYawDeg = Math.min(out.spreadYawDeg, viewYawLimitDeg(out.radius, out.distance));
    out.spreadPitchDeg = Math.min(out.spreadPitchDeg, viewPitchLimitDeg(out.radius, out.distance));
  }
  if (drill === 'tracking') {
    if (!(out.minHoldMs <= out.maxHoldMs)) {
      out.minHoldMs = def.minHoldMs;
      out.maxHoldMs = def.maxHoldMs;
    }
    out.rangeYawDeg = Math.min(out.rangeYawDeg, viewYawLimitDeg(out.radius, out.distance));
    out.rangePitchDeg = Math.min(out.rangePitchDeg, viewPitchLimitDeg(out.radius, out.distance));
  }
  if (drill === 'gridshot') {
    const half = (out.rows - 1) / 2;
    if (EYE.y - half * out.spacingY - out.radius < FLOOR_CLEARANCE) {
      out.spacingY = (EYE.y - out.radius - FLOOR_CLEARANCE) / half;
      if (out.spacingY < bounds.spacingY.min) {
        out.rows = def.rows;
        out.spacingY = def.spacingY;
        out.radius = def.radius;
      }
    }
    fitGrid(out, def);
    out.live = Math.min(out.live, out.cols * out.rows - 1);
  }
  if (drill === 'clusters') {
    if (!clusterFits(out as unknown as ClustersParams)) {
      for (const key of ['perWave', 'startRadius', 'endRadius', 'clusterDeg', 'distance']) out[key] = def[key];
    }
    capClusterSpreads(out as unknown as ClustersParams, bounds);
  }
  return out as unknown as DrillParamsOf[D];
}

/**
 * Whether the largest wave of these clusters fits: its extent leaves room for a centre within the
 * view's yaw, and between the floor and the view's pitch, for its targets' radius. Smaller waves
 * then fit too (a smaller extent and a smaller radius only leave more room). The largest wave is
 * taken as perWave targets whatever total is, so total never decides whether the others are kept.
 */
export function clusterFits(p: ClustersParams): boolean {
  const r = Math.max(p.startRadius, p.endRadius);
  const fit = fitCluster(angularRadiusDeg(r, p.distance), p.perWave, p.clusterDeg, FIT);
  return viewYawLimitDeg(r, p.distance) - fit.extent >= 0 && minPitchDeg(r, p.distance) + fit.extent <= viewPitchLimitDeg(r, p.distance) - fit.extent;
}

const FIT: ClusterFit = { sep: 0, step: 0, jitter: 0, extent: 0 };
const ROOM: WaveRoom = { extent: 0, yaw: 0, low: 0, high: 0 };

/** Waves in a clusters run: perWave each, the last holding what is left of total. */
export function waveCount(p: ClustersParams): number {
  return Math.ceil(p.total / p.perWave);
}

/** Targets in wave k: perWave, the last wave what is left of total. */
export function waveSize(p: ClustersParams, k: number): number {
  return Math.min(p.perWave, p.total - k * p.perWave);
}

/**
 * Wave k's target radius: geometric from startRadius (first wave) to endRadius (last). The waves
 * between are rounded to 1e-6, so a last-bit difference in Math.pow between engines cannot move a layout.
 */
export function waveRadius(p: ClustersParams, k: number): number {
  const waves = waveCount(p);
  if (waves <= 1 || k <= 0) return p.startRadius;
  if (k >= waves - 1) return p.endRadius;
  return Math.round(p.startRadius * Math.pow(p.endRadius / p.startRadius, k / (waves - 1)) * 1e6) / 1e6;
}

/** Where wave k's centre may go before the spread is applied, degrees. */
export interface WaveRoom {
  /** Every target lies within this of the wave's centre (see fitCluster). */
  extent: number;
  /** The centre's yaw may go to +-this (can be negative: no room). */
  yaw: number;
  /** The centre's pitch may go from `low` (the floor) to `high` (the view). */
  low: number;
  high: number;
}

/** Wave k's layout fit (written to `fit`) and its room (written to `out`). Allocation-free. */
export function waveRoom(p: ClustersParams, k: number, fit: ClusterFit, out: WaveRoom): WaveRoom {
  const r = waveRadius(p, k);
  fitCluster(angularRadiusDeg(r, p.distance), waveSize(p, k), p.clusterDeg, fit);
  out.extent = fit.extent;
  out.yaw = viewYawLimitDeg(r, p.distance) - fit.extent;
  out.low = minPitchDeg(r, p.distance) + fit.extent;
  out.high = viewPitchLimitDeg(r, p.distance) - fit.extent;
  return out;
}

/**
 * Reduces the spreads to the most any wave can use (not below their lower bounds). A wave's centre
 * yaw is within +-min(spreadYawDeg, room.yaw) and its pitch within max(-spreadPitchDeg, room.low) to
 * min(spreadPitchDeg, room.high); a spread at or above every wave's room gives the same bounds as any
 * larger one, so no wave moves.
 */
function capClusterSpreads(p: ClustersParams, bounds: Record<string, ParamBound>): void {
  let yaw = -Infinity;
  let pitch = -Infinity;
  const waves = waveCount(p);
  for (let k = 0; k < waves; k++) {
    waveRoom(p, k, FIT, ROOM);
    yaw = Math.max(yaw, ROOM.yaw);
    pitch = Math.max(pitch, ROOM.high, -ROOM.low);
  }
  p.spreadYawDeg = Math.min(p.spreadYawDeg, Math.max(yaw, bounds.spreadYawDeg.min));
  p.spreadPitchDeg = Math.min(p.spreadPitchDeg, Math.max(pitch, bounds.spreadPitchDeg.min));
}

/** Gridshot's view and spacing rules (see `resolveParams`), applied after the floor rule. */
function fitGrid(out: Record<string, number>, def: Record<string, number>): void {
  const ang = angularRadiusDeg(out.radius, out.distance);
  // Largest spacing whose outer centres sit within the view, less the angular radius.
  const fitX = (2 * out.distance * Math.tan((VIEW_YAW_DEG - ang) * DEG_RAD)) / (out.cols - 1);
  const fitY = (2 * out.distance * Math.tan((VIEW_PITCH_DEG - ang) * DEG_RAD)) / (out.rows - 1);
  if (out.spacingX > fitX) out.spacingX = fitX;
  if (out.spacingY > fitY) out.spacingY = fitY;
  const min = GRID_MIN_SPACING * out.radius;
  if (out.spacingX < min) out.spacingX = min;
  // The floor rule above already holds for any spacingY up to its own limit; only a raise can break it.
  let floorOk = true;
  if (out.spacingY < min) {
    out.spacingY = min;
    floorOk = min <= (EYE.y - out.radius - FLOOR_CLEARANCE) / ((out.rows - 1) / 2);
  }
  if (out.spacingX > fitX || out.spacingY > fitY || !floorOk) {
    out.cols = def.cols;
    out.rows = def.rows;
    out.spacingX = def.spacingX;
    out.spacingY = def.spacingY;
    out.radius = def.radius;
  }
}

export const MODIFIER_BOUNDS: { lifetimeMs: ParamBound; shrinkTo: ParamBound; moveDegPerSec: ParamBound } = {
  lifetimeMs: { min: 300, max: 5000 },
  shrinkTo: { min: 0.2, max: 0.9 },
  // A full 3 deg range is crossed no faster than in 200 ms (MIN_SWEEP_MS), so faster would do nothing.
  moveDegPerSec: { min: 1, max: 30 },
};

/** The lifetime shrinking uses when none is set. */
export const DEFAULT_SHRINK_LIFETIME_MS = 1500;

/** A moving target slides within this many degrees of yaw either side of its spawn point. */
export const MOVE_RANGE_DEG = 3;

const within = (v: unknown, b: ParamBound): v is number => typeof v === 'number' && Number.isFinite(v) && v >= b.min && v <= b.max;

/**
 * The run's modifiers: each numeric field as given if it is a finite number within its bounds,
 * else off (null); suddenDeath only for the literal true. Shrinking needs a lifetime, so shrinkTo
 * without one sets DEFAULT_SHRINK_LIFETIME_MS. Tracking and clusters always get none.
 */
export function resolveModifiers(drill: DrillId, partial?: Partial<Modifiers>): Modifiers {
  if (drill === 'tracking' || drill === 'clusters' || partial === null || typeof partial !== 'object') return { ...NO_MODIFIERS };
  const given = partial as Record<string, unknown>;
  const shrinkTo = within(given.shrinkTo, MODIFIER_BOUNDS.shrinkTo) ? given.shrinkTo : null;
  let lifetimeMs = within(given.lifetimeMs, MODIFIER_BOUNDS.lifetimeMs) ? given.lifetimeMs : null;
  if (shrinkTo !== null && lifetimeMs === null) lifetimeMs = DEFAULT_SHRINK_LIFETIME_MS;
  return {
    lifetimeMs,
    shrinkTo,
    moveDegPerSec: within(given.moveDegPerSec, MODIFIER_BOUNDS.moveDegPerSec) ? given.moveDegPerSec : null,
    suddenDeath: given.suddenDeath === true,
  };
}

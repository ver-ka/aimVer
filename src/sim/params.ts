import { EYE, type DrillId } from './types';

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

export interface DrillParamsOf { gridshot: GridshotParams; flicks: FlicksParams; precision: PrecisionParams; tracking: TrackingParams }

export interface ParamBound { min: number; max: number; integer?: boolean }

export const DEFAULT_PARAMS: DrillParamsOf = {
  gridshot: { cols: 3, rows: 3, spacingX: 1.3, spacingY: 1.3, radius: 0.5, distance: 12, live: 3 },
  flicks: { radius: 0.35, distance: 14, minDeg: 8, maxDeg: 28, maxPitchDeg: 12 },
  precision: { live: 6, radius: 0.14, distance: 14, spreadYawDeg: 9, spreadPitchDeg: 6, minSepDeg: 2 },
  tracking: { radius: 0.5, distance: 14, speedDegPerSec: 22, rangeYawDeg: 24, rangePitchDeg: 9, minHoldMs: 350, maxHoldMs: 1400 },
};

// distance + radius <= 17.5 keeps every target in front of the arena's back wall (z = -18).
const RADIUS: ParamBound = { min: 0.05, max: 1.5 };
const DISTANCE: ParamBound = { min: 4, max: 16 };

const DEG = 180 / Math.PI;

/** Minimum gap between a target's lowest point and the floor (y = 0), world units. */
export const FLOOR_CLEARANCE = 0.1;

/** Half the angle a sphere of radius `r` at `distance` from EYE covers, in degrees. */
export function angularRadiusDeg(r: number, distance: number): number {
  return Math.asin(Math.min(1, r / distance)) * DEG;
}

/** Lowest pitch (degrees, negative) at which a target of radius `r` at `distance` from EYE stays FLOOR_CLEARANCE above the floor. */
export function minPitchDeg(r: number, distance: number): number {
  return -Math.asin(Math.min(1, (EYE.y - r - FLOOR_CLEARANCE) / distance)) * DEG;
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
    minDeg: { min: 1, max: 60 },
    maxDeg: { min: 2, max: 80 },
    maxPitchDeg: { min: 0, max: 40 },
  },
  precision: {
    live: { min: 1, max: 12, integer: true },
    radius: RADIUS,
    distance: DISTANCE,
    spreadYawDeg: { min: 1, max: 40 },
    spreadPitchDeg: { min: 1, max: 40 },
    minSepDeg: { min: 0, max: 20 },
  },
  tracking: {
    radius: RADIUS,
    distance: DISTANCE,
    speedDegPerSec: { min: 1, max: 200 },
    rangeYawDeg: { min: 2, max: 80 },
    rangePitchDeg: { min: 0, max: 28 },
    minHoldMs: { min: 50, max: 10000 },
    maxHoldMs: { min: 50, max: 10000 },
  },
};

/**
 * The drill's full parameter set: each field from `partial` if it is a finite number within its
 * bounds (and whole where required), else the default. Then the cross-field rules, so every result
 * is playable:
 * - flicks: minDeg < maxDeg, else both defaults. The outer ring must clear the target: minDeg is
 *   raised to the target's angular radius + 1 deg if it is not above that; if that reaches maxDeg,
 *   radius, distance, minDeg and maxDeg all fall back to the defaults.
 * - tracking: minHoldMs <= maxHoldMs, else both defaults.
 * - gridshot: the bottom row clears the floor by FLOOR_CLEARANCE, reducing spacingY if needed; if
 *   that would take spacingY below its bound, rows, spacingY and radius fall back to the defaults.
 *   Then live is clamped to cols * rows - 1 so a hit target always has a free cell to move to.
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
    const ring = angularRadiusDeg(out.radius, out.distance) + 1;
    if (!(out.minDeg > ring)) out.minDeg = ring;
    if (!(out.minDeg < out.maxDeg)) {
      out.radius = def.radius;
      out.distance = def.distance;
      out.minDeg = def.minDeg;
      out.maxDeg = def.maxDeg;
    }
  }
  if (drill === 'tracking' && !(out.minHoldMs <= out.maxHoldMs)) {
    out.minHoldMs = def.minHoldMs;
    out.maxHoldMs = def.maxHoldMs;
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
    out.live = Math.min(out.live, out.cols * out.rows - 1);
  }
  return out as unknown as DrillParamsOf[D];
}

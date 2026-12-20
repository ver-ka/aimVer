import { SPAWN_GAP_DEG, strafeFits, type LanedStrafeParams, type StrafeParams } from './strafe';
import { EYE, NO_MODIFIERS, NO_VARIANT, WALL, type DrillId, type Modifiers, type Variant } from './types';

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
 * `total` targets (a multiple of CLUSTERS_WAVES) in CLUSTERS_WAVES waves of `total / CLUSTERS_WAVES`;
 * wave k's targets have radius `radiusK` (by default medium, large, small) and are scattered over
 * yaw within +-spreadYawDeg and pitch within +-spreadPitchDeg (above the floor). World units for
 * sizes and distance, degrees for angles.
 */
export interface ClustersParams {
  total: number;
  radius1: number;
  radius2: number;
  radius3: number;
  distance: number;
  spreadYawDeg: number;
  spreadPitchDeg: number;
}

/**
 * Switch flicking: `count` still targets spread over yaw within +-spreadYawDeg and pitch within
 * +-spreadPitchDeg (half-extents, as precision's); the button is held and a target dies after the aim
 * rests on it for `holdMs`. minSpawnDeg is the 2D angle a respawn keeps from the aim.
 */
export interface SwitchFlickParams { count: number; radius: number; distance: number; spreadYawDeg: number; spreadPitchDeg: number; minSpawnDeg: number; holdMs: number }
/** Switch tracking: the same line in `lanes` height lanes; a target dies after `killMs` of damage (TICK_MS a tick, held and on it). */
export interface SwitchTrackParams extends LanedStrafeParams { killMs: number }

export interface DrillParamsOf {
  gridshot: GridshotParams;
  flicks: FlicksParams;
  precision: PrecisionParams;
  tracking: TrackingParams;
  clusters: ClustersParams;
  switchtrack: SwitchTrackParams;
  switchflick: SwitchFlickParams;
}

/** `multipleOf`: the value must be a whole multiple of it (clusters' total, one share per wave). */
export interface ParamBound { min: number; max: number; integer?: boolean; multipleOf?: number }

export const DEFAULT_PARAMS: DrillParamsOf = {
  gridshot: { cols: 3, rows: 3, spacingX: 1.3, spacingY: 1.3, radius: 0.5, distance: 12, live: 3 },
  flicks: { radius: 0.35, distance: 14, minDeg: 8, maxDeg: 28, maxPitchDeg: 12 },
  precision: { live: 6, radius: 0.14, distance: 14, spreadYawDeg: 22, spreadPitchDeg: 9, minSepDeg: 2 },
  tracking: { radius: 0.5, distance: 14, speedDegPerSec: 22, rangeYawDeg: 24, rangePitchDeg: 9, minHoldMs: 350, maxHoldMs: 1400 },
  clusters: { total: 150, radius1: 0.3, radius2: 0.45, radius3: 0.09, distance: 14, spreadYawDeg: 22, spreadPitchDeg: 13 },
  switchtrack: { count: 3, radius: 0.45, distance: 14, minSpeedDegPerSec: 10, maxSpeedDegPerSec: 26, rangeYawDeg: 22, minSpawnDeg: 10, killMs: 500, lanes: 3, laneGapDeg: 6 },
  switchflick: { count: 3, radius: 0.45, distance: 14, spreadYawDeg: 20, spreadPitchDeg: 7.5, minSpawnDeg: 10, holdMs: 200 },
};

/** Clusters is a race to its kill count: a run ends at this time cap if the count is not reached first. */
export const CLUSTERS_CAP_MS = 120000;

/** Clusters plays its total in this many waves of equal size. */
export const CLUSTERS_WAVES = 3;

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

/**
 * The strafe line's bounds, switch tracking. Distance stops at 16 (not 20) so that distance +
 * radius stays within 17.5, in front of the back wall, as every other drill's does. Whether `count`
 * targets fit the line is a cross-field rule (strafeFits); rangeYawDeg is cut to the view.
 */
const STRAFE_BOUNDS: { [K in keyof StrafeParams]: ParamBound } = {
  count: { min: 1, max: 6, integer: true },
  radius: { min: 0.2, max: 0.8 },
  distance: { min: 8, max: 16 },
  minSpeedDegPerSec: { min: 0, max: 40 },
  maxSpeedDegPerSec: { min: 0, max: 40 },
  rangeYawDeg: { min: 8, max: VIEW_YAW_DEG },
  minSpawnDeg: { min: 0, max: 20 },
};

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
  // Clusters puts a whole wave up at once: whether a wave fits its spread is a cross-field rule (clustersFit).
  clusters: {
    total: { min: CLUSTERS_WAVES, max: 300, integer: true, multipleOf: CLUSTERS_WAVES },
    radius1: { min: MIN_TARGET_RADIUS, max: 1 },
    radius2: { min: MIN_TARGET_RADIUS, max: 1 },
    radius3: { min: MIN_TARGET_RADIUS, max: 1 },
    distance: { min: 6, max: 16 },
    spreadYawDeg: { min: 1, max: 35 },
    spreadPitchDeg: { min: 1, max: 25 },
  },
  switchtrack: {
    ...STRAFE_BOUNDS,
    killMs: { min: 100, max: 2000, integer: true, multipleOf: 2 },
    lanes: { min: 1, max: 4, integer: true },
    laneGapDeg: { min: 0, max: 15 },
  },
  switchflick: {
    count: { min: 1, max: 6, integer: true },
    radius: { min: 0.2, max: 0.8 },
    distance: { min: 8, max: 16 },
    spreadYawDeg: { min: 4, max: 35 },
    spreadPitchDeg: { min: 2, max: 25 },
    minSpawnDeg: { min: 0, max: 20 },
    holdMs: { min: 100, max: 1000, integer: true, multipleOf: 2 },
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
 * - clusters: every wave must fit its room (see clustersFit); if one does not, total alone falls
 *   back to the default if that makes every wave fit; else the three radii, distance and both spreads
 *   fall back to the defaults together (total kept), and if a wave still does not fit (too many
 *   targets for the default sizes), total too. Then spreadYawDeg and spreadPitchDeg are reduced to
 *   the most any wave can use (see waveRoom), which moves no target.
 * - switchflick: spreadYawDeg and spreadPitchDeg are reduced to the view's limits (the spread's
 *   lower pitch is also held to the floor limit, see flickRoom). Then count is lowered (not below 1,
 *   which always fits) until the spread holds 4 * count - 3 spaced cells (flickFits).
 * - switchtrack: minSpeedDegPerSec <= maxSpeedDegPerSec, else both defaults.
 *   rangeYawDeg is reduced to the view's yaw limit. Then count is lowered (not below 1, which
 *   always fits) until the line holds count targets with a spawn gap each (strafeFits).
 * - switchtrack lanes: the lanes sit at +-(lanes - 1) / 2 * laneGapDeg, so the outer ones must stay
 *   in the view (viewPitchLimitDeg) and above the floor (minPitchDeg), and neighbours must clear
 *   each other by a target's width and a spawn gap (2a + SPAWN_GAP_DEG). laneGapDeg is raised to
 *   that least gap, then cut to the largest the view and floor allow; if the least gap does not fit
 *   either, lanes is lowered until it does (1 always fits, and then the gap is moot).
 */
export function resolveParams<D extends DrillId>(drill: D, partial?: Partial<DrillParamsOf[D]>): DrillParamsOf[D] {
  const def = DEFAULT_PARAMS[drill] as unknown as Record<string, number>;
  const bounds = PARAM_BOUNDS[drill] as Record<string, ParamBound>;
  const given = (partial ?? {}) as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const key of Object.keys(def)) {
    const v = given[key];
    const b = bounds[key];
    const ok = typeof v === 'number' && Number.isFinite(v) && v >= b.min && v <= b.max && (!b.integer || Number.isInteger(v)) && (!b.multipleOf || v % b.multipleOf === 0);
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
    const c = out as unknown as ClustersParams;
    if (!clustersFit(c)) {
      // Too many targets for valid sizes: the count alone goes back, if that is enough.
      const total = out.total;
      out.total = def.total;
      if (!clustersFit(c)) {
        out.total = total;
        for (const key of ['radius1', 'radius2', 'radius3', 'distance', 'spreadYawDeg', 'spreadPitchDeg']) out[key] = def[key];
        if (!clustersFit(c)) out.total = def.total;
      }
    }
    capClusterSpreads(c, bounds);
  }
  if (drill === 'switchflick') {
    out.spreadYawDeg = Math.min(out.spreadYawDeg, viewYawLimitDeg(out.radius, out.distance));
    out.spreadPitchDeg = Math.min(out.spreadPitchDeg, viewPitchLimitDeg(out.radius, out.distance));
    while (out.count > 1 && !flickFits(out as unknown as SwitchFlickParams)) out.count--;
  }
  if (drill === 'switchtrack') {
    if (!(out.minSpeedDegPerSec <= out.maxSpeedDegPerSec)) {
      out.minSpeedDegPerSec = def.minSpeedDegPerSec;
      out.maxSpeedDegPerSec = def.maxSpeedDegPerSec;
    }
    out.rangeYawDeg = Math.min(out.rangeYawDeg, viewYawLimitDeg(out.radius, out.distance));
    while (out.count > 1 && !strafeFits(out as unknown as StrafeParams)) out.count--;
  }
  if (drill === 'switchtrack') {
    const least = 2 * angularRadiusDeg(out.radius, out.distance) + SPAWN_GAP_DEG;
    // The outer lanes sit (lanes - 1) / 2 gaps from eye level; the nearer of the view and the floor limits them.
    const reach = Math.min(viewPitchLimitDeg(out.radius, out.distance), -minPitchDeg(out.radius, out.distance));
    while (out.lanes > 1 && (reach * 2) / (out.lanes - 1) < least) out.lanes--;
    if (out.lanes > 1) out.laneGapDeg = Math.min(Math.max(out.laneGapDeg, least), (reach * 2) / (out.lanes - 1));
  }
  return out as unknown as DrillParamsOf[D];
}

/** Where switch flicking's still targets may be (degrees): centres' yaw within +-yaw, pitch from low to high. */
export interface FlickRoom { yaw: number; low: number; high: number }

/**
 * The spread's room for `p`'s targets (written to `out`): yaw within min(spreadYawDeg, view limit),
 * pitch from max(-spreadPitchDeg, floor limit) to min(spreadPitchDeg, view limit); high never below low.
 * Allocation-free.
 */
export function flickRoom(p: SwitchFlickParams, out: FlickRoom): FlickRoom {
  out.yaw = Math.max(0, Math.min(p.spreadYawDeg, viewYawLimitDeg(p.radius, p.distance)));
  out.low = Math.max(-p.spreadPitchDeg, minPitchDeg(p.radius, p.distance));
  out.high = Math.max(out.low, Math.min(p.spreadPitchDeg, viewPitchLimitDeg(p.radius, p.distance)));
  return out;
}

/** On the sphere a yaw step shrinks towards the poles (stretched by 1 / cos(pitch)); 1% covers the rest, as roomGrid's. */
const FLICK_GRID_MARGIN = 1.01;

/** The lattice flickFits counts: `cols` x `rows` cells, spaced `yawStep` x `pitchStep`, centred in the room. */
export interface FlickGrid { cols: number; rows: number; yawStep: number; pitchStep: number }

/**
 * Spacing 2a + SPAWN_GAP_DEG (the yaw step stretched for the highest pitch in the room) and how many
 * cells of it the room holds (written to `out`). Allocation-free.
 */
export function flickGrid(p: SwitchFlickParams, room: FlickRoom, out: FlickGrid): FlickGrid {
  const step = 2 * angularRadiusDeg(p.radius, p.distance) + SPAWN_GAP_DEG;
  const top = Math.max(Math.abs(room.low), Math.abs(room.high));
  out.pitchStep = step * FLICK_GRID_MARGIN;
  out.yawStep = (step / Math.cos(top * DEG_RAD)) * FLICK_GRID_MARGIN;
  out.cols = Math.floor((2 * room.yaw) / out.yawStep + 1e-9) + 1;
  out.rows = Math.floor((room.high - room.low) / out.pitchStep + 1e-9) + 1;
  return out;
}

/**
 * `count` still targets fit the spread: the lattice of flickGrid (spacing 2a + SPAWN_GAP_DEG, which
 * FlickField's scan visits) holds at least 4 * (count - 1) + 1 cells. A live target blocks the lattice
 * points within one spacing of its centre, at most 4 of them, so count - 1 others block at most
 * 4 * (count - 1) cells and a gap-clear cell is always left for a respawn. One target always fits.
 */
export function flickFits(p: SwitchFlickParams): boolean {
  if (p.count <= 1) return true;
  const g = flickGrid(p, flickRoom(p, { yaw: 0, low: 0, high: 0 }), { cols: 0, rows: 0, yawStep: 0, pitchStep: 0 });
  return g.cols * g.rows >= 4 * p.count - 3;
}

/** Targets in each wave of a clusters run. */
export function waveSize(p: ClustersParams): number {
  return Math.floor(p.total / CLUSTERS_WAVES);
}

/** Wave k's target radius: radius1, radius2 or radius3. */
export function waveRadius(p: ClustersParams, k: number): number {
  return k <= 0 ? p.radius1 : k === 1 ? p.radius2 : p.radius3;
}

/** Where wave k's target centres may go, degrees. */
export interface WaveRoom {
  /** The targets' angular radius; two centres keep at least twice this apart (touching, not overlapping). */
  ang: number;
  /** Centres' yaw within +-yaw. */
  yaw: number;
  /** Centres' pitch from `low` (the floor or the spread) to `high` (the view or the spread). */
  low: number;
  high: number;
}

/** Eye to the back wall's plane. */
const WALL_D = EYE.z - WALL.z;
/** The wall's side edges as seen from the eye (vertical lines, so a fixed yaw). */
const WALL_YAW_DEG = Math.atan(WALL.halfWidth / WALL_D) * DEG;
/** The wall's top edge seen straight ahead: no centre on the wall is higher, nor (it is lower) further below. */
const WALL_TOP_DEG = Math.atan((WALL.height - EYE.y) / WALL_D) * DEG;

/**
 * Half the yaw a target's silhouette (angular radius `ang`) spans with its centre at a pitch no
 * steeper than the wall's top: a circle on the view sphere at pitch q spans asin(sin ang / cos q) of yaw.
 */
function silhouetteYawDeg(ang: number): number {
  return Math.asin(Math.min(1, Math.sin(ang * DEG_RAD) / Math.cos(WALL_TOP_DEG * DEG_RAD))) * DEG;
}

/**
 * Largest |yaw| (degrees) a clusters target's centre may have: within the view, and its whole
 * silhouette inside the wall's side edges.
 */
function clusterYawLimitDeg(r: number, distance: number): number {
  const ang = angularRadiusDeg(r, distance);
  return Math.min(viewYawLimitDeg(r, distance), WALL_YAW_DEG - silhouetteYawDeg(ang));
}

/**
 * Pitch limits (degrees) for a clusters target's centre when centres keep within +-`yaw`: low above
 * the floor clearance and with the silhouette above the wall's bottom edge, high within the view and
 * with the silhouette below the wall's top edge. Seen from the eye, the wall's bottom edge rises and
 * its top edge drops away from straight ahead (pitch atan(h cos(yaw) / d) for an edge h above or below
 * the eye), so each is taken where the silhouette reaches furthest out: yaw + its half yaw span.
 */
function clusterPitchLowDeg(r: number, distance: number, yaw: number): number {
  const ang = angularRadiusDeg(r, distance);
  const c = Math.cos((yaw + silhouetteYawDeg(ang)) * DEG_RAD);
  return Math.max(minPitchDeg(r, distance), -Math.atan((EYE.y * c) / WALL_D) * DEG + ang);
}

function clusterPitchHighDeg(r: number, distance: number, yaw: number): number {
  const ang = angularRadiusDeg(r, distance);
  const c = Math.cos((yaw + silhouetteYawDeg(ang)) * DEG_RAD);
  return Math.min(viewPitchLimitDeg(r, distance), Math.atan(((WALL.height - EYE.y) * c) / WALL_D) * DEG - ang);
}

/**
 * Wave k's room (written to `out`): yaw within min(spreadYawDeg, its limit) and pitch from
 * max(-spreadPitchDeg, its low limit) to min(spreadPitchDeg, its high limit), for its targets' size.
 * The limits keep every target in the view, above the floor clearance, and wholly over the back wall
 * as seen from the eye (all four edges). With no room in pitch, high equals low. Allocation-free.
 */
export function waveRoom(p: ClustersParams, k: number, out: WaveRoom): WaveRoom {
  const r = waveRadius(p, k);
  out.ang = angularRadiusDeg(r, p.distance);
  out.yaw = Math.max(0, Math.min(p.spreadYawDeg, clusterYawLimitDeg(r, p.distance)));
  out.low = Math.max(-p.spreadPitchDeg, clusterPitchLowDeg(r, p.distance, out.yaw));
  out.high = Math.max(out.low, Math.min(p.spreadPitchDeg, clusterPitchHighDeg(r, p.distance, out.yaw)));
  return out;
}

/**
 * Margin on the lattice's spacing (see roomGrid): on the sphere a yaw step shrinks towards the
 * poles, and the stretch by 1 / cos(pitch) undercounts that by a hair for wide steps; 1% covers every bound.
 */
const GRID_MARGIN = 1.01;

/** A square lattice of centres in a wave's room: `cols` x `rows`, spaced `yawStep` x `pitchStep`, centred in the room. */
export interface RoomGrid { cols: number; rows: number; yawStep: number; pitchStep: number; yaw0: number; pitch0: number }

/**
 * The square lattice whose neighbouring points are just over two angular radii apart on the sphere
 * (the yaw step stretched for the highest pitch in the room), as many points as fit in the room,
 * centred in it. Any of its points can hold a target without two touching more than edge to edge, so a
 * wave of at most cols x rows targets always fits. Allocation-free.
 */
export function roomGrid(room: WaveRoom, out: RoomGrid): RoomGrid {
  const d = 2 * room.ang * GRID_MARGIN;
  const top = Math.max(Math.abs(room.low), Math.abs(room.high));
  out.pitchStep = d;
  out.yawStep = d / Math.cos(top * DEG_RAD);
  out.cols = d > 0 ? Math.floor((2 * room.yaw) / out.yawStep + 1e-9) + 1 : 1;
  out.rows = d > 0 ? Math.floor((room.high - room.low) / out.pitchStep + 1e-9) + 1 : 1;
  out.yaw0 = -((out.cols - 1) * out.yawStep) / 2;
  out.pitch0 = (room.low + room.high) / 2 - ((out.rows - 1) * out.pitchStep) / 2;
  return out;
}

const ROOM: WaveRoom = { ang: 0, yaw: 0, low: 0, high: 0 };
const GRID: RoomGrid = { cols: 0, rows: 0, yawStep: 0, pitchStep: 0, yaw0: 0, pitch0: 0 };

/** Whether every wave's targets fit its room: no more of them than its lattice (roomGrid) has points. */
export function clustersFit(p: ClustersParams): boolean {
  const n = waveSize(p);
  for (let k = 0; k < CLUSTERS_WAVES; k++) {
    roomGrid(waveRoom(p, k, ROOM), GRID);
    if (GRID.cols * GRID.rows < n) return false;
  }
  return true;
}

/**
 * Reduces the spreads to the most any wave can use (not below their lower bounds): a spread at or
 * above every wave's limits gives the same rooms as any larger one, so no target moves. The yaw cap
 * leaves every wave's yaw room as it was, so the pitch limits (which depend on it) are unchanged too.
 */
function capClusterSpreads(p: ClustersParams, bounds: Record<string, ParamBound>): void {
  let yaw = -Infinity;
  for (let k = 0; k < CLUSTERS_WAVES; k++) yaw = Math.max(yaw, clusterYawLimitDeg(waveRadius(p, k), p.distance));
  p.spreadYawDeg = Math.min(p.spreadYawDeg, Math.max(yaw, bounds.spreadYawDeg.min));
  let pitch = -Infinity;
  for (let k = 0; k < CLUSTERS_WAVES; k++) {
    const r = waveRadius(p, k);
    const roomYaw = Math.max(0, Math.min(p.spreadYawDeg, clusterYawLimitDeg(r, p.distance)));
    pitch = Math.max(pitch, clusterPitchHighDeg(r, p.distance, roomYaw), -clusterPitchLowDeg(r, p.distance, roomYaw));
  }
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
 * without one sets DEFAULT_SHRINK_LIFETIME_MS. Tracking, clusters, switchtrack and switchflick always get none.
 */
export function resolveModifiers(drill: DrillId, partial?: Partial<Modifiers>): Modifiers {
  if (drill === 'tracking' || drill === 'clusters' || drill === 'switchtrack' || drill === 'switchflick' || partial === null || typeof partial !== 'object') return { ...NO_MODIFIERS };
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

export const VARIANT_BOUNDS: { sizeMul: ParamBound } = { sizeMul: { min: 0.3, max: 0.9 } };

/** The run's variant: sizeMul as given if it is a finite number within its bounds, else off (null); mirror only for the literal true. */
export function resolveVariant(partial?: Partial<Variant>): Variant {
  if (partial === null || typeof partial !== 'object') return { ...NO_VARIANT };
  const given = partial as Record<string, unknown>;
  return {
    sizeMul: within(given.sizeMul, VARIANT_BOUNDS.sizeMul) ? given.sizeMul : null,
    mirror: given.mirror === true,
  };
}

/** Each drill's radius fields. */
const RADIUS_KEYS: { [D in DrillId]: readonly (keyof DrillParamsOf[D])[] } = {
  gridshot: ['radius'],
  flicks: ['radius'],
  precision: ['radius'],
  tracking: ['radius'],
  clusters: ['radius1', 'radius2', 'radius3'],
  switchtrack: ['radius'],
  switchflick: ['radius'],
};

/**
 * A copy of resolved params `p` with every radius field times `mul`, floored at MIN_TARGET_RADIUS
 * (tiny targets). Shrinking a radius keeps every cross-field rule of resolveParams.
 */
export function sizedParams<D extends DrillId>(drill: D, p: DrillParamsOf[D], mul: number): DrillParamsOf[D] {
  const out = { ...p } as Record<string, number>;
  for (const key of RADIUS_KEYS[drill] as readonly string[]) {
    const r = out[key] * mul;
    out[key] = r < MIN_TARGET_RADIUS ? MIN_TARGET_RADIUS : r;
  }
  return out as unknown as DrillParamsOf[D];
}

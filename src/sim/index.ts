export * from './types';
export { mulberry32 } from './rng';
export { aimDir, rayHitsSphere, anglesTo, normCounts } from './math';
export { Run } from './run';
export { LogWriter, replay, type RunLog } from './log';
export { throughput, type Trial } from './fitts';
export {
  DEFAULT_PARAMS,
  DEFAULT_SHRINK_LIFETIME_MS,
  MIN_TARGET_RADIUS,
  MODIFIER_BOUNDS,
  MOVE_RANGE_DEG,
  PARAM_BOUNDS,
  VIEW_PITCH_DEG,
  VIEW_YAW_DEG,
  resolveModifiers,
  resolveParams,
  type DrillParamsOf,
  type FlicksParams,
  type GridshotParams,
  type ParamBound,
  type PrecisionParams,
  type TrackingParams,
} from './params';
export { trackingAim } from './drills/tracking';

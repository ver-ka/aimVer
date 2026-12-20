export * from './types';
export * from './arcade/types';
export { mulberry32 } from './rng';
export { aimDir, rayHitsSphere, anglesTo, normCounts, turnAim } from './math';
export { Run, type DrillFactory } from './run';
export { EV_DOWN, EV_INCOMING, EV_MOVE, EV_STOP, EV_TARGET, EV_UP, LogWriter, applyEvent, packIncoming, replay, replayRun, unpackIncoming, type RunLog } from './log';
export { throughput, type Trial } from './fitts';
export {
  CLUSTERS_CAP_MS,
  CLUSTERS_WAVES,
  DEFAULT_PARAMS,
  DEFAULT_SHRINK_LIFETIME_MS,
  MIN_TARGET_RADIUS,
  MODIFIER_BOUNDS,
  MOVE_RANGE_DEG,
  PARAM_BOUNDS,
  VARIANT_BOUNDS,
  VIEW_PITCH_DEG,
  VIEW_YAW_DEG,
  angularRadiusDeg,
  clustersFit,
  resolveModifiers,
  resolveParams,
  resolveVariant,
  sizedParams,
  type ClustersParams,
  type DrillParamsOf,
  type FlicksParams,
  type GridshotParams,
  type ParamBound,
  type PrecisionParams,
  type SwitchFlickParams,
  type SwitchTrackParams,
  type TrackingParams,
} from './params';
export { createTracking, trackingAim } from './drills/tracking';
export { StrafeLine, SPAWN_GAP_DEG, laneCount, lanePitchDeg, strafeFits, type LanedStrafeParams, type StrafeParams } from './strafe';
// The drill factories, for building a Run with an observing factory (stats); the same ones Run registers.
export { createGridshot } from './drills/gridshot';
export { createFlicks } from './drills/flicks';
export { createPrecision } from './drills/precision';
export { createSwitchTrack } from './drills/switchtrack';
export { createSwitchFlick } from './drills/switchflick';
export { createClusters, clustersScore, planClusters, waveRadius, type ClusterPlan } from './drills/clusters';

export * from './types';
export { mulberry32 } from './rng';
export { aimDir, rayHitsSphere, anglesTo, normCounts, turnAim } from './math';
export { Run, type DrillFactory } from './run';
export { LogWriter, replay, type RunLog } from './log';
export { throughput, type Trial } from './fitts';
export {
  CLUSTERS_CAP_MS,
  DEFAULT_PARAMS,
  DEFAULT_SHRINK_LIFETIME_MS,
  MIN_TARGET_RADIUS,
  MODIFIER_BOUNDS,
  MOVE_RANGE_DEG,
  PARAM_BOUNDS,
  VIEW_PITCH_DEG,
  VIEW_YAW_DEG,
  angularRadiusDeg,
  clusterFits,
  resolveModifiers,
  resolveParams,
  type ClustersParams,
  type DrillParamsOf,
  type FlicksParams,
  type GridshotParams,
  type ParamBound,
  type PrecisionParams,
  type TrackingParams,
} from './params';
export { createTracking, trackingAim } from './drills/tracking';
// The drill factories, for building a Run with an observing factory (stats); the same ones Run registers.
export { createGridshot } from './drills/gridshot';
export { createFlicks } from './drills/flicks';
export { createPrecision } from './drills/precision';
export { createClusters, clustersScore, planClusters, waveRadius, type ClusterPlan } from './drills/clusters';
export { CLUSTER_GAP } from './hexfit';

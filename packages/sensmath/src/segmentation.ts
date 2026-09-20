import type { InputSample } from "@sens/sim";

/**
 * Ballistic-phase segmentation: from movement onset to the first
 * deceleration minimum, roughly the first 100-150ms before visual feedback
 * closes the loop. Everything after that point is correction, not the
 * player's internal calibration, and must not be counted.
 *
 * This is pure signal processing over a resampled angular trace; it has no
 * opinion about what the trial's target was. Tuned against synthetic
 * flicks (test/segmentation.test.ts); Phase 0 calls for validating it
 * further against self-performed flicks with known answers before trusting
 * it on live gameplay.
 */

export interface AngularPoint {
  t: number;
  yawDeg: number;
  pitchDeg: number;
}

export interface SegmentationResult {
  onsetIndex: number;
  onsetT: number;
  endIndex: number;
  endT: number;
  /** signed displacement along (yaw, pitch) from onset to end */
  dYaw: number;
  dPitch: number;
  peakVelocityDegPerSec: number;
}

const ONSET_THRESHOLD_DEG_PER_S = 30;
const ONSET_SUSTAIN_SAMPLES = 2;
const MAX_BALLISTIC_WINDOW_MS = 250;
const MIN_SAMPLES_AFTER_PEAK = 1;
/** end-of-ballistic-phase: speed has fallen to this fraction of its peak */
const DECEL_FRACTION_OF_PEAK = 0.15;

export function samplesToAngularTrace(
  samples: InputSample[],
  degPerCountX: number,
  degPerCountY: number,
): AngularPoint[] {
  const points: AngularPoint[] = [];
  let yaw = 0;
  let pitch = 0;
  for (const s of samples) {
    yaw += s.dx * degPerCountX;
    pitch += s.dy * degPerCountY;
    points.push({ t: s.t, yawDeg: yaw, pitchDeg: pitch });
  }
  return points;
}

function speedSeries(points: AngularPoint[]): number[] {
  const speeds: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    const dt = (points[i].t - points[i - 1].t) / 1000;
    if (dt <= 0) {
      speeds.push(speeds[i - 1]);
      continue;
    }
    const dYaw = points[i].yawDeg - points[i - 1].yawDeg;
    const dPitch = points[i].pitchDeg - points[i - 1].pitchDeg;
    speeds.push(Math.hypot(dYaw, dPitch) / dt);
  }
  return speeds;
}

export function segmentBallisticPhase(points: AngularPoint[]): SegmentationResult | null {
  if (points.length < 3) return null;
  const speeds = speedSeries(points);

  let onsetIndex = -1;
  for (let i = 1; i < speeds.length - ONSET_SUSTAIN_SAMPLES; i++) {
    let sustained = true;
    for (let k = 0; k < ONSET_SUSTAIN_SAMPLES; k++) {
      if (speeds[i + k] < ONSET_THRESHOLD_DEG_PER_S) {
        sustained = false;
        break;
      }
    }
    if (sustained) {
      onsetIndex = i;
      break;
    }
  }
  if (onsetIndex === -1) return null;

  const onsetT = points[onsetIndex].t;
  const windowEndT = onsetT + MAX_BALLISTIC_WINDOW_MS;

  let peakIndex = onsetIndex;
  let peakSpeed = speeds[onsetIndex];
  for (let i = onsetIndex + 1; i < points.length && points[i].t <= windowEndT; i++) {
    if (speeds[i] > peakSpeed) {
      peakSpeed = speeds[i];
      peakIndex = i;
    }
  }

  let endIndex = points.length - 1;
  const decelThreshold = peakSpeed * DECEL_FRACTION_OF_PEAK;
  for (let i = peakIndex + MIN_SAMPLES_AFTER_PEAK; i < points.length; i++) {
    if (speeds[i] <= decelThreshold) {
      endIndex = i;
      break;
    }
    if (points[i].t > windowEndT) {
      endIndex = i;
      break;
    }
  }

  const onset = points[onsetIndex];
  const end = points[endIndex];

  return {
    onsetIndex,
    onsetT: onset.t,
    endIndex,
    endT: end.t,
    dYaw: end.yawDeg - onset.yawDeg,
    dPitch: end.pitchDeg - onset.pitchDeg,
    peakVelocityDegPerSec: peakSpeed,
  };
}

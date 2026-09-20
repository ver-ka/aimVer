import type { Direction, InputSample, TrialSpec } from "@sens/sim";
import { samplesToAngularTrace, segmentBallisticPhase } from "./segmentation";

export interface TrialGain {
  spec: TrialSpec;
  k: number;
  peakVelocityDegPerSec: number;
  thetaBallisticDeg: number;
}

/** Unit vector for the trial's required movement direction. */
export function directionUnitVector(direction: Direction, signX: 1 | -1, signY: 1 | -1) {
  switch (direction) {
    case "horizontal":
      return { ux: signX, uy: 0 };
    case "vertical":
      return { ux: 0, uy: signY };
    case "diagonal": {
      const n = Math.SQRT1_2;
      return { ux: signX * n, uy: signY * n };
    }
  }
}

/**
 * Gain ratio k = theta_ballistic / theta_required for one trial, where
 * theta_ballistic is the angular displacement during the open-loop
 * (ballistic) phase, projected onto the required movement direction.
 * Returns null if segmentation could not find a clean ballistic phase.
 */
export function computeTrialGain(
  spec: TrialSpec,
  samples: InputSample[],
  degPerCountX: number,
  degPerCountY: number,
): TrialGain | null {
  const trace = samplesToAngularTrace(samples, degPerCountX, degPerCountY);
  const seg = segmentBallisticPhase(trace);
  if (!seg) return null;

  const { ux, uy } = directionUnitVector(spec.direction, spec.signX, spec.signY);
  const thetaBallisticDeg = seg.dYaw * ux + seg.dPitch * uy;
  const k = thetaBallisticDeg / spec.thetaDeg;

  return {
    spec,
    k,
    peakVelocityDegPerSec: seg.peakVelocityDegPerSec,
    thetaBallisticDeg,
  };
}

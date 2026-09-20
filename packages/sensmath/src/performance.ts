import { TARGET_ANGULAR_RADIUS_DEG, type SweepBlockResult, type SweepTrialPerformance, type TrialSpec, type InputSample } from "@sens/sim";
import { samplesToAngularTrace } from "./segmentation";
import { median } from "./stats";

export interface TrialPerformance {
  hit: boolean;
  clickT: number | null;
  movementPathDeg: number | null;
  throughputBps: number | null;
  pathEfficiency: number | null;
  score: number;
}

const TARGET_WIDTH_DEG = TARGET_ANGULAR_RADIUS_DEG * 2;

/**
 * Fitts's-law throughput (bits/sec — the standard way pointing-device
 * studies combine speed and target difficulty into one comparable number)
 * multiplied by path efficiency (penalizes overshoot/correction wiggle
 * independent of raw speed). A miss scores 0 regardless of how fast or
 * efficient the movement was — that's what keeps "click fast and hope"
 * from gaming the score, and it's what folds hit rate into the same
 * composite without a separate hand-picked weight.
 */
export function computeTrialPerformance(
  spec: TrialSpec,
  samples: InputSample[],
  degX: number,
  degY: number,
  clickT: number | null,
  hit: boolean,
): TrialPerformance {
  if (clickT === null) {
    return { hit: false, clickT: null, movementPathDeg: null, throughputBps: null, pathEfficiency: null, score: 0 };
  }

  const trace = samplesToAngularTrace(samples, degX, degY);
  let pathLengthDeg = 0;
  for (let i = 1; i < trace.length; i++) {
    pathLengthDeg += Math.hypot(trace[i].yawDeg - trace[i - 1].yawDeg, trace[i].pitchDeg - trace[i - 1].pitchDeg);
  }

  const id = Math.log2(spec.thetaDeg / TARGET_WIDTH_DEG + 1);
  const mtSeconds = clickT / 1000;
  const throughputBps = mtSeconds > 0 ? id / mtSeconds : 0;
  const pathEfficiency = pathLengthDeg > 0 ? Math.min(1, spec.thetaDeg / pathLengthDeg) : 0;
  const score = hit ? throughputBps * pathEfficiency : 0;

  return { hit, clickT, movementPathDeg: pathLengthDeg, throughputBps, pathEfficiency, score };
}

export function summarizeBlock(
  blockIndex: number,
  candidateId: string,
  specs: TrialSpec[],
  perfs: TrialPerformance[],
): SweepBlockResult {
  const trials: SweepTrialPerformance[] = specs.map((spec, i) => ({ spec, ...perfs[i] }));
  const hits = trials.filter((t) => t.hit);
  const throughputs = hits.map((t) => t.throughputBps).filter((v): v is number => v !== null);
  const efficiencies = hits.map((t) => t.pathEfficiency).filter((v): v is number => v !== null);
  const meanScore = trials.length ? trials.reduce((s, t) => s + t.score, 0) / trials.length : 0;

  return {
    blockIndex,
    candidateId,
    trials,
    hitRate: trials.length ? hits.length / trials.length : 0,
    medianThroughputBps: throughputs.length ? median(throughputs) : 0,
    medianPathEfficiency: efficiencies.length ? median(efficiencies) : 0,
    meanScore,
  };
}

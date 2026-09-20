import type { FidelityInfo, FidelityTier } from "./types";

export interface FidelityInputs {
  isChromium: boolean;
  rawInputGranted: boolean;
  measuredInputHz: number;
  frameDropPct: number;
  refreshHz: number;
}

/**
 * Tier gate, run before any trial. Tier C is not a soft failure: OS mouse
 * acceleration distorts gain as a function of velocity, which inflates the
 * gain ratio at exactly the large-flick distances that matter most.
 */
export function classifyFidelity(inputs: FidelityInputs): FidelityTier {
  if (!inputs.rawInputGranted) return "C";
  const isTierA =
    inputs.isChromium &&
    inputs.measuredInputHz >= 500 &&
    inputs.frameDropPct < 1 &&
    inputs.refreshHz >= 120;
  return isTierA ? "A" : "B";
}

export function buildFidelityInfo(inputs: FidelityInputs, browser: string): FidelityInfo {
  return {
    rawInput: inputs.rawInputGranted,
    browser,
    refreshHz: inputs.refreshHz,
    frameDropPct: inputs.frameDropPct,
    measuredInputHz: inputs.measuredInputHz,
    tier: classifyFidelity(inputs),
  };
}

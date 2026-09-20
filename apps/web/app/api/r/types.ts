import type { FidelityInfo, RunMetrics } from "@sens/sim";
import type { ConversionRow } from "@sens/sensmath";

// The shareable artifact is deliberately a small, anonymized subset of a
// local Run: recommended cm/360, the k-vs-theta curve, directional
// asymmetry, fidelity tier, and the conversion table. No raw input trace,
// no seed, no client version — nothing that isn't the result itself.
export interface ShareableResult {
  id: string;
  createdAt: number;
  cm360: number;
  dpi: number;
  metrics: RunMetrics;
  fidelity: FidelityInfo;
  conversionTable: ConversionRow[];
}

export type ShareableResultInput = Omit<ShareableResult, "id" | "createdAt">;

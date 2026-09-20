import type { FidelityInfo } from "@sens/sim";

const LABEL: Record<FidelityInfo["tier"], string> = {
  A: "Tier A — leaderboard-eligible",
  B: "Tier B — full result, wider interval",
  C: "Tier C — estimated only",
};

export function FidelityBadge({ fidelity }: { fidelity: FidelityInfo }) {
  return (
    <div>
      <span className={`badge badge-${fidelity.tier}`}>{LABEL[fidelity.tier]}</span>
      <div style={{ fontSize: 12, color: "var(--sub)", marginTop: 6 }}>
        raw input: {fidelity.rawInput ? "yes" : "no"} · input ~{Math.round(fidelity.measuredInputHz)}Hz · refresh{" "}
        {fidelity.refreshHz}Hz · drops {fidelity.frameDropPct.toFixed(1)}%
      </div>
    </div>
  );
}

import type { SweepPlan, SweepSessionRecord } from "@sens/sim";
import { FidelityBadge } from "../../components/FidelityBadge";

const TIER_RANK = { C: 0, B: 1, A: 2 };

function worstFidelity(sessions: SweepSessionRecord[]) {
  return sessions.reduce((worst, s) => (TIER_RANK[s.fidelity.tier] < TIER_RANK[worst.tier] ? s.fidelity : worst), sessions[0].fidelity);
}

export function SweepResultsScreen({ plan, sessions }: { plan: SweepPlan; sessions: SweepSessionRecord[] }) {
  const result = plan.result;
  if (!result) return null;
  const completed = sessions.filter((s) => s.status === "complete");

  return (
    <div className="container">
      <h1>Sweep result</h1>
      {completed.length > 0 && <FidelityBadge fidelity={worstFidelity(completed)} />}

      <div style={{ margin: "24px 0" }}>
        {result.insensitive ? (
          <>
            <div style={{ fontSize: 28, fontWeight: 700 }}>Insensitive in this range</div>
            <p style={{ color: "var(--sub)" }}>
              Performance didn&apos;t clearly peak anywhere across the {plan.candidates.length} candidates tested (
              {plan.candidates.map((c) => c.cm360.toFixed(1)).join(", ")} cm/360). Pick by feel — refusing to invent
              a precise answer is the whole basis for trusting a precise one when the curve does show a peak.
            </p>
          </>
        ) : (
          <>
            <div style={{ fontSize: 32, fontWeight: 700 }}>{result.vertexCm360.toFixed(1)} cm/360</div>
            <div style={{ color: "var(--sub)" }}>
              90% interval: {result.ciLowCm360.toFixed(1)}–{result.ciHighCm360.toFixed(1)} cm/360, from{" "}
              {result.sessionsUsed} session{result.sessionsUsed === 1 ? "" : "s"}
            </div>
          </>
        )}
      </div>

      <h3>Score by candidate</h3>
      <table>
        <thead>
          <tr>
            <th>cm/360</th>
            <th>× base</th>
            <th>median score</th>
            <th>n blocks</th>
          </tr>
        </thead>
        <tbody>
          {result.candidateAggregates.map((row) => (
            <tr key={row.candidateId}>
              <td>{row.cm360.toFixed(1)}</td>
              <td>{row.multiplier.toFixed(2)}×</td>
              <td>{row.medianScore.toFixed(3)}</td>
              <td>{row.n}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p style={{ marginTop: 24, fontSize: 13, color: "var(--sub)" }}>
        This answers which sens performed best in a blinded test — the finder answers which sens your muscle memory
        is already calibrated to. Those can be different numbers for good reasons.{" "}
        <a href="/methodology">How this is measured.</a>
      </p>
    </div>
  );
}

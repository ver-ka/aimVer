import type { SessionResults } from "../lib/SensSession";
import { isInconclusive } from "@sens/sensmath";
import { FidelityBadge } from "./FidelityBadge";

export function ResultsScreen({ results, onRestart }: { results: SessionResults; onRestart: () => void }) {
  const { run, conversionTable } = results;
  const m = run.metrics!;
  const inconclusive = isInconclusive(m);

  return (
    <div className="container">
      <h1>Your result</h1>
      <FidelityBadge fidelity={run.fidelity} />

      <div style={{ margin: "24px 0" }}>
        {inconclusive ? (
          <>
            <div style={{ fontSize: 28, fontWeight: 700 }}>No clear change</div>
            <p style={{ color: "var(--sub)" }}>
              The confidence interval straddles 1.0 — your current {run.sens.cm360.toFixed(1)} cm/360 is not
              distinguishable from your habituated calibration at this sample size. Pick by feel.
            </p>
          </>
        ) : (
          <>
            <div style={{ fontSize: 32, fontWeight: 700 }}>{m.recommendedCm360.toFixed(1)} cm/360</div>
            <div style={{ color: "var(--sub)" }}>
              90% interval: {m.ciLow.toFixed(1)}–{m.ciHigh.toFixed(1)} cm/360 (you ran at {run.sens.cm360.toFixed(1)})
            </div>
          </>
        )}
      </div>

      {run.metrics!.risingWithDistance && (
        <p style={{ color: "var(--error)" }}>
          Gain rises with target distance — this looks like an arm/wrist transition or residual acceleration, not a
          clean sens mismatch. The recommendation above is less trustworthy; don&apos;t average this away.
        </p>
      )}
      {run.metrics!.directionalAsymmetry && (
        <p style={{ color: "var(--error)" }}>
          Horizontal and vertical gain differ meaningfully. That usually points to a grip or monitor-distance issue —
          sens will not fix it.
        </p>
      )}
      {run.metrics!.accelerationDetected && (
        <p style={{ color: "var(--error)" }}>
          Gain rises with peak flick velocity — this is the signature of OS mouse acceleration. Turn off mouse
          acceleration / enhance pointer precision in your OS settings and re-run.
        </p>
      )}

      <h3>Gain ratio (k) by target distance</h3>
      <table>
        <thead>
          <tr>
            <th>θ (deg)</th>
            <th>median k</th>
            <th>n</th>
          </tr>
        </thead>
        <tbody>
          {m.kByTheta.map((row) => (
            <tr key={row.thetaDeg}>
              <td>{row.thetaDeg}°</td>
              <td>{row.medianK.toFixed(2)}</td>
              <td>{row.n}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3 style={{ marginTop: 24 }}>By direction</h3>
      <table>
        <thead>
          <tr>
            <th>direction</th>
            <th>median k</th>
            <th>n</th>
          </tr>
        </thead>
        <tbody>
          {m.directional.map((row) => (
            <tr key={row.direction}>
              <td>{row.direction}</td>
              <td>{row.medianK.toFixed(2)}</td>
              <td>{row.n}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3 style={{ marginTop: 24 }}>Per-game conversion (at {run.sens.dpi} DPI)</h3>
      <table>
        <thead>
          <tr>
            <th>Game</th>
            <th>Sensitivity</th>
          </tr>
        </thead>
        <tbody>
          {conversionTable.map((row) => (
            <tr key={row.game}>
              <td>{row.game}</td>
              <td>{row.sens.toFixed(3)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p style={{ marginTop: 24, fontSize: 13, color: "var(--sub)" }}>
        This finds the sens you&apos;re already habituated to, not necessarily the sens that maximizes your ceiling.
        Those can differ — the sweep (coming later) is what answers which sens performs best.
      </p>

      <button className="secondary" onClick={onRestart} style={{ marginTop: 12 }}>
        Run again
      </button>
    </div>
  );
}

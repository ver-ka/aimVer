import type { FidelityInfo, RunMetrics } from "@sens/sim";
import type { ConversionRow } from "@sens/sensmath";
import { isInconclusive } from "@sens/sensmath";
import { FidelityBadge } from "./FidelityBadge";

export interface ResultBodyProps {
  metrics: RunMetrics;
  fidelity: FidelityInfo;
  conversionTable: ConversionRow[];
  cm360: number;
  dpi: number;
  /** Only set on the local results screen — the public /r/[id] page has no matching local IndexedDB record to prefill a sweep from. */
  runId?: string;
}

/** Pure presentation of a result — shared between the local results screen and the public /r/[id] page. */
export function ResultBody({ metrics: m, fidelity, conversionTable, cm360, dpi, runId }: ResultBodyProps) {
  const inconclusive = isInconclusive(m);

  return (
    <>
      <FidelityBadge fidelity={fidelity} />

      <div style={{ margin: "24px 0" }}>
        {inconclusive ? (
          <>
            <div style={{ fontSize: 28, fontWeight: 700 }}>No clear change</div>
            <p style={{ color: "var(--sub)" }}>
              The confidence interval straddles 1.0 — {cm360.toFixed(1)} cm/360 is not distinguishable from the
              habituated calibration at this sample size. Pick by feel.
            </p>
          </>
        ) : (
          <>
            <div style={{ fontSize: 32, fontWeight: 700 }}>{m.recommendedCm360.toFixed(1)} cm/360</div>
            <div style={{ color: "var(--sub)" }}>
              90% interval: {m.ciLow.toFixed(1)}–{m.ciHigh.toFixed(1)} cm/360 (ran at {cm360.toFixed(1)})
            </div>
          </>
        )}
      </div>

      {m.risingWithDistance && (
        <p style={{ color: "var(--error)" }}>
          Gain rises with target distance — this looks like an arm/wrist transition or residual acceleration, not a
          clean sens mismatch. The recommendation above is less trustworthy; don&apos;t average this away.
        </p>
      )}
      {m.directionalAsymmetry && (
        <p style={{ color: "var(--error)" }}>
          Horizontal and vertical gain differ meaningfully. That usually points to a grip or monitor-distance issue —
          sens will not fix it.
        </p>
      )}
      {m.accelerationDetected && (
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

      <h3 style={{ marginTop: 24 }}>Per-game conversion (at {dpi} DPI)</h3>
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
        Those can differ —{" "}
        {runId ? (
          <a href={`/sens/sweep?fromRun=${runId}`}>run the sweep on this result</a>
        ) : (
          "the sweep"
        )}{" "}
        is what answers which sens performs best.{" "}
        <a href="/methodology">How this is measured.</a>
      </p>
    </>
  );
}

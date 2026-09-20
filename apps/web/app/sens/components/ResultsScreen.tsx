"use client";

import { useState } from "react";
import type { SessionResults } from "../lib/SensSession";
import { createShare } from "../lib/share";
import { ResultBody } from "./ResultBody";

export function ResultsScreen({ results, onRestart }: { results: SessionResults; onRestart: () => void }) {
  const { run, conversionTable } = results;
  const m = run.metrics!;
  const [shareState, setShareState] = useState<
    { status: "idle" } | { status: "loading" } | { status: "done"; url: string } | { status: "error"; message: string }
  >({ status: "idle" });

  const handleShare = async () => {
    setShareState({ status: "loading" });
    try {
      const id = await createShare({
        cm360: run.sens.cm360,
        dpi: run.sens.dpi,
        metrics: m,
        fidelity: run.fidelity,
        conversionTable,
      });
      const url = `${window.location.origin}/r/${id}`;
      setShareState({ status: "done", url });
    } catch (err) {
      setShareState({ status: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <div className="container">
      <h1>Your result</h1>
      <ResultBody
        metrics={m}
        fidelity={run.fidelity}
        conversionTable={conversionTable}
        cm360={run.sens.cm360}
        dpi={run.sens.dpi}
        runId={run.id}
      />

      <div style={{ marginTop: 20, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <button className="secondary" onClick={onRestart}>
          Run again
        </button>
        {shareState.status !== "done" && (
          <button onClick={handleShare} disabled={shareState.status === "loading"}>
            {shareState.status === "loading" ? "Creating link…" : "Get shareable link"}
          </button>
        )}
      </div>

      {shareState.status === "done" && (
        <p style={{ marginTop: 12, fontSize: 13 }}>
          <a href={shareState.url}>{shareState.url}</a>
        </p>
      )}
      {shareState.status === "error" && (
        <p style={{ marginTop: 12, fontSize: 13, color: "var(--error)" }}>{shareState.message}</p>
      )}
    </div>
  );
}

"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  MIN_SWEEP_SESSIONS,
  SCHEMA_VERSION,
  buildCandidates,
  localDayKey,
  type SweepPlan,
  type SweepSessionRecord,
} from "@sens/sim";
import { analyzeSweep } from "@sens/sensmath";
import { getRun, listSweepPlans, listSweepSessionsForPlan, saveSweepPlan } from "@sens/store";
import { SweepSession, type SweepSessionState } from "./lib/SweepSession";
import { Overlay } from "../components/Overlay";
import { Crosshair } from "../components/Crosshair";
import { DebugHud } from "../components/DebugHud";
import { FidelityBadge } from "../components/FidelityBadge";
import { SweepResultsScreen } from "./components/SweepResultsScreen";

type LoadState =
  | { kind: "loading" }
  | { kind: "create" }
  | { kind: "wait-for-tomorrow"; plan: SweepPlan; nextSessionIndex: number }
  | { kind: "ready-for-session"; plan: SweepPlan; sessionIndex: number; resuming: SweepSessionRecord | null }
  | { kind: "results"; plan: SweepPlan; sessions: SweepSessionRecord[] };

export default function SweepPage() {
  return (
    <Suspense fallback={null}>
      <SweepPageInner />
    </Suspense>
  );
}

function SweepPageInner() {
  const searchParams = useSearchParams();
  const fromRunId = searchParams.get("fromRun");

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sessionRef = useRef<SweepSession | null>(null);
  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  const [sessionState, setSessionState] = useState<SweepSessionState | null>(null);
  const [invertX, setInvertX] = useState(false);
  const [invertY, setInvertY] = useState(false);

  const [cm360, setCm360] = useState(30);
  const [dpi, setDpi] = useState(800);
  const [fovDeg, setFovDeg] = useState(90);

  const refreshPlanState = useCallback(async () => {
    const plans = await listSweepPlans(5);
    const plan = plans.find((p) => p.status !== "abandoned") ?? null;
    if (!plan) {
      setLoad({ kind: "create" });
      return;
    }

    const sessions = await listSweepSessionsForPlan(plan.id);
    const completed = sessions.filter((s) => s.status === "complete");
    const inProgress = sessions.find((s) => s.status === "in_progress") ?? null;

    if (completed.length >= plan.minSessions) {
      let finalPlan = plan;
      if (!plan.result) {
        const result = analyzeSweep(sessions, plan.candidates);
        finalPlan = { ...plan, status: "complete", result };
        await saveSweepPlan(finalPlan);
      }
      setLoad({ kind: "results", plan: finalPlan, sessions });
      return;
    }

    if (inProgress) {
      setLoad({ kind: "ready-for-session", plan, sessionIndex: inProgress.sessionIndex, resuming: inProgress });
      return;
    }

    const lastCompleted = completed[completed.length - 1];
    if (lastCompleted && lastCompleted.dayKey === localDayKey()) {
      setLoad({ kind: "wait-for-tomorrow", plan, nextSessionIndex: completed.length });
      return;
    }

    setLoad({ kind: "ready-for-session", plan, sessionIndex: completed.length, resuming: null });
  }, []);

  useEffect(() => {
    refreshPlanState();
  }, [refreshPlanState]);

  useEffect(() => {
    if (!fromRunId) return;
    getRun(fromRunId).then((run) => {
      if (!run) return;
      setCm360(run.metrics?.recommendedCm360 ?? run.sens.cm360);
      setDpi(run.sens.dpi);
      setFovDeg(run.sens.fovDeg);
    });
  }, [fromRunId]);

  useEffect(() => {
    return () => {
      sessionRef.current?.dispose();
    };
  }, []);

  useEffect(() => {
    if (sessionState?.phase !== "complete") return;
    sessionRef.current?.dispose();
    sessionRef.current = null;
    setSessionState(null);
    refreshPlanState();
  }, [sessionState?.phase, refreshPlanState]);

  const getDebugSnapshot = useCallback(() => sessionRef.current?.getDebugSnapshot(), []);

  const handleCreatePlan = async () => {
    const candidates = buildCandidates(cm360);
    const plan: SweepPlan = {
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      schemaVersion: SCHEMA_VERSION,
      baseCm360: cm360,
      dpi,
      fovDeg,
      fovType: "vertical",
      candidates,
      planSeed: crypto.randomUUID(),
      sourceRunId: fromRunId,
      minSessions: MIN_SWEEP_SESSIONS,
      status: "in_progress",
      result: null,
    };
    await saveSweepPlan(plan);
    await refreshPlanState();
  };

  const handleStartSession = async (plan: SweepPlan, sessionIndex: number, resuming: SweepSessionRecord | null) => {
    if (!canvasRef.current) return;
    const session = new SweepSession(canvasRef.current, plan, sessionIndex, resuming, setSessionState, {
      invertX,
      invertY,
    });
    sessionRef.current = session;
    await session.start();
  };

  const handleRetrySession = () => {
    sessionRef.current?.dispose();
    sessionRef.current = null;
    setSessionState(null);
  };

  const phase = sessionState?.phase ?? null;
  const inSessionUi = load.kind === "ready-for-session" && phase !== null;

  return (
    <div style={{ position: "relative", width: "100vw", height: "100vh", overflow: "hidden" }}>
      <canvas
        ref={canvasRef}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          display: "block",
          zIndex: 0,
          pointerEvents: inSessionUi && phase !== "complete" ? "auto" : "none",
        }}
      />

      {load.kind === "loading" && <Overlay>Loading…</Overlay>}

      {load.kind === "create" && (
        <div className="container" style={{ position: "relative", zIndex: 1 }}>
          <h1>Sens sweep</h1>
          <p style={{ color: "var(--sub)" }}>
            A blinded test across 5 candidate sensitivities to find which one actually performs best — not just
            which one you&apos;re used to. Needs at least {MIN_SWEEP_SESSIONS} sessions on separate days. The active
            sens is never shown during play.
          </p>
          <div style={{ display: "grid", gap: 12, maxWidth: 280, margin: "24px 0" }}>
            <label>
              Base cm/360 (candidates are 0.8×–1.25× this)
              <br />
              <input type="number" value={cm360} onChange={(e) => setCm360(Number(e.target.value))} />
            </label>
            <label>
              DPI
              <br />
              <input type="number" value={dpi} onChange={(e) => setDpi(Number(e.target.value))} />
            </label>
            <label>
              FOV (vertical, degrees)
              <br />
              <input type="number" value={fovDeg} onChange={(e) => setFovDeg(Number(e.target.value))} />
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input type="checkbox" checked={invertX} onChange={(e) => setInvertX(e.target.checked)} />
              Invert X (horizontal look)
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input type="checkbox" checked={invertY} onChange={(e) => setInvertY(e.target.checked)} />
              Invert Y (vertical look)
            </label>
          </div>
          <button onClick={handleCreatePlan}>Start the sweep</button>
        </div>
      )}

      {load.kind === "wait-for-tomorrow" && (
        <Overlay>
          <p>
            Session {load.nextSessionIndex} of {MIN_SWEEP_SESSIONS} done for today.
          </p>
          <p style={{ color: "var(--sub)", maxWidth: 320 }}>
            Sessions need to be on separate days — day-to-day variance in aim performance swamps the effect of a 10%
            sens change within one sitting. Come back tomorrow.
          </p>
        </Overlay>
      )}

      {load.kind === "ready-for-session" && !sessionState && (
        <div className="container" style={{ position: "relative", zIndex: 1 }}>
          <h1>
            Session {load.sessionIndex + 1} of {MIN_SWEEP_SESSIONS}
          </h1>
          <p style={{ color: "var(--sub)" }}>
            {load.resuming
              ? "Resuming where you left off."
              : "A few minutes. Recenter on the dot, flick to each target. Which sens is active is never shown."}
          </p>
          <div style={{ display: "grid", gap: 12, maxWidth: 280, margin: "24px 0" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input type="checkbox" checked={invertX} onChange={(e) => setInvertX(e.target.checked)} />
              Invert X (horizontal look)
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input type="checkbox" checked={invertY} onChange={(e) => setInvertY(e.target.checked)} />
              Invert Y (vertical look)
            </label>
          </div>
          <button onClick={() => handleStartSession(load.plan, load.sessionIndex, load.resuming)}>
            {load.resuming ? "Resume session" : "Click canvas & start"}
          </button>
        </div>
      )}

      {load.kind === "results" && (
        <div style={{ position: "absolute", inset: 0, overflowY: "auto", zIndex: 1 }}>
          <SweepResultsScreen plan={load.plan} sessions={load.sessions} />
        </div>
      )}

      {phase === "requesting-lock" && <Overlay>Requesting mouse lock — click allow if prompted.</Overlay>}
      {phase === "gate" && <Overlay>Measuring input and frame timing — move your mouse around now.</Overlay>}

      {phase === "ready" && sessionState?.fidelity && (
        <Overlay>
          <FidelityBadge fidelity={sessionState.fidelity} />
          <p style={{ fontWeight: 700 }}>Click anywhere to begin.</p>
        </Overlay>
      )}

      {phase === "active" && sessionState && (
        <div style={{ position: "absolute", top: 16, left: 16, fontSize: 13, color: "var(--sub)", zIndex: 1 }}>
          <div>
            block {sessionState.progress.blockIndex + 1}/{sessionState.progress.blockCount} · trial{" "}
            {sessionState.progress.trialInBlock}/{sessionState.progress.trialsPerBlock}
          </div>
        </div>
      )}

      {phase === "block-transition" && (
        <Overlay>
          <p style={{ fontWeight: 700 }}>Block complete. Click anywhere to continue.</p>
        </Overlay>
      )}

      {phase === "error" && (
        <Overlay>
          <p style={{ color: "var(--error)" }}>{sessionState?.errorMessage}</p>
          <button onClick={handleRetrySession}>Try again</button>
        </Overlay>
      )}

      {(phase === "gate" || phase === "ready" || phase === "active") && <Crosshair />}
      {phase && phase !== "complete" && <DebugHud getSnapshot={getDebugSnapshot} />}
    </div>
  );
}

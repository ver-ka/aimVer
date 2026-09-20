"use client";

import { useEffect, useRef, useState } from "react";
import type { SensConfig } from "@sens/sim";
import { SensSession, type SessionState } from "./lib/SensSession";
import { FidelityBadge } from "./components/FidelityBadge";
import { ResultsScreen } from "./components/ResultsScreen";

const DEFAULT_SENS: SensConfig = { cm360: 30, dpi: 800, fovDeg: 90, fovType: "vertical" };

export default function SensPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sessionRef = useRef<SensSession | null>(null);
  const debugRef = useRef<HTMLDivElement>(null);
  const [sens, setSens] = useState<SensConfig>(DEFAULT_SENS);
  const [invertX, setInvertX] = useState(false);
  const [invertY, setInvertY] = useState(false);
  const [state, setState] = useState<SessionState | null>(null);

  useEffect(() => {
    return () => {
      sessionRef.current?.dispose();
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      const snap = sessionRef.current?.getDebugSnapshot();
      if (snap && debugRef.current) {
        debugRef.current.textContent = `phase=${snap.phase} locked=${snap.locked} yaw=${snap.yawDeg.toFixed(2)}° pitch=${snap.pitchDeg.toFixed(2)}° lastDx=${snap.lastDx} lastDy=${snap.lastDy}`;
      }
    }, 100);
    return () => clearInterval(id);
  }, []);

  const handleStart = async () => {
    if (!canvasRef.current) return;
    const seed = crypto.randomUUID();
    const session = new SensSession(canvasRef.current, sens, seed, setState, { invertX, invertY });
    sessionRef.current = session;
    await session.start();
  };

  const handleRestart = () => {
    sessionRef.current?.dispose();
    sessionRef.current = null;
    setState(null);
  };

  const phase = state?.phase ?? "intro";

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
          // The canvas clears to the same color as the page background, so it's
          // visually invisible during "intro"/"results" — belt-and-suspenders
          // with the explicit zIndex below, since a stacking-order surprise
          // here silently swallows every click on the UI above it.
          pointerEvents: phase === "intro" || phase === "results" ? "none" : "auto",
        }}
      />

      {phase === "intro" && (
        <div className="container" style={{ position: "relative", zIndex: 1 }}>
          <h1>Sens finder</h1>
          <p style={{ color: "var(--sub)" }}>
            About 90 seconds. 5 warmup flicks, then ~40 measured flicks at random distances and directions. Recenter
            on the blue dot before each one.
          </p>
          <div style={{ display: "grid", gap: 12, maxWidth: 280, margin: "24px 0" }}>
            <label>
              Current cm/360
              <br />
              <input
                type="number"
                value={sens.cm360}
                onChange={(e) => setSens((s) => ({ ...s, cm360: Number(e.target.value) }))}
              />
            </label>
            <label>
              DPI
              <br />
              <input
                type="number"
                value={sens.dpi}
                onChange={(e) => setSens((s) => ({ ...s, dpi: Number(e.target.value) }))}
              />
            </label>
            <label>
              FOV (vertical, degrees)
              <br />
              <input
                type="number"
                value={sens.fovDeg}
                onChange={(e) => setSens((s) => ({ ...s, fovDeg: Number(e.target.value) }))}
              />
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
          <p style={{ color: "var(--sub)", fontSize: 12, maxWidth: 320 }}>
            If the reference dot moves the wrong way when you nudge the mouse, toggle the matching axis above and
            restart.
          </p>
          <button onClick={handleStart}>Click canvas &amp; start</button>
        </div>
      )}

      {phase === "requesting-lock" && <Overlay>Requesting mouse lock — click allow if prompted.</Overlay>}

      {phase === "gate" && <Overlay>Measuring input and frame timing — move your mouse around now.</Overlay>}

      {phase === "ready" && state?.fidelity && (
        <Overlay>
          <FidelityBadge fidelity={state.fidelity} />
          {state.fidelity.tier === "C" && (
            <p style={{ color: "var(--error)", maxWidth: 320 }}>
              Raw input was not granted (likely a non-Chromium browser or blocked pointer lock). This result will be
              labeled estimated.
            </p>
          )}
          <p style={{ fontWeight: 700 }}>Click anywhere to begin trials.</p>
        </Overlay>
      )}

      {phase === "active" && state && (
        <div style={{ position: "absolute", top: 16, left: 16, fontSize: 13, color: "var(--sub)", zIndex: 1 }}>
          <div>
            warmup {state.progress.warmupsDone}/{state.progress.warmupsTotal} · trial {state.progress.measuredValid}/
            {state.progress.measuredTarget}
          </div>
          {state.lastTrialFeedback && state.lastTrialFeedback !== "counted" && (
            <div style={{ color: "var(--error)", marginTop: 4 }}>
              didn&apos;t count — {feedbackLabel(state.lastTrialFeedback)}, retrying
            </div>
          )}
        </div>
      )}

      {phase === "error" && (
        <Overlay>
          <p style={{ color: "var(--error)" }}>{state?.errorMessage}</p>
          <button onClick={handleRestart}>Try again</button>
        </Overlay>
      )}

      {phase === "results" && state?.results && (
        <div style={{ position: "absolute", inset: 0, overflowY: "auto", zIndex: 1 }}>
          <ResultsScreen results={state.results} onRestart={handleRestart} />
        </div>
      )}

      {(phase === "gate" || phase === "ready" || phase === "active") && <Crosshair />}

      {phase !== "intro" && phase !== "results" && (
        <div
          ref={debugRef}
          style={{
            position: "absolute",
            bottom: 8,
            left: 8,
            zIndex: 2,
            fontSize: 11,
            color: "#4ade80",
            background: "rgba(0,0,0,0.6)",
            padding: "2px 6px",
            borderRadius: 3,
          }}
        />
      )}
    </div>
  );
}

/**
 * Fixed at screen center — this is where you're actually aiming, always.
 * Distinct from the in-scene reference marker (which shows where to
 * recenter to before each trial, and hides once a target spawns).
 */
function Crosshair() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      style={{
        position: "absolute",
        top: "50%",
        left: "50%",
        transform: "translate(-50%, -50%)",
        zIndex: 1,
        pointerEvents: "none",
      }}
    >
      <line x1="10" y1="1" x2="10" y2="7" stroke="white" strokeWidth="1.5" />
      <line x1="10" y1="13" x2="10" y2="19" stroke="white" strokeWidth="1.5" />
      <line x1="1" y1="10" x2="7" y2="10" stroke="white" strokeWidth="1.5" />
      <line x1="13" y1="10" x2="19" y2="10" stroke="white" strokeWidth="1.5" />
    </svg>
  );
}

function feedbackLabel(feedback: NonNullable<SessionState["lastTrialFeedback"]>): string {
  switch (feedback) {
    case "reaction_too_fast":
      return "reacted before the target could really register (<120ms)";
    case "reaction_too_slow":
      return "took too long to react (>600ms)";
    case "early_movement":
      return "mouse was already moving when the target spawned";
    case "no_response":
      return "no click detected in time";
    case "segmentation_failed":
      return "couldn't isolate a clean flick from that movement";
    default:
      return feedback;
  }
}

function Overlay({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 1,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 16,
        textAlign: "center",
        padding: 24,
      }}
    >
      {children}
    </div>
  );
}

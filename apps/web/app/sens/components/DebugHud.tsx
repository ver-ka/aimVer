"use client";

import { useEffect, useRef } from "react";

export interface DebugSnapshot {
  phase: string;
  locked: boolean;
  yawDeg: number;
  pitchDeg: number;
  lastDx: number;
  lastDy: number;
}

/**
 * Polls a snapshot getter and writes directly to the DOM rather than
 * through React state, since mouse-driven state changes far faster than a
 * component should re-render for. Deliberately generic (phase/orientation
 * only) — a sweep session must never let candidate identity leak in here,
 * since this is visible to the same person the sweep is blinding.
 */
export function DebugHud({ getSnapshot }: { getSnapshot: () => DebugSnapshot | undefined }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = setInterval(() => {
      const snap = getSnapshot();
      if (snap && ref.current) {
        ref.current.textContent = `phase=${snap.phase} locked=${snap.locked} yaw=${snap.yawDeg.toFixed(2)}° pitch=${snap.pitchDeg.toFixed(2)}° lastDx=${snap.lastDx} lastDy=${snap.lastDy}`;
      }
    }, 100);
    return () => clearInterval(id);
  }, [getSnapshot]);

  return (
    <div
      ref={ref}
      data-testid="debug-hud"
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
  );
}

/**
 * Fixed at screen center — this is where you're actually aiming, always.
 * Distinct from any in-scene reference marker (which shows where to
 * recenter to before each trial, and hides once a target spawns).
 */
export function Crosshair() {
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

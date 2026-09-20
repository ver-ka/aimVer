import Link from "next/link";

export default function Home() {
  return (
    <main className="container">
      <h1>Sens Finder</h1>
      <p>
        Measures the cm/360 your muscle memory is already calibrated to, from a 90-second flick
        test. Not the sens that maximizes your ceiling — the sens you&apos;re habituated to.
      </p>
      <p>
        <Link href="/sens">
          <button>Start the sens finder</button>
        </Link>
      </p>
      <p style={{ color: "var(--sub)", fontSize: 13 }}>
        Chromium-based browser required for raw mouse input (unadjustedMovement). Other browsers
        will run but every result is labeled estimated and excluded from leaderboards.
      </p>
      <p style={{ fontSize: 13 }}>
        <Link href="/methodology">How this is measured</Link>
      </p>
    </main>
  );
}

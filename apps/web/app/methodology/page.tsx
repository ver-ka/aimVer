import Link from "next/link";

export default function MethodologyPage() {
  return (
    <main className="container">
      <p style={{ fontSize: 13 }}>
        <Link href="/sens">← Sens Finder</Link>
      </p>
      <h1>Methodology</h1>

      <h3>What's measured</h3>
      <p>
        A target spawns at a known angular offset (θ) from a reference point you're required to be centered on first.
        You flick to it. Only the <em>open-loop</em> portion of that movement — from movement onset to the first
        deceleration minimum, roughly the first 100–150ms before visual feedback can close the loop — is treated as
        signal. Everything after that is you correcting your own error, not your calibration.
      </p>

      <h3>Segmentation</h3>
      <p>
        Onset is the first point where angular velocity sustains above 30°/s for two consecutive samples. From there,
        we track the peak velocity within a 250ms window, then look for the first point after the peak where velocity
        falls to 15% of that peak — that's the end of the ballistic phase. The displacement between onset and that
        point, projected onto the target's required direction, is θ<sub>ballistic</sub>.
      </p>

      <h3>Gain ratio</h3>
      <p>
        k = θ<sub>ballistic</sub> / θ<sub>required</sub>. k &gt; 1 means you overflicked past the target; k &lt; 1
        means you underflicked. The recommended cm/360 is your current cm/360 multiplied by the median k across all
        valid trials, with a 90% confidence interval from a 2000-iteration bootstrap of the median. If that interval
        straddles 1.0, the result says so instead of reporting a false-precision number.
      </p>

      <h3>Sampling the space</h3>
      <p>
        Trials run at θ ≈ 5°, 10°, 20°, 45°, 90°, 180°, across horizontal, vertical, and diagonal directions,
        randomized and interleaved — never blocked by distance or direction, so you can't anticipate the next trial's
        shape. If k rises with distance, that's flagged as a likely arm/wrist transition or residual mouse
        acceleration rather than averaged away. If horizontal and vertical k differ meaningfully, that's flagged
        separately — it usually points to a grip or monitor-distance issue that changing sens won't fix.
      </p>

      <h3>Acceleration detection</h3>
      <p>
        OS mouse acceleration distorts gain as a function of velocity — and large flicks are fast flicks, so
        acceleration inflates the measured gain ratio at exactly the distances that matter most. We regress each
        trial's k against its peak flick velocity; a meaningful positive slope (with a reasonably strong correlation)
        is the signature of acceleration, and the result flags it rather than quietly reporting a contaminated
        number.
      </p>

      <h3>Fidelity tiers</h3>
      <p>
        Every session runs a calibration gate before any trial: raw input grant (Pointer Lock's{" "}
        <code>unadjustedMovement</code>, Chromium-only — Firefox/Safari fall back to OS-accelerated deltas), measured
        input sample rate, frame pacing/drop rate, and refresh rate.
      </p>
      <table>
        <thead>
          <tr>
            <th>Tier</th>
            <th>Conditions</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>A</td>
            <td>Chromium, raw input granted, ≥500Hz measured input, &lt;1% frame drops, ≥120Hz refresh</td>
          </tr>
          <tr>
            <td>B</td>
            <td>Raw input granted, weaker timing than tier A</td>
          </tr>
          <tr>
            <td>C</td>
            <td>No raw input granted — result is labeled estimated</td>
          </tr>
        </tbody>
      </table>

      <h3>Known confounds</h3>
      <p>
        This finds the sens your muscle memory is already calibrated to — not the sens that maximizes your ceiling.
        Those can differ; the sweep (below) is what actually answers which sens performs best. Render latency adds a
        roughly constant offset to reaction time, which largely cancels out in the gain ratio since it's a relative
        measurement, not an absolute one.
      </p>

      <h3>The sweep</h3>
      <p>
        The sweep answers a different question than the finder: not what you're calibrated to, but which of 5
        candidate sensitivities (0.8×–1.25× a base value) actually performs best. It reuses the finder's exact
        recenter-flick-click mechanic, but scores it for performance instead of calibration.
      </p>
      <p>
        Each trial's score combines Fitts's-law throughput (bits/sec — the standard way pointing-device studies
        compare speed against target difficulty) with path efficiency (how directly you moved, penalizing
        overshoot/correction wiggle). A miss scores zero regardless of speed, which is what stops "click fast and
        hope" from gaming the number and folds hit rate into the same composite without a separate hand-picked
        weight.
      </p>
      <p>
        Every candidate in a session sees the identical sequence of targets at each repetition position — so score
        differences come from sensitivity, not from one candidate happening to draw an easier set of flicks. Blocks
        are shuffled so no two consecutive blocks share a candidate, and the active cm/360 is never shown during
        play or between blocks. The fitted result itself isn't computed — doesn't exist anywhere, even in
        storage — until at least 3 sessions on separate calendar days are complete, since day-to-day variance in
        aim performance swamps the effect of a 10% sens change within one sitting.
      </p>
      <p>
        Scores are fit against log(cm/360) as a quadratic (least squares, bootstrapped for a confidence interval on
        the vertex). If the fit isn't clearly concave, or the interval is wider than the candidate spread itself,
        the result says performance is insensitive to sens in this range and to pick by feel — the same
        refuse-to-invent-precision principle as the finder's inconclusive case.
      </p>

      <p style={{ fontSize: 13, color: "var(--sub)", marginTop: 24 }}>
        The code implementing all of this — segmentation, fitting, conversions — is plain, unobfuscated TypeScript.
        Nothing above is a black box.
      </p>
    </main>
  );
}

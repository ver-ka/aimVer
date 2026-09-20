// Frame pacing / refresh-rate measurement for the fidelity gate. Runs a
// short rAF sampling window and reports refresh rate and drop rate so the
// gate can classify a session before any trial runs.

export interface FrameStats {
  refreshHz: number;
  frameDropPct: number;
}

export function measureFramePacing(durationMs = 1000): Promise<FrameStats> {
  return new Promise((resolve) => {
    const deltas: number[] = [];
    let last = performance.now();
    let rafId = 0;

    function tick(now: number) {
      const delta = now - last;
      last = now;
      deltas.push(delta);
      if (now < startTime + durationMs) {
        rafId = requestAnimationFrame(tick);
      } else {
        resolve(summarize(deltas));
      }
    }

    const startTime = performance.now();
    rafId = requestAnimationFrame(tick);

    // Safety timeout in case rAF stalls entirely (backgrounded tab, etc.)
    setTimeout(() => {
      cancelAnimationFrame(rafId);
      resolve(summarize(deltas));
    }, durationMs + 500);
  });
}

function summarize(deltas: number[]): FrameStats {
  if (deltas.length < 3) return { refreshHz: 0, frameDropPct: 100 };
  const usable = deltas.slice(1); // drop first sample (includes scheduling jitter)
  const sorted = usable.slice().sort((a, b) => a - b);
  const medianDelta = sorted[Math.floor(sorted.length / 2)];
  const refreshHz = medianDelta > 0 ? Math.round(1000 / medianDelta) : 0;
  const dropThreshold = medianDelta * 1.5;
  const drops = usable.filter((d) => d > dropThreshold).length;
  const frameDropPct = (drops / usable.length) * 100;
  return { refreshHz, frameDropPct };
}

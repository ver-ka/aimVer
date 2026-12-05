'use client';

import { notFound } from 'next/navigation';
import { useEffect } from 'react';
import { analysisOf, mathBits, replayAim, timeBits, type ProbeWindow } from './probe';

// For the determinism e2e: the replay and the Math functions of this browser's engine, on window.
// Not in production: there it is the app's not-found page.

const DEV = process.env.NODE_ENV !== 'production';

export default function ReplayProbePage() {
  if (!DEV) notFound();
  return <Probe />;
}

function Probe() {
  useEffect(() => {
    if (!DEV) return;
    const probe: ProbeWindow = { __aimverReplay: replayAim, __aimverAnalysis: analysisOf, __aimverMath: mathBits, __aimverTime: timeBits };
    Object.assign(window, probe);
  }, []);
  return <main style={{ padding: 20, color: 'var(--dim)' }}>replay</main>;
}

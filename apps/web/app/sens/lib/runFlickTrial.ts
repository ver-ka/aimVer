import type { InputProvider } from "@sens/input";
import type { InputSample, TrialSpec } from "@sens/sim";
import { directionUnitVector } from "@sens/sensmath";
import type { LiteScene } from "@sens/render";

// The mechanics of one flick trial — recenter on the reference dot, wait a
// randomized delay, spawn the target, capture raw samples until a click or
// timeout — shared verbatim by the finder (SensSession) and the sweep
// (SweepSession), which score the exact same motion very differently.

export interface FlickTrialResult {
  /** performance.now() at the instant the target actually spawned. */
  spawnPerfT: number;
  samples: InputSample[];
  clickT: number | null;
  /** Whether the crosshair was actually on the target at the moment of the click. */
  hitAtClick: boolean;
}

export interface FlickTrialOptions {
  recenterToleranceDeg?: number;
  recenterStableMs?: number;
  recenterMaxWaitMs?: number;
  prespawnDelayMinMs?: number;
  prespawnDelayMaxMs?: number;
  clickTimeoutMs?: number;
  postClickBufferMs?: number;
}

const DEFAULTS: Required<FlickTrialOptions> = {
  recenterToleranceDeg: 2,
  recenterStableMs: 150,
  recenterMaxWaitMs: 8000,
  prespawnDelayMinMs: 300,
  prespawnDelayMaxMs: 700,
  clickTimeoutMs: 2500,
  postClickBufferMs: 30,
};

export async function runFlickTrial(
  scene: LiteScene,
  provider: InputProvider,
  spec: TrialSpec,
  getOrientation: () => { yawDeg: number; pitchDeg: number },
  isDisposed: () => boolean,
  opts: FlickTrialOptions = {},
): Promise<FlickTrialResult> {
  const cfg = { ...DEFAULTS, ...opts };

  scene.showReferenceDot(true);
  scene.hideTarget();

  await waitForRecenter(getOrientation, isDisposed, cfg.recenterToleranceDeg, cfg.recenterStableMs, cfg.recenterMaxWaitMs);

  const delayMs = cfg.prespawnDelayMinMs + Math.random() * (cfg.prespawnDelayMaxMs - cfg.prespawnDelayMinMs);
  await new Promise((r) => setTimeout(r, delayMs));

  scene.showReferenceDot(false);
  const { ux, uy } = directionUnitVector(spec.direction, spec.signX, spec.signY);
  scene.spawnTarget(spec.thetaDeg, ux, uy);
  const spawnPerfT = performance.now();

  const samples: InputSample[] = [];
  const unsubMove = provider.onMove((e) => {
    samples.push({ t: e.t - spawnPerfT, dx: e.dx, dy: e.dy });
  });

  const clickT = await waitForClickOrTimeout(provider, spawnPerfT, cfg.clickTimeoutMs);

  let hitAtClick = false;
  if (clickT !== null) {
    // Recompute orientation from the freshest known yaw/pitch rather than
    // trusting the camera's quaternion, which is only refreshed once per
    // animation frame and can lag the exact click instant by a few ms.
    const { yawDeg, pitchDeg } = getOrientation();
    scene.setOrientationDeg(yawDeg, pitchDeg);
    hitAtClick = scene.isTargetHit();
    await new Promise((r) => setTimeout(r, cfg.postClickBufferMs));
  }

  unsubMove();
  scene.hideTarget();

  return { spawnPerfT, samples, clickT, hitAtClick };
}

function waitForRecenter(
  getOrientation: () => { yawDeg: number; pitchDeg: number },
  isDisposed: () => boolean,
  toleranceDeg: number,
  stableMs: number,
  maxWaitMs: number,
): Promise<void> {
  return new Promise((resolve) => {
    let stableStart: number | null = null;
    const giveUpAt = performance.now() + maxWaitMs;
    const check = () => {
      if (isDisposed()) return resolve();
      const { yawDeg, pitchDeg } = getOrientation();
      const err = Math.hypot(yawDeg, pitchDeg);
      const now = performance.now();
      if (err <= toleranceDeg) {
        if (stableStart === null) stableStart = now;
        if (now - stableStart >= stableMs) {
          resolve();
          return;
        }
      } else {
        stableStart = null;
      }
      // Don't hang forever — a mis-set invert axis (or anything else)
      // should never leave the whole session looking permanently stuck.
      if (now >= giveUpAt) {
        resolve();
        return;
      }
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
}

function waitForClickOrTimeout(provider: InputProvider, spawnPerfT: number, timeoutMs: number): Promise<number | null> {
  return new Promise((resolve) => {
    let settled = false;
    const unsub = provider.onClick((t) => {
      if (settled) return;
      settled = true;
      unsub();
      resolve(t - spawnPerfT);
    });
    setTimeout(() => {
      if (settled) return;
      settled = true;
      unsub();
      resolve(null);
    }, timeoutMs);
  });
}

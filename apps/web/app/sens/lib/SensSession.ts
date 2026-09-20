import {
  SCHEMA_VERSION,
  SIM_VERSION,
  buildFidelityInfo,
  generateTrialSequence,
  WARMUP_COUNT,
  MEASURED_TARGET_COUNT,
  type DiscardReason,
  type FidelityInfo,
  type InputSample,
  type Run,
  type SensConfig,
  type TrialResult,
  type TrialSpec,
} from "@sens/sim";
import {
  analyzeGains,
  buildConversionTable,
  computeTrialGain,
  degPerCount,
  samplesToAngularTrace,
  segmentBallisticPhase,
  type ConversionRow,
  type TrialGain,
} from "@sens/sensmath";
import { BrowserPointerLockProvider, measureFramePacing } from "@sens/input";
import { LiteScene } from "@sens/render";
import { saveRun } from "@sens/store";

export type SessionPhase =
  | "intro"
  | "requesting-lock"
  | "gate"
  | "ready"
  | "recenter"
  | "delay"
  | "active"
  | "results"
  | "aborted"
  | "error";

export interface SessionProgress {
  warmupsDone: number;
  warmupsTotal: number;
  measuredValid: number;
  measuredTarget: number;
}

export interface SessionResults {
  run: Run;
  conversionTable: ConversionRow[];
}

export type TrialFeedback = DiscardReason | "segmentation_failed" | "counted" | null;

export interface SessionState {
  phase: SessionPhase;
  progress: SessionProgress;
  fidelity: FidelityInfo | null;
  errorMessage: string | null;
  results: SessionResults | null;
  /** Why the most recent trial did or didn't count — surfaced so a retry never looks like nothing happened. */
  lastTrialFeedback: TrialFeedback;
}

const RECENTER_TOLERANCE_DEG = 2;
const RECENTER_STABLE_MS = 150;
const RECENTER_MAX_WAIT_MS = 8000;
const PRESPAWN_DELAY_MIN_MS = 300;
const PRESPAWN_DELAY_MAX_MS = 700;
// How long we wait for a click before giving up on the trial entirely.
// This is a generous outer bound, not the actual validity check — reaction
// time (120-600ms) is measured from movement onset, separately, and isn't
// affected by this. Too tight here just discards deliberate/careful aiming
// as "no click detected" even when the click does eventually arrive.
const CLICK_TIMEOUT_MS = 2500;
const POST_CLICK_BUFFER_MS = 30;
const GATE_MEASURE_MS = 1200;

function pitchClamp(v: number): number {
  return Math.max(-89, Math.min(89, v));
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export class SensSession {
  private canvas: HTMLCanvasElement;
  private sens: SensConfig;
  private seed: string;
  private onStateChange: (state: SessionState) => void;

  private provider = new BrowserPointerLockProvider();
  private scene: LiteScene | null = null;
  private degX: number;
  private degY: number;

  private yawDeg = 0;
  private pitchDeg = 0;
  private lastDx = 0;
  private lastDy = 0;
  private rafId = 0;
  private disposed = false;

  private state: SessionState = {
    phase: "intro",
    progress: { warmupsDone: 0, warmupsTotal: WARMUP_COUNT, measuredValid: 0, measuredTarget: MEASURED_TARGET_COUNT },
    fidelity: null,
    errorMessage: null,
    results: null,
    lastTrialFeedback: null,
  };

  private invertX: boolean;
  private invertY: boolean;

  constructor(
    canvas: HTMLCanvasElement,
    sens: SensConfig,
    seed: string,
    onStateChange: (state: SessionState) => void,
    opts: { invertX?: boolean; invertY?: boolean } = {},
  ) {
    this.canvas = canvas;
    this.sens = sens;
    this.seed = seed;
    this.onStateChange = onStateChange;
    this.degX = degPerCount(sens.cm360, sens.dpi);
    this.degY = degPerCount(sens.cm360, sens.dpi);
    this.invertX = opts.invertX ?? false;
    this.invertY = opts.invertY ?? false;
  }

  private setState(patch: Partial<SessionState>): void {
    this.state = { ...this.state, ...patch };
    // Release the lock whenever we land somewhere the user needs a real
    // cursor again — under lock, clicks route to the canvas regardless of
    // where a button visually sits, so "Try again" would otherwise be
    // unclickable exactly like "Begin trials" was.
    if (patch.phase === "error" || patch.phase === "results") {
      this.provider.exitLock();
    }
    this.onStateChange(this.state);
  }

  private loop = (): void => {
    if (this.disposed || !this.scene) return;
    this.scene.setOrientationDeg(this.yawDeg, this.pitchDeg);
    this.scene.render();
    this.rafId = requestAnimationFrame(this.loop);
  };

  async start(): Promise<void> {
    try {
      this.setState({ phase: "requesting-lock" });

      this.scene = new LiteScene(this.canvas, this.sens.fovDeg);
      this.scene.resize(this.canvas.clientWidth, this.canvas.clientHeight);

      const locked = await this.provider.requestLock(this.canvas);
      if (!locked) {
        this.setState({
          phase: "error",
          errorMessage: "Pointer lock was denied. Click the canvas and allow mouse lock to continue.",
        });
        return;
      }

      this.provider.onMove((e) => {
        this.lastDx = e.dx;
        this.lastDy = e.dy;
        this.yawDeg += (this.invertX ? 1 : -1) * e.dx * this.degX;
        this.pitchDeg = pitchClamp(this.pitchDeg + (this.invertY ? 1 : -1) * e.dy * this.degY);
      });

      this.rafId = requestAnimationFrame(this.loop);
      await this.runGate();
    } catch (err) {
      this.setState({ phase: "error", errorMessage: errorMessage(err) });
    }
  }

  private async runGate(): Promise<void> {
    this.setState({ phase: "gate" });
    const frame = await measureFramePacing(GATE_MEASURE_MS);
    const inputStats = this.provider.getStats();

    const fidelity = buildFidelityInfo(
      {
        isChromium: this.provider.supportsRawInput(),
        rawInputGranted: inputStats.rawInputGranted,
        measuredInputHz: inputStats.measuredHz,
        frameDropPct: frame.frameDropPct,
        refreshHz: frame.refreshHz,
      },
      typeof navigator !== "undefined" ? navigator.userAgent : "unknown",
    );

    this.setState({ phase: "ready", fidelity });

    // Under Pointer Lock the OS cursor is hidden — there's no way to click
    // a specific on-screen button, since clicks route to the locked
    // element regardless of where anything visually sits. A click anywhere
    // is the only interaction that actually works here.
    const unsub = this.provider.onClick(() => {
      unsub();
      this.runTrials();
    });
  }

  async runTrials(): Promise<void> {
    try {
      await this.runTrialsInner();
    } catch (err) {
      this.setState({ phase: "error", errorMessage: errorMessage(err) });
    }
  }

  private async runTrialsInner(): Promise<void> {
    if (!this.provider.isLocked()) {
      this.setState({ phase: "error", errorMessage: "Mouse lock was lost. Reload and try again." });
      return;
    }

    this.setState({ phase: "active" });
    const queue = generateTrialSequence(this.seed);
    let warmupsDone = 0;
    const warmups = queue.filter((t) => t.isWarmup);
    let measured = queue.filter((t) => !t.isWarmup);
    const gains: TrialGain[] = [];
    const trialResults: TrialResult[] = [];
    let spareIndex = 1000;

    for (const spec of warmups) {
      if (this.disposed) return;
      await this.runOneTrial(spec);
      warmupsDone++;
      this.setState({ progress: { ...this.state.progress, warmupsDone } });
    }

    let cursor = 0;
    while (cursor < measured.length) {
      if (this.disposed) return;
      const spec = measured[cursor];
      const { result, discard } = await this.runOneTrial(spec);
      trialResults.push(result);

      if (discard) {
        measured = [...measured, { ...spec, index: spareIndex++ }];
        this.setState({ lastTrialFeedback: discard });
      } else {
        const gain = computeTrialGain(spec, result.samples, this.degX, this.degY);
        if (gain) {
          gains.push(gain);
          this.setState({
            progress: { ...this.state.progress, measuredValid: gains.length },
            lastTrialFeedback: "counted",
          });
        } else {
          measured = [...measured, { ...spec, index: spareIndex++ }];
          this.setState({ lastTrialFeedback: "segmentation_failed" });
        }
      }
      cursor++;
    }

    await this.finish(gains, trialResults);
  }

  private async runOneTrial(spec: TrialSpec): Promise<{ result: TrialResult; discard: DiscardReason | null }> {
    const scene = this.scene!;
    scene.showReferenceDot(true);
    scene.hideTarget();

    await this.waitForRecenter();

    const delayMs = PRESPAWN_DELAY_MIN_MS + Math.random() * (PRESPAWN_DELAY_MAX_MS - PRESPAWN_DELAY_MIN_MS);
    await new Promise((r) => setTimeout(r, delayMs));

    scene.showReferenceDot(false);
    scene.spawnTarget(spec.thetaDeg, spec.signX, spec.signY);
    const spawnPerfT = performance.now();

    const samples: InputSample[] = [];
    const unsubMove = this.provider.onMove((e) => {
      samples.push({ t: e.t - spawnPerfT, dx: e.dx, dy: e.dy });
    });

    const clickT = await this.waitForClickOrTimeout(spawnPerfT);

    if (clickT !== null) {
      await new Promise((r) => setTimeout(r, POST_CLICK_BUFFER_MS));
    }
    unsubMove();
    scene.hideTarget();

    let discard: DiscardReason | null = null;
    let reactionTimeMs: number | null = null;
    if (clickT === null) {
      discard = "no_response";
    } else {
      const trace = samplesToAngularTrace(samples, this.degX, this.degY);
      const seg = segmentBallisticPhase(trace);
      if (!seg) {
        discard = "no_response";
      } else {
        reactionTimeMs = seg.onsetT;
        if (seg.onsetIndex <= 1) {
          discard = "early_movement";
        } else if (reactionTimeMs < 120) {
          discard = "reaction_too_fast";
        } else if (reactionTimeMs > 600) {
          discard = "reaction_too_slow";
        }
      }
    }

    const result: TrialResult = {
      spec,
      spawnT: spawnPerfT,
      samples,
      clickT,
      discarded: discard,
      reactionTimeMs,
    };

    return { result, discard };
  }

  private waitForRecenter(): Promise<void> {
    return new Promise((resolve) => {
      let stableStart: number | null = null;
      const giveUpAt = performance.now() + RECENTER_MAX_WAIT_MS;
      const check = () => {
        if (this.disposed) return resolve();
        const err = Math.hypot(this.yawDeg, this.pitchDeg);
        const now = performance.now();
        if (err <= RECENTER_TOLERANCE_DEG) {
          if (stableStart === null) stableStart = now;
          if (now - stableStart >= RECENTER_STABLE_MS) {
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

  private waitForClickOrTimeout(spawnPerfT: number): Promise<number | null> {
    return new Promise((resolve) => {
      let settled = false;
      const unsub = this.provider.onClick((t) => {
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
      }, CLICK_TIMEOUT_MS);
    });
  }

  private async finish(gains: TrialGain[], trials: TrialResult[]): Promise<void> {
    const metrics = analyzeGains(gains, this.sens.cm360, this.seed);
    const conversionTable = buildConversionTable(metrics.recommendedCm360, this.sens.dpi);

    const run: Run = {
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      schemaVersion: SCHEMA_VERSION,
      clientVersion: "0.1.0",
      simVersion: SIM_VERSION,
      configHash: `${this.sens.cm360}:${this.sens.dpi}:${this.sens.fovDeg}:${this.seed}`,
      seed: this.seed,
      sens: this.sens,
      trials,
      metrics,
      fidelity: this.state.fidelity!,
    };

    await saveRun(run);
    this.setState({ phase: "results", results: { run, conversionTable } });
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.provider.dispose();
    this.scene?.dispose();
  }

  /** Live raw state for the on-screen debug readout — not part of SessionState to avoid a setState per mouse sample. */
  getDebugSnapshot() {
    return {
      phase: this.state.phase,
      yawDeg: this.yawDeg,
      pitchDeg: this.pitchDeg,
      lastDx: this.lastDx,
      lastDy: this.lastDy,
      locked: this.provider.isLocked(),
    };
  }
}

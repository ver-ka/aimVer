import {
  buildFidelityInfo,
  generateSweepSessionPlan,
  localDayKey,
  type FidelityInfo,
  type SweepBlockResult,
  type SweepPlan,
  type SweepSessionRecord,
} from "@sens/sim";
import { computeTrialPerformance, degPerCount, summarizeBlock } from "@sens/sensmath";
import { BrowserPointerLockProvider, measureFramePacing } from "@sens/input";
import { LiteScene } from "@sens/render";
import { saveSweepSession } from "@sens/store";
import { runFlickTrial } from "../../lib/runFlickTrial";

export type SweepSessionPhase =
  | "requesting-lock"
  | "gate"
  | "ready"
  | "active"
  | "block-transition"
  | "complete"
  | "error";

export interface SweepSessionProgress {
  blockIndex: number;
  blockCount: number;
  trialInBlock: number;
  trialsPerBlock: number;
}

export interface SweepSessionState {
  phase: SweepSessionPhase;
  progress: SweepSessionProgress;
  fidelity: FidelityInfo | null;
  errorMessage: string | null;
  /** Hit/miss only — never candidate identity, this HUD is visible to the same person the sweep is blinding. */
  lastTrialFeedback: "hit" | "miss" | null;
  sessionRecord: SweepSessionRecord | null;
}

const GATE_MEASURE_MS = 1200;

function pitchClamp(v: number): number {
  return Math.max(-89, Math.min(89, v));
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export class SweepSession {
  private canvas: HTMLCanvasElement;
  private plan: SweepPlan;
  private sessionIndex: number;
  private existingRecord: SweepSessionRecord | null;
  private onStateChange: (state: SweepSessionState) => void;

  private provider = new BrowserPointerLockProvider();
  private scene: LiteScene | null = null;
  private degX = 1;
  private degY = 1;

  private yawDeg = 0;
  private pitchDeg = 0;
  private lastDx = 0;
  private lastDy = 0;
  private rafId = 0;
  private disposed = false;
  private invertX: boolean;
  private invertY: boolean;

  private state: SweepSessionState = {
    phase: "requesting-lock",
    progress: { blockIndex: 0, blockCount: 0, trialInBlock: 0, trialsPerBlock: 0 },
    fidelity: null,
    errorMessage: null,
    lastTrialFeedback: null,
    sessionRecord: null,
  };

  constructor(
    canvas: HTMLCanvasElement,
    plan: SweepPlan,
    sessionIndex: number,
    existingRecord: SweepSessionRecord | null,
    onStateChange: (state: SweepSessionState) => void,
    opts: { invertX?: boolean; invertY?: boolean } = {},
  ) {
    this.canvas = canvas;
    this.plan = plan;
    this.sessionIndex = sessionIndex;
    this.existingRecord = existingRecord;
    this.onStateChange = onStateChange;
    this.invertX = opts.invertX ?? false;
    this.invertY = opts.invertY ?? false;
  }

  private setState(patch: Partial<SweepSessionState>): void {
    this.state = { ...this.state, ...patch };
    if (patch.phase === "error" || patch.phase === "complete") {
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

      this.scene = new LiteScene(this.canvas, this.plan.fovDeg);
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

    const unsub = this.provider.onClick(() => {
      unsub();
      this.runBlocks();
    });
  }

  async runBlocks(): Promise<void> {
    try {
      await this.runBlocksInner();
    } catch (err) {
      this.setState({ phase: "error", errorMessage: errorMessage(err) });
    }
  }

  private async runBlocksInner(): Promise<void> {
    if (!this.provider.isLocked()) {
      this.setState({ phase: "error", errorMessage: "Mouse lock was lost. Reload and try again." });
      return;
    }

    const sessionPlan = generateSweepSessionPlan(this.plan.planSeed, this.sessionIndex, this.plan.candidates);
    const blockCount = sessionPlan.blockOrder.length;
    const blocksCompleted: SweepBlockResult[] = [...(this.existingRecord?.blocksCompleted ?? [])];
    const startBlock = blocksCompleted.length;

    const recordId = this.existingRecord?.id ?? crypto.randomUUID();

    for (let blockIndex = startBlock; blockIndex < blockCount; blockIndex++) {
      if (this.disposed) return;
      const candidateId = sessionPlan.blockOrder[blockIndex];
      const candidate = this.plan.candidates.find((c) => c.id === candidateId);
      if (!candidate) throw new Error(`Unknown sweep candidate id: ${candidateId}`);

      this.degX = degPerCount(candidate.cm360, this.plan.dpi);
      this.degY = this.degX;

      const specs = sessionPlan.trialsByBlock[blockIndex];
      this.setState({
        phase: "active",
        progress: { blockIndex, blockCount, trialInBlock: 0, trialsPerBlock: specs.length },
      });

      const perfs = [];
      for (let trialInBlock = 0; trialInBlock < specs.length; trialInBlock++) {
        if (this.disposed) return;
        const spec = specs[trialInBlock];
        const { samples, clickT, hitAtClick } = await runFlickTrial(
          this.scene!,
          this.provider,
          spec,
          () => ({ yawDeg: this.yawDeg, pitchDeg: this.pitchDeg }),
          () => this.disposed,
        );
        const perf = computeTrialPerformance(spec, samples, this.degX, this.degY, clickT, hitAtClick);
        perfs.push(perf);
        this.setState({
          progress: { blockIndex, blockCount, trialInBlock: trialInBlock + 1, trialsPerBlock: specs.length },
          lastTrialFeedback: perf.hit ? "hit" : "miss",
        });
      }

      blocksCompleted.push(summarizeBlock(blockIndex, candidateId, specs, perfs));

      const isLastBlock = blockIndex === blockCount - 1;
      const record: SweepSessionRecord = {
        id: recordId,
        planId: this.plan.id,
        sessionIndex: this.sessionIndex,
        createdAt: this.existingRecord?.createdAt ?? Date.now(),
        completedAt: isLastBlock ? Date.now() : null,
        dayKey: this.existingRecord?.dayKey ?? localDayKey(),
        seed: sessionPlan.seed,
        blockOrder: sessionPlan.blockOrder,
        blocksCompleted,
        status: isLastBlock ? "complete" : "in_progress",
        fidelity: this.state.fidelity!,
      };
      await saveSweepSession(record);
      this.setState({ sessionRecord: record });

      if (!isLastBlock) {
        this.setState({ phase: "block-transition" });
        await this.waitForContinueClick();
      }
    }

    this.setState({ phase: "complete" });
  }

  private waitForContinueClick(): Promise<void> {
    return new Promise((resolve) => {
      const unsub = this.provider.onClick(() => {
        unsub();
        resolve();
      });
    });
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.provider.dispose();
    this.scene?.dispose();
  }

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

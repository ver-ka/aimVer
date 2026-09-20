import type { InputProvider, InputStats, RawMoveEvent } from "./InputProvider";

interface PointerLockOptions {
  unadjustedMovement?: boolean;
}

const HZ_WINDOW_SIZE = 120;

/**
 * Chromium-only raw-input capture via Pointer Lock's unadjustedMovement.
 * Firefox/Safari fall back to accelerated deltas — supportsRawInput()
 * reports that up front so the fidelity gate can label the session
 * accordingly rather than silently trusting an accelerated trace.
 */
export class BrowserPointerLockProvider implements InputProvider {
  private target: HTMLElement | null = null;
  private rawInputGranted = false;
  private moveHandlers = new Set<(e: RawMoveEvent) => void>();
  private clickHandlers = new Set<(t: number) => void>();
  private recentSampleTimestamps: number[] = [];
  private boundPointerMove = this.handlePointerMove.bind(this);
  private boundPointerDown = this.handlePointerDown.bind(this);
  private boundLockChange = this.handleLockChange.bind(this);

  supportsRawInput(): boolean {
    if (typeof navigator === "undefined") return false;
    // Every Chromium browser's UA carries a legacy "Safari/537.36" suffix,
    // so a naive "no Safari token" check disqualifies real Chrome. Real
    // (non-Chromium) Safari never includes a "Chrome/" token, so that's
    // the reliable discriminator instead.
    return /Chrome\/|Chromium\/|CriOS\/|Edg\//.test(navigator.userAgent);
  }

  async requestLock(target: HTMLElement): Promise<boolean> {
    this.target = target;
    const opts: PointerLockOptions = { unadjustedMovement: true };

    document.addEventListener("pointerlockchange", this.boundLockChange);

    try {
      await (target.requestPointerLock as (o?: PointerLockOptions) => Promise<void> | void)(opts);
      this.rawInputGranted = this.supportsRawInput();
    } catch {
      try {
        await (target.requestPointerLock as () => Promise<void> | void)();
        this.rawInputGranted = false;
      } catch {
        return false;
      }
    }

    document.addEventListener("pointermove", this.boundPointerMove);
    document.addEventListener("pointerdown", this.boundPointerDown);
    return true;
  }

  isLocked(): boolean {
    return typeof document !== "undefined" && document.pointerLockElement === this.target;
  }

  exitLock(): void {
    if (typeof document !== "undefined" && document.exitPointerLock) {
      document.exitPointerLock();
    }
  }

  private handleLockChange(): void {
    if (!this.isLocked()) {
      document.removeEventListener("pointermove", this.boundPointerMove);
      document.removeEventListener("pointerdown", this.boundPointerDown);
    }
  }

  private handlePointerMove(e: Event): void {
    const pe = e as PointerEvent;
    const events = typeof pe.getCoalescedEvents === "function" ? pe.getCoalescedEvents() : [pe];
    const samples = events.length > 0 ? events : [pe];
    for (const ev of samples) {
      const t = ev.timeStamp;
      this.recentSampleTimestamps.push(t);
      if (this.recentSampleTimestamps.length > HZ_WINDOW_SIZE) {
        this.recentSampleTimestamps.shift();
      }
      const sample: RawMoveEvent = { t, dx: ev.movementX, dy: ev.movementY };
      for (const cb of this.moveHandlers) cb(sample);
    }
  }

  private handlePointerDown(e: Event): void {
    const pe = e as PointerEvent;
    if (pe.button !== 0) return;
    for (const cb of this.clickHandlers) cb(pe.timeStamp);
  }

  onMove(cb: (e: RawMoveEvent) => void): () => void {
    this.moveHandlers.add(cb);
    return () => this.moveHandlers.delete(cb);
  }

  onClick(cb: (t: number) => void): () => void {
    this.clickHandlers.add(cb);
    return () => this.clickHandlers.delete(cb);
  }

  getStats(): InputStats {
    const ts = this.recentSampleTimestamps;
    let measuredHz = 0;
    if (ts.length >= 2) {
      const spanMs = ts[ts.length - 1] - ts[0];
      if (spanMs > 0) measuredHz = ((ts.length - 1) * 1000) / spanMs;
    }
    return { rawInputGranted: this.rawInputGranted, measuredHz };
  }

  dispose(): void {
    document.removeEventListener("pointerlockchange", this.boundLockChange);
    document.removeEventListener("pointermove", this.boundPointerMove);
    document.removeEventListener("pointerdown", this.boundPointerDown);
    this.moveHandlers.clear();
    this.clickHandlers.clear();
    this.exitLock();
  }
}

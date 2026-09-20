// The seam a Tauri desktop shell swaps in RawInput behind, per the spec:
// writing this as an interface from the first commit is what makes phase 4
// (real OS-level raw input, no browser ceiling) a swap-in rather than a
// rewrite.

export interface RawMoveEvent {
  /** performance.now()-relative timestamp, ms */
  t: number;
  /** raw device delta X for this sample (device counts under pointer lock) */
  dx: number;
  /** raw device delta Y for this sample */
  dy: number;
}

export interface InputStats {
  /** whether the platform granted unaccelerated/raw movement */
  rawInputGranted: boolean;
  /** measured samples/sec over the current session, from timestamp spacing */
  measuredHz: number;
}

export interface InputProvider {
  /** True if this provider/browser can even ask for raw input. */
  supportsRawInput(): boolean;
  /** Acquire pointer lock (and raw input, if supported) on the element. */
  requestLock(target: HTMLElement): Promise<boolean>;
  isLocked(): boolean;
  exitLock(): void;
  /** Subscribe to move samples; returns an unsubscribe function. */
  onMove(cb: (e: RawMoveEvent) => void): () => void;
  /** Subscribe to primary-button clicks while locked; returns an unsubscribe function. */
  onClick(cb: (t: number) => void): () => void;
  getStats(): InputStats;
  dispose(): void;
}

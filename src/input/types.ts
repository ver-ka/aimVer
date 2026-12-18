export interface InputSink {
  /** ts = event.timeStamp (ms). dx/dy are raw mouse counts, passed through unchanged. */
  move(ts: number, dx: number, dy: number): void;
  down(ts: number): void;
  /** The left mouse button came up (pointerup, button 0, mouse, while the lock is held). Only a hold drill logs it. */
  up(ts: number): void;
}

export interface LockResult {
  locked: boolean;
  raw: boolean;
}

export interface InputSource {
  supportsRaw(): boolean;
  lock(el: HTMLElement): Promise<LockResult>;
  unlock(): void;
  setSink(sink: InputSink | null): void;
  /** Fires on Esc, alt-tab, or the page becoming hidden. Returns an unsubscribe function. */
  onLockLost(cb: () => void): () => void;
  /** Move events per second over the last second. */
  measuredHz(): number;
  dispose(): void;
}

import type { InputSink, InputSource, LockResult } from './types';

/** DOM-free input source for game-loop unit tests and browser end-to-end tests. */
export class FakeInput implements InputSource {
  private sink: InputSink | null = null;
  private readonly lostCallbacks = new Set<() => void>();
  private hz = 0;

  supportsRaw(): boolean {
    return true;
  }

  lock(el: HTMLElement): Promise<LockResult> {
    void el;
    return Promise.resolve({ locked: true, raw: true });
  }

  unlock(): void {}

  setSink(sink: InputSink | null): void {
    this.sink = sink;
  }

  onLockLost(cb: () => void): () => void {
    this.lostCallbacks.add(cb);
    return () => {
      this.lostCallbacks.delete(cb);
    };
  }

  measuredHz(): number {
    return this.hz;
  }

  setHz(hz: number): void {
    this.hz = hz;
  }

  dispose(): void {
    this.sink = null;
    this.lostCallbacks.clear();
  }

  emitMove(ts: number, dx: number, dy: number): void {
    this.sink?.move(ts, dx, dy);
  }

  emitDown(ts: number): void {
    this.sink?.down(ts);
  }

  loseLock(): void {
    for (const cb of [...this.lostCallbacks]) cb();
  }
}

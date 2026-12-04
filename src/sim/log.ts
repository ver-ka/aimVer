import { normCounts } from './math';
import { Run } from './run';
import type { RunConfig, RunResult } from './types';

/** kind 0 = move, 1 = down. Arrays are trimmed to n. `C` is the recorded config: a run's, or another simulation's (the sens finder's blocks). */
export interface RunLog<C = RunConfig> {
  cfg: C;
  n: number;
  t: Float64Array;
  dx: Int32Array;
  dy: Int32Array;
  kind: Uint8Array;
}

const DEFAULT_CAPACITY = 1024;
// Only guards against a RangeError from an absurd request; growth by doubling still applies beyond it.
const MAX_CAPACITY = 1 << 24;

export class LogWriter<C extends object = RunConfig> {
  private n = 0;
  private t: Float64Array;
  private dx: Int32Array;
  private dy: Int32Array;
  private kind: Uint8Array;

  private readonly cfg: C;

  /** `capacity` pre-sizes the buffers so a run within it never reallocates; exceeding it still grows by doubling. */
  constructor(cfg: C, capacity?: number) {
    // A RunConfig's params and modifiers are its only nested objects: copy them too so the caller cannot change a recorded run.
    const copy = { ...cfg } as C & { params?: object; modifiers?: object };
    const src = cfg as { params?: object; modifiers?: object };
    if (src.params) copy.params = { ...src.params };
    if (src.modifiers) copy.modifiers = { ...src.modifiers };
    this.cfg = copy;
    const size =
      capacity !== undefined && Number.isFinite(capacity) && capacity >= 1 ? Math.min(Math.ceil(capacity), MAX_CAPACITY) : DEFAULT_CAPACITY;
    this.t = new Float64Array(size);
    this.dx = new Int32Array(size);
    this.dy = new Int32Array(size);
    this.kind = new Uint8Array(size);
  }

  /** Currently allocated event slots; changes only when the buffers are replaced. */
  get capacity(): number {
    return this.t.length;
  }

  move(t: number, dx: number, dy: number): void {
    this.push(t, normCounts(dx), normCounts(dy), 0);
  }

  down(t: number): void {
    this.push(t, 0, 0, 1);
  }

  finish(): RunLog<C> {
    const n = this.n;
    return {
      cfg: this.cfg,
      n,
      t: this.t.slice(0, n),
      dx: this.dx.slice(0, n),
      dy: this.dy.slice(0, n),
      kind: this.kind.slice(0, n),
    };
  }

  private push(t: number, dx: number, dy: number, kind: number): void {
    if (this.n === this.t.length) this.grow();
    const i = this.n++;
    this.t[i] = t;
    this.dx[i] = dx;
    this.dy[i] = dy;
    this.kind[i] = kind;
  }

  private grow(): void {
    const size = this.t.length * 2;
    const t = new Float64Array(size);
    const dx = new Int32Array(size);
    const dy = new Int32Array(size);
    const kind = new Uint8Array(size);
    t.set(this.t);
    dx.set(this.dx);
    dy.set(this.dy);
    kind.set(this.kind);
    this.t = t;
    this.dx = dx;
    this.dy = dy;
    this.kind = kind;
  }
}

export function replay(log: RunLog): RunResult {
  const run = new Run(log.cfg);
  for (let i = 0; i < log.n; i++) {
    if (log.kind[i] === 0) run.move(log.t[i], log.dx[i], log.dy[i]);
    else run.down(log.t[i]);
  }
  run.advance(log.cfg.durationMs);
  return run.result();
}

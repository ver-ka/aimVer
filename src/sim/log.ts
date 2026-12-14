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

/** The four arrays of an input log. */
export interface LogArrays {
  t: Float64Array;
  dx: Int32Array;
  dy: Int32Array;
  kind: Uint8Array;
}

/**
 * Lends one set of log arrays to one writer at a time, so starting a run does not allocate megabytes.
 * It keeps the largest set it has been given. A finished log is a copy and never shares memory with it.
 */
export class LogPool {
  private kept: LogArrays | null = null;
  private isLent = false;

  /** The kept set if it is not lent and holds at least `capacity` events; else null. */
  take(capacity: number): LogArrays | null {
    const k = this.kept;
    if (this.isLent || k === null || k.t.length < capacity) return null;
    this.isLent = true;
    return k;
  }

  /** Ends the lease. Keeps the larger of `a` and the kept set. */
  give(a: LogArrays): void {
    this.isLent = false;
    if (this.kept === null || a.t.length > this.kept.t.length) this.kept = a;
  }

  get lent(): boolean {
    return this.isLent;
  }
}

/** The page's shared pool: sessions and finder blocks borrow from it. */
export const LOG_POOL = new LogPool();

export class LogWriter<C extends object = RunConfig> {
  private n = 0;
  private t: Float64Array;
  private dx: Int32Array;
  private dy: Int32Array;
  private kind: Uint8Array;

  private readonly cfg: C;
  private readonly pool: LogPool | null;
  /** True while this writer holds the pool's lease (it borrowed the kept set). */
  private borrowed = false;
  private closed = false;
  private done: RunLog<C> | null = null;

  /**
   * `capacity` pre-sizes the buffers so a run within it never reallocates; exceeding it still grows by doubling.
   * With a `pool`, the arrays come from it if it can lend a set that big, else they are allocated as without one.
   */
  constructor(cfg: C, capacity?: number, pool?: LogPool) {
    // A RunConfig's params, modifiers, variant and arcade are its only nested objects: copy them too so the caller cannot change a recorded run.
    const copy = { ...cfg } as C & { params?: object; modifiers?: object; variant?: object; arcade?: object };
    const src = cfg as { params?: object; modifiers?: object; variant?: object; arcade?: object };
    if (src.params) copy.params = { ...src.params };
    if (src.modifiers) copy.modifiers = { ...src.modifiers };
    if (src.variant) copy.variant = { ...src.variant };
    if (src.arcade) copy.arcade = { ...src.arcade };
    this.cfg = copy;
    this.pool = pool ?? null;
    const size =
      capacity !== undefined && Number.isFinite(capacity) && capacity >= 1 ? Math.min(Math.ceil(capacity), MAX_CAPACITY) : DEFAULT_CAPACITY;
    const lent = this.pool?.take(size) ?? null;
    if (lent) {
      this.borrowed = true;
      this.t = lent.t;
      this.dx = lent.dx;
      this.dy = lent.dy;
      this.kind = lent.kind;
    } else {
      this.t = new Float64Array(size);
      this.dx = new Int32Array(size);
      this.dy = new Int32Array(size);
      this.kind = new Uint8Array(size);
    }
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

  /** Copies the used part, then gives the arrays back to the pool. Later calls return the same log. Throws after `release()`: the arrays may be lent to another writer by then. */
  finish(): RunLog<C> {
    if (this.done) return this.done;
    if (this.closed) throw new Error('LogWriter.finish() after release(): the arrays were given back');
    const n = this.n;
    const log: RunLog<C> = {
      cfg: this.cfg,
      n,
      t: this.t.slice(0, n),
      dx: this.dx.slice(0, n),
      dy: this.dy.slice(0, n),
      kind: this.kind.slice(0, n),
    };
    this.done = log;
    this.close();
    return log;
  }

  /** Gives the arrays back with no log (an aborted run). Later writes are ignored. */
  release(): void {
    this.close();
  }

  /** Gives back once, and only the lease this writer holds: a writer with its own arrays frees nothing while the set is lent to another. */
  private close(): void {
    if (this.closed) return;
    this.closed = true;
    const pool = this.pool;
    if (pool && (this.borrowed || !pool.lent)) pool.give({ t: this.t, dx: this.dx, dy: this.dy, kind: this.kind });
  }

  private push(t: number, dx: number, dy: number, kind: number): void {
    if (this.closed) return;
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

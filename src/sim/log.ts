import { normCounts } from './math';
import { Run } from './run';
import type { RunConfig, RunResult } from './types';

/** kind 0 = move, 1 = down. Arrays are trimmed to n. */
export interface RunLog {
  cfg: RunConfig;
  n: number;
  t: Float64Array;
  dx: Int32Array;
  dy: Int32Array;
  kind: Uint8Array;
}

export class LogWriter {
  private n = 0;
  private t = new Float64Array(1024);
  private dx = new Int32Array(1024);
  private dy = new Int32Array(1024);
  private kind = new Uint8Array(1024);

  private readonly cfg: RunConfig;

  constructor(cfg: RunConfig) {
    this.cfg = { ...cfg };
  }

  move(t: number, dx: number, dy: number): void {
    this.push(t, normCounts(dx), normCounts(dy), 0);
  }

  down(t: number): void {
    this.push(t, 0, 0, 1);
  }

  finish(): RunLog {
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

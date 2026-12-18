import { ATTACK_KINDS, type Incoming, type Level } from './arcade/types';
import { normCounts } from './math';
import { Run } from './run';
import type { RunConfig, RunResult } from './types';

/** A move: dx, dy are its counts. */
export const EV_MOVE = 0;
/** A click: dx = dy = 0. */
export const EV_DOWN = 1;
/** Arcade, the current target changed: dx is the roster slot, dy = 0. */
export const EV_TARGET = 2;
/** Arcade, an attack arrived: dx, dy are packIncoming's. */
export const EV_INCOMING = 3;
/** Arcade, last standing: dx = dy = 0. */
export const EV_STOP = 4;
/** The button came up (switchtrack's hold): dx = dy = 0. Only switchtrack's logs carry it. */
export const EV_UP = 5;

/** The most target changes an arcade log may hold: badShape refuses more, and a session logs no more. */
export const ARCADE_TARGETS_MAX = 2000;

/** The most a packed seq may be: it takes dy's low 10 bits. */
const SEQ_MAX = 1023;
/** The most a packed sentMs may be (about 33 minutes): sentMs * 1024 + seq stays inside int32. */
const SENT_MS_MAX = 2_000_000;

const inRange = (v: number, min: number, max: number): boolean => Number.isInteger(v) && v >= min && v <= max;

/**
 * Whether packIncoming can carry `a` exactly: from a whole 0..7, a kind of ATTACK_KINDS, level a whole
 * 1..4, seq a whole 1..1023, sentMs a whole 0..2_000_000. Allocation-free.
 */
export function packable(a: Incoming): boolean {
  return inRange(a.from, 0, 7) && ATTACK_KINDS.indexOf(a.kind) >= 0 && inRange(a.level, 1, 4) && inRange(a.seq, 1, SEQ_MAX) && inRange(a.sentMs, 0, SENT_MS_MAX);
}

/**
 * An incoming attack as a log event's dx and dy: dx = from | kind << 3 | level << 6 (the kind's index
 * in ATTACK_KINDS), dy = sentMs * 1024 + seq. Both fit int32. Throws a RangeError for one it cannot
 * carry exactly (not `packable`): from outside 0..7, an unknown kind, level outside 1..4, seq outside
 * 1..1023, sentMs not an integer in 0..2_000_000.
 */
export function packIncoming(a: Incoming): [dx: number, dy: number] {
  if (!packable(a)) throw new RangeError(`incoming not packable: ${JSON.stringify(a)}`);
  return [a.from | (ATTACK_KINDS.indexOf(a.kind) << 3) | (a.level << 6), a.sentMs * 1024 + a.seq];
}

/** packIncoming's inverse: the incoming that packs to exactly dx, dy, or null if none does. */
export function unpackIncoming(dx: number, dy: number): Incoming | null {
  // dx below 5 << 6 (level 4 at most) before any bit is read, so nothing wraps.
  if (!Number.isInteger(dx) || !Number.isInteger(dy) || dx < 0 || dx >= 5 << 6 || dy < 0) return null;
  const kind = (dx >> 3) & 7;
  const level = dx >> 6;
  const seq = dy % 1024;
  const sentMs = (dy - seq) / 1024;
  if (kind >= ATTACK_KINDS.length || level < 1 || seq === 0 || sentMs > SENT_MS_MAX) return null;
  return { from: dx & 7, seq, kind: ATTACK_KINDS[kind], level: level as Level, sentMs };
}

/**
 * kind is EV_MOVE, EV_DOWN, EV_UP (switchtrack) or, on an arcade run, EV_TARGET, EV_INCOMING or EV_STOP. Arrays are
 * trimmed to n. `C` is the recorded config: a run's, or another simulation's (the sens finder's blocks).
 */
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
    this.push(t, normCounts(dx), normCounts(dy), EV_MOVE);
  }

  down(t: number): void {
    this.push(t, 0, 0, EV_DOWN);
  }

  /** The button came up at `t` (switchtrack only: no other drill logs releases). */
  up(t: number): void {
    this.push(t, 0, 0, EV_UP);
  }

  /** Arcade: sends go to roster slot `slot` from `t`. */
  target(t: number, slot: number): void {
    this.push(t, slot, 0, EV_TARGET);
  }

  /** Arcade: attack `a` arrived at `t`. Throws as packIncoming does for one the log cannot carry. */
  incoming(t: number, a: Incoming): void {
    const [dx, dy] = packIncoming(a);
    this.push(t, dx, dy, EV_INCOMING);
  }

  /** Arcade: last standing at `t`. */
  stop(t: number): void {
    this.push(t, 0, 0, EV_STOP);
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

/**
 * Event `i` of `log` applied to `run`, as every replay loop applies it. An incoming that does not
 * unpack does nothing (badShape refuses such a log before any replay). Throws for a kind that is no
 * event. A plain run ignores the arcade kinds (Run's target, incoming and stop do nothing on one); a
 * drill without a hold, and any arcade run, ignores EV_UP.
 */
export function applyEvent(run: Run, log: RunLog, i: number): void {
  const t = log.t[i];
  const kind = log.kind[i];
  switch (kind) {
    case EV_MOVE:
      run.move(t, log.dx[i], log.dy[i]);
      return;
    case EV_DOWN:
      run.down(t);
      return;
    case EV_TARGET:
      run.target(t, log.dx[i]);
      return;
    case EV_INCOMING: {
      const a = unpackIncoming(log.dx[i], log.dy[i]);
      if (a !== null) run.incoming(t, a);
      return;
    }
    case EV_STOP:
      run.stop(t);
      return;
    case EV_UP:
      run.up(t);
      return;
    default:
      throw new Error(`log event ${i} has kind ${kind}, which is no event`);
  }
}

/** The run after every event of `log` and the end (advance to durationMs). */
export function replayRun(log: RunLog): Run {
  const run = new Run(log.cfg);
  for (let i = 0; i < log.n; i++) applyEvent(run, log, i);
  run.advance(log.cfg.durationMs);
  return run;
}

export function replay(log: RunLog): RunResult {
  return replayRun(log).result();
}

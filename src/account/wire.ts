import type { RunConfig, RunLog } from '../sim';

// A run's input log on the wire, for submission and storage. Times are whole microseconds, so the
// decoded log holds the very doubles the run logged (run time on the microsecond clock, see
// SessionOptions.microClock) and replays to the same result.
//
// Layout: `AVL1`; varuint cfg length; cfg as UTF-8 JSON (an object); varuint n; then n events, each a
// varuint `dtUs * 2 + kind` (dtUs: whole microseconds since the previous event, the first since 0),
// followed for a move (kind 0) only by zig-zag varints dx and dy. Nothing after the last event.
// Varints are LEB128 of at most 5 bytes.

export const WIRE_MAGIC = 'AVL1';
export const MAX_EVENTS = 1_000_000;
export const MAX_CFG_BYTES = 4096;
/** The most a submitted gzipped log may be. */
export const MAX_SUBMIT_BYTES = 4 * 1024 * 1024;
/** The most a log may gunzip to (an encoded log of MAX_EVENTS is under it). */
export const MAX_LOG_BYTES = 16 * 1024 * 1024;

export class LogFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LogFormatError';
  }
}

const MAGIC = new TextEncoder().encode(WIRE_MAGIC);
/** 5 bytes of 7 bits. */
const VARUINT_LIMIT = 2 ** 35;
const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

/** Bytes for one varuint: v a whole number below VARUINT_LIMIT. */
function putVaruint(out: Uint8Array, pos: number, v: number): number {
  while (v >= 128) {
    out[pos++] = (v % 128) + 128;
    v = Math.floor(v / 128);
  }
  out[pos++] = v;
  return pos;
}

/** Zig-zag of an int32: 0, -1, 1, -2 ... to 0, 1, 2, 3 ... */
const zigzag = (v: number): number => (v >= 0 ? v * 2 : -v * 2 - 1);

/** True when every number in `v`, however deep, is finite: JSON writes the others as null. */
function allFinite(v: unknown): boolean {
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v !== 'object' || v === null) return true;
  return Object.values(v).every(allFinite);
}

/**
 * null when a time is negative, decreasing, not finite or off the microsecond grid (Math.round(t * 1000) / 1000 !== t), or n > MAX_EVENTS.
 * Also null when the cfg has a number that is not finite (JSON would not carry it) or is over
 * MAX_CFG_BYTES, a kind is not 0 or 1, a gap is 2^34 µs or more (past a 5-byte varint) or the total
 * passes Number.MAX_SAFE_INTEGER µs: a blob decodeLog would refuse, or decode to another log.
 */
export function encodeLog(log: RunLog): Uint8Array | null {
  const { n, t, dx, dy, kind } = log;
  if (!Number.isInteger(n) || n < 0 || n > MAX_EVENTS) return null;
  if (t.length < n || dx.length < n || dy.length < n || kind.length < n) return null;
  if (!allFinite(log.cfg)) return null;
  const cfg = new TextEncoder().encode(JSON.stringify(log.cfg));
  if (cfg.length > MAX_CFG_BYTES) return null;
  // At most 5 bytes for each varint: the header and n, then per event its own and dx, dy.
  const out = new Uint8Array(MAGIC.length + 5 + cfg.length + 5 + n * 15);
  out.set(MAGIC);
  let pos = putVaruint(out, MAGIC.length, cfg.length);
  out.set(cfg, pos);
  pos = putVaruint(out, pos + cfg.length, n);
  let prevUs = 0;
  for (let i = 0; i < n; i++) {
    const ti = t[i];
    const k = kind[i];
    if (!Number.isFinite(ti) || ti < 0 || Math.round(ti * 1000) / 1000 !== ti) return null;
    const us = Math.round(ti * 1000);
    if (us > Number.MAX_SAFE_INTEGER) return null;
    const head = (us - prevUs) * 2 + k;
    if (us < prevUs || head >= VARUINT_LIMIT || (k !== 0 && k !== 1)) return null;
    prevUs = us;
    pos = putVaruint(out, pos, head);
    if (k === 0) {
      pos = putVaruint(out, pos, zigzag(dx[i]));
      pos = putVaruint(out, pos, zigzag(dy[i]));
    }
  }
  return out.slice(0, pos);
}

/** Throws LogFormatError on anything but one whole log. Checks a claimed count against MAX_EVENTS and the bytes left before allocating. */
export function decodeLog(bytes: Uint8Array): RunLog {
  let pos = 0;
  /** A varuint by arithmetic (no 32-bit shifts), at most 5 bytes. */
  const varuint = (): number => {
    let v = 0;
    let scale = 1;
    for (let i = 0; i < 5; i++) {
      if (pos >= bytes.length) throw new LogFormatError('truncated');
      const b = bytes[pos++];
      v += (b & 0x7f) * scale;
      if (b < 0x80) return v;
      scale *= 128;
    }
    throw new LogFormatError('varint longer than 5 bytes');
  };
  const int32 = (): number => {
    const z = varuint();
    const v = z % 2 === 0 ? z / 2 : -(z + 1) / 2;
    if (v < INT32_MIN || v > INT32_MAX) throw new LogFormatError('count outside int32');
    return v;
  };

  if (bytes.length < MAGIC.length) throw new LogFormatError('truncated');
  for (let i = 0; i < MAGIC.length; i++) if (bytes[i] !== MAGIC[i]) throw new LogFormatError('not a log');
  pos = MAGIC.length;

  const cfgLen = varuint();
  if (cfgLen > MAX_CFG_BYTES) throw new LogFormatError('cfg too long');
  if (cfgLen > bytes.length - pos) throw new LogFormatError('truncated');
  let cfg: unknown;
  try {
    cfg = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(pos, pos + cfgLen)));
  } catch {
    throw new LogFormatError('cfg is not JSON');
  }
  if (typeof cfg !== 'object' || cfg === null || Array.isArray(cfg)) throw new LogFormatError('cfg is not an object');
  pos += cfgLen;

  const n = varuint();
  // Every event takes at least one byte.
  if (n > MAX_EVENTS) throw new LogFormatError('too many events');
  if (n > bytes.length - pos) throw new LogFormatError('truncated');
  const t = new Float64Array(n);
  const dx = new Int32Array(n);
  const dy = new Int32Array(n);
  const kind = new Uint8Array(n);
  let us = 0;
  for (let i = 0; i < n; i++) {
    const head = varuint();
    const k = head % 2;
    us += (head - k) / 2;
    if (us > Number.MAX_SAFE_INTEGER) throw new LogFormatError('time out of range');
    t[i] = us / 1000;
    kind[i] = k;
    if (k === 0) {
      dx[i] = int32();
      dy[i] = int32();
    }
  }
  if (pos !== bytes.length) throw new LogFormatError('bytes after the last event');
  return { cfg: cfg as RunConfig, n, t, dx, dy, kind };
}

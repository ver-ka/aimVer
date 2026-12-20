import { isSwitchDrill, type RunConfig, type RunLog } from '../sim';

// A run's input log on the wire, for submission and storage. Times are whole microseconds, so the
// decoded log holds the very doubles the run logged (run time on the microsecond clock, see
// SessionOptions.microClock) and replays to the same result.
//
// Layout: `AVL1`; varuint cfg length; cfg as UTF-8 JSON (an object); varuint n; then n events, each a
// varuint `dtUs * 2 + kind` (dtUs: whole microseconds since the previous event, the first since 0),
// followed for a move (kind 0) only by zig-zag varints dx and dy. Nothing after the last event.
// Varints are LEB128 of at most 5 bytes.
//
// An arcade run's log (cfg.arcade set) is `AVL2`, and only such a log: the same layout with each
// event's varuint `dtUs * 8 + kind` (kind 0..4, src/sim/log.ts EV_*), followed by zig-zag dx and dy
// for a move or an incoming (0, 3), zig-zag dx for a target (2), and nothing for a down or a stop
// (1, 4). So every log has one encoding, and a plain log's bytes are what they always were.
//
// A switching drill's log (cfg.drill 'switchtrack' or 'switchflick', no arcade) is `AVL3`, always, even
// with no release in it: AVL2's layout (`dtUs * 8 + kind`), kinds 0, 1 and 5 only (a release, EV_UP,
// carries nothing), and no other drill's log may be one. Kind 5 is refused in AVL1 and AVL2, kinds 2..4 in AVL3.

export const WIRE_MAGIC = 'AVL1';
/** An arcade log's magic: AVL1's with its version byte changed. */
export const WIRE_MAGIC_ARCADE = 'AVL2';
/** A switching drill's log's magic: AVL2's layout with releases, for those drills alone. */
export const WIRE_MAGIC_HOLD = 'AVL3';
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
const MAGIC_ARCADE = new TextEncoder().encode(WIRE_MAGIC_ARCADE);
const MAGIC_HOLD = new TextEncoder().encode(WIRE_MAGIC_HOLD);
/** Each format's head is dtUs * SPAN + kind: AVL1 gives the kind 1 bit, AVL2 and AVL3 3 bits. */
const SPAN_PLAIN = 2;
const SPAN_ARCADE = 8;
/** The highest kind each carries: a down (EV_DOWN), a stop (EV_STOP). */
const KIND_MAX_PLAIN = 1;
const KIND_MAX_ARCADE = 4;
/** AVL3 carries a move, a down and a release (EV_UP). */
const KIND_UP = 5;
type Format = 'plain' | 'arcade' | 'hold';
/** Whether `drill` is one whose logs are AVL3: the switching drills. */
const holdDrill = (drill: unknown): boolean => typeof drill === 'string' && isSwitchDrill(drill);
/** Whether format `f` carries kind `k`. */
const carries = (f: Format, k: number): boolean => (f === 'plain' ? k <= KIND_MAX_PLAIN : f === 'arcade' ? k <= KIND_MAX_ARCADE : k <= 1 || k === KIND_UP);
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

/** A cfg's arcade value, as the formats see it: absent (plain), an object (arcade), or anything else (neither). */
function arcadeOf(cfg: object): 'plain' | 'arcade' | 'bad' {
  const a = (cfg as { arcade?: unknown }).arcade;
  if (a === undefined) return 'plain';
  return typeof a === 'object' && a !== null && !Array.isArray(a) ? 'arcade' : 'bad';
}

/**
 * null when a time is negative, decreasing, not finite or off the microsecond grid (Math.round(t * 1000) / 1000 !== t), or n > MAX_EVENTS.
 * Also null when the cfg has a number that is not finite (JSON would not carry it) or is over
 * MAX_CFG_BYTES, a gap is past a 5-byte varint's head (2^34 µs in AVL1, 2^32 µs in AVL2) or the
 * total passes Number.MAX_SAFE_INTEGER µs: a blob decodeLog would refuse, or decode to another log.
 * A cfg without `arcade` writes AVL1 and is null for a kind other than 0 or 1; one with an object
 * `arcade` writes AVL2 and is null for a kind above 4; any other `arcade` is null. A switching cfg
 * writes AVL3 (null for an `arcade`, or a kind other than 0, 1 and 5). Null too for what would not
 * round-trip: a down (1), stop (4) or release (5) with dx or dy not 0, a target (2) with dy not 0.
 */
export function encodeLog(log: RunLog): Uint8Array | null {
  const { n, t, dx, dy, kind } = log;
  if (!Number.isInteger(n) || n < 0 || n > MAX_EVENTS) return null;
  if (t.length < n || dx.length < n || dy.length < n || kind.length < n) return null;
  if (!allFinite(log.cfg)) return null;
  const format = arcadeOf(log.cfg);
  if (format === 'bad') return null;
  const hold = holdDrill(log.cfg.drill);
  if (hold && format !== 'plain') return null;
  const fmt: Format = hold ? 'hold' : format;
  const magic = fmt === 'hold' ? MAGIC_HOLD : fmt === 'arcade' ? MAGIC_ARCADE : MAGIC;
  const span = fmt === 'plain' ? SPAN_PLAIN : SPAN_ARCADE;
  const cfg = new TextEncoder().encode(JSON.stringify(log.cfg));
  if (cfg.length > MAX_CFG_BYTES) return null;
  // At most 5 bytes for each varint: the header and n, then per event its own and dx, dy.
  const out = new Uint8Array(magic.length + 5 + cfg.length + 5 + n * 15);
  out.set(magic);
  let pos = putVaruint(out, magic.length, cfg.length);
  out.set(cfg, pos);
  pos = putVaruint(out, pos + cfg.length, n);
  let prevUs = 0;
  for (let i = 0; i < n; i++) {
    const ti = t[i];
    const k = kind[i];
    if (!Number.isFinite(ti) || ti < 0 || Math.round(ti * 1000) / 1000 !== ti) return null;
    const us = Math.round(ti * 1000);
    if (us > Number.MAX_SAFE_INTEGER) return null;
    const head = (us - prevUs) * span + k;
    if (us < prevUs || head >= VARUINT_LIMIT || !carries(fmt, k)) return null;
    // Only a move (0) and an incoming (3) carry dy; a target (2) carries dx alone.
    if ((k === 1 || k === 2 || k === 4 || k === 5) && dy[i] !== 0) return null;
    if ((k === 1 || k === 4 || k === 5) && dx[i] !== 0) return null;
    prevUs = us;
    pos = putVaruint(out, pos, head);
    if (k === 0 || k === 2 || k === 3) pos = putVaruint(out, pos, zigzag(dx[i]));
    if (k === 0 || k === 3) pos = putVaruint(out, pos, zigzag(dy[i]));
  }
  return out.slice(0, pos);
}

/**
 * Throws LogFormatError on anything but one whole log, in any format: AVL2 only with an object
 * `arcade` in its cfg, AVL1 only with none, AVL3 only with a switching cfg without one (and a
 * switching cfg only in AVL3). Checks a claimed count against MAX_EVENTS and the bytes
 * left before allocating.
 */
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
  // The magics differ in their last (version) byte alone.
  const last = MAGIC.length - 1;
  for (let i = 0; i < last; i++) if (bytes[i] !== MAGIC[i]) throw new LogFormatError('not a log');
  const fmt: Format | null = bytes[last] === MAGIC[last] ? 'plain' : bytes[last] === MAGIC_ARCADE[last] ? 'arcade' : bytes[last] === MAGIC_HOLD[last] ? 'hold' : null;
  if (fmt === null) throw new LogFormatError('not a log');
  const span = fmt === 'plain' ? SPAN_PLAIN : SPAN_ARCADE;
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
  const holdCfg = holdDrill((cfg as { drill?: unknown }).drill);
  if (holdCfg !== (fmt === 'hold')) throw new LogFormatError(holdCfg ? 'a switching cfg outside AVL3' : 'an AVL3 cfg of another drill');
  if (arcadeOf(cfg) !== (fmt === 'arcade' ? 'arcade' : 'plain')) throw new LogFormatError(fmt === 'arcade' ? 'an AVL2 cfg without arcade' : 'an AVL1 or AVL3 cfg with arcade');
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
    const k = head % span;
    if (!carries(fmt, k)) throw new LogFormatError('no such event kind');
    us += (head - k) / span;
    if (us > Number.MAX_SAFE_INTEGER) throw new LogFormatError('time out of range');
    t[i] = us / 1000;
    kind[i] = k;
    if (k === 0 || k === 2 || k === 3) dx[i] = int32();
    if (k === 0 || k === 3) dy[i] = int32();
  }
  if (pos !== bytes.length) throw new LogFormatError('bytes after the last event');
  return { cfg: cfg as RunConfig, n, t, dx, dy, kind };
}

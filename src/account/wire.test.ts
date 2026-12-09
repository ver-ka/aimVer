import { describe, expect, it } from 'vitest';
import { CLUSTERS_CAP_MS, DRILL_IDS, LogWriter, replay, type DrillId, type RunConfig, type RunLog } from '../sim';
import { gzip } from './gzip';
import { humanRun, mouseNoise, perfectRun, runCfg } from './testing';
import { LogFormatError, MAX_CFG_BYTES, MAX_EVENTS, MAX_LOG_BYTES, MAX_SUBMIT_BYTES, WIRE_MAGIC, decodeLog, encodeLog } from './wire';

type Ev = [t: number, kind: 0 | 1, dx?: number, dy?: number];

const CFG: RunConfig = runCfg('gridshot', 15000, 7);

function logOf(evs: readonly Ev[], cfg: RunConfig = CFG): RunLog {
  const w = new LogWriter(cfg);
  for (const [t, kind, dx = 0, dy = 0] of evs) {
    if (kind === 0) w.move(t, dx, dy);
    else w.down(t);
  }
  return w.finish();
}

/** LEB128, written here independently of the module under test. */
function varuint(v: number): number[] {
  const out: number[] = [];
  while (v >= 128) {
    out.push((v % 128) + 128);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
}

const ascii = (s: string): number[] => Array.from(new TextEncoder().encode(s));

/** A blob from its parts: the magic, the cfg's bytes with their length, then `rest` as given. */
function blob(cfgText: string, rest: number[], magic = WIRE_MAGIC): Uint8Array {
  const cfg = ascii(cfgText);
  return new Uint8Array([...ascii(magic), ...varuint(cfg.length), ...cfg, ...rest]);
}

const lengthOf = (d: DrillId): number => (d === 'clusters' ? CLUSTERS_CAP_MS : 15000);
const onGrid = (t: number): boolean => Math.round(t * 1000) / 1000 === t;

function expectSameLog(a: RunLog, b: RunLog): void {
  expect(a.cfg).toEqual(b.cfg);
  expect(a.n).toBe(b.n);
  expect(a.dx).toEqual(b.dx);
  expect(a.dy).toEqual(b.dy);
  expect(a.kind).toEqual(b.kind);
  for (let i = 0; i < b.n; i++) if (a.t[i] !== b.t[i]) throw new Error(`t[${i}]: ${a.t[i]} !== ${b.t[i]}`);
}

describe('wire format', () => {
  it('limits as the plan sets them', () => {
    expect(WIRE_MAGIC).toBe('AVL1');
    expect(MAX_EVENTS).toBe(1_000_000);
    expect(MAX_CFG_BYTES).toBe(4096);
    expect(MAX_SUBMIT_BYTES).toBe(4 * 1024 * 1024);
    expect(MAX_LOG_BYTES).toBe(16 * 1024 * 1024);
  });

  it.each(DRILL_IDS)('%s: a human run round-trips exactly and replays the same', (drill) => {
    const { log } = humanRun(runCfg(drill, lengthOf(drill), 11));
    const bytes = encodeLog(log);
    expect(bytes).not.toBeNull();
    const back = decodeLog(bytes!);
    expectSameLog(back, log);
    expect(replay(back)).toEqual(replay(log));
  });

  it('refuses times off the microsecond grid, decreasing or not finite', () => {
    expect(encodeLog(logOf([[0.1 + 0.2, 1]]))).toBeNull();
    expect(encodeLog(logOf([[5, 1], [4, 1]]))).toBeNull();
    expect(encodeLog(logOf([[NaN, 1]]))).toBeNull();
    expect(encodeLog(logOf([[Infinity, 1]]))).toBeNull();
    expect(encodeLog(logOf([[-0.001, 1]]))).toBeNull();
    expect(encodeLog(logOf([[0.3, 1], [0.3, 0, 1, 1], [1.001, 1]]))).not.toBeNull();
  });

  it('refuses a kind other than move or click', () => {
    const log = logOf([[1, 1]]);
    log.kind[0] = 2;
    expect(encodeLog(log)).toBeNull();
  });

  it('refuses a gap of 2^34 µs or more, and a total past MAX_SAFE_INTEGER µs', () => {
    expect(encodeLog(logOf([[(2 ** 34 - 1) / 1000, 1]]))).not.toBeNull();
    expect(encodeLog(logOf([[2 ** 34 / 1000, 1]]))).toBeNull();
    // Clicks each just under 2^34 µs apart, every time on the grid, until the total passes 2^53 µs.
    const times: number[] = [];
    for (let us = 0; us <= Number.MAX_SAFE_INTEGER; ) {
      let next = us + 2 ** 34 - 1000;
      while (Math.round((next / 1000) * 1000) !== next || !onGrid(next / 1000)) next--;
      us = next;
      times.push(us / 1000);
    }
    const clicks = (ts: number[]): RunLog => ({ cfg: CFG, n: ts.length, t: Float64Array.from(ts), dx: new Int32Array(ts.length), dy: new Int32Array(ts.length), kind: new Uint8Array(ts.length).fill(1) });
    expect(encodeLog(clicks(times.slice(0, -1)))).not.toBeNull();
    expect(encodeLog(clicks(times))).toBeNull();
  });

  it('refuses a cfg that JSON does not carry: a number not finite anywhere in it', () => {
    expect(encodeLog(logOf([[1, 1]], { ...CFG, degPerCount: NaN }))).toBeNull();
    expect(encodeLog(logOf([[1, 1]], { ...CFG, durationMs: Infinity }))).toBeNull();
    expect(encodeLog(logOf([[1, 1]], { ...CFG, params: { radius: -Infinity } } as RunConfig))).toBeNull();
  });

  it('refuses a cfg longer than MAX_CFG_BYTES', () => {
    const cfg = { ...CFG, pad: 'x'.repeat(MAX_CFG_BYTES) } as RunConfig;
    expect(encodeLog(logOf([[1, 1]], cfg))).toBeNull();
  });

  it('round-trips extreme counts and a long gap', () => {
    const log = logOf([
      [0, 0, 2147483647, -2147483648],
      [0.001, 0, -2147483648, 2147483647],
      [120000.001, 1],
      [120000.002, 0, -1, 0],
    ]);
    const back = decodeLog(encodeLog(log)!);
    expectSameLog(back, log);
    expect(Array.from(back.t)).toEqual([0, 0.001, 120000.001, 120000.002]);
  });

  it('a plain config encodes with no variant key (guard)', () => {
    const writer = new LogWriter(runCfg('gridshot', 30000, 3));
    writer.move(1, 2, 3);
    const bytes = encodeLog(writer.finish());
    if (!bytes) throw new Error('expected a blob');
    expect(Object.keys(decodeLog(bytes).cfg)).toEqual(['drill', 'seed', 'durationMs', 'degPerCount', 'params']);
  });

  it('round-trips an empty log', () => {
    const log = logOf([]);
    expectSameLog(decodeLog(encodeLog(log)!), log);
  });

  it('a click reads no dx or dy', () => {
    const cfg = JSON.stringify(CFG);
    // A click 5 µs in, then a move at the same time with dx 3 (zig-zag 6) and dy -2 (zig-zag 3).
    const back = decodeLog(blob(cfg, [...varuint(2), 5 * 2 + 1, 0, 6, 3]));
    expect(back.n).toBe(2);
    expect(Array.from(back.kind)).toEqual([1, 0]);
    expect(Array.from(back.t)).toEqual([0.005, 0.005]);
    expect(Array.from(back.dx)).toEqual([0, 3]);
    expect(Array.from(back.dy)).toEqual([0, -2]);
  });

  describe('malformed input throws LogFormatError', () => {
    const small = encodeLog(logOf([[0.5, 0, 300, -20], [1.25, 1], [9, 0, -1, 1]]))!;
    const cfg = JSON.stringify(CFG);

    it('wrong magic', () => {
      const bad = small.slice();
      bad[3] = 0x32;
      expect(() => decodeLog(bad)).toThrow(LogFormatError);
      expect(() => decodeLog(blob(cfg, [0], 'AVL2'))).toThrow(LogFormatError);
    });

    it('every proper prefix of a valid blob', () => {
      expect(decodeLog(small).n).toBe(3);
      for (let len = 0; len < small.length; len++) expect(() => decodeLog(small.subarray(0, len)), `prefix ${len}`).toThrow(LogFormatError);
    });

    it('one trailing byte', () => {
      const long = new Uint8Array(small.length + 1);
      long.set(small);
      expect(() => decodeLog(long)).toThrow(LogFormatError);
    });

    it('a count past MAX_EVENTS or past the bytes left, before allocating', () => {
      expect(() => decodeLog(blob(cfg, [...varuint(2 ** 31), 0, 0, 0]))).toThrow(LogFormatError);
      expect(() => decodeLog(blob(cfg, [...varuint(MAX_EVENTS + 1), 0, 0, 0]))).toThrow(LogFormatError);
      expect(() => decodeLog(blob(cfg, [...varuint(4), 1, 1, 1]))).toThrow(LogFormatError);
    });

    it('a varint of 6 bytes', () => {
      expect(() => decodeLog(blob(cfg, [1, 0, 0x80, 0x80, 0x80, 0x80, 0x80, 0x00, 0]))).toThrow(LogFormatError);
      expect(() => decodeLog(blob(cfg, [0x81, 0x80, 0x80, 0x80, 0x80, 0x00, 1]))).toThrow(LogFormatError);
    });

    it('counts outside int32', () => {
      // zig-zag 2^32 is dx 2^31
      expect(() => decodeLog(blob(cfg, [1, 0, ...varuint(2 ** 32), 0]))).toThrow(LogFormatError);
    });

    it('a cfg that is not a JSON object, or too long', () => {
      expect(() => decodeLog(blob('[]', [0]))).toThrow(LogFormatError);
      expect(() => decodeLog(blob('null', [0]))).toThrow(LogFormatError);
      expect(() => decodeLog(blob('{nope', [0]))).toThrow(LogFormatError);
      const long = JSON.stringify({ ...CFG, pad: 'x'.repeat(MAX_CFG_BYTES) });
      expect(() => decodeLog(blob(long, [0]))).toThrow(LogFormatError);
      expect(decodeLog(blob('{}', [0])).n).toBe(0);
    });

    it('a cfg that is not UTF-8', () => {
      const bytes = new Uint8Array([...ascii(WIRE_MAGIC), 3, 0x7b, 0xff, 0x7d, 0]);
      expect(() => decodeLog(bytes)).toThrow(LogFormatError);
    });
  });
});

describe('log sizes', () => {
  it('a minute at 8 kHz fits the submit limit', async () => {
    const bytes = encodeLog(mouseNoise(8000, 60000, 300))!;
    expect(bytes.length).toBeLessThan(2_200_000);
    expect((await gzip(bytes)).length).toBeLessThan(MAX_SUBMIT_BYTES);
  });

  it('a minute at 1 kHz', async () => {
    const gz = await gzip(encodeLog(mouseNoise(1000, 60000, 300))!);
    console.info(`mouseNoise(1000, 60000, 300): ${gz.length} bytes gzipped`);
    expect(gz.length).toBeLessThan(400_000);
  });
});

describe('test builders', () => {
  it('put every time on the microsecond grid', () => {
    const logs: RunLog[] = [mouseNoise(8000, 2000, 10), mouseNoise(3000, 2000, 10), perfectRun(runCfg('gridshot', 15000, 3), 123.4567).log];
    for (const d of DRILL_IDS) logs.push(humanRun(runCfg(d, lengthOf(d), 5)).log, perfectRun(runCfg(d, lengthOf(d), 5), 250).log);
    for (const log of logs) {
      expect(log.n).toBeGreaterThan(0);
      for (let i = 0; i < log.n; i++) if (!onGrid(log.t[i])) throw new Error(`${log.cfg.drill} t[${i}] = ${log.t[i]}`);
    }
  });

  it.each(DRILL_IDS.filter((d) => d !== 'tracking'))('%s: a human run hits, each flick in 3 or more moves', (drill) => {
    const { log, result } = humanRun(runCfg(drill, lengthOf(drill), 2));
    expect(result.hits).toBeGreaterThan(10);
    expect(result.hits).toBeLessThan(result.shots);
    let moves = 0;
    for (let i = 0; i < log.n; i++) {
      if (log.kind[i] === 0) moves++;
      else {
        expect(moves).toBeGreaterThanOrEqual(3);
        moves = 0;
      }
    }
  });

  it('a perfect run hits with every click', () => {
    const { result } = perfectRun(runCfg('gridshot', 15000, 3), 100);
    expect(result.shots).toBeGreaterThan(100);
    expect(result.hits).toBe(result.shots);
  });
});

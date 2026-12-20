import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CLUSTERS_CAP_MS, DRILL_IDS, LogWriter, mulberry32, packIncoming, replay, type DrillId, type Incoming, type RunConfig, type RunLog } from '../sim';
import { gzip } from './gzip';
import { arcadeRun, arcadeRunCfg, humanRun, mouseNoise, perfectRun, runCfg, scriptedSwitchFlickRun, scriptedSwitchTrackRun } from './testing';
import { LogFormatError, MAX_CFG_BYTES, MAX_EVENTS, MAX_LOG_BYTES, MAX_SUBMIT_BYTES, WIRE_MAGIC, WIRE_MAGIC_ARCADE, WIRE_MAGIC_HOLD, decodeLog, encodeLog } from './wire';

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

describe('AVL3: switching logs with releases', () => {
  const ST = runCfg('switchtrack', 15000, 7);
  /** A switchtrack log of [t, kind] events (kind 0 a move of (3, -2), 1 a down, 5 a release). */
  const stLog = (evs: readonly [number, 0 | 1 | 5][], cfg: RunConfig = ST): RunLog => {
    const w = new LogWriter(cfg);
    for (const [t, k] of evs) {
      if (k === 0) w.move(t, 3, -2);
      else if (k === 1) w.down(t);
      else w.up(t);
    }
    return w.finish();
  };

  it('has the magic AVL3', () => {
    expect(WIRE_MAGIC_HOLD).toBe('AVL3');
  });

  it('AVL3 round-trips a switchtrack log with ups', () => {
    const { log } = scriptedSwitchTrackRun(5);
    expect([...log.kind].filter((k) => k === 5).length).toBeGreaterThan(2);
    const bytes = encodeLog(log);
    expect(bytes).not.toBeNull();
    expect(magicOf(bytes!)).toBe('AVL3');
    expectSameLog(decodeLog(bytes!), log);
    expect(encodeLog(decodeLog(bytes!))).toEqual(bytes);
  });

  it('lays out AVL3 events as dtUs * 8 + kind, a release with nothing after it', () => {
    const log = stLog([[0.5, 0], [1, 1], [2.5, 5]]);
    const want = blob(JSON.stringify(ST), [...varuint(3), ...varuint(500 * 8), ...varuint(zz(3)), ...varuint(zz(-2)), ...varuint(500 * 8 + 1), ...varuint(1500 * 8 + 5)], 'AVL3');
    expect(encodeLog(log)).toEqual(want);
  });

  it('a switchtrack log is never AVL1: it writes AVL3 even with no release, and AVL1 bytes of its cfg are refused', () => {
    const log = stLog([[0.5, 0], [1, 1]]);
    expect(magicOf(encodeLog(log)!)).toBe('AVL3');
    expect(magicOf(encodeLog(stLog([]))!)).toBe('AVL3');
    expect(() => decodeLog(blob(JSON.stringify(ST), [0], 'AVL1'))).toThrow(LogFormatError);
    expect(() => decodeLog(blob(JSON.stringify(ST), [0], 'AVL2'))).toThrow(LogFormatError);
    expect(decodeLog(blob(JSON.stringify(ST), [0], 'AVL3')).n).toBe(0);
  });

  it('AVL3 with a gridshot cfg is refused', () => {
    expect(() => decodeLog(blob(JSON.stringify(CFG), [0], 'AVL3'))).toThrow(LogFormatError);
    for (const d of DRILL_IDS.filter((x) => x !== 'switchtrack' && x !== 'switchflick')) {
      expect(() => decodeLog(blob(JSON.stringify(runCfg(d, 15000, 1)), [0], 'AVL3')), d).toThrow(LogFormatError);
    }
  });

  describe('switchflick', () => {
    const SF = runCfg('switchflick', 15000, 7);

    it('AVL3 round-trips a switchflick log with ups', () => {
      const { log } = scriptedSwitchFlickRun(5);
      expect([...log.kind].filter((k) => k === 5).length).toBeGreaterThan(2);
      const bytes = encodeLog(log);
      expect(bytes).not.toBeNull();
      expect(magicOf(bytes!)).toBe('AVL3');
      expectSameLog(decodeLog(bytes!), log);
      expect(encodeLog(decodeLog(bytes!))).toEqual(bytes);
    });

    it('is never AVL1: AVL3 even with no release, and AVL1 or AVL2 bytes of its cfg are refused', () => {
      const w = new LogWriter(SF);
      w.move(0.5, 3, -2);
      w.down(1);
      expect(magicOf(encodeLog(w.finish())!)).toBe('AVL3');
      expect(magicOf(encodeLog(new LogWriter(SF).finish())!)).toBe('AVL3');
      expect(() => decodeLog(blob(JSON.stringify(SF), [0], 'AVL1'))).toThrow(LogFormatError);
      expect(() => decodeLog(blob(JSON.stringify(SF), [0], 'AVL2'))).toThrow(LogFormatError);
      expect(decodeLog(blob(JSON.stringify(SF), [1, 5], 'AVL3')).kind[0]).toBe(5);
    });

    it('with arcade is refused both ways', () => {
      const arc = { ...SF, arcade: { v: 1, win: 'score', slot: 0, roster: 3 } } as RunConfig;
      const log = new LogWriter(arc).finish();
      expect(encodeLog(log)).toBeNull();
      expect(() => decodeLog(blob(JSON.stringify(arc), [0], 'AVL3'))).toThrow(LogFormatError);
    });
  });

  it('a switchtrack cfg with arcade is refused both ways', () => {
    const arc = { ...ST, arcade: { v: 1, win: 'score', slot: 0, roster: 3 } } as RunConfig;
    expect(encodeLog(stLog([], arc))).toBeNull();
    expect(() => decodeLog(blob(JSON.stringify(arc), [0], 'AVL3'))).toThrow(LogFormatError);
    expect(() => decodeLog(blob(JSON.stringify(arc), [0], 'AVL2'))).toThrow(LogFormatError);
  });

  it('kind 5 in an AVL1 or AVL2 log is refused', () => {
    const rel = (cfg: RunConfig): RunLog => ({ cfg, n: 1, t: Float64Array.of(1), dx: new Int32Array(1), dy: new Int32Array(1), kind: Uint8Array.of(5) });
    expect(encodeLog(rel(CFG))).toBeNull();
    expect(encodeLog(rel(arcadeRunCfg('gridshot', 15000, 1, 'score')))).toBeNull();
    expect(() => decodeLog(blob(JSON.stringify(arcadeRunCfg('gridshot', 15000, 1, 'score')), [1, 5], 'AVL2'))).toThrow(LogFormatError);
    expect(decodeLog(blob(JSON.stringify(ST), [1, 5], 'AVL3')).kind[0]).toBe(5);
  });

  it('kinds 2 to 4 are refused in AVL3, and a release with counts does not encode', () => {
    for (const k of [2, 3, 4, 6, 7]) expect(() => decodeLog(blob(JSON.stringify(ST), [1, k, 0, 0], 'AVL3'))).toThrow(LogFormatError);
    const bad = (k: number, dx: number, dy: number): RunLog => ({ cfg: ST, n: 1, t: Float64Array.of(1), dx: Int32Array.of(dx), dy: Int32Array.of(dy), kind: Uint8Array.of(k) });
    expect(encodeLog(bad(5, 0, 0))).not.toBeNull();
    expect(encodeLog(bad(5, 1, 0))).toBeNull();
    expect(encodeLog(bad(5, 0, 1))).toBeNull();
    for (const k of [2, 3, 4]) expect(encodeLog(bad(k, 0, 0))).toBeNull();
  });
});

describe('old logs are untouched', () => {
  it('existing AVL1 and AVL2 fixtures decode byte-identical', () => {
    const logs = [
      mouseNoise(1000, 5000, 40),
      humanRun(runCfg('gridshot', 15000, 11)).log,
      humanRun(runCfg('tracking', 15000, 11)).log,
      humanRun(runCfg('clusters', CLUSTERS_CAP_MS, 11)).log,
      perfectRun(runCfg('gridshot', 15000, 3), 123.4567).log,
      arcadeRun(arcadeRunCfg('gridshot', 15000, 4, 'score')).log,
      arcadeRun(arcadeRunCfg('tracking', 15000, 4, 'knockout'), 9000).log,
    ];
    for (const log of logs) {
      const bytes = encodeLog(log)!;
      expect(bytes).not.toBeNull();
      expect(encodeLog(decodeLog(bytes))).toEqual(bytes);
    }
    // The plain ones are AVL1 and the arcade ones AVL2, as before.
    expect(logs.map((l) => magicOf(encodeLog(l)!))).toEqual(['AVL1', 'AVL1', 'AVL1', 'AVL1', 'AVL1', 'AVL2', 'AVL2']);
  });
});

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

/** Zig-zag, written here independently of the module under test. */
const zz = (v: number): number => (v >= 0 ? v * 2 : -v * 2 - 1);

/** A log of raw events: [t, kind, dx, dy]. */
function rawLog(cfg: RunConfig, evs: readonly [t: number, kind: number, dx: number, dy: number][]): RunLog {
  return {
    cfg,
    n: evs.length,
    t: Float64Array.from(evs, (e) => e[0]),
    dx: Int32Array.from(evs, (e) => e[2]),
    dy: Int32Array.from(evs, (e) => e[3]),
    kind: Uint8Array.from(evs, (e) => e[1]),
  };
}

const magicOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes.subarray(0, 4));

describe('AVL1 stays as it was', () => {
  // SHA-256 of each log's encoding, taken from encodeLog before arcade logs existed.
  const PINNED: [name: string, log: () => RunLog, sha: string][] = [
    ['mouseNoise', () => mouseNoise(1000, 5000, 40), '54a75fb71c6879f0e56b87bb70ad1cfdfedf87936cebcff3eb8de26b9110ef1c'],
    ['gridshot', () => humanRun(runCfg('gridshot', 15000, 11)).log, 'd276fa0c4fd560e7cca284c916ed9417f2ae9288e3d3816b79b3e57c4d8e8408'],
    ['flicks', () => humanRun(runCfg('flicks', 15000, 11)).log, 'e4c2e25a16954eb1f898c00c03fb9fbfcfbe40389c440846c3f8d9c4be3074cd'],
    ['precision', () => humanRun(runCfg('precision', 15000, 11)).log, '2b970a2d02a219b385231a77384a38d0ea611c741ad60dcb9826766fa0d088af'],
    ['tracking', () => humanRun(runCfg('tracking', 15000, 11)).log, 'b4879f58cd970546a8c8fc135086409db6e77c25bc26fc06da81eb21b1926197'],
    ['clusters', () => humanRun(runCfg('clusters', CLUSTERS_CAP_MS, 11)).log, '800ad5981b07b8300f0c64a590e4e5c2bdd2a3c6c36cf7e39004a646f6e8a112'],
    ['perfectRun', () => perfectRun(runCfg('gridshot', 15000, 3), 123.4567).log, 'aeea390d5dd602e5d5bb8840d833e787f9950761dbe74932172caa24389fe431'],
  ];

  it.each(PINNED)('a plain log still encodes byte-identical AVL1: %s', (_name, log, sha) => {
    const bytes = encodeLog(log());
    expect(bytes).not.toBeNull();
    expect(magicOf(bytes!)).toBe('AVL1');
    expect(createHash('sha256').update(bytes!).digest('hex')).toBe(sha);
  });

  it('a plain log encodes to the AVL1 layout, byte for byte', () => {
    const log = logOf([[0.5, 0, 300, -20], [1.25, 1], [9, 0, -1, 1]]);
    const want = blob(JSON.stringify(CFG), [...varuint(3), ...varuint(500 * 2), ...varuint(zz(300)), ...varuint(zz(-20)), ...varuint(750 * 2 + 1), ...varuint(7750 * 2), ...varuint(zz(-1)), ...varuint(zz(1))]);
    expect(encodeLog(log)).toEqual(want);
  });

  it('AVL1 bytes never decode a kind above 1', () => {
    const cfg = JSON.stringify(CFG);
    // Every head of one byte, with a move's dx and dy after it when it reads as a move.
    for (let head = 0; head < 128; head++) {
      const back = decodeLog(blob(cfg, [1, head, ...(head % 2 === 0 ? [0, 0] : [])]));
      expect(back.kind[0], `head ${head}`).toBe(head % 2);
    }
    // Random events of one-byte varints (an arcade log's heads among them): whatever decodes holds kinds 0 and 1 alone.
    const rand = mulberry32(17);
    let decoded = 0;
    for (let k = 0; k < 2000; k++) {
      const rest = Array.from({ length: 1 + Math.floor(rand() * 12) }, () => Math.floor(rand() * 128));
      try {
        const back = decodeLog(blob(cfg, [1 + Math.floor(rand() * 4), ...rest]));
        decoded++;
        for (let i = 0; i < back.n; i++) expect(back.kind[i]).toBeLessThanOrEqual(1);
      } catch (e) {
        expect(e).toBeInstanceOf(LogFormatError);
      }
    }
    expect(decoded).toBeGreaterThan(0);
  });
});

describe('AVL2: arcade logs', () => {
  const ARC = arcadeRunCfg('gridshot', 20000, 7, 'knockout');
  const atk: Incoming = { from: 1, seq: 2, kind: 'rush', level: 2, sentMs: 1234 };

  it('the arcade magic is AVL1 with its version byte changed', () => {
    expect(WIRE_MAGIC_ARCADE).toBe('AVL2');
  });

  it('an arcade log round-trips through AVL2 with every event kind', () => {
    const cases = [
      ['gridshot', 'knockout'],
      ['flicks', 'knockout'],
      ['precision', 'knockout'],
      ['tracking', 'knockout'],
      ['clusters', 'score'],
      ['gridshot', 'score'],
    ] as const;
    for (const [drill, win] of cases) {
      const cfg = arcadeRunCfg(drill, drill === 'clusters' ? CLUSTERS_CAP_MS : 20000, 7, win, 1, 4);
      const { log, result } = arcadeRun(cfg, win === 'knockout' ? 15000 : null);
      const kinds = new Set(log.kind);
      for (const k of win === 'knockout' ? [0, 1, 2, 3, 4] : [0, 1, 2, 3]) if (drill !== 'tracking' || k !== 1) expect(kinds.has(k), `${drill} ${win} kind ${k}`).toBe(true);
      const bytes = encodeLog(log);
      expect(bytes, `${drill} ${win}`).not.toBeNull();
      expect(magicOf(bytes!)).toBe('AVL2');
      const back = decodeLog(bytes!);
      expectSameLog(back, log);
      expect(replay(back)).toStrictEqual(result);
      if (win === 'knockout') expect(result.standing).toBeTypeOf('number');
    }
  });

  it('lays out AVL2 events as dtUs * 8 + kind, then dx and dy after a move or an incoming, dx after a target, nothing after a down or a stop', () => {
    const [adx, ady] = packIncoming(atk);
    const log = rawLog(ARC, [[0.5, 0, 300, -20], [1.25, 1, 0, 0], [2, 2, 2, 0], [3, 3, adx, ady], [9, 4, 0, 0]]);
    const want = blob(
      JSON.stringify(ARC),
      [
        ...varuint(5),
        ...varuint(500 * 8 + 0), ...varuint(zz(300)), ...varuint(zz(-20)),
        ...varuint(750 * 8 + 1),
        ...varuint(750 * 8 + 2), ...varuint(zz(2)),
        ...varuint(1000 * 8 + 3), ...varuint(zz(adx)), ...varuint(zz(ady)),
        ...varuint(6000 * 8 + 4),
      ],
      'AVL2',
    );
    expect(encodeLog(log)).toEqual(want);
    expectSameLog(decodeLog(want), log);
  });

  it('a config with arcade writes AVL2 even with moves and clicks alone', () => {
    const log = logOf([[0.5, 0, 3, 4], [1, 1]], ARC);
    const bytes = encodeLog(log)!;
    expect(magicOf(bytes)).toBe('AVL2');
    expectSameLog(decodeLog(bytes), log);
  });

  it('decodeLog refuses AVL2 bytes whose cfg has no arcade, and AVL1 bytes whose cfg has one', () => {
    expect(decodeLog(blob(JSON.stringify(ARC), [0], 'AVL2')).n).toBe(0);
    expect(decodeLog(blob(JSON.stringify(CFG), [0], 'AVL1')).n).toBe(0);
    expect(() => decodeLog(blob(JSON.stringify(CFG), [0], 'AVL2'))).toThrow(LogFormatError);
    expect(() => decodeLog(blob(JSON.stringify(ARC), [0], 'AVL1'))).toThrow(LogFormatError);
    // arcade: null is no arcade config, and is still a key an AVL1 cfg may not have.
    expect(() => decodeLog(blob(JSON.stringify({ ...CFG, arcade: null }), [0], 'AVL2'))).toThrow(LogFormatError);
    expect(() => decodeLog(blob(JSON.stringify({ ...CFG, arcade: null }), [0], 'AVL1'))).toThrow(LogFormatError);
    expect(() => decodeLog(blob(JSON.stringify({ ...CFG, arcade: [] }), [0], 'AVL2'))).toThrow(LogFormatError);
    // A version byte that is neither.
    expect(() => decodeLog(blob(JSON.stringify(ARC), [0], 'AVL3'))).toThrow(LogFormatError);
    expect(() => decodeLog(blob(JSON.stringify(ARC), [0], 'AVL0'))).toThrow(LogFormatError);
  });

  it('decodeLog refuses an AVL2 kind above 4', () => {
    const cfg = JSON.stringify(ARC);
    for (const k of [0, 1, 4]) expect(decodeLog(blob(cfg, [1, 8 + k, ...(k === 0 ? [0, 0] : [])], 'AVL2')).kind[0]).toBe(k);
    for (const k of [5, 6, 7]) expect(() => decodeLog(blob(cfg, [1, 8 + k], 'AVL2')), `kind ${k}`).toThrow(LogFormatError);
  });

  it('encodeLog refuses a kind without its format: 2 to 4 without arcade, 5 or more with it', () => {
    for (const k of [2, 3, 4]) expect(encodeLog(rawLog(CFG, [[1, k, 0, 0]])), `kind ${k}`).toBeNull();
    for (const k of [5, 7, 255]) expect(encodeLog(rawLog(ARC, [[1, k, 0, 0]])), `kind ${k}`).toBeNull();
    for (const k of [0, 1, 2, 3, 4]) expect(encodeLog(rawLog(ARC, [[1, k, 0, 0]])), `kind ${k}`).not.toBeNull();
  });

  it('encodeLog refuses what would not round-trip: dx or dy on a down or a stop, dy on a target', () => {
    for (const cfg of [CFG, ARC]) {
      expect(encodeLog(rawLog(cfg, [[1, 1, 1, 0]]))).toBeNull();
      expect(encodeLog(rawLog(cfg, [[1, 1, 0, -1]]))).toBeNull();
    }
    expect(encodeLog(rawLog(ARC, [[1, 4, 1, 0]]))).toBeNull();
    expect(encodeLog(rawLog(ARC, [[1, 4, 0, 1]]))).toBeNull();
    expect(encodeLog(rawLog(ARC, [[1, 2, 1, 1]]))).toBeNull();
    expect(encodeLog(rawLog(ARC, [[1, 2, -3, 0]]))).not.toBeNull();
  });

  it('encodeLog refuses an arcade key that is no object', () => {
    for (const arcade of [null, 1, 'score', []]) expect(encodeLog(rawLog({ ...CFG, arcade } as unknown as RunConfig, [[1, 1, 0, 0]])), JSON.stringify(arcade)).toBeNull();
  });

  it('refuses a gap of 2^32 µs or more in AVL2', () => {
    expect(encodeLog(rawLog(ARC, [[(2 ** 32 - 1) / 1000, 1, 0, 0]]))).not.toBeNull();
    expect(encodeLog(rawLog(ARC, [[2 ** 32 / 1000, 1, 0, 0]]))).toBeNull();
  });

  it('every proper prefix of an AVL2 blob, and one trailing byte, throw LogFormatError', () => {
    const [adx, ady] = packIncoming(atk);
    const small = encodeLog(rawLog(ARC, [[0.5, 0, 300, -20], [1.25, 1, 0, 0], [2, 2, 2, 0], [3, 3, adx, ady], [9, 4, 0, 0]]))!;
    expect(decodeLog(small).n).toBe(5);
    for (let len = 0; len < small.length; len++) expect(() => decodeLog(small.subarray(0, len)), `prefix ${len}`).toThrow(LogFormatError);
    const long = new Uint8Array(small.length + 1);
    long.set(small);
    expect(() => decodeLog(long)).toThrow(LogFormatError);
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
    // The switching drills count no misses: hits = shots = kills.
    if (drill === 'switchtrack' || drill === 'switchflick') expect(result.hits).toBe(result.shots);
    else expect(result.hits).toBeLessThan(result.shots);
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

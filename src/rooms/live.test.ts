import { describe, expect, it } from 'vitest';
import { REACT_GAP_MS } from './constants';
import { coalesce, liveAccepted, liveIntervalMs, liveKey, LiveThrottle, ReactGate, reactAccepted, REACTIONS } from './live';

describe('liveIntervalMs', () => {
  it('scales with the roster', () => {
    expect(liveIntervalMs(2)).toBe(1000);
    expect(liveIntervalMs(3)).toBe(1500);
    expect(liveIntervalMs(8)).toBe(4000);
  });
});

describe('LiveThrottle', () => {
  it('sends a changed score at most once per interval', () => {
    const t = new LiveThrottle(1000);
    expect(t.offer(10, 0)).toBe(true);
    expect(t.offer(20, 500)).toBe(false); // within the interval
    expect(t.offer(20, 999)).toBe(false);
    expect(t.offer(20, 1000)).toBe(true);
    expect(t.offer(20, 2500)).toBe(false); // unchanged
    expect(t.offer(20, 9000)).toBe(false);
    expect(t.offer(30, 9000)).toBe(true);
  });

  it('last sends a changed final score once', () => {
    const t = new LiveThrottle(1000);
    expect(t.offer(10, 0)).toBe(true);
    expect(t.offer(15, 100)).toBe(false);
    expect(t.last(15)).toBe(true);
    expect(t.last(15)).toBe(false);
    const u = new LiveThrottle(1000);
    expect(u.offer(10, 0)).toBe(true);
    expect(u.last(10)).toBe(false);
  });

  it('throttles any key: an arcade message whose hp changed with the same score is a change', () => {
    const t = new LiveThrottle<number | string>(1000);
    expect(t.offer('10|100|0', 0)).toBe(true);
    expect(t.offer('10|100|0', 1500)).toBe(false);
    expect(t.offer('10|95|0', 1500)).toBe(true);
    expect(t.offer('10|0|1', 1600)).toBe(false);
    expect(t.last('10|0|1')).toBe(true);
  });

  it('liveKey: the score alone for a classic message; score, hp and ko for an arcade one', () => {
    expect(liveKey(12)).toBe(12);
    expect(liveKey(12, { hp: 40, ko: false })).toBe('12|40|0');
    expect(liveKey(12, { hp: 0, ko: true })).toBe('12|0|1');
    expect(liveKey(12, { ko: false })).toBe('12||0');
    expect(liveKey(12, { hp: 40, ko: false })).not.toBe(liveKey(12, { hp: 39, ko: false }));
  });
});

describe('liveAccepted', () => {
  const round = { round: 2, roster: ['a', 'b'] };
  it('keeps a good message', () => {
    expect(liveAccepted({ uid: 'a', round: 2, score: 1200 }, round)).toEqual({ uid: 'a', round: 2, score: 1200 });
  });
  it('holds a finite score to 0..1e7', () => {
    expect(liveAccepted({ uid: 'a', round: 2, score: 1e300 }, round)).toEqual({ uid: 'a', round: 2, score: 1e7 });
    expect(liveAccepted({ uid: 'a', round: 2, score: -5 }, round)).toEqual({ uid: 'a', round: 2, score: 0 });
    expect(liveAccepted({ uid: 'a', round: 2, score: 12.5 }, round)).toEqual({ uid: 'a', round: 2, score: 12.5 });
  });

  it('liveAccepted keeps hp 0..100 and ko, drops bad ones, and stays valid without them', () => {
    const base = { uid: 'a', round: 2, score: 10 };
    expect(liveAccepted({ ...base, hp: 64.5, ko: false }, round)).toEqual({ ...base, hp: 64.5, ko: false });
    expect(liveAccepted({ ...base, hp: 0, ko: true }, round)).toEqual({ ...base, hp: 0, ko: true });
    // held to 0..100
    expect(liveAccepted({ ...base, hp: 250 }, round)).toEqual({ ...base, hp: 100 });
    expect(liveAccepted({ ...base, hp: -3 }, round)).toEqual({ ...base, hp: 0 });
    // a bad field is dropped; the message stays
    for (const hp of [NaN, Infinity, -Infinity, '50', null, true, {}]) {
      const m = liveAccepted({ ...base, hp, ko: true }, round);
      expect(m).toEqual({ ...base, ko: true });
      expect(m).not.toHaveProperty('hp');
    }
    for (const ko of ['true', 1, 0, null, {}]) {
      const m = liveAccepted({ ...base, hp: 20, ko }, round);
      expect(m).toEqual({ ...base, hp: 20 });
      expect(m).not.toHaveProperty('ko');
    }
    // without them: as before, no extra keys
    const plain = liveAccepted(base, round);
    expect(plain).toEqual(base);
    expect(Object.keys(plain!).sort()).toEqual(['round', 'score', 'uid']);
    // a bad score still drops the whole message
    expect(liveAccepted({ ...base, score: NaN, hp: 50, ko: false }, round)).toBeNull();
  });

  it('drops a uid off the roster, an old round, NaN and a string score', () => {
    expect(liveAccepted({ uid: 'c', round: 2, score: 1 }, round)).toBeNull();
    expect(liveAccepted({ uid: 'a', round: 1, score: 1 }, round)).toBeNull();
    expect(liveAccepted({ uid: 'a', round: 2, score: NaN }, round)).toBeNull();
    expect(liveAccepted({ uid: 'a', round: 2, score: '5' }, round)).toBeNull();
    expect(liveAccepted({ uid: 'a', round: 2, score: Infinity }, round)).toBeNull();
    expect(liveAccepted({ uid: 'a', round: 2, score: 1 }, null)).toBeNull();
    expect(liveAccepted(null, round)).toBeNull();
    expect(liveAccepted('x', round)).toBeNull();
  });
});

describe('reactAccepted', () => {
  it('keeps the fixed list', () => {
    expect(REACTIONS).toEqual(['glhf', 'gg', 'nice', 'wp']);
    expect(reactAccepted({ uid: 'a', r: 'gg' }, ['a', 'b'])).toEqual({ uid: 'a', r: 'gg' });
  });
  it('drops lol and a non-member', () => {
    expect(reactAccepted({ uid: 'a', r: 'lol' }, ['a', 'b'])).toBeNull();
    expect(reactAccepted({ uid: 'z', r: 'gg' }, ['a', 'b'])).toBeNull();
    expect(reactAccepted({ uid: 'a', r: 'toString' }, ['a'])).toBeNull();
    expect(reactAccepted(undefined, ['a'])).toBeNull();
  });
});

describe('ReactGate', () => {
  it('allows one per gap per uid', () => {
    expect(REACT_GAP_MS).toBe(2000);
    const g = new ReactGate();
    expect(g.allow('a', 0)).toBe(true);
    expect(g.allow('a', 1999)).toBe(false);
    expect(g.allow('b', 1999)).toBe(true);
    expect(g.allow('a', 2000)).toBe(true);
  });
});

describe('coalesce', () => {
  const deferred = () => {
    let resolve!: () => void;
    let reject!: (e: unknown) => void;
    const p = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
    return { p, resolve, reject };
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('five calls while one read runs give exactly two reads', async () => {
    const runs: ReturnType<typeof deferred>[] = [];
    const go = coalesce(() => { const d = deferred(); runs.push(d); return d.p; });
    go();
    for (let i = 0; i < 5; i++) go();
    expect(runs.length).toBe(1);
    runs[0].resolve();
    await flush();
    expect(runs.length).toBe(2);
    runs[1].resolve();
    await flush();
    expect(runs.length).toBe(2);
    go(); // idle again: a fresh read
    expect(runs.length).toBe(3);
  });

  it('a rejected read still runs the queued one', async () => {
    const runs: ReturnType<typeof deferred>[] = [];
    const go = coalesce(() => { const d = deferred(); runs.push(d); return d.p; });
    go();
    go();
    runs[0].reject(new Error('down'));
    await flush();
    expect(runs.length).toBe(2);
  });

  it('a read that throws synchronously does not jam it', async () => {
    let n = 0;
    const go = coalesce(() => { n++; if (n === 1) throw new Error('sync'); return Promise.resolve(); });
    go();
    await flush();
    go();
    await flush();
    expect(n).toBe(2);
  });
});

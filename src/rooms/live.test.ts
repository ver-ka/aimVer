import { describe, expect, it } from 'vitest';
import { REACT_GAP_MS } from './constants';
import { coalesce, liveAccepted, liveIntervalMs, LiveThrottle, ReactGate, reactAccepted, REACTIONS } from './live';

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

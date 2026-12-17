import { describe, expect, it } from 'vitest';
import { POP_GROWTH, POP_MS, POP_OPACITY, PopTimes, popOpacity, popScale } from './pop';

describe('popScale', () => {
  it('grows from 1 to POP_GROWTH over POP_MS, never past it', () => {
    expect(POP_GROWTH).toBe(1.6);
    expect(POP_MS).toBe(120);
    expect(popScale(0)).toBe(1);
    expect(popScale(POP_MS)).toBeCloseTo(POP_GROWTH, 12);
    expect(popScale(POP_MS * 5)).toBeCloseTo(POP_GROWTH, 12);
    let prev = popScale(0);
    for (let a = 10; a <= POP_MS; a += 10) {
      const s = popScale(a);
      expect(s).toBeGreaterThan(prev);
      prev = s;
    }
  });
  it('treats a negative age as just started', () => {
    expect(popScale(-5)).toBe(1);
  });
});

describe('popOpacity', () => {
  it('fades from POP_OPACITY to fully transparent at POP_MS', () => {
    expect(popOpacity(0)).toBe(POP_OPACITY);
    expect(popOpacity(POP_MS / 2)).toBeCloseTo(POP_OPACITY / 2, 12);
    expect(popOpacity(POP_MS)).toBe(0);
    expect(popOpacity(POP_MS + 1)).toBe(0);
  });
  it('is transparent before it starts', () => {
    expect(popOpacity(-1)).toBe(0);
  });
});

describe('PopTimes', () => {
  it('starts with every slot idle', () => {
    const p = new PopTimes(8);
    for (let i = 0; i < 8; i++) expect(p.live(i, 0)).toBe(false);
  });
  it('claims slots round-robin, reusing the oldest once all are taken', () => {
    const p = new PopTimes(3);
    expect([p.claim(10), p.claim(20), p.claim(30), p.claim(40), p.claim(50)]).toEqual([0, 1, 2, 0, 1]);
    expect(p.age(0, 60)).toBe(20);
    expect(p.age(1, 60)).toBe(10);
    expect(p.age(2, 60)).toBe(30);
  });
  it('a slot is live from its claim until POP_MS later', () => {
    const p = new PopTimes(8);
    const i = p.claim(1000);
    expect(p.live(i, 1000)).toBe(true);
    expect(p.live(i, 1000 + POP_MS - 1)).toBe(true);
    expect(p.live(i, 1000 + POP_MS)).toBe(false);
    expect(p.live(i, 999)).toBe(false);
  });
});

describe('PopTimes with its own duration', () => {
  it('stays live for the duration given', () => {
    const p = new PopTimes(2, 1000);
    const i = p.claim(0);
    expect(p.live(i, 999)).toBe(true);
    expect(p.live(i, 1000)).toBe(false);
    expect(new PopTimes(1).ms).toBe(POP_MS);
  });

  it('reset ends every slot at once', () => {
    const p = new PopTimes(2, 1000);
    const a = p.claim(0);
    const b = p.claim(10);
    p.reset();
    expect(p.live(a, 20)).toBe(false);
    expect(p.live(b, 20)).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { aspectOf, renderSize } from './view';

describe('renderSize', () => {
  it('uses css size at dpr 1', () => {
    expect(renderSize(1000, 500, 1)).toEqual({ w: 1000, h: 500 });
  });
  it('caps dpr at 2', () => {
    expect(renderSize(1000, 500, 3)).toEqual({ w: 2000, h: 1000 });
  });
  it('is at least 1 each way', () => {
    expect(renderSize(0, 0, 1)).toEqual({ w: 1, h: 1 });
  });
  it('rounds fractional sizes', () => {
    expect(renderSize(100.4, 50.6, 1.5)).toEqual({ w: 151, h: 76 });
  });
});

describe('aspectOf', () => {
  it('is width over height', () => {
    expect(aspectOf(1920, 1080)).toBeCloseTo(16 / 9);
  });
  it('follows a resize rather than the old value', () => {
    const before = aspectOf(1920, 1080);
    const after = aspectOf(1280, 1024);
    expect(after).toBe(1.25);
    expect(after).not.toBeCloseTo(before);
  });
  it('guards a zero height', () => {
    expect(aspectOf(100, 0)).toBe(100);
  });
  it('guards a zero width', () => {
    expect(aspectOf(0, 100)).toBe(0.01);
    expect(aspectOf(0, 0)).toBe(1);
  });
});

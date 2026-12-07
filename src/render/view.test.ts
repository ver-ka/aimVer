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
  it('renderSize scales after the dpr cap', () => {
    expect(renderSize(1280, 720, 3, 0.5)).toEqual({ w: 1280, h: 720 });
    expect(renderSize(1280, 720, 1, 0.5)).toEqual({ w: 640, h: 360 });
    expect(renderSize(1280, 720, 1, 1)).toEqual(renderSize(1280, 720, 1));
  });
  it('scale 0.75 rounds', () => {
    expect(renderSize(1281, 721, 1, 0.75)).toEqual({ w: 961, h: 541 }); // 960.75, 540.75
    expect(renderSize(1000, 500, 1.5, 0.75)).toEqual({ w: 1125, h: 563 }); // 562.5 rounds up
  });
  it('a scaled size is still at least 1 each way', () => {
    expect(renderSize(0, 1, 2, 0.5)).toEqual({ w: 1, h: 1 });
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

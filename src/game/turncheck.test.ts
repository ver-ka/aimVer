import { describe, expect, it } from 'vitest';
import { degPerCount } from '../sens';
import { Run } from '../sim';
import { formatSteps, stepsOf, TurnCheck } from './turncheck';

const DPI = 800;
const CM360 = 34;
const K = degPerCount(CM360, DPI);
/** Whole counts nearest one full turn at CM360 and DPI. */
const TURN = Math.round(360 / K);

describe('TurnCheck', () => {
  it('turns exactly as a run does, counts and all', () => {
    const check = new TurnCheck(K, DPI);
    const run = new Run({ drill: 'gridshot', seed: 1, durationMs: 60_000, degPerCount: K });
    const moves: [number, number][] = [
      [120, -40],
      [-3.4, 2.6],
      [NaN, 7],
      [9999, -99999],
      [-50000, 12345],
      [0.5, -0.5],
    ];
    let counts = 0;
    for (const [dx, dy] of moves) {
      check.move(dx, dy);
      run.move(0, dx, dy);
      counts += Number.isNaN(dx) ? 0 : Math.round(dx);
    }
    expect(check.aim.yaw).toBe(run.aim.yaw);
    expect(check.aim.pitch).toBe(run.aim.pitch);
    expect(check.counts).toBe(counts);
  });

  it('shows one cm/360 of counts as 360 degrees and that many cm', () => {
    const check = new TurnCheck(K, DPI);
    for (let i = 0; i < 107; i++) check.move(100, 0);
    check.move(TURN - 10700, 0);
    expect(check.counts).toBe(TURN);
    expect(formatSteps(stepsOf(check.turned(), 1), 1)).toBe('360.0');
    expect(formatSteps(stepsOf(check.cm(), 2), 2)).toBe(CM360.toFixed(2));
  });

  it('is unwrapped and signed: two turns right are 720, one left is -360', () => {
    const right = new TurnCheck(K, DPI);
    right.move(TURN, 0);
    right.move(TURN, 0);
    expect(formatSteps(stepsOf(right.turned(), 1), 1)).toBe('720.0');
    const left = new TurnCheck(K, DPI);
    left.move(-TURN, 0);
    expect(formatSteps(stepsOf(left.turned(), 1), 1)).toBe('-360.0');
    expect(left.counts).toBe(-TURN);
    expect(formatSteps(stepsOf(left.cm(), 2), 2)).toBe((-CM360).toFixed(2));
  });

  it('vertical counts turn pitch, clamped, and never count', () => {
    const check = new TurnCheck(K, DPI);
    check.move(0, -100);
    expect(check.aim.pitch).toBeCloseTo(100 * K, 12);
    check.move(0, -1e6);
    expect(check.aim.pitch).toBe(89);
    expect(check.counts).toBe(0);
    expect(check.turned()).toBe(0);
  });

  it('reset zeroes the turn, the counts and the aim', () => {
    const check = new TurnCheck(K, DPI);
    check.move(TURN, 300);
    check.reset();
    expect(check.aim).toEqual({ yaw: 0, pitch: 0 });
    expect(check.counts).toBe(0);
    expect(formatSteps(stepsOf(check.turned(), 1), 1)).toBe('0.0');
    expect(formatSteps(stepsOf(check.cm(), 2), 2)).toBe('0.00');
    check.move(-TURN, 0);
    expect(formatSteps(stepsOf(check.turned(), 1), 1)).toBe('-360.0');
  });
});

describe('stepsOf and formatSteps', () => {
  it('never show negative zero', () => {
    expect(formatSteps(stepsOf(-0.04, 1), 1)).toBe('0.0');
    expect(formatSteps(stepsOf(-0, 2), 2)).toBe('0.00');
    expect(formatSteps(stepsOf(-0.05, 1), 1)).toBe('0.0');
    expect(formatSteps(stepsOf(-0.06, 1), 1)).toBe('-0.1');
  });

  it('round to the step', () => {
    expect(stepsOf(359.96, 1)).toBe(3600);
    expect(formatSteps(stepsOf(33.999, 2), 2)).toBe('34.00');
    expect(formatSteps(stepsOf(12.3, 1), 1)).toBe('12.3');
  });
});

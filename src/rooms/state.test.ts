import { describe, expect, it } from 'vitest';
import { phaseOf } from './state';
import type { Standing } from './score';

const st = (wins: number[]): Standing[] => wins.map((w, i) => ({ userId: `u${i}`, wins: w, points: 0, best: 0 }));

describe('phaseOf', () => {
  it('follows the rounds and the match', () => {
    expect(phaseOf('one', [], st([0, 0]))).toBe('lobby');
    expect(phaseOf('ft3', [{ closed: true }, { closed: false }], st([1, 0]))).toBe('round');
    expect(phaseOf('one', [{ closed: true }], st([1, 0]))).toBe('over');
    expect(phaseOf('ft3', [{ closed: true }, { closed: true }, { closed: true }], st([2, 1]))).toBe('between');
    expect(phaseOf('ft3', [{ closed: true }, { closed: true }, { closed: true }], st([3, 0]))).toBe('over');
  });
});

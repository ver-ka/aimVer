import { describe, expect, it } from 'vitest';
import { previewAllowed } from './preview';

// A drill card plays its clip only where it helps: never with reduced motion, nor on a device that cannot hover.
describe('previewAllowed', () => {
  it('allows a preview when neither query matches', () => {
    expect(previewAllowed(() => false)).toBe(true);
  });

  it('keeps the still with reduced motion', () => {
    expect(previewAllowed((q) => q.includes('reduce'))).toBe(false);
  });

  it('keeps the still on a device without hover', () => {
    expect(previewAllowed((q) => q.includes('hover: none'))).toBe(false);
  });

  it('asks the two queries as written', () => {
    const asked: string[] = [];
    previewAllowed((q) => {
      asked.push(q);
      return false;
    });
    expect(asked.sort()).toEqual(['(hover: none)', '(prefers-reduced-motion: reduce)']);
  });
});

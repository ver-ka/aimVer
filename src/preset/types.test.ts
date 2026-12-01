import { describe, expect, it } from 'vitest';
import { MAX_PRESETS, MAX_STEPS, NAME_MAX, PRESET_MAX_MS, STEP_MAX_MS, STEP_MIN_MS } from './types';

describe('limits', () => {
  it('match the spec', () => {
    expect([STEP_MIN_MS, STEP_MAX_MS, PRESET_MAX_MS, MAX_STEPS, NAME_MAX, MAX_PRESETS]).toEqual([5000, 120000, 600000, 12, 32, 50]);
  });
});

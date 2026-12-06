import { describe, expect, it } from 'vitest';
import { clientAllowance } from './limits';

const DAY = 86_400_000;
const DAY0 = { runs: 5000, runBytes: 3_145_728, docs: 250, docBytes: 2_097_152 };
const CAPS = { runs: 20_000, runBytes: 16_777_216, docs: 1000, docBytes: 4_194_304 };

describe('clientAllowance', () => {
  it('grows a day at a time to today\'s caps', () => {
    expect(clientAllowance(0)).toEqual(DAY0);
    expect(clientAllowance(DAY - 1)).toEqual(DAY0);
    expect(clientAllowance(DAY)).toEqual({ runs: 6000, runBytes: 4_194_304, docs: 300, docBytes: 2_359_296 });
    expect(clientAllowance(8 * DAY)).toEqual({ runs: 13_000, runBytes: 11_534_336, docs: 650, docBytes: 4_194_304 });
    expect(clientAllowance(13 * DAY)).toEqual({ runs: 18_000, runBytes: 16_777_216, docs: 900, docBytes: 4_194_304 });
    expect(clientAllowance(15 * DAY)).toEqual(CAPS);
    expect(clientAllowance(400 * DAY)).toEqual(CAPS);
    expect(clientAllowance(-5000)).toEqual(DAY0);
  });
});

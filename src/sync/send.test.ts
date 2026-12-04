import { afterEach, describe, expect, it, vi } from 'vitest';
import { withPresets } from './meta';
import { FRAME_WAIT_MS, yieldToPage } from './send';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('yieldToPage', () => {
  it('does not wait on a frame in a hidden document', async () => {
    const frame = vi.fn();
    vi.stubGlobal('requestAnimationFrame', frame);
    vi.stubGlobal('document', { visibilityState: 'hidden' });
    const t = performance.now();
    await yieldToPage();
    expect(performance.now() - t).toBeLessThan(FRAME_WAIT_MS);
    expect(frame).not.toHaveBeenCalled();
  });

  it('waits for a frame at most FRAME_WAIT_MS when none comes', async () => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('document', { visibilityState: 'visible' });
    const t = performance.now();
    await yieldToPage();
    const took = performance.now() - t;
    expect(took).toBeGreaterThanOrEqual(FRAME_WAIT_MS - 5);
    expect(took).toBeLessThan(FRAME_WAIT_MS + 200);
  });

  it('goes on after the frame when one comes', async () => {
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 5));
    vi.stubGlobal('document', { visibilityState: 'visible' });
    const t = performance.now();
    await yieldToPage();
    expect(performance.now() - t).toBeLessThan(FRAME_WAIT_MS);
  });
});

describe('withPresets', () => {
  it('runs one at a time, in the order asked, past one that fails', async () => {
    const seen: string[] = [];
    const step = (name: string, ms: number, fail = false) =>
      withPresets(async () => {
        seen.push(`${name} in`);
        await new Promise((r) => setTimeout(r, ms));
        seen.push(`${name} out`);
        if (fail) throw new Error(name);
      });
    const a = step('a', 20, true);
    const b = step('b', 1);
    await expect(a).rejects.toThrow('a');
    await b;
    expect(seen).toEqual(['a in', 'a out', 'b in', 'b out']);
  });
});

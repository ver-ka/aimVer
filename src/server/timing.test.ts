import { describe, expect, it } from 'vitest';
import { Timings } from './timing';

describe('Timings', () => {
  it('adds each phase in the order first timed, to a tenth of a millisecond, and the total last', async () => {
    let now = 0;
    const t = new Timings(() => now);
    await t.time('guard', async () => {
      now += 1.26;
    });
    await t.time('write', async () => {
      now += 4;
    });
    // A phase timed twice (an unverified write, then nothing else) adds up.
    await t.time('guard', async () => {
      now += 1;
    });
    now += 10;
    expect(t.header()).toBe('guard;dur=2.3, write;dur=4, total;dur=16.3');
  });

  it('a phase that throws is still timed, and the throw passes on', async () => {
    let now = 0;
    const t = new Timings(() => now);
    await expect(
      t.time('replay', async () => {
        now += 2;
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(t.header()).toBe('replay;dur=2, total;dur=2');
  });
});

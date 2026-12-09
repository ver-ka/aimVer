import { describe, expect, it } from 'vitest';
import { CLOCK_SAMPLES, ClockSync } from './clock';

describe('ClockSync', () => {
  it('takes the shortest round trip', () => {
    const c = new ClockSync();
    // serverNow, sentAt, receivedAt; offsets differ per sample so the pick shows
    c.sample(10_000, 0, 300); // rtt 300 -> offset 10000 + 150 - 300 = 9850
    c.sample(20_000, 1000, 1040); // rtt 40 -> offset 20000 + 20 - 1040 = 18980
    c.sample(30_000, 2000, 2120); // rtt 120 -> offset 30000 + 60 - 2120 = 27940
    expect(c.offset()).toBe(18_980);
    expect(c.now(5000)).toBe(5000 + 18_980);
  });

  it('a skewed device', () => {
    const c = new ClockSync();
    const skew = 4000; // local = server + 4000
    const serverAtSend = 1_000_000;
    const sentAt = serverAtSend + skew;
    // server answers at mid-trip, rtt 50
    c.sample(serverAtSend + 25, sentAt, sentAt + 50);
    const localLater = sentAt + 10_000;
    const serverLater = serverAtSend + 10_000;
    expect(Math.abs(c.now(localLater) - serverLater)).toBeLessThanOrEqual(30);
  });

  it('only the last five count', () => {
    expect(CLOCK_SAMPLES).toBe(5);
    const c = new ClockSync();
    c.sample(1000, 0, 10); // rtt 10, offset 995, the best but it falls out
    for (let i = 1; i <= 5; i++) c.sample(1000 * i, 0, 100); // rtt 100, offset 1000i - 50
    // kept: the five rtt-100 samples; the first equal one kept is i = 1
    expect(c.offset()).toBe(950);
  });

  it('null before a sample', () => {
    const c = new ClockSync();
    expect(c.offset()).toBeNull();
    expect(c.now(1234)).toBe(1234);
  });
});

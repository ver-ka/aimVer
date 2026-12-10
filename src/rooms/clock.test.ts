import { describe, expect, it } from 'vitest';
import { CLOCK_RTT_MAX, CLOCK_SAMPLES, ClockSync } from './clock';

describe('ClockSync', () => {
  it('takes the shortest round trip', () => {
    const c = new ClockSync();
    // serverNow, sentAt, receivedAt; offsets differ a little per sample (within the reads' delays) so the pick shows
    c.sample(10_150, 0, 300); // rtt 300 -> offset 10150 + 150 - 300 = 10000
    c.sample(11_220, 1000, 1040); // rtt 40 -> offset 11220 + 20 - 1040 = 10200
    c.sample(12_160, 2000, 2120); // rtt 120 -> offset 12160 + 60 - 2120 = 10100
    expect(c.offset()).toBe(10_200);
    expect(c.now(5000)).toBe(5000 + 10_200);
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
    for (let i = 1; i <= 5; i++) c.sample(1000 + 10 * i, 0, 100); // rtt 100, offset 950 + 10i
    // kept: the five rtt-100 samples; the first equal one kept is i = 1
    expect(c.offset()).toBe(960);
  });

  it('null before a sample', () => {
    const c = new ClockSync();
    expect(c.offset()).toBeNull();
    expect(c.now(1234)).toBe(1234);
  });
});

describe('ClockSync, a clock that jumps', () => {
  it("the server's clock moves on 30 s: the next read's offset replaces the kept one", () => {
    const c = new ClockSync();
    c.sample(10_000, 0, 20); // rtt 20 -> offset 10000 + 10 - 20 = 9990
    expect(c.offset()).toBe(9_990);
    // a slower read, 30 s later on the server: rtt 200 -> offset 50000 + 100 - 10200 = 39900
    c.sample(50_000, 10_000, 10_200);
    expect(c.offset()).toBe(39_900);
    expect(c.now(20_000)).toBe(59_900);
  });

  it("the player's own clock is set back an hour mid-session: the next read takes over", () => {
    const c = new ClockSync();
    c.sample(1_000_000, 5_000_000, 5_000_040); // offset 1000000 + 20 - 5000040 = -3999980
    // the device's clock now reads an hour less
    c.sample(1_010_000, 1_410_000, 1_410_300); // rtt 300: offset 1010000 + 150 - 1410300, an hour more than before
    expect(c.offset()).toBe(1_010_000 + 150 - 1_410_300);
  });

  it('a disagreement within both delays plus 1000 ms keeps the lowest delay', () => {
    const c = new ClockSync();
    c.sample(10_000, 0, 20); // offset 9990, rtt 20
    // offset 10000 + 300 - 1600 = 8700: 1290 off, within 20 + 600 + 1000
    c.sample(10_000, 1000, 1600);
    expect(c.offset()).toBe(9_990);
    // 1700 off with rtt 600: beyond 20 + 600 + 1000, so the kept one goes: offset 12990 + 300 - 1600 = 11690
    c.sample(12_990, 1000, 1600);
    expect(c.offset()).toBe(11_690);
  });

  it('after a jump, the samples from before it are gone, so a later fast read before the jump cannot win back', () => {
    const c = new ClockSync();
    c.sample(10_000, 0, 10); // offset 9995, rtt 10
    c.sample(50_000, 1000, 1400); // offset 50000 + 200 - 1400 = 48800, rtt 400: jump
    c.sample(51_000, 2000, 2100); // offset 51000 + 50 - 2100 = 48950, rtt 100: agrees
    expect(c.offset()).toBe(48_950);
  });
});

describe('ClockSync, a read whose round trip cannot be right', () => {
  it('a negative round trip (the device clock stepped back mid-read) is ignored', () => {
    const c = new ClockSync();
    c.sample(10_000, 0, 20); // offset 9990
    c.sample(10_000, 3_600_000, 1_000); // rtt -3599000
    expect(c.offset()).toBe(9_990);
  });

  it('an absurd round trip (stepped forward mid-read) is ignored', () => {
    const c = new ClockSync();
    c.sample(10_000, 0, 20);
    c.sample(10_000, 1000, 1000 + CLOCK_RTT_MAX + 1);
    expect(c.offset()).toBe(9_990);
    // one at the bound counts
    const d = new ClockSync();
    d.sample(10_000, 0, CLOCK_RTT_MAX);
    expect(d.offset()).toBe(10_000 + CLOCK_RTT_MAX / 2 - CLOCK_RTT_MAX);
  });

  it('with only such reads, there is no offset', () => {
    const c = new ClockSync();
    c.sample(10_000, 50, 10);
    expect(c.offset()).toBeNull();
  });
});

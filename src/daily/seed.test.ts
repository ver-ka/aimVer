import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DAILY_SECRET_MIN, dailyKey, dailySeed } from './seed';

const SECRET = 'x'.repeat(32);
const node = (secret: string, date: string) => createHmac('sha256', 'aimver-daily-v1:' + secret).update('daily.v1.' + date).digest().readUInt32BE(0);

describe('the daily seed', () => {
  it('equals node’s HMAC', async () => {
    expect(DAILY_SECRET_MIN).toBe(32);
    const key = await dailyKey(SECRET);
    for (const date of ['2026-12-09', '2027-01-01', '2028-02-29']) {
      const s = await dailySeed(key, date);
      expect(s).toBe(node(SECRET, date));
      expect(Number.isInteger(s) && s >= 0 && s < 2 ** 32).toBe(true);
    }
  });

  it('differs for the next day and for another secret', async () => {
    const s = await dailySeed(await dailyKey(SECRET), '2026-12-09');
    expect(await dailySeed(await dailyKey(SECRET), '2026-12-10')).not.toBe(s);
    expect(await dailySeed(await dailyKey('y'.repeat(32)), '2026-12-09')).not.toBe(s);
  });
});

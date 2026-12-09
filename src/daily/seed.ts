// The daily's seed: an HMAC of the date under a secret, so no one can know a day's targets before the
// server hands them out. This module holds no secret: the server passes AIMVER_DAILY_SECRET (read
// only in src/server/env.ts), and the fake its own test secret. No page, layout or use-client file
// loads it statically (seed.test.ts).

/** The shortest secret the server accepts. */
export const DAILY_SECRET_MIN = 32;

const utf8 = (s: string) => new TextEncoder().encode(s);

/** The HMAC-SHA-256 key over the UTF-8 of `aimver-daily-v1:<secret>`. */
export function dailyKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', utf8(`aimver-daily-v1:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

/** The first 4 bytes, big-endian, of the HMAC of `daily.v1.<date>`, as a uint32. */
export async function dailySeed(key: CryptoKey, date: string): Promise<number> {
  const mac = await crypto.subtle.sign('HMAC', key, utf8(`daily.v1.${date}`));
  return new DataView(mac).getUint32(0, false);
}

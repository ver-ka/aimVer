import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../sim';
import { GzipError, gunzipCapped, gzip } from './gzip';

const MIB = 1048576;

describe('gzip', () => {
  it('round-trips random bytes', async () => {
    const rand = mulberry32(5);
    const bytes = new Uint8Array(200_000).map(() => Math.floor(rand() * 256));
    const gz = await gzip(bytes);
    expect(Array.from(gz.subarray(0, 2))).toEqual([0x1f, 0x8b]);
    expect(await gunzipCapped(gz, bytes.length)).toEqual(bytes);
  });

  it('round-trips nothing', async () => {
    expect(await gunzipCapped(await gzip(new Uint8Array(0)), 0)).toEqual(new Uint8Array(0));
  });

  it('rejects once the output passes the cap', async () => {
    const gz = await gzip(new Uint8Array(16 * MIB + 1));
    await expect(gunzipCapped(gz, 16 * MIB)).rejects.toBeInstanceOf(GzipError);
  });

  it('rejects garbage and a cut stream', async () => {
    await expect(gunzipCapped(new TextEncoder().encode('not gzip at all'), MIB)).rejects.toBeInstanceOf(GzipError);
    const gz = await gzip(new Uint8Array(1000).fill(7));
    await expect(gunzipCapped(gz.subarray(0, gz.length - 4), MIB)).rejects.toBeInstanceOf(GzipError);
  });
});

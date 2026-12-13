import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { DRILL_IDS } from '../../sim';
import { CLIP_BYTES_MAX, clipSrc } from './clips';

// The files scripts/clips.mts writes (npm run clips), committed and played by the home's hero on hover.
describe('home clips', () => {
  test.each(DRILL_IDS)('%s clip is a committed MP4 under the cap', (d) => {
    const b = readFileSync(`public/previews/${d}.mp4`);
    expect(b.subarray(4, 8).toString('latin1')).toBe('ftyp');
    expect(b.length).toBeLessThanOrEqual(CLIP_BYTES_MAX);
  });

  // Its colours tagged BT.709 (the MP4's colr box, nclx: primaries, transfer, matrix 1, limited range), so every
  // browser decodes the red marker alike: untagged, Chrome took it for BT.601 and Safari for BT.709, and the
  // tinted clip came out paler than the still in one of them.
  test.each(DRILL_IDS)('%s clip is tagged BT.709, limited range', (d) => {
    const b = readFileSync(`public/previews/${d}.mp4`);
    const at = b.indexOf('colrnclx', 0, 'latin1');
    expect(at, 'a colr box of type nclx').toBeGreaterThan(0);
    const c = at + 8;
    expect([b.readUInt16BE(c), b.readUInt16BE(c + 2), b.readUInt16BE(c + 4), b[c + 6] >> 7]).toEqual([1, 1, 1, 0]);
  });

  test('a clip is served from public/previews', () => {
    for (const d of DRILL_IDS) expect(clipSrc(d)).toBe(`/previews/${d}.mp4`);
  });
});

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

  test('a clip is served from public/previews', () => {
    for (const d of DRILL_IDS) expect(clipSrc(d)).toBe(`/previews/${d}.mp4`);
  });
});

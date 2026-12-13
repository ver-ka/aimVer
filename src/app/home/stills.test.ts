import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { imageInfo } from '../../account/image';
import { MAP_STILL, STILL_BYTES_MAX, STILL_HEIGHT, STILL_NAMES, STILL_WIDTH } from '../dev/still/scene';

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

// The files scripts/stills.mts writes (npm run stills), committed and imported by src/app/home/stills.ts: the cards' and the settings map tile's.
describe('home stills', () => {
  it.each([...STILL_NAMES, MAP_STILL.file])('%s.webp: a whole, still 640 × 360 WebP within the byte cap', (name) => {
    const path = `src/app/home/stills/${name}.webp`;
    expect(existsSync(path)).toBe(true);
    const bytes = new Uint8Array(readFileSync(path));
    expect(ascii(bytes, 0, 4)).toBe('RIFF');
    expect(ascii(bytes, 8, 12)).toBe('WEBP');
    // The RIFF size covers the rest of the file: nothing cut short.
    expect(new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true) + 8).toBe(bytes.length);
    expect(bytes.length).toBeLessThanOrEqual(STILL_BYTES_MAX);
    expect(imageInfo(bytes)).toEqual({ ext: 'webp', width: STILL_WIDTH, height: STILL_HEIGHT, animated: false });
  });
});

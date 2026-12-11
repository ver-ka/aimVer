import { describe, expect, it } from 'vitest';
import { PUBLIC_GAINS } from './gains';
import { LOCAL_SOUNDS, PUBLIC_FILES, PUBLIC_SOUNDS, SOUND_CHOICES } from './library';

describe('the sound library', () => {
  it('every id is unique and SOUND_CHOICES is the public ids, the local ids, then off', () => {
    expect(SOUND_CHOICES).toEqual([...PUBLIC_SOUNDS, ...LOCAL_SOUNDS, 'off']);
    expect(new Set(SOUND_CHOICES).size).toBe(SOUND_CHOICES.length);
  });

  it('the old hit values thock, tone, click and off are all choices', () => {
    for (const old of ['thock', 'tone', 'click', 'off']) expect(SOUND_CHOICES).toContain(old);
  });

  it("every public file sound has a file and a gain; thock's gain is 1", () => {
    for (const id of PUBLIC_SOUNDS) {
      if (id in PUBLIC_FILES) expect(PUBLIC_FILES[id as keyof typeof PUBLIC_FILES]).toMatch(/\.ogg$/);
      expect(PUBLIC_GAINS[id]).toBeGreaterThan(0);
    }
    expect(PUBLIC_GAINS.thock).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';
import { PUBLIC_GAINS, SUPPORTER_GAINS } from './gains';
import { LOCAL_SOUNDS, PUBLIC_FILES, PUBLIC_SOUNDS, SOUND_CHOICES, SUPPORTER_SOUNDS, isSupporterSound } from './library';
import { loudestRms, matchGain } from './process';
import { renderArcade, renderGlass, renderSoft, renderThock } from './synth';

describe('the sound library', () => {
  it('every id is unique and SOUND_CHOICES is the public ids, the supporter ids, the local ids, then off', () => {
    expect(SOUND_CHOICES).toEqual([...PUBLIC_SOUNDS, ...SUPPORTER_SOUNDS, ...LOCAL_SOUNDS, 'off']);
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

  it('the supporter sounds are glass, arcade and soft, and only they are supporter sounds', () => {
    expect(SUPPORTER_SOUNDS).toEqual(['glass', 'arcade', 'soft']);
    expect(SOUND_CHOICES.filter(isSupporterSound)).toEqual(['glass', 'arcade', 'soft']);
  });

  it("each supporter sound's gain matches it to thock's loudness as scripts/sfx.mts measures it", () => {
    const rate = 48000;
    const ref = loudestRms(renderThock(rate), rate);
    const renders = { glass: renderGlass, arcade: renderArcade, soft: renderSoft };
    for (const id of SUPPORTER_SOUNDS) {
      const want = matchGain(loudestRms(renders[id](rate), rate), ref).gain;
      expect(SUPPORTER_GAINS[id]).toBeCloseTo(want, 3);
      expect(SUPPORTER_GAINS[id]).toBeLessThanOrEqual(1);
    }
  });
});

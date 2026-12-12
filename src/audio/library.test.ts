import { describe, expect, it } from 'vitest';
import { PUBLIC_GAINS, SUPPORTER_GAINS } from './gains';
import { LOCAL_SOUNDS, PUBLIC_FILES, PUBLIC_SOUNDS, SOUND_CHOICES, SUPPORTER_SOUNDS, isSupporterSound } from './library';
import { loudestRms, matchGain } from './process';
import {
  renderArcade,
  renderBlop,
  renderBoom,
  renderChime,
  renderClick,
  renderGlass,
  renderPunch,
  renderSnap,
  renderSoft,
  renderThock,
  renderZip,
} from './synth';
import { SUPPORTER_SYNTHS, SYNTHS } from './synths';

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

  it('each supporter synth id plays its own render, and every supporter sound is one', () => {
    expect(Object.keys(SUPPORTER_SYNTHS)).toEqual([...SUPPORTER_SOUNDS]);
    expect(SUPPORTER_SYNTHS.glass).toBe(renderGlass);
    expect(SUPPORTER_SYNTHS.arcade).toBe(renderArcade);
    expect(SUPPORTER_SYNTHS.soft).toBe(renderSoft);
  });

  it("each supporter sound's gain is what scripts/sfx.mts measures from its render now (re-run the script after changing one)", () => {
    const rate = 48000;
    const ref = loudestRms(renderThock(rate), rate);
    for (const id of SUPPORTER_SOUNDS) {
      expect(SUPPORTER_GAINS[id].toFixed(3), id).toBe(matchGain(loudestRms(SUPPORTER_SYNTHS[id](rate), rate), ref).gain.toFixed(3));
      expect(SUPPORTER_GAINS[id]).toBeLessThanOrEqual(1);
    }
  });

  it('PUBLIC_SOUNDS is in dropdown order', () => {
    expect([...PUBLIC_SOUNDS]).toEqual(['thock', 'tone', 'click', 'snap', 'blop', 'punch', 'chime', 'boom', 'zip', 'osu-hit', 'osu-clap', 'osu-tick', 'osu-break']);
  });

  it('every synth is a public id, and every public id is a synth or a file', () => {
    const pub: readonly string[] = PUBLIC_SOUNDS;
    for (const id of Object.keys(SYNTHS)) expect(pub).toContain(id);
    for (const id of PUBLIC_SOUNDS) expect(id in SYNTHS || id in PUBLIC_FILES).toBe(true);
  });

  it('each synth id plays its own render', () => {
    expect(Object.keys(SYNTHS).sort()).toEqual(['blop', 'boom', 'chime', 'click', 'punch', 'snap', 'thock', 'zip']);
    expect(SYNTHS.thock).toBe(renderThock);
    expect(SYNTHS.click).toBe(renderClick);
    expect(SYNTHS.snap).toBe(renderSnap);
    expect(SYNTHS.blop).toBe(renderBlop);
    expect(SYNTHS.punch).toBe(renderPunch);
    expect(SYNTHS.chime).toBe(renderChime);
    expect(SYNTHS.boom).toBe(renderBoom);
    expect(SYNTHS.zip).toBe(renderZip);
  });

  it("each synth's gain is what scripts/sfx.mts measures from its render now (re-run the script after changing one)", () => {
    const rate = 48000;
    const ref = loudestRms(renderThock(rate), rate);
    for (const id of Object.keys(SYNTHS) as (keyof typeof SYNTHS)[]) {
      expect(PUBLIC_GAINS[id].toFixed(3), id).toBe(matchGain(loudestRms(SYNTHS[id](rate), rate), ref).gain.toFixed(3));
    }
    expect(PUBLIC_GAINS.thock).toBe(1);
  });
});

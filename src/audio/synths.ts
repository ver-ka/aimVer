// The sounds made in code: no file, so each exists the moment the page does.
import type { PublicSoundId, SupporterSoundId } from './library.ts';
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
} from './synth.ts';

export type SynthSoundId = 'thock' | 'click' | 'snap' | 'blop' | 'punch' | 'chime' | 'boom' | 'zip';

// Fails to compile if a synth id is ever missing from the public sounds.
const _inStep: SynthSoundId extends PublicSoundId ? true : never = true;
void _inStep;

export const SYNTHS: Readonly<Record<SynthSoundId, (rate: number) => Float32Array>> = {
  thock: renderThock,
  click: renderClick,
  snap: renderSnap,
  blop: renderBlop,
  punch: renderPunch,
  chime: renderChime,
  boom: renderBoom,
  zip: renderZip,
};

/**
 * The supporter sounds, all made in code too. Kept apart from SYNTHS (the public ones): whether a
 * player may hear one is decided before the Sfx sees it (effectiveSound in src/store/settings.ts).
 */
export const SUPPORTER_SYNTHS: Readonly<Record<SupporterSoundId, (rate: number) => Float32Array>> = {
  glass: renderGlass,
  arcade: renderArcade,
  soft: renderSoft,
};

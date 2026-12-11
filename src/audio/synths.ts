// The sounds made in code: no file, so each exists the moment the page does.
import type { PublicSoundId } from './library.ts';
import { renderBlop, renderBoom, renderChime, renderClick, renderPunch, renderSnap, renderThock, renderZip } from './synth.ts';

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

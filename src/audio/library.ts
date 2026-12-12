// The hit, kill and miss sounds a player can pick. No imports, so scripts/sfx.mts can read it too.
// Public ids ship with the app; supporter ids ship with it too (synthesized in src/audio/synth.ts),
// but play only for a supporter (effectiveSound in src/store/settings.ts); local ids are other games'
// sounds, made on the owner's machine by scripts/sfx.mts --tmack into the git-ignored
// public/sfx/local/ and never committed. Any slot can pick any of them.

export const PUBLIC_SOUNDS = ['thock', 'tone', 'click', 'snap', 'blop', 'punch', 'chime', 'boom', 'zip', 'osu-hit', 'osu-clap', 'osu-tick', 'osu-break'] as const;
export const SUPPORTER_SOUNDS = ['glass', 'arcade', 'soft'] as const;
export const LOCAL_SOUNDS = ['vice', 'body', 'pop', 'bell', 'tok', 'perc', 'confirmed', 'kick', 'ricochet'] as const;

export type PublicSoundId = (typeof PUBLIC_SOUNDS)[number];
export type SupporterSoundId = (typeof SUPPORTER_SOUNDS)[number];
export type LocalSoundId = (typeof LOCAL_SOUNDS)[number];
export type SoundId = PublicSoundId | SupporterSoundId | LocalSoundId;
export type SoundChoice = SoundId | 'off';

export const SOUND_CHOICES: readonly SoundChoice[] = [...PUBLIC_SOUNDS, ...SUPPORTER_SOUNDS, ...LOCAL_SOUNDS, 'off'];

/** Whether a choice is a supporter sound, which only a supporter can pick and hear. */
export const isSupporterSound = (v: SoundChoice): v is SupporterSoundId => SUPPORTER_SOUNDS.some((s) => s === v);

/** The file each public sound loads from public/sfx/; the synthesized sounds (src/audio/synths.ts) have none. */
export const PUBLIC_FILES: Record<'tone' | 'osu-hit' | 'osu-clap' | 'osu-tick' | 'osu-break', string> = {
  tone: 'hit.ogg',
  'osu-hit': 'osu-hit.ogg',
  'osu-clap': 'osu-clap.ogg',
  'osu-tick': 'osu-tick.ogg',
  'osu-break': 'osu-break.ogg',
};

/** The osu! file each osu-* sound is made from (ppy/osu-resources). */
export const OSU_SOURCES = {
  'osu-hit': 'normal-hitnormal.wav',
  'osu-clap': 'normal-hitclap.wav',
  'osu-tick': 'drum-slidertick.wav',
  'osu-break': 'combobreak.mp3',
} as const;

/** The file each local sound is made from, with an optional hard cut and fade-out length. */
export const LOCAL_SOURCES: Record<LocalSoundId, { file: string; cutMs?: number; fadeMs?: number }> = {
  vice: { file: 'Vice Hit 6.ogg' },
  body: { file: 'bodyShot03.ogg' },
  pop: { file: 'zeeqpop1.ogg' },
  bell: { file: 'Bell1.ogg' },
  tok: { file: 'Tok6.ogg' },
  perc: { file: 'SPOILER_perc-808.ogg' },
  confirmed: { file: 'killConfirmed03.ogg' },
  kick: { file: 'kick-808.ogg', cutMs: 200, fadeMs: 40 },
  ricochet: { file: 'missRicochet_A.ogg' },
};

/** What scripts/sfx.mts writes to public/sfx/local/manifest.json. */
export interface LocalManifest {
  version: 1;
  sounds: { id: LocalSoundId; file: string; gain: number }[];
}

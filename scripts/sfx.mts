// Prepares the sounds the app can play, and works out each one's gain so they are equally loud:
//
//   node scripts/sfx.mts                  gains only: the committed public/sfx files are measured, none written
//   node scripts/sfx.mts --osu <dir>      also rebuilds the osu! files -> public/sfx/osu-*.ogg
//   node scripts/sfx.mts --tmack <dir>    also the local sounds -> public/sfx/local/
//   --verbose                             also prints each encoded file's sample counts
//
// --osu and --tmack are independent. The synthesized sounds are measured from their renders. A flag
// without its folder, a flag given twice or anything unknown prints the usage and exits 1 before
// anything is measured or written.
//
// Every source is decoded to mono 48 kHz, trimmed, peak-normalized, and encoded as Ogg Vorbis (two
// identical channels: the built-in encoder is stereo only). Loudness is measured on the written
// file, against the synthesized thock. src/audio/gains.ts is rewritten each run and committed;
// public/sfx/local/ holds other games' sounds, is git-ignored, and must never be committed.

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCAL_SOURCES, LOCAL_SOUNDS, OSU_SOURCES, PUBLIC_FILES, PUBLIC_SOUNDS, SUPPORTER_SOUNDS } from '../src/audio/library.ts';
import type { LocalManifest, PublicSoundId, SupporterSoundId } from '../src/audio/library.ts';
import { PEAK_DB, SILENCE_DB, loudestRms, matchGain, normalizePeak, trim } from '../src/audio/process.ts';
import { SUPPORTER_SYNTHS, SYNTHS } from '../src/audio/synths.ts';

const RATE = 48000;
// Outputs land in the repo whatever folder the script is run from.
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PUBLIC_DIR = join(ROOT, 'public/sfx');
const LOCAL_DIR = join(ROOT, 'public/sfx/local');
const GAINS_FILE = join(ROOT, 'src/audio/gains.ts');

const USAGE = 'usage: node scripts/sfx.mts [--osu <dir>] [--tmack <dir>] [--verbose]';

function usageError(why: string): never {
  console.error(`${why}\n${USAGE}`);
  process.exit(1);
}

/** The command line, read before anything else happens, so a mistyped one writes nothing. */
function parseArgs(argv: readonly string[]): { osu?: string; tmack?: string; verbose: boolean } {
  const args: { osu?: string; tmack?: string; verbose: boolean } = { verbose: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--verbose') args.verbose = true;
    else if (flag === '--osu' || flag === '--tmack') {
      const key = flag === '--osu' ? 'osu' : 'tmack';
      const dir = argv[i + 1];
      if (dir === undefined || dir === '' || dir.startsWith('--')) usageError(`${flag} needs a folder`);
      if (args[key] !== undefined) usageError(`${flag} is given twice`);
      args[key] = dir;
      i++;
    } else usageError(`unknown argument: ${flag}`);
  }
  return args;
}

const { osu: osuDir, tmack: tmackDir, verbose } = parseArgs(process.argv.slice(2));

/** A call on one of these short files takes well under a second; a hung one must stop the run. */
const FFMPEG_MS = 30_000;

function ffmpeg(args: string[], input?: Buffer): Buffer {
  // -nostdin stops ffmpeg reading keystrokes; `-i -` still reads the piped samples.
  const r = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args], { input, maxBuffer: 1 << 28, timeout: FFMPEG_MS });
  if (r.error) throw new Error(`ffmpeg did not finish (${r.error.message})`);
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr.toString()}`);
  return r.stdout;
}

/** Any audio file as mono float samples at 48 kHz. */
function decode(path: string): Float32Array {
  const out = ffmpeg(['-i', path, '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-']);
  return new Float32Array(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength));
}

/** The Vorbis encoder drops up to about a block from the end of its input: end with silence so only silence is lost. */
const END_PAD = 2048;

function encode(samples: Float32Array, path: string): void {
  const padded = new Float32Array(samples.length + END_PAD);
  padded.set(samples);
  const raw = Buffer.from(padded.buffer);
  ffmpeg(['-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', '-', '-ac', '2', '-c:a', 'vorbis', '-strict', '-2', '-b:a', '112k', path], raw);
}

interface Made {
  id: string;
  ms: number;
  gain: number;
  shortDb: number;
}

const REF = loudestRms(SYNTHS.thock(RATE), RATE);

/** Trims, normalizes and writes one source, then measures the written file. */
/** The last sample at or above `floor`, or -1. */
function lastAudible(x: Float32Array, floor: number): number {
  let i = x.length - 1;
  while (i >= 0 && Math.abs(x[i]) < floor) i--;
  return i;
}

/** The encoder may move the last audible sample a little: 1 ms. */
const LAST_SLACK = RATE / 1000;

function make(id: string, source: string, out: string, opts: { cutMs?: number; fadeMs?: number }): Made & { loud: number } {
  let samples: Float32Array;
  let loud: number;
  try {
    samples = normalizePeak(trim(decode(source), RATE, opts), PEAK_DB);
    encode(samples, out);
    const written = decode(out);
    const floor = Math.pow(10, SILENCE_DB / 20);
    const lastBefore = lastAudible(samples, floor);
    const lastAfter = lastAudible(written.subarray(0, samples.length), floor);
    if (verbose) console.log(`  ${id}: own ${samples.length}, decoded ${written.length}, last audible ${lastBefore} -> ${lastAfter}`);
    if (written.length < samples.length) throw new Error(`the written file decodes to ${written.length} samples, under the ${samples.length} of the sound`);
    if (lastAfter < lastBefore - LAST_SLACK) throw new Error(`the written file loses the end of the sound: last audible sample ${lastAfter}, was ${lastBefore}`);
    loud = loudestRms(written, RATE);
    if (!Number.isFinite(loud) || loud <= 0) throw new Error('the written file is silent');
  } catch (e) {
    throw new Error(`${id}: ${e instanceof Error ? e.message : e}`);
  }
  return { id, ms: Math.round((samples.length / RATE) * 1000), loud, ...matchGain(loud, REF) };
}

function report(m: Made): void {
  console.log(`${m.id.padEnd(10)} ${String(m.ms).padStart(5)} ms  gain ${m.gain.toFixed(3)}${m.shortDb > 0 ? `  short ${m.shortDb.toFixed(1)} dB` : ''}`);
}

const isSynth = (id: string): id is keyof typeof SYNTHS => id in SYNTHS;

const gains = {} as Record<PublicSoundId, number>;
for (const id of PUBLIC_SOUNDS) {
  let m: Made;
  if (id === 'thock') m = { id, ms: Math.round((SYNTHS.thock(RATE).length / RATE) * 1000), gain: 1, shortDb: 0 };
  else if (isSynth(id)) {
    const x = SYNTHS[id](RATE);
    m = { id, ms: Math.round((x.length / RATE) * 1000), ...matchGain(loudestRms(x, RATE), REF) };
  } else if (id === 'tone') {
    const tone = decode(join(PUBLIC_DIR, PUBLIC_FILES.tone));
    m = { id, ms: Math.round((tone.length / RATE) * 1000), ...matchGain(loudestRms(tone, RATE), REF) };
  } else if (osuDir) m = make(id, join(osuDir, OSU_SOURCES[id]), join(PUBLIC_DIR, PUBLIC_FILES[id]), {});
  else {
    // No source folder: measure the committed file as it is, and write nothing.
    const file = decode(join(PUBLIC_DIR, PUBLIC_FILES[id]));
    if (!(loudestRms(file, RATE) > 0)) throw new Error(`${id}: the committed file is silent`);
    m = { id, ms: Math.round((file.length / RATE) * 1000), ...matchGain(loudestRms(file, RATE), REF) };
  }
  gains[id] = m.gain;
  report(m);
}

// The supporter sounds are synthesized, so they are measured from their renders, as the public synths are.
const supporterGains = {} as Record<SupporterSoundId, number>;
for (const id of SUPPORTER_SOUNDS) {
  const sound = SUPPORTER_SYNTHS[id](RATE);
  const m: Made = { id, ms: Math.round((sound.length / RATE) * 1000), ...matchGain(loudestRms(sound, RATE), REF) };
  supporterGains[id] = m.gain;
  report(m);
}

const rows = PUBLIC_SOUNDS.map((id) => `  ${/^\w+$/.test(id) ? id : `'${id}'`}: ${id === 'thock' ? '1' : gains[id].toFixed(3)},`).join('\n');
const supporterRows = SUPPORTER_SOUNDS.map((id) => `  ${id}: ${supporterGains[id].toFixed(3)},`).join('\n');
writeFileSync(
  GAINS_FILE,
  `// Generated by scripts/sfx.mts: the gain that makes each public and supporter sound as loud as thock. Do not edit.\nimport type { PublicSoundId, SupporterSoundId } from './library';\n\nexport const PUBLIC_GAINS: Readonly<Record<PublicSoundId, number>> = {\n${rows}\n};\n\nexport const SUPPORTER_GAINS: Readonly<Record<SupporterSoundId, number>> = {\n${supporterRows}\n};\n`,
);

if (tmackDir) {
  mkdirSync(LOCAL_DIR, { recursive: true });
  const manifest: LocalManifest = { version: 1, sounds: [] };
  for (const id of LOCAL_SOUNDS) {
    const src = LOCAL_SOURCES[id];
    const m = make(id, join(tmackDir, src.file), join(LOCAL_DIR, `${id}.ogg`), { cutMs: src.cutMs, fadeMs: src.fadeMs });
    manifest.sounds.push({ id, file: `${id}.ogg`, gain: Number(m.gain.toFixed(3)) });
    report(m);
  }
  writeFileSync(join(LOCAL_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
}

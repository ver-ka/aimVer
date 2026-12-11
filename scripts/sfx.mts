// Prepares the sounds the app can play, and works out each one's gain so they are equally loud:
//
//   node scripts/sfx.mts --osu <dir>                 osu! files -> public/sfx/osu-*.ogg
//   node scripts/sfx.mts --osu <dir> --tmack <dir>   also the local sounds -> public/sfx/local/
//
// Every source is decoded to mono 48 kHz, trimmed, peak-normalized, and encoded as Ogg Vorbis (two
// identical channels: the built-in encoder is stereo only). Loudness is measured on the written
// file, against the synthesized thock. src/audio/gains.ts is rewritten each run and committed;
// public/sfx/local/ holds other games' sounds, is git-ignored, and must never be committed.

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOCAL_SOURCES, LOCAL_SOUNDS, OSU_SOURCES, PUBLIC_FILES, PUBLIC_SOUNDS } from '../src/audio/library.ts';
import type { LocalManifest, PublicSoundId } from '../src/audio/library.ts';
import { PEAK_DB, loudestRms, matchGain, normalizePeak, trim } from '../src/audio/process.ts';
import { renderClick, renderThock } from '../src/audio/synth.ts';

const RATE = 48000;
const PUBLIC_DIR = 'public/sfx';
const LOCAL_DIR = 'public/sfx/local';
const GAINS_FILE = 'src/audio/gains.ts';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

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

/** The Vorbis encoder drops the first half block, so a sound under about 25 ms would decode to nothing: pad with silence. */
const MIN_ENCODED = 4096;

function encode(samples: Float32Array, path: string): void {
  const padded = new Float32Array(Math.max(samples.length, MIN_ENCODED));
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

const REF = loudestRms(renderThock(RATE), RATE);

/** Trims, normalizes and writes one source, then measures the written file. */
function make(id: string, source: string, out: string, opts: { cutMs?: number; fadeMs?: number }): Made & { loud: number } {
  let samples: Float32Array;
  let loud: number;
  try {
    samples = normalizePeak(trim(decode(source), RATE, opts), PEAK_DB);
    encode(samples, out);
    const written = decode(out);
    // Vorbis decodes a block or so short of what went in, so only a file that lost half its sound fails.
    if (written.length < samples.length / 2) throw new Error(`the written file decodes to ${written.length} samples, under half of the ${samples.length} encoded`);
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

const osuDir = arg('--osu');
const tmackDir = arg('--tmack');
if (!osuDir) {
  console.error('usage: node scripts/sfx.mts --osu <dir> [--tmack <dir>]');
  process.exit(1);
}

const gains = {} as Record<PublicSoundId, number>;
for (const id of PUBLIC_SOUNDS) {
  let m: Made;
  if (id === 'thock') m = { id, ms: Math.round((renderThock(RATE).length / RATE) * 1000), gain: 1, shortDb: 0 };
  else if (id === 'click') {
    const click = renderClick(RATE);
    m = { id, ms: Math.round((click.length / RATE) * 1000), ...matchGain(loudestRms(click, RATE), REF) };
  } else if (id === 'tone') {
    const tone = decode(join(PUBLIC_DIR, PUBLIC_FILES.tone));
    m = { id, ms: Math.round((tone.length / RATE) * 1000), ...matchGain(loudestRms(tone, RATE), REF) };
  } else m = make(id, join(osuDir, OSU_SOURCES[id]), join(PUBLIC_DIR, PUBLIC_FILES[id]), {});
  gains[id] = m.gain;
  report(m);
}

const rows = PUBLIC_SOUNDS.map((id) => `  ${/^\w+$/.test(id) ? id : `'${id}'`}: ${id === 'thock' ? '1' : gains[id].toFixed(3)},`).join('\n');
writeFileSync(
  GAINS_FILE,
  `// Generated by scripts/sfx.mts: the gain that makes each public sound as loud as thock. Do not edit.\nimport type { PublicSoundId } from './library';\n\nexport const PUBLIC_GAINS: Readonly<Record<PublicSoundId, number>> = {\n${rows}\n};\n`,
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

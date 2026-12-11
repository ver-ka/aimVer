// Pure sample math for preparing sound files: no imports and no DOM, so scripts/sfx.mts and the
// tests share it.

/** A sample under this level counts as silence. */
export const SILENCE_DB = -50;
/** Every prepared file is scaled so its largest sample sits here. */
export const PEAK_DB = -1;
/** The fade at the end of a trimmed sound, so the cut never clicks. */
export const FADE_MS = 5;
/** Loudness is the RMS of the loudest window this long: it is the hit, not the tail, that is heard. */
export const LOUD_WINDOW_MS = 10;

const fromDb = (db: number) => Math.pow(10, db / 20);

/**
 * Drops the silence at the start and the tail that stays under SILENCE_DB (an absolute level, not
 * relative to the peak), cuts to `cutMs` from the first loud sample if given, then fades linearly
 * to zero over the last `fadeMs` (the whole sound if it is shorter).
 */
export function trim(samples: Float32Array, rate: number, opts: { cutMs?: number; fadeMs?: number } = {}): Float32Array {
  const floor = fromDb(SILENCE_DB);
  let start = 0;
  while (start < samples.length && Math.abs(samples[start]) < floor) start++;
  let end = samples.length;
  while (end > start && Math.abs(samples[end - 1]) < floor) end--;
  if (opts.cutMs !== undefined) end = Math.min(end, start + Math.round((opts.cutMs * rate) / 1000));
  const out = Float32Array.from(samples.subarray(start, end));
  const fade = Math.min(out.length, Math.max(1, Math.round(((opts.fadeMs ?? FADE_MS) * rate) / 1000)));
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return out;
}

/** A copy scaled so the largest absolute sample is `peakDb` dBFS; silence stays silence. */
export function normalizePeak(samples: Float32Array, peakDb: number): Float32Array {
  let max = 0;
  for (const x of samples) max = Math.max(max, Math.abs(x));
  const k = max === 0 ? 1 : fromDb(peakDb) / max;
  return samples.map((x) => x * k);
}

/** The RMS of the loudest window of `windowMs`; the whole signal if it is shorter. */
export function loudestRms(samples: Float32Array, rate: number, windowMs: number = LOUD_WINDOW_MS): number {
  const w = Math.min(samples.length, Math.max(1, Math.round((windowMs * rate) / 1000)));
  if (samples.length === 0) return 0;
  let sum = 0;
  let best = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
    if (i >= w) sum -= samples[i - w] * samples[i - w];
    if (i >= w - 1) best = Math.max(best, sum);
  }
  return Math.sqrt(Math.max(0, best) / w);
}

/** The gain that brings loudness `loud` to `ref`, at most 1; `shortDb` is how far under `ref` it stays. */
export function matchGain(loud: number, ref: number): { gain: number; shortDb: number } {
  const gain = ref / loud;
  if (gain <= 1) return { gain, shortDb: 0 };
  return { gain: 1, shortDb: 20 * Math.log10(gain) };
}

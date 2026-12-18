// Builders for tests only: run configs as the play page makes them, and logs of honest, perfect and
// noisy input. Every time they produce is on the microsecond grid, so encodeLog accepts each log.

import { crc32, deflateSync } from 'node:zlib';
import { K, countsTo, logOf, microEvs, scriptFor, type Ev } from '../../e2e/scripts';
import { summaryOf } from '../game/setup';
import { degPerCount } from '../sens';
import { EYE, LogWriter, anglesTo, angularRadiusDeg, applyEvent, attacksFor, mulberry32, normCounts, replay, resolveParams, Run, type ArcadeWin, type DrillId, type Incoming, type Level, type Target, type RunConfig, type RunLog, type RunResult } from '../sim';
import { activeMouse, DEFAULT_SETTINGS, type RunSummary } from '../store';
import { beatsTopTooFar } from './plausibility';

/** degPerCount of DEFAULT_SETTINGS, params: resolveParams(drill), as the play page builds it. */
export function runCfg(drill: DrillId, durationMs: number, seed: number): RunConfig {
  return {
    drill,
    seed,
    durationMs,
    degPerCount: degPerCount(DEFAULT_SETTINGS.cm360, activeMouse(DEFAULT_SETTINGS).dpi),
    params: resolveParams(drill),
  };
}

/** summaryOf under DEFAULT_SETTINGS (raw input) with a random UUID, then `over`. */
export function summaryFor(run: { log: RunLog; result: RunResult }, over: Partial<RunSummary> = {}): RunSummary {
  const { cfg } = run.log;
  return { ...summaryOf(run.result, cfg.seed, DEFAULT_SETTINGS, true, crypto.randomUUID(), new Date().toISOString(), cfg.params), ...over };
}

/** One move onto the first listed target then a click, every gapMs, from a mirror Run (the pattern of e2e/helpers.ts firstStepHits). */
export function perfectRun(cfg: RunConfig, gapMs: number): { log: RunLog; result: RunResult } {
  const run = new Run(cfg);
  const evs: Ev[] = [];
  for (let i = 1; ; i++) {
    const t = Math.round(i * gapMs * 1000) / 1000;
    if (t >= cfg.durationMs) break;
    run.advance(t);
    if (run.finished) break;
    const tg = run.targets()[0];
    if (!tg) continue; // between targets (flicks)
    const [dx, dy] = countsTo(run.aim, tg, cfg.degPerCount);
    run.move(t, dx, dy);
    run.down(t);
    evs.push([t, 0, dx, dy], [t, 1, 0, 0]);
  }
  return logOf(cfg, evs);
}

/** runCfg with `arcade`: roster slot `slot` of `roster`, as a room's arcade round makes it. */
export function arcadeRunCfg(drill: DrillId, durationMs: number, seed: number, win: ArcadeWin, slot = 0, roster = 3): RunConfig {
  return { ...runCfg(drill, durationMs, seed), arcade: { v: 1, win, slot, roster } };
}

/**
 * A live arcade run of `cfg` (arcadeRunCfg) with every event kind, logged as a session logs it: from
 * a mirror Run, nothing after its end. Clicking drills shoot the first listed target every 152 ms
 * (every fifth 3 deg high), tracking follows its target every 8 ms with a 600 ms slip every 3 s. An
 * attack of the drill's kinds comes in every 1704 ms (sent 400 ms before), from the other slots in
 * turn; the target changes to the last other slot at 7 s; a knockout stops at `stopAt`, if given.
 */
export function arcadeRun(cfg: RunConfig, stopAt: number | null = null): { log: RunLog; result: RunResult } {
  const arcade = cfg.arcade;
  if (!arcade) throw new Error('arcadeRun: cfg.arcade must be set');
  const run = new Run(cfg);
  const w = new LogWriter(cfg);
  const others = Array.from({ length: arcade.roster }, (_, i) => i).filter((s) => s !== arcade.slot);
  const seqs = new Map<number, number>();
  const kinds = attacksFor(cfg.drill);
  const tracking = cfg.drill === 'tracking';
  let sent = 0;
  let shots = 0;
  for (let t = 8; t < cfg.durationMs; t += 8) {
    run.advance(t);
    if (run.finished) break;
    if (stopAt !== null && t >= stopAt) {
      run.stop(t);
      w.stop(t);
      break;
    }
    if (t % 1704 === 0) {
      const from = others[sent % others.length];
      const seq = (seqs.get(from) ?? 0) + 1;
      seqs.set(from, seq);
      const a: Incoming = { from, seq, kind: kinds[sent % kinds.length], level: ((sent % 4) + 1) as Level, sentMs: t - 400 };
      sent++;
      run.incoming(t, a);
      w.incoming(t, a);
      if (run.finished) break;
    }
    if (t === 7000) {
      run.target(t, others[others.length - 1]);
      w.target(t, others[others.length - 1]);
      if (run.finished) break;
    }
    if (!tracking && t % 152 !== 0) continue;
    const tg = run.targets()[0];
    if (!tg) continue;
    const off = tracking ? (t % 3000 >= 2400 ? 6 : 0) : ++shots % 5 === 0 ? 3 : 0;
    const [cx, cy] = countsTo(run.aim, tg, cfg.degPerCount);
    const dx = run.arcade?.mirrored() ? -cx : cx;
    const dy = cy - Math.round(off / cfg.degPerCount);
    run.move(t, dx, dy);
    w.move(t, dx, dy);
    if (tracking) continue;
    run.down(t);
    w.down(t);
  }
  run.advance(cfg.durationMs);
  return { log: w.finish(), result: run.result() };
}

/** An attack arriving at run time `t`, a multiple of 8 ms, as scriptedArcadeRun takes it. */
export type Arrival = { t: number; a: Incoming };

/**
 * A live arcade run of `cfg` (arcadeRunCfg, a clicking drill) with only the attacks given, logged as
 * a session logs it: from a mirror Run, nothing after its end. The first listed target is shot every
 * 152 ms, every tenth shot 3 deg high, so the meter fills and attacks go out (arcadeRun's steady stream
 * of arrivals blocks them all). Each of `arrivals` comes in at its time, the target changes at each of
 * `targets` ([t, slot], t a multiple of 8 ms), and a knockout stops at `stopAt`, if given.
 */
export function scriptedArcadeRun(
  cfg: RunConfig,
  o: { arrivals?: readonly Arrival[]; targets?: readonly (readonly [t: number, slot: number])[]; stopAt?: number | null } = {},
): { log: RunLog; result: RunResult } {
  if (!cfg.arcade || cfg.drill === 'tracking') throw new Error('scriptedArcadeRun: an arcade config of a clicking drill');
  const { arrivals = [], targets = [], stopAt = null } = o;
  const run = new Run(cfg);
  const w = new LogWriter(cfg);
  let shots = 0;
  for (let t = 8; t < cfg.durationMs; t += 8) {
    run.advance(t);
    if (run.finished) break;
    if (stopAt !== null && t >= stopAt) {
      run.stop(t);
      w.stop(t);
      break;
    }
    for (const x of arrivals) {
      if (x.t !== t || run.finished) continue;
      run.incoming(t, x.a);
      w.incoming(t, x.a);
    }
    for (const [at, slot] of targets) {
      if (at !== t || run.finished) continue;
      run.target(t, slot);
      w.target(t, slot);
    }
    if (run.finished) break;
    if (t % 152 !== 0) continue;
    const tg = run.targets()[0];
    if (!tg) continue;
    const [cx, cy] = countsTo(run.aim, tg, cfg.degPerCount);
    const dx = run.arcade?.mirrored() ? -cx : cx;
    const dy = cy - (++shots % 10 === 0 ? Math.round(3 / cfg.degPerCount) : 0);
    run.move(t, dx, dy);
    w.move(t, dx, dy);
    run.down(t);
    w.down(t);
  }
  run.advance(cfg.durationMs);
  return { log: w.finish(), result: run.result() };
}

/**
 * Each move of a script split into 3 to 6 unequal moves over the end of the time since the previous
 * event, landing where the move did; times and counts both unevenly spaced. Clicks and the aim at each
 * click are unchanged.
 */
function splitMoves(evs: readonly Ev[], rand: () => number): Ev[] {
  const out: Ev[] = [];
  let prev = 0;
  for (const ev of evs) {
    const [t, kind, dx, dy] = ev;
    if (kind === 1) {
      out.push(ev);
      prev = t;
      continue;
    }
    const parts = 3 + Math.floor(rand() * 4);
    const weights = Array.from({ length: parts }, () => 0.4 + rand());
    const sum = weights.reduce((a, b) => a + b, 0);
    const span = (t - prev) * (0.35 + rand() * 0.4);
    let at = 0;
    let doneX = 0;
    let doneY = 0;
    for (let j = 0; j < parts; j++) {
      at += weights[j] / sum;
      const frac = j === parts - 1 ? 1 : at;
      const x = Math.round(dx * frac);
      const y = Math.round(dy * frac);
      out.push([j === parts - 1 ? t : t - span * (1 - frac), 0, x - doneX, y - doneY]);
      doneX = x;
      doneY = y;
    }
    prev = t;
  }
  return out;
}

/** An Ev that may also be an arcade event: kind 2 target (dx the slot), 3 incoming (dx, dy packIncoming's), 4 stop; as a log holds them. */
type LogEv = [t: number, kind: 0 | 1 | 2 | 3 | 4 | 5, dx: number, dy: number];

/**
 * The events a play session logs of `evs`: a mirror Run is brought up to each event's time before the
 * planned end (src/game/session.ts overAt), and once it has finished, that event and every later one go
 * unlogged. A run that ends early (sudden death, the last clusters kill, a knockout) logs nothing after
 * its end. Each event applies as the replay applies it (applyEvent).
 */
function untilEnd<E extends LogEv>(cfg: RunConfig, evs: readonly E[]): E[] {
  const run = new Run(cfg);
  const log: RunLog = {
    cfg,
    n: evs.length,
    t: Float64Array.from(evs, (e) => e[0]),
    dx: Int32Array.from(evs, (e) => normCounts(e[2])),
    dy: Int32Array.from(evs, (e) => normCounts(e[3])),
    kind: Uint8Array.from(evs, (e) => e[1]),
  };
  const out: E[] = [];
  for (let i = 0; i < evs.length; i++) {
    const t = evs[i][0];
    if (t < cfg.durationMs) run.advance(t);
    if (run.finished) break;
    applyEvent(run, log, i);
    out.push(evs[i]);
  }
  return out;
}

/** Gaussian-ish noise, about unit spread. */
const gauss = (rand: () => number): number => (rand() + rand() + rand() + rand() - 2) / 0.58;

/** Degrees between the aim and the centre of `tg`. */
function offBy(run: Run, tg: Target): number {
  const c = anglesTo(tg.x, tg.y, tg.z);
  return Math.hypot(c.yaw - run.aim.yaw, c.pitch - run.aim.pitch);
}

/**
 * A switchtrack run as a hand plays it, logged as a session logs it (mirror Run, 8 ms ticks): the aim
 * closes on a target in short moves (each tick, about half the way, with noise), the button goes down
 * once it is on, and is held until that target dies; two kills in three it is then released and the
 * next target is acquired after a short pause, otherwise the hold carries over to the next one. Every
 * 2.5 s the aim slips 4 deg off for 400 ms, so some held ticks miss. The run's last hold is released
 * on its last tick. `cfg` must be a switchtrack config under the default settings (runCfg).
 */
function switchTrackScript(cfg: RunConfig, salt: number): { log: RunLog; result: RunResult } {
  const rand = mulberry32(cfg.seed * 7919 + salt);
  const run = new Run(cfg);
  const w = new LogWriter(cfg);
  let held = false;
  let wait = 0;
  let kills = 0;
  let moves = 0;
  let last = 0;
  let pick = 0;
  for (let t = 8; t < cfg.durationMs; t += 8) {
    last = t;
    run.advance(t);
    const list = run.targets();
    if (held && run.liveScore() > kills) {
      kills = run.liveScore();
      pick = Math.floor(rand() * list.length);
      if (rand() < 0.67) {
        run.up(t);
        w.up(t);
        held = false;
        moves = 0;
        wait = 6 + Math.floor(rand() * 10);
      }
    }
    const tg = list[pick];
    const slip = t % 2500 < 400 && t >= 2500 ? 4 : 0;
    const c = anglesTo(tg.x, tg.y, tg.z);
    const dx = Math.round(-(c.yaw - run.aim.yaw) / cfg.degPerCount / 2 + gauss(rand) * 0.6);
    const dy = Math.round(-(c.pitch + slip - run.aim.pitch) / cfg.degPerCount / 2 + gauss(rand) * 0.6);
    if (dx !== 0 || dy !== 0) {
      run.move(t, dx, dy);
      w.move(t, dx, dy);
      moves++;
    }
    if (wait > 0) wait--;
    else if (!held && moves >= 3 && offBy(run, tg) < 0.7 * angularRadiusDeg(tg.r, Math.hypot(tg.x - EYE.x, tg.y - EYE.y, tg.z - EYE.z))) {
      run.down(t);
      w.down(t);
      held = true;
      moves = 0;
    }
  }
  if (held) {
    run.up(last);
    w.up(last);
  }
  run.advance(cfg.durationMs);
  const log = w.finish();
  return { log, result: replay(log) };
}

/**
 * A scripted switchtrack run for tests and e2e: a human hand (switchTrackScript) on `seed`, holds and
 * releases both, under the default settings. `salt` varies the hand, not the targets.
 */
export function scriptedSwitchTrackRun(seed: number, durationMs = 15000, salt = 0): { log: RunLog; result: RunResult } {
  return switchTrackScript(runCfg('switchtrack', durationMs, seed), salt);
}

/**
 * A switchflick run: every 330 to 600 ms a random live target is clicked, aimed where it will be at
 * the click (a gaussian offset inside its edge, 1 click in 8 well off), as a list of events for
 * splitMoves to cut into several moves.
 */
function switchFlickEvs(cfg: RunConfig, salt: number): Ev[] {
  const rand = mulberry32(cfg.seed * 104729 + salt);
  const run = new Run(cfg);
  const evs: Ev[] = [];
  for (let t = 300 + Math.floor(rand() * 200); t < cfg.durationMs - 120; t += 330 + Math.floor(rand() * 270)) {
    run.advance(t);
    const list = run.targets();
    if (list.length === 0 || run.finished) break;
    const tg = list[Math.floor(rand() * list.length)];
    const rad = angularRadiusDeg(tg.r, Math.hypot(tg.x - EYE.x, tg.y - EYE.y, tg.z - EYE.z));
    const c = anglesTo(tg.x, tg.y, tg.z);
    const off = rand() < 0.125 ? rad * (1.3 + rand()) : Math.min(0.8, Math.abs(gauss(rand)) * 0.3) * rad;
    const ang = rand() * 2 * Math.PI;
    const dx = Math.round(-(c.yaw + off * Math.cos(ang) - run.aim.yaw) / cfg.degPerCount);
    const dy = Math.round(-(c.pitch + off * Math.sin(ang) - run.aim.pitch) / cfg.degPerCount);
    run.move(t, dx, dy);
    run.down(t);
    evs.push([t, 0, dx, dy], [t, 1, 0, 0]);
  }
  return evs;
}

/**
 * An honest run: e2e/scripts.ts scriptFor (a mirror Run, gaussian aim offsets, overshoots that miss),
 * each flick split into 3 to 6 unequal moves, on the microsecond grid, cut where the run ends as the
 * play session cuts it (untilEnd). Tracking follows trackingAim with drift and is not split. `seed` varies the clicking script; `idle` ([at, ms]) puts a stretch with
 * no input in a clicking script, which lowers its score. `cfg` must aim under the default settings
 * (runCfg), as the script does.
 */
export function humanRun(cfg: RunConfig, seed = 1, idle: [at: number, ms: number] | null = null): { log: RunLog; result: RunResult } {
  if (cfg.degPerCount !== K) throw new Error('humanRun: cfg.degPerCount must be that of DEFAULT_SETTINGS (use runCfg)');
  if (cfg.drill === 'switchtrack') return switchTrackScript(cfg, seed);
  if (cfg.drill === 'switchflick') return logOf(cfg, untilEnd(cfg, microEvs(splitMoves(switchFlickEvs(cfg, seed), mulberry32(seed)))));
  const { evs } = scriptFor(cfg, seed, idle);
  return logOf(cfg, untilEnd(cfg, microEvs(cfg.drill === 'tracking' ? evs : splitMoves(evs, mulberry32(seed)))));
}

/**
 * Whether the server keeps `score` off hold for the board's top on a board of any size (plausibility.ts
 * beatsTopTooFar): at most HOLD_OVER_TOP × a positive top. A board under 20 players holds none (holdsOverTop).
 */
export function underTop(score: number, top: number | null): boolean {
  return !beatsTopTooFar(score, top);
}

/**
 * Honest runs of a clicking `cfg`, from high scores to low: humanRun of seeds 1 to 12, then seed 1
 * with an idle stretch from 1 s of 1 s, 2 s, … up to the run's last 1.5 s. A test against a real
 * board picks from them a run the board's top does not hold (underTop).
 */
export function* humanRuns(cfg: RunConfig): Generator<{ log: RunLog; result: RunResult }> {
  for (let seed = 1; seed <= 12; seed++) yield humanRun(cfg, seed);
  for (let ms = 1000; ms <= cfg.durationMs - 2500; ms += 1000) yield humanRun(cfg, 1, [1000, ms]);
}

/** humanRun of `seed` when the board's `top` would not hold it, else the first of humanRuns that it would not; null when it holds them all. */
export function humanRunUnder(cfg: RunConfig, top: number | null, seed = 1): { log: RunLog; result: RunResult } | null {
  const own = humanRun(cfg, seed);
  if (underTop(own.result.score, top)) return own;
  for (const run of humanRuns(cfg)) if (underTop(run.result.score, top)) return run;
  return null;
}

/** Moves of up to ±3 counts every 1e6 / hz microseconds for `ms`, and `clicks` clicks spread evenly, for size tests. */
export function mouseNoise(hz: number, ms: number, clicks: number): RunLog {
  const rand = mulberry32(hz);
  const count = (): number => Math.floor(rand() * 7) - 3;
  const w = new LogWriter(runCfg('gridshot', ms, 1), Math.ceil((ms * hz) / 1000) + clicks);
  let done = 0;
  for (let i = 0; ; i++) {
    const us = Math.round((i * 1e6) / hz);
    if (us >= ms * 1000) break;
    const t = us / 1000;
    w.move(t, count(), count());
    while (done < clicks && ((done + 0.5) * ms) / clicks <= t) {
      w.down(t);
      done++;
    }
  }
  return w.finish();
}

/** A valid PNG of `width` × `height` pixels (truecolour, every pixel `rgb`); asked for `minBytes`, it is padded with an ancillary chunk to exactly minBytes + 12. */
export function pngOf(width: number, height: number, rgb: readonly [number, number, number] = [40, 44, 52], minBytes = 0): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, width);
  new DataView(ihdr.buffer).setUint32(4, height);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = new Uint8Array(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3);
  const raw = new Uint8Array(row.length * height);
  for (let y = 0; y < height; y++) raw.set(row, y * row.length);
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw))];
  const size = parts.reduce((t, p) => t + p.length, 0) + 12;
  // An ancillary chunk (lowercase first letter) that decoders skip.
  if (minBytes > size) parts.push(chunk('tEXt', new Uint8Array(minBytes - size)));
  parts.push(chunk('IEND', new Uint8Array(0)));
  const out = new Uint8Array(parts.reduce((t, p) => t + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * The header of a lossless WebP (VP8L) of `width` × `height` pixels, padded with zero bytes to
 * `minBytes`: its type and size read as a real one's do, though no decoder would draw it.
 */
export function webpOf(width: number, height: number, minBytes = 30): Uint8Array {
  const out = new Uint8Array(Math.max(minBytes, 30));
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode('RIFF'), 0);
  view.setUint32(4, out.length - 8, true);
  out.set(new TextEncoder().encode('WEBPVP8L'), 8);
  view.setUint32(16, out.length - 20, true);
  out[20] = 0x2f;
  view.setUint32(21, ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14), true);
  return out;
}

/**
 * The header of a baseline JPEG of `width` × `height` pixels: SOI, a JFIF APP0, a start of frame
 * (SOF0), then a scan and EOI. Its type and size read as a real one's do, though no decoder would
 * draw it. `before` puts other segments ahead of the frame.
 */
export function jpegOf(width: number, height: number, before: readonly Uint8Array[] = []): Uint8Array {
  const parts = [
    [0xff, 0xd8],
    [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00],
    ...before.map((b) => [...b]),
    [0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1],
    [0xff, 0xda, 0x00, 0x0c, 0x03, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0, 0x00, 0x00],
    [0xff, 0xd9],
  ];
  return new Uint8Array(parts.flat());
}

/** A re-encoder for tests that answers `out` for any file (null: it does not decode). */
export const encodesTo = (out: Uint8Array | null) => async (): Promise<Uint8Array | null> => out;

/** The header of an extended WebP (VP8X) of `width` × `height` pixels, its animation flag set when `animated`. */
export function webpXOf(width: number, height: number, animated = false): Uint8Array {
  const out = new Uint8Array(30);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode('RIFF'), 0);
  view.setUint32(4, 22, true);
  out.set(new TextEncoder().encode('WEBPVP8X'), 8);
  view.setUint32(16, 10, true);
  out[20] = animated ? 0x02 : 0;
  for (const [at, v] of [
    [24, width - 1],
    [27, height - 1],
  ]) {
    out[at] = v & 0xff;
    out[at + 1] = (v >>> 8) & 0xff;
    out[at + 2] = (v >>> 16) & 0xff;
  }
  return out;
}

/** pngOf with an acTL chunk (an animated PNG's control) between IHDR and IDAT, or after IDAT when `late`. */
export function apngOf(width: number, height: number, late = false): Uint8Array {
  const png = pngOf(width, height);
  const data = new Uint8Array(8);
  new DataView(data.buffer).setUint32(0, 2);
  const chunk = new Uint8Array(20);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, 8);
  chunk.set(new TextEncoder().encode('acTL'), 4);
  chunk.set(data, 8);
  view.setUint32(16, crc32(chunk.subarray(4, 16)));
  // IHDR ends at 33; IEND is the last 12 bytes.
  const at = late ? png.length - 12 : 33;
  return new Uint8Array([...png.subarray(0, at), ...chunk, ...png.subarray(at)]);
}

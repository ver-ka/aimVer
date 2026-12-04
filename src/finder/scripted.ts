/**
 * Test support: input scripts that play a finder block (or warm-up) like a person with a known best
 * sens, from a local mirror of the block (same config). For the session runner's unit tests and the
 * browser tests and screenshots. Not used by the app.
 *
 * Each flick: back to the centre and click it, then, after a reaction time, a smooth (minimum-jerk)
 * movement to an endpoint off the target along the flick axis, polled every POLL_MS, and a click.
 * Movement time follows Fitts's law, scaled by how far the block's sens is from the player's best.
 */
import { anglesTo } from '../sim/math';
import { mulberry32 } from '../sim/rng';
import { FinderBlock, type BlockConfig } from './block';

/** One event at run time t: kind 0 a move of (dx, dy) counts, 1 a left click. */
export type Ev = [t: number, kind: 0 | 1, dx: number, dy: number];

export interface ScriptedPlayer {
  /** Movement time factor at this cm/360: 1 at the player's best, more elsewhere. */
  slowness(cm360: number): number;
  /** Endpoint error spread along the flick axis, degrees. */
  errSd: number;
  /** Movement time noise, as a log-normal sigma. */
  mtNoise: number;
}

/** Slower by `curvature` x (ln of the distance from the best)^2 either side of `bestCm`. */
export function peakedPlayer(bestCm: number, curvature: number, errSd = 0.45, mtNoise = 0.05): ScriptedPlayer {
  return {
    slowness: (cm) => {
      const x = Math.log(cm / bestCm);
      return 1 + curvature * x * x;
    },
    errSd,
    mtNoise,
  };
}

/** Polling interval of the scripted mouse. */
export const POLL_MS = 8;
const REACTION_MS = 160;
const RETURN_MS = 140;

function normal(rng: () => number): number {
  const u = 1 - rng();
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * The events of one block (or a warm-up until `untilMs`) played at `cm360`, run times from 0. A block
 * script ends on its last click; a warm-up's flicks stop before its end.
 */
export function blockScript(cfg: BlockConfig, cm360: number, player: ScriptedPlayer, salt = 0, untilMs = cfg.durationMs - 400): Ev[] {
  const rng = mulberry32((cfg.seed ^ Math.imul(salt + 1, 0x2545f491)) >>> 0);
  const b = new FinderBlock(cfg);
  const k = cfg.degPerCount;
  const evs: Ev[] = [];
  let t = 20;
  const moveTo = (yaw: number, pitch: number, at: number) => {
    const dx = Math.round(-(yaw - b.aim.yaw) / k);
    const dy = Math.round(-(pitch - b.aim.pitch) / k);
    if (dx === 0 && dy === 0) return;
    b.move(at, dx, dy);
    evs.push([at, 0, dx, dy]);
  };
  const glide = (yaw: number, pitch: number, from: number, ms: number) => {
    const y0 = b.aim.yaw;
    const p0 = b.aim.pitch;
    const n = Math.max(2, Math.round(ms / POLL_MS));
    for (let i = 1; i <= n; i++) {
      const s = i / n;
      const m = s * s * s * (10 - 15 * s + 6 * s * s);
      moveTo(y0 + (yaw - y0) * m, p0 + (pitch - p0) * m, from + (ms * i) / n);
    }
  };
  const click = (at: number) => {
    b.down(at);
    evs.push([at, 1, 0, 0]);
  };
  const slow = player.slowness(cm360);
  while (!b.finished && t < untilMs) {
    // Back to the centre and click it: the outer target appears.
    glide(0, 0, t, RETURN_MS);
    t += RETURN_MS + 30;
    click(t);
    if (b.finished) break;
    const tg = b.targets()[0];
    const at = anglesTo(tg.x, tg.y, tg.z);
    const dYaw = at.yaw - b.aim.yaw;
    const dPitch = at.pitch - b.aim.pitch;
    const dist = Math.hypot(dYaw, dPitch) || 1;
    const err = player.errSd * normal(rng);
    const side = 0.3 * player.errSd * normal(rng);
    const ux = dYaw / dist;
    const uy = dPitch / dist;
    const endYaw = at.yaw + ux * err - uy * side;
    const endPitch = at.pitch + uy * err + ux * side;
    const id = Math.log2(dist / 1.5 + 1);
    const mt = (90 + 130 * id) * slow * Math.exp(player.mtNoise * normal(rng));
    const start = t + REACTION_MS;
    glide(endYaw, endPitch, start, mt);
    t = start + mt + 25;
    click(t);
    t += 60;
  }
  return evs;
}

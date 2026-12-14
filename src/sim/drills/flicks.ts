import type { Arcade } from '../arcade/layer';
import { throughputOf } from '../fitts';
import { aimDir, rayHitsSphere } from '../math';
import { TargetMods } from '../modifiers';
import { MOVE_RANGE_DEG, angularRadiusDeg, minPitchDeg, viewYawLimitDeg, type FlicksParams } from '../params';
import { EYE, NO_MODIFIERS, type Aim, type DrillLogic, type DrillResult, type Modifiers, type RunConfig, type Target, type Vec3 } from '../types';

/**
 * Flicks score nothing until this many trials are recorded. Throughput from two or three trials is
 * mostly luck (two near-equal clicks give a tiny effective width and a huge figure), so a run that
 * ended early could outscore any full run.
 */
export const FLICKS_MIN_TRIALS = 5;

/** Trial geometry in the (yaw, pitch) plane: distance from spawn aim to centre, and the click's signed offset from the centre along that axis (overshoot positive). */
export function measureTrial(
  fromYaw: number, fromPitch: number, tYaw: number, tPitch: number,
  clickYaw: number, clickPitch: number,
  out: { distanceDeg: number; errDeg: number },
): void {
  const ay = tYaw - fromYaw;
  const ap = tPitch - fromPitch;
  const d = Math.hypot(ay, ap);
  out.distanceDeg = d;
  out.errDeg = d === 0 ? 0 : ((clickYaw - tYaw) * ay + (clickPitch - tPitch) * ap) / d;
}

/**
 * Centre and back: a centre target (yaw 0, pitch 0); hitting it brings an outer target at a seeded
 * direction, hitting that brings the centre back. Misses count as shots and change nothing else.
 * With modifiers an expiry also moves on (with no trial), and a moving target's trial is measured
 * at its position on the tick of the hit. With `arcade`, each target takes the arcade layer's spawn
 * rule (TargetMods); one target has no neighbour, so its radius has no cap.
 */
export function createFlicks(cfg: RunConfig, rng: () => number, p: FlicksParams, m: Modifiers = NO_MODIFIERS, arcade: Arcade | null = null): DrillLogic {
  const target: Target = { id: 0, x: 0, y: 0, z: 0, r: p.radius };
  const list: readonly Target[] = [target];
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  // Spawn angles of the current target, and its angles now (moving targets).
  const tAim: Aim = { yaw: 0, pitch: 0 };
  const now: Aim = { yaw: 0, pitch: 0 };
  let outer = false;
  // A hit from no further than this from the centre was no flick: it counts, but records no trial.
  // This covers the opening centre hit (the aim starts on it).
  const noFlickDeg = angularRadiusDeg(p.radius, p.distance);
  // Downward pitch cap keeping every target clear of the floor.
  const lowPitch = minPitchDeg(p.radius, p.distance);
  const mods = new TargetMods(m, cfg.seed, 1, arcade, Infinity);
  // Moving: the centre target never moves. An outer target's whole range stays in view and at least
  // twice the angular radius + 1 deg from the centre (resolveParams' ring rule), so it cannot reach an
  // aim anywhere on the centre target. Its spawn already clears that (minDeg is above the ring); its
  // range is cut to what keeps the whole slide clear, possibly to 0.
  const yawLimit = viewYawLimitDeg(p.radius, p.distance);
  const clear = 2 * noFlickDeg + 1;
  let outerRange = 0;
  // Aim at the moment the current target appeared.
  let fromYaw = 0;
  let fromPitch = 0;
  let spawnT = 0;
  let nextId = 1;
  let lastHit = 0;
  let hits = 0;
  let shots = 0;

  // Per-trial data in typed arrays sized once for the run; once full, every click is ignored.
  let n = 0;
  const cap = Math.ceil(cfg.durationMs / 20) + 1;
  const dist = new Float64Array(cap);
  const mt = new Float64Array(cap);
  const err = new Float64Array(cap);
  const scratch = { distanceDeg: 0, errDeg: 0 };

  /**
   * Planar distance from centre in [minDeg, maxDeg]; |pitch| <= min(maxPitchDeg, distance), so it
   * never needs a re-roll. Pitch is then raised to the floor cap if below it; yaw is solved after,
   * so the distance is kept. Always three draws.
   */
  const pickOuter = (): void => {
    const d = p.minDeg + rng() * (p.maxDeg - p.minDeg);
    const pitchMax = p.maxPitchDeg < d ? p.maxPitchDeg : d;
    const drawn = (rng() * 2 - 1) * pitchMax;
    const pitch = drawn < lowPitch ? lowPitch : drawn;
    const yaw = Math.sqrt(d * d - pitch * pitch);
    if (mods.moving) fitRange(yaw, pitch);
    tAim.yaw = rng() < 0.5 ? -yaw : yaw;
    tAim.pitch = pitch;
  };

  /** Sets the outer target's range: as much of MOVE_RANGE_DEG as keeps the whole slide in view and clear of the centre. */
  const fitRange = (yaw: number, pitch: number): void => {
    const need = clear * clear - pitch * pitch;
    let r = yawLimit - yaw;
    if (need > 0 && yaw - Math.sqrt(need) < r) r = yaw - Math.sqrt(need);
    outerRange = r >= MOVE_RANGE_DEG ? MOVE_RANGE_DEG : r > 0 ? r : 0;
  };

  /** Puts the target at angles `a`. */
  const placeAt = (a: Aim): void => {
    aimDir(a, dir);
    target.x = EYE.x + dir.x * p.distance;
    target.y = EYE.y + dir.y * p.distance;
    target.z = EYE.z + dir.z * p.distance;
  };

  const show = (t: number, aim: Aim): void => {
    if (outer) pickOuter();
    else {
      tAim.yaw = 0;
      tAim.pitch = 0;
    }
    placeAt(tAim);
    target.r = p.radius;
    target.id = nextId++;
    fromYaw = aim.yaw;
    fromPitch = aim.pitch;
    spawnT = t;
    mods.spawn(0, outer ? outerRange : 0);
    // Arcade: a tiny or big target has its size at once, not from the next tick.
    if (arcade) target.r = mods.radius(0, p.radius);
  };

  const tp = (): number => (n < FLICKS_MIN_TRIALS ? 0 : throughputOf(n, dist, mt, err));
  const score = (): number => (shots === 0 ? 0 : tp() * (hits / shots));

  show(0, { yaw: 0, pitch: 0 });
  mods.stagger();

  return {
    targets: () => list,
    onDown(t: number, aim: Aim): boolean {
      if (n === cap) return false;
      shots++;
      aimDir(aim, dir);
      if (!rayHitsSphere(dir, target)) {
        mods.miss();
        return false;
      }
      hits++;
      const yawNow = mods.moving ? tAim.yaw + mods.offset[0] : tAim.yaw;
      measureTrial(fromYaw, fromPitch, yawNow, tAim.pitch, aim.yaw, aim.pitch, scratch);
      if (scratch.distanceDeg > noFlickDeg) {
        dist[n] = scratch.distanceDeg;
        mt[n] = t - spawnT;
        err[n] = scratch.errDeg;
        n++;
      }
      lastHit = target.id;
      outer = !outer;
      show(t, aim);
      return true;
    },
    onTick(t: number, aim: Aim): void {
      if (!mods.ticking) return;
      if (mods.tick(0)) {
        // Expired: a miss; move on to the next target without a trial.
        shots++;
        outer = !outer;
        show(t, aim);
        mods.miss();
        return;
      }
      if (mods.moving) {
        now.yaw = tAim.yaw + mods.offset[0];
        now.pitch = tAim.pitch;
        placeAt(now);
      }
      target.r = mods.radius(0, p.radius);
    },
    over: () => mods.over,
    liveScore: score,
    liveHits: () => hits,
    liveShots: () => shots,
    lastHitId: () => lastHit,
    result(durationMs: number): DrillResult {
      const throughput = tp();
      const accuracy = shots === 0 ? 0 : hits / shots;
      return { drill: cfg.drill, durationMs, score: throughput * accuracy, hits, shots, accuracy, throughput };
    },
  };
}

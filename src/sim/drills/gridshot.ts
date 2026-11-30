import { aimDir, rayHitsSphere } from '../math';
import type { GridshotParams } from '../params';
import { EYE, type Aim, type DrillLogic, type RunConfig, type RunResult, type Target, type Vec3 } from '../types';

export const HIT_POINTS = 100;
export const MISS_POINTS = -50;

/** Points after one shot: the floor at 0 applies on every change. */
export function scoreAfter(score: number, hit: boolean): number {
  const next = score + (hit ? HIT_POINTS : MISS_POINTS);
  return next < 0 ? 0 : next;
}

export function createGridshot(cfg: RunConfig, rng: () => number, p: GridshotParams): DrillLogic {
  const { cols, rows, spacingX, spacingY } = p;
  const cells = cols * rows;
  // resolveParams already clamps; kept here so a respawn always has a free cell to pick.
  const live = Math.min(p.live, cells - 1);
  const list: Target[] = [];
  const cellOf = new Int32Array(live).fill(-1);
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  let nextId = 1;
  let hits = 0;
  let shots = 0;
  let score = 0;

  const place = (target: Target, cell: number): void => {
    target.x = ((cell % cols) - (cols - 1) / 2) * spacingX;
    target.y = EYE.y + (Math.floor(cell / cols) - (rows - 1) / 2) * spacingY;
    target.id = nextId++;
  };

  const isFree = (cell: number): boolean => {
    for (let i = 0; i < live; i++) if (cellOf[i] === cell) return false;
    return true;
  };

  // The caller's own cell is still occupied here, so a respawn never lands on it.
  const pickCell = (): number => {
    for (;;) {
      const c = Math.floor(rng() * cells);
      if (isFree(c)) return c;
    }
  };

  for (let i = 0; i < live; i++) {
    const target: Target = { id: 0, x: 0, y: 0, z: -p.distance, r: p.radius };
    const cell = pickCell();
    cellOf[i] = cell;
    place(target, cell);
    list.push(target);
  }

  return {
    targets: () => list,
    onDown(_t: number, aim: Aim): boolean {
      shots++;
      aimDir(aim, dir);
      for (let i = 0; i < list.length; i++) {
        if (!rayHitsSphere(dir, list[i])) continue;
        hits++;
        score = scoreAfter(score, true);
        const cell = pickCell();
        cellOf[i] = cell;
        place(list[i], cell);
        return true;
      }
      score = scoreAfter(score, false);
      return false;
    },
    onTick(): void {},
    liveScore: () => score,
    result(durationMs: number): RunResult {
      const accuracy = shots === 0 ? 0 : hits / shots;
      return { drill: cfg.drill, durationMs, score, hits, shots, accuracy };
    },
  };
}

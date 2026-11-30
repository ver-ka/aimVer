import { aimDir, rayHitsSphere } from '../math';
import type { Aim, DrillLogic, RunConfig, RunResult, Target, Vec3 } from '../types';

const COLS = 5;
const ROWS = 4;
const CELLS = COLS * ROWS;
const LIVE = 3;
const RADIUS = 0.45;
const Z = -14;

export function createGridshot(cfg: RunConfig, rng: () => number): DrillLogic {
  const list: Target[] = [];
  const cellOf: number[] = [];
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  let nextId = 1;
  let hits = 0;
  let shots = 0;

  const place = (target: Target, cell: number): void => {
    target.x = ((cell % COLS) - 2) * 1.9;
    target.y = 1.0 + Math.floor(cell / COLS) * 1.25;
    target.id = nextId++;
  };

  const isFree = (cell: number): boolean => {
    for (let i = 0; i < cellOf.length; i++) if (cellOf[i] === cell) return false;
    return true;
  };

  // The caller's own cell is still occupied here, so a respawn never lands on it.
  const pickCell = (): number => {
    for (;;) {
      const c = Math.floor(rng() * CELLS);
      if (isFree(c)) return c;
    }
  };

  for (let i = 0; i < LIVE; i++) {
    const target: Target = { id: 0, x: 0, y: 0, z: Z, r: RADIUS };
    const cell = pickCell();
    cellOf.push(cell);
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
        const cell = pickCell();
        cellOf[i] = cell;
        place(list[i], cell);
        return true;
      }
      return false;
    },
    onTick(): void {},
    liveScore: () => (shots === 0 ? 0 : hits * (hits / shots)),
    result(durationMs: number): RunResult {
      const accuracy = shots === 0 ? 0 : hits / shots;
      return { drill: cfg.drill, durationMs, score: hits * accuracy, hits, shots, accuracy };
    },
  };
}

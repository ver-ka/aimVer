import { describe, expect, it } from 'vitest';
import { anglesTo } from '../math';
import { Run } from '../run';
import type { GridshotParams } from '../params';
import type { RunConfig, Target } from '../types';

const cfg: RunConfig = { drill: 'gridshot', seed: 5, durationMs: 60000, degPerCount: 0.01 };
const custom: Partial<GridshotParams> = { cols: 4, rows: 2, spacingX: 2, spacingY: 1, radius: 0.3, distance: 16, live: 5 };
const cellKey = (t: Target) => `${t.x.toFixed(3)},${t.y.toFixed(3)}`;

function aimAt(run: Run, target: { x: number; y: number; z: number }, t: number): void {
  const a = anglesTo(target.x, target.y, target.z);
  const dx = Math.round(-(a.yaw - run.aim.yaw) / cfg.degPerCount);
  const dy = Math.round(-(a.pitch - run.aim.pitch) / cfg.degPerCount);
  run.move(t, dx, dy);
}

/** Every cell centre of a grid, as keys. */
function cellKeys(cols: number, rows: number, sx: number, sy: number): Set<string> {
  const keys = new Set<string>();
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      keys.add(cellKey({ id: 0, x: (c - (cols - 1) / 2) * sx, y: 2.6 + (r - (rows - 1) / 2) * sy, z: 0, r: 0 }));
    }
  }
  return keys;
}

function expectValid(run: Run, live: number, cells: Set<string>, r: number, z: number): void {
  const ts = run.targets();
  expect(ts).toHaveLength(live);
  expect(new Set(ts.map(cellKey)).size).toBe(live);
  for (const t of ts) {
    expect(cells.has(cellKey(t))).toBe(true);
    expect(t.r).toBe(r);
    expect(t.z).toBe(z);
  }
}

describe('gridshot', () => {
  it('starts with 3 targets in distinct cells of a 3x3 grid centred on the crosshair', () => {
    const cells = cellKeys(3, 3, 1.3, 1.3);
    expect(cells.has('0.000,2.600')).toBe(true);
    expect(cells.has('-1.300,1.300')).toBe(true);
    expectValid(new Run(cfg), 3, cells, 0.5, -12);
  });

  it('a respawn never lands on the cell it left or on another live target', () => {
    for (const params of [undefined, custom]) {
      const run = new Run({ ...cfg, params });
      const live = params ? 5 : 3;
      const cells = params ? cellKeys(4, 2, 2, 1) : cellKeys(3, 3, 1.3, 1.3);
      const list = run.targets();
      const first = list[0];
      let t = 0;
      for (let i = 0; i < 200; i++) {
        const idx = i % live;
        const before = cellKey(run.targets()[idx]);
        const id = run.targets()[idx].id;
        aimAt(run, run.targets()[idx], (t += 5));
        expect(run.down((t += 5))).toBe(true);
        expect(cellKey(run.targets()[idx])).not.toBe(before);
        expect(run.targets()[idx].id).not.toBe(id);
        expectValid(run, live, cells, params ? 0.3 : 0.5, params ? -16 : -12);
      }
      expect(run.targets()).toBe(list);
      expect(run.targets()[0]).toBe(first);
    }
  });

  it('clamps live to one less than the number of cells', () => {
    const run = new Run({ ...cfg, params: { cols: 2, rows: 2, live: 12 } });
    const cells = cellKeys(2, 2, 1.3, 1.3);
    expectValid(run, 3, cells, 0.5, -12);
    let t = 0;
    for (let i = 0; i < 50; i++) {
      aimAt(run, run.targets()[i % 3], (t += 5));
      expect(run.down((t += 5))).toBe(true);
      expectValid(run, 3, cells, 0.5, -12);
    }
  });

  it('miss counts a shot and leaves targets alone', () => {
    const run = new Run(cfg);
    const before = run.targets().map((t) => ({ ...t }));
    run.move(10, 0, -8000); // pitch 80
    expect(run.aim.pitch).toBe(80);
    expect(run.down(20)).toBe(false);
    const r = run.result();
    expect([r.hits, r.shots]).toEqual([0, 1]);
    expect(run.targets()).toEqual(before);
  });

  it('scores +100 per hit and -50 per miss, never below 0 at any point', () => {
    for (const params of [undefined, custom]) {
      const run = new Run({ ...cfg, params });
      let t = 10;
      const hit = () => {
        aimAt(run, run.targets()[0], (t += 10));
        expect(run.down((t += 10))).toBe(true);
      };
      const miss = () => {
        run.move((t += 10), 0, -1e6); // pitch clamps to 89, far from every target
        expect(run.down((t += 10))).toBe(false);
      };
      const seen: number[] = [];
      for (const step of [hit, hit, miss, miss, miss, miss, miss, hit]) {
        step();
        seen.push(run.liveScore());
        expect(run.result().score).toBe(run.liveScore());
      }
      expect(seen).toEqual([100, 200, 150, 100, 50, 0, 0, 100]);
      const r = run.result();
      expect([r.hits, r.shots, r.accuracy]).toEqual([3, 8, 3 / 8]);
    }
  });

  it('scores 0 with no shots', () => {
    const run = new Run(cfg);
    run.advance(cfg.durationMs);
    expect(run.result()).toEqual({ drill: 'gridshot', durationMs: 60000, score: 0, hits: 0, shots: 0, accuracy: 0, endedAtMs: 60000 });
  });
});

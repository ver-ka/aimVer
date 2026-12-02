import { expect } from '@playwright/test';
import { stepConfig, type Preset } from '../src/preset';
import { degPerCount } from '../src/sens';
import { anglesTo, Run } from '../src/sim';
import { DEFAULT_SETTINGS } from '../src/store';

/**
 * Mouse counts that hit the first listed target of a preset's first step `n` times, from a local
 * mirror of that step under the default settings. The step must be gridshot.
 */
export function firstStepHits(preset: Preset, seed: number, n: number): [number, number][] {
  const k = degPerCount(DEFAULT_SETTINGS.cm360, DEFAULT_SETTINGS.mice[0].dpi);
  const mirror = new Run(stepConfig(preset, 0, seed, k));
  expect(mirror.cfg.drill).toBe('gridshot');
  const script: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = mirror.targets()[0];
    const want = anglesTo(t.x, t.y, t.z);
    const dx = Math.round(-(want.yaw - mirror.aim.yaw) / k);
    const dy = Math.round(-(want.pitch - mirror.aim.pitch) / k);
    mirror.move(0, dx, dy);
    mirror.down(0);
    script.push([dx, dy]);
  }
  expect(mirror.result().hits).toBe(n);
  return script;
}

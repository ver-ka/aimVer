import { drillName } from '../app/copy';
import { runLabel } from '../app/play/result/stats';
import type { DailyDef } from './def';
import { TWIST_NAME } from './twists';

/** `gridshot · 30 s · shrinking targets`: the daily's drill, length and twist (the play page's note under `daily #12`); clusters reads `150 kills`. */
export function dailyNote(d: Pick<DailyDef, 'drill' | 'durationMs' | 'twist'>): string {
  return `${drillName(d.drill)} · ${runLabel(d.drill, d.durationMs)} · ${TWIST_NAME[d.twist]}`;
}

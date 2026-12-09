import { drillName } from '../app/copy';
import { runLabel } from '../app/play/result/stats';
import type { ClustersParams } from '../sim';
import { TWIST_NAME } from '../daily/twists';
import type { RoomMatch, RoomSettings } from './settings';

const MATCH_TEXT: Record<RoomMatch, string> = { one: 'one round', ft3: 'first to 3' };

/**
 * `gridshot · 30 s · tiny targets · first to 3`; a code drill reads `custom · flicks · 45 s · one round`
 * and never its preset's name (other players chose none of it); clusters reads its kills.
 */
export function roomSettingsText(s: RoomSettings): string {
  const parts: string[] = [];
  if (s.drill.kind === 'code') {
    const { drill, durationMs, params } = s.drill.step;
    parts.push('custom', drillName(drill), drill === 'clusters' ? runLabel(drill, durationMs, (params as ClustersParams).total) : runLabel(drill, durationMs));
  } else {
    parts.push(drillName(s.drill.drill), runLabel(s.drill.drill, s.drill.durationMs));
  }
  if (s.twist !== null) parts.push(TWIST_NAME[s.twist]);
  parts.push(MATCH_TEXT[s.match]);
  return parts.join(' · ');
}

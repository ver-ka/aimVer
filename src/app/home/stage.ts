import type { DrillId } from '../../sim';
import { drillName } from '../copy';
import { SKILLS, type SkillLabel } from './skills';

// Pure logic for the home's drill bar and stage. No DOM.

export const HOME_ORDER: readonly DrillId[] = SKILLS.flatMap((s) => s.drills);

/** The next (step 1) or previous (step -1) drill in HOME_ORDER, wrapping around. */
export function nextDrill(d: DrillId, step: 1 | -1): DrillId {
  const i = HOME_ORDER.indexOf(d);
  const n = HOME_ORDER.length;
  return HOME_ORDER[(i + step + n) % n];
}

export function skillOf(d: DrillId): SkillLabel {
  return (SKILLS.find((s) => s.drills.includes(d)) ?? SKILLS[0]).label;
}

/** The drill bar's label: drillName, with the two switching drills spaced. */
export function barLabel(d: DrillId): string {
  if (d === 'switchtrack') return 'switch track';
  if (d === 'switchflick') return 'switch flick';
  return drillName(d);
}

/** Bar heights in percent: 20 at the lowest score, 100 at the highest, all 60 when they are equal. */
export function barHeights(scores: readonly number[]): number[] {
  if (scores.length === 0) return [];
  const min = Math.min(...scores);
  const max = Math.max(...scores);
  if (min === max) return scores.map(() => 60);
  return scores.map((v) => 20 + (80 * (v - min)) / (max - min));
}

export type HomeKeyInput = {
  key: string;
  alt: boolean;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
  target: 'body' | 'stage' | 'other';
  menuOpen: boolean;
};

/**
 * What a key press does on home: arrows step the drill and space or enter start it, only from the body
 * or the stage, with no modifier and no menu open. On the stage, enter is the link's own.
 */
export function homeKey(i: HomeKeyInput): 'prev' | 'next' | 'start' | null {
  if (i.alt || i.ctrl || i.meta || i.shift || i.menuOpen || i.target === 'other') return null;
  if (i.key === 'ArrowRight') return 'next';
  if (i.key === 'ArrowLeft') return 'prev';
  if (i.key === ' ') return 'start';
  if (i.key === 'Enter' && i.target === 'body') return 'start';
  return null;
}

import type { DrillId } from '../../sim';

// The home's drill cards by skill: one labelled grid each, in this order. Every drill is in exactly
// one skill (skills.test.ts). Pure; no DOM.

export type SkillLabel = 'clicking' | 'tracking' | 'switching';

export interface Skill {
  label: SkillLabel;
  drills: readonly DrillId[];
}

export const SKILLS: readonly Skill[] = [
  { label: 'clicking', drills: ['gridshot', 'flicks', 'precision', 'clusters'] },
  { label: 'tracking', drills: ['tracking'] },
  { label: 'switching', drills: ['switchtrack', 'switchflick'] },
];

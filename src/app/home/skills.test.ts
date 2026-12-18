import { describe, expect, it } from 'vitest';
import { DRILL_IDS } from '../../sim';
import { labelCaseOk } from '../copy';
import { SKILLS } from './skills';

describe('skills', () => {
  it('every DRILL_IDS entry is in exactly one skill', () => {
    for (const d of DRILL_IDS) expect(SKILLS.filter((s) => s.drills.includes(d)), d).toHaveLength(1);
    expect(SKILLS.flatMap((s) => s.drills).sort()).toEqual([...DRILL_IDS].sort());
  });

  it('clicking, tracking, switching, each with its drills in order', () => {
    expect(SKILLS.map((s) => [s.label, s.drills])).toEqual([
      ['clicking', ['gridshot', 'flicks', 'precision', 'clusters']],
      ['tracking', ['tracking']],
      ['switching', ['switchtrack', 'switchflick']],
    ]);
    for (const s of SKILLS) expect(labelCaseOk(s.label)).toBe(true);
  });
});

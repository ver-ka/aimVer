// Cases for the badge rules, shared by the TypeScript test (badgeRules.test.ts) and the SQL test,
// which inserts each case's runs into public.runs: so every run is on a board, has a uuid, and plays
// no longer than its length.

import type { DrillId } from '../sim';
import type { RuleRun } from './badgeRules';
import type { BadgeId } from './badges';

export interface BadgeCase { name: string; createdAt: string; runs: RuleRun[]; want: BadgeId[] }

/** An account made after BETA_BEFORE, so it earns no beta. */
const AFTER_BETA = '2027-02-01T00:00:00.000Z';

let nextId = 1;
function uuid(): string {
  return `00000000-0000-4000-8000-${(nextId++).toString(16).padStart(12, '0')}`;
}

/** A verified run on a board, at that ISO time (accuracy 0.5 and no consistency, so never perfect). */
function run(at: string, drill: DrillId = 'gridshot', durationMs = 15000, over: Partial<RuleRun> = {}): RuleRun {
  return { id: uuid(), at, drill, durationMs, accuracy: 0.5, consistency: null, verified: true, held: false, hidden: false, ...over };
}

const DAY = '2027-03-01T10:00:00.000Z';
/** A perfect run's numbers: every shot a hit, consistency over 90. */
const FLAWLESS = { accuracy: 1, consistency: 95 } as const;

function build(): BadgeCase[] {
  const c = (name: string, runs: RuleRun[], want: BadgeId[], createdAt = AFTER_BETA): BadgeCase => ({ name, createdAt, runs, want });
  return [
    c('beta: made a second before 2027 in new york', [], ['beta'], '2027-01-01T04:59:59.000Z'),
    c('beta: made a millisecond before midnight in new york', [], ['beta'], '2027-01-01T04:59:59.999Z'),
    c('no beta: made at midnight in new york, 2027', [], [], '2027-01-01T05:00:00.000Z'),
    c('beta: made 31 dec at 11 pm in new york', [], ['beta'], '2027-01-01T04:00:00.000Z'),

    c('perfect: gridshot 60 s at accuracy 1, consistency 95', [run(DAY, 'gridshot', 60000, FLAWLESS)], ['perfect']),
    c('perfect: precision 60 s at accuracy 1, consistency 90.5', [run(DAY, 'precision', 60000, { accuracy: 1, consistency: 90.5 })], ['perfect']),
    c('no perfect: consistency exactly 90', [run(DAY, 'gridshot', 60000, { accuracy: 1, consistency: 90 })], []),
    c('no perfect: no consistency (a run from before it was stored)', [run(DAY, 'gridshot', 60000, { accuracy: 1, consistency: null })], []),
    c('no perfect: gridshot 30 s', [run(DAY, 'gridshot', 30000, FLAWLESS)], []),
    c('no perfect: accuracy 0.999', [run(DAY, 'gridshot', 60000, { ...FLAWLESS, accuracy: 0.999 })], []),
    c('no perfect: flicks 60 s', [run(DAY, 'flicks', 60000, FLAWLESS)], []),
    c('no perfect: held', [run(DAY, 'gridshot', 60000, { ...FLAWLESS, held: true })], []),
    c('no perfect: hidden', [run(DAY, 'gridshot', 60000, { ...FLAWLESS, hidden: true })], []),
    c('no perfect: unverified', [run(DAY, 'gridshot', 60000, { ...FLAWLESS, verified: false })], []),
    c('perfect: one perfect run among others', [run(DAY), run('2027-03-01T11:00:00.000Z', 'precision', 60000, FLAWLESS), run('2027-03-01T12:00:00.000Z', 'gridshot', 60000)], ['perfect']),

    c('everything the rules give at once, rarest first', [run('2026-12-09T10:00:00.000Z', 'gridshot', 60000, FLAWLESS)], ['perfect', 'beta'], '2026-11-01T00:00:00.000Z'),
  ];
}

export const BADGE_CASES: readonly BadgeCase[] = build();

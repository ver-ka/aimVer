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

/** A verified run on a board, at that ISO time (accuracy 0.5, so never perfect). */
function run(at: string, drill: DrillId = 'gridshot', durationMs = 15000, over: Partial<RuleRun> = {}): RuleRun {
  return { id: uuid(), at, drill, durationMs, playedMs: durationMs, accuracy: 0.5, verified: true, held: false, hidden: false, ...over };
}

/** `n` runs from `start`, one a minute. */
function many(n: number, start: string, drill: DrillId = 'gridshot', durationMs = 15000, over: Partial<RuleRun> = {}): RuleRun[] {
  const t = Date.parse(start);
  return Array.from({ length: n }, (_, i) => run(new Date(t + i * 60_000).toISOString(), drill, durationMs, over));
}

/** The 120 s clusters board: 30 of these play exactly 1 h. */
const clusters = (n: number, start: string, over: Partial<RuleRun> = {}) => many(n, start, 'clusters', 120000, over);

/** One run on each of these UTC days (`yyyy-mm-dd`), alternating 23:59 and 00:01 so neighbours sit two minutes apart. */
function onDays(days: readonly string[], over: Partial<RuleRun> = {}): RuleRun[] {
  return days.map((d, i) => run(`${d}T${i % 2 === 0 ? '23:59' : '00:01'}:00.000Z`, 'gridshot', 15000, over));
}

/** `n` consecutive UTC days from `start`. */
function days(start: string, n: number): string[] {
  const t = Date.parse(`${start}T00:00:00.000Z`);
  return Array.from({ length: n }, (_, i) => new Date(t + i * 86_400_000).toISOString().slice(0, 10));
}

const DAY = '2027-03-01T10:00:00.000Z';
const ALL_DRILLS: [DrillId, number][] = [['gridshot', 30000], ['flicks', 15000], ['precision', 30000], ['tracking', 60000], ['clusters', 120000]];

function build(): BadgeCase[] {
  const c = (name: string, runs: RuleRun[], want: BadgeId[], createdAt = AFTER_BETA): BadgeCase => ({ name, createdAt, runs, want });
  const pair = (d: string) => [run(`${d}T23:59:00.000Z`), run(`${days(d, 2)[1]}T00:01:00.000Z`)];
  return [
    c('beta: made a second before 2027', [], ['beta'], '2026-12-31T23:59:59.000Z'),
    c('no beta: made at 2027', [], [], '2027-01-01T00:00:00.000Z'),

    c('time-1h: exactly 3,600,000 played ms', clusters(30, DAY), ['time-1h']),
    c('no time-1h: 3,599,999 played ms', [...clusters(29, DAY), run('2027-03-01T12:00:00.000Z', 'clusters', 120000, { playedMs: 119_999 })], []),
    c('no time-1h: an unverified run makes up the hour', [...clusters(29, DAY), run('2027-03-01T12:00:00.000Z', 'clusters', 120000, { verified: false })], []),
    c('time-1h: a clusters run ended early plays its end', [...clusters(29, DAY), run('2027-03-01T12:00:00.000Z', 'clusters', 120000, { playedMs: 60000 }), run('2027-03-01T12:10:00.000Z', 'gridshot', 60000)], ['time-1h']),

    c('runs-100: 100 verified runs', many(100, DAY), ['runs-100']),
    c('no runs-100: 100 runs, 99 verified', [...many(99, DAY), run('2027-03-01T12:00:00.000Z', 'gridshot', 15000, { verified: false })], []),
    c('no runs-100: a hidden run would make 100', [...many(99, DAY), run('2027-03-01T12:00:00.000Z', 'gridshot', 15000, { hidden: true })], []),

    c('a held run counts for runs', [...many(99, DAY), run('2027-03-01T12:00:00.000Z', 'gridshot', 15000, { held: true })], ['runs-100']),
    c('a held run counts for time', [...clusters(29, DAY), run('2027-03-01T12:00:00.000Z', 'clusters', 120000, { held: true })], ['time-1h']),
    c('a held run counts for a streak', [...onDays(days('2027-03-01', 6)), run('2027-03-07T12:00:00.000Z', 'gridshot', 15000, { held: true })], ['streak-7']),
    c('a held run does not count for all-rounder', ALL_DRILLS.map(([d, ms], i) => run(`2027-03-01T1${i}:00:00.000Z`, d, ms, { held: i === 4 })), []),
    c('a held run is not perfect', [run(DAY, 'gridshot', 60000, { accuracy: 1, held: true })], []),

    c('streak-7: 23:59 and 00:01 on 7 straight days across a month end', onDays(days('2027-03-27', 7)), ['streak-7']),
    c('streak-7: two runs on one day count once', [...onDays(days('2027-03-27', 7)), run('2027-03-28T12:00:00.000Z')], ['streak-7']),
    c('no streak-7: 23:59 then 00:01 is one day apart, six days', [...pair('2027-03-01'), ...pair('2027-03-03'), ...pair('2027-03-05')], []),
    c('no streak-7: a gap day', onDays([...days('2027-03-01', 3), ...days('2027-03-05', 4)]), []),
    c('no streak-7: an unverified run on the gap day', [...onDays([...days('2027-03-01', 3), ...days('2027-03-05', 4)]), run('2027-03-04T12:00:00.000Z', 'gridshot', 15000, { verified: false })], []),
    c('no streak-7: a hidden run on the gap day', [...onDays([...days('2027-03-01', 3), ...days('2027-03-05', 4)]), run('2027-03-04T12:00:00.000Z', 'gridshot', 15000, { hidden: true })], []),
    c('streak-30 and streak-7: 30 straight days', onDays(days('2027-03-01', 30)), ['streak-30', 'streak-7']),

    c('all-rounder: a counted run on each of the 5 drills', ALL_DRILLS.map(([d, ms], i) => run(`2027-03-01T1${i}:00:00.000Z`, d, ms)), ['all-rounder']),
    c('no all-rounder: four drills', ALL_DRILLS.slice(0, 4).map(([d, ms], i) => run(`2027-03-01T1${i}:00:00.000Z`, d, ms)), []),
    c('no all-rounder: the fifth drill unverified', ALL_DRILLS.map(([d, ms], i) => run(`2027-03-01T1${i}:00:00.000Z`, d, ms, { verified: i !== 4 })), []),

    c('perfect: gridshot 60 s at accuracy 1', [run(DAY, 'gridshot', 60000, { accuracy: 1 })], ['perfect']),
    c('perfect: precision 60 s at accuracy 1', [run(DAY, 'precision', 60000, { accuracy: 1 })], ['perfect']),
    c('no perfect: gridshot 30 s at accuracy 1', [run(DAY, 'gridshot', 30000, { accuracy: 1 })], []),
    c('no perfect: gridshot 60 s at accuracy 0.999', [run(DAY, 'gridshot', 60000, { accuracy: 0.999 })], []),
    c('no perfect: flicks 60 s at accuracy 1', [run(DAY, 'flicks', 60000, { accuracy: 1 })], []),
    c('no perfect: hidden', [run(DAY, 'gridshot', 60000, { accuracy: 1, hidden: true })], []),
    c('no perfect: unverified', [run(DAY, 'gridshot', 60000, { accuracy: 1, verified: false })], []),

    c(
      'everything the rules give at once, rarest first',
      [
        ...clusters(30, '2026-12-01T10:00:00.000Z'),
        ...onDays(days('2026-12-02', 7)),
        run('2026-12-09T10:00:00.000Z', 'gridshot', 60000, { accuracy: 1 }),
        ...ALL_DRILLS.slice(1, 4).map(([d, ms], i) => run(`2026-12-09T1${i + 1}:00:00.000Z`, d, ms)),
        ...many(59, '2026-12-09T15:00:00.000Z'),
      ],
      ['perfect', 'all-rounder', 'streak-7', 'beta', 'runs-100', 'time-1h'],
      '2026-11-01T00:00:00.000Z',
    ),
  ];
}

export const BADGE_CASES: readonly BadgeCase[] = build();

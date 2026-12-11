// Cases for stacking supporter grants, shared by the TypeScript test (supporter.test.ts) and the SQL
// test (supabase/tests/supporter.test.ts), which inserts each case's grants into
// public.supporter_grants and holds private.supporter_recompute to the same answer. No two grants of a
// case share a createdAt (the SQL breaks such a tie by id, which the TypeScript does not have).

import type { Grant } from './supporter';

export interface SupporterCase { name: string; grants: Grant[]; want: { until: string | null; months: number } }

const g = (createdAt: string, days: number, months: number, revoked = false): Grant => ({ createdAt, days, months, revoked });

export const SUPPORTER_CASES: readonly SupporterCase[] = [
  { name: 'no grants: never a supporter', grants: [], want: { until: null, months: 0 } },
  {
    name: 'one 1 month grant: 30 days from its purchase',
    grants: [g('2026-12-10T12:00:00.000Z', 30, 1)],
    want: { until: '2027-01-09T12:00:00.000Z', months: 1 },
  },
  {
    name: 'back to back: a second grant bought while active extends from the first one end',
    grants: [g('2026-12-10T12:00:00.000Z', 30, 1), g('2026-12-20T08:30:00.000Z', 90, 3)],
    want: { until: '2027-04-09T12:00:00.000Z', months: 4 },
  },
  {
    name: 'after a gap: a second grant bought after the first lapsed starts at its own purchase',
    grants: [g('2026-12-10T12:00:00.000Z', 30, 1), g('2027-03-01T00:00:00.000Z', 30, 1)],
    want: { until: '2027-03-31T00:00:00.000Z', months: 2 },
  },
  {
    name: 'a revoked middle grant of three: the later grants stack without it',
    grants: [
      g('2026-12-10T12:00:00.000Z', 30, 1),
      g('2026-12-15T12:00:00.000Z', 360, 12, true),
      g('2026-12-20T12:00:00.000Z', 30, 1),
    ],
    want: { until: '2027-02-08T12:00:00.000Z', months: 2 },
  },
  {
    name: 'a comp with 0 months: time but no months',
    grants: [g('2026-12-10T12:00:00.000Z', 14, 0)],
    want: { until: '2026-12-24T12:00:00.000Z', months: 0 },
  },
  {
    name: 'every grant revoked: no time and no months',
    grants: [g('2026-12-10T12:00:00.000Z', 30, 1, true), g('2026-12-11T12:00:00.000Z', 90, 3, true)],
    want: { until: null, months: 0 },
  },
  {
    name: 'grants given out of order are walked by purchase time',
    grants: [g('2027-01-05T00:00:00.000Z', 30, 1), g('2027-01-01T00:00:00.000Z', 30, 1)],
    want: { until: '2027-03-02T00:00:00.000Z', months: 2 },
  },
];

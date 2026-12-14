// Places, points and match standings. Task 7's SQL and Task 8's fake run the same cases.

import { ROUND_WINS } from './constants';
import type { RoomMatch } from './settings';

export type RoomStatus = 'ok' | 'void' | 'dnf';

export interface Placed { userId: string; status: RoomStatus; score: number; place: number; points: number }

export interface Standing { userId: string; wins: number; points: number; best: number }

type Row = { userId: string; status: RoomStatus; score: number; standing?: number | null };
type PlacedRow = Row & { place: number; points: number };

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Whether `o` ranks above `r`: by standing (score when it has none), then by score. */
const ahead = (o: Row, r: Row): boolean => {
  const a = o.standing ?? o.score;
  const b = r.standing ?? r.score;
  return a > b || (a === b && o.score > r.score);
};

/**
 * `ok` rows by standing descending (a knockout round's; score for a row without one), then score
 * descending, equal pairs sharing a place (1, 1, 3); `void` and `dnf` share the place after every
 * `ok`. Points are `rosterSize − place` for `ok`, else 0. Ordered by place, then userId. The SQL is
 * room_settle's `rank() over (order by coalesce(standing, score) desc, score desc)`.
 */
export function placeRound(rows: readonly Row[], rosterSize: number): Placed[] {
  const ok = rows.filter((r) => r.status === 'ok');
  const last = ok.length + 1;
  return rows
    .map((r) => {
      const place = r.status === 'ok' ? 1 + ok.filter((o) => ahead(o, r)).length : last;
      return { userId: r.userId, status: r.status, score: r.score, place, points: r.status === 'ok' ? rosterSize - place : 0 };
    })
    .sort((a, b) => a.place - b.place || byId(a.userId, b.userId));
}

/**
 * The match standings of `members` only (kicked and left players drop out). A win is an `ok` first
 * place; `best` is the best `ok` score, or 0. Ordered by wins, points, best (descending), then userId.
 */
export function standingsOf(results: readonly PlacedRow[], members: readonly string[]): Standing[] {
  return members
    .map((userId) => {
      const mine = results.filter((r) => r.userId === userId);
      const ok = mine.filter((r) => r.status === 'ok');
      return {
        userId,
        wins: ok.filter((r) => r.place === 1).length,
        points: mine.reduce((n, r) => n + r.points, 0),
        best: ok.reduce((n, r) => Math.max(n, r.score), 0),
      };
    })
    .sort((a, b) => b.wins - a.wins || b.points - a.points || b.best - a.best || byId(a.userId, b.userId));
}

export function matchOver(match: RoomMatch, closedRounds: number, standings: readonly Standing[]): boolean {
  return match === 'one' ? closedRounds >= 1 : standings.some((s) => s.wins >= ROUND_WINS);
}

/** Nobody while the match runs; then the round's `ok` firsts (one round) or everyone on `ROUND_WINS` (first to 3, co-winners). */
export function matchWinners(match: RoomMatch, closedRounds: number, standings: readonly Standing[]): string[] {
  if (!matchOver(match, closedRounds, standings)) return [];
  const need = match === 'one' ? 1 : ROUND_WINS;
  return standings.filter((s) => s.wins >= need).map((s) => s.userId);
}

const ok = (userId: string, score: number): Row => ({ userId, status: 'ok', score });
const bad = (userId: string, status: 'void' | 'dnf'): Row => ({ userId, status, score: 0 });
const placed = (userId: string, status: RoomStatus, score: number, place: number, points: number): Placed => ({ userId, status, score, place, points });

export const PLACE_CASES: readonly { name: string; rows: readonly Row[]; rosterSize: number; want: Placed[] }[] = [
  {
    name: '8 distinct scores',
    rows: [ok('u3', 500), ok('u1', 700), ok('u8', 0), ok('u2', 600), ok('u5', 300), ok('u4', 400), ok('u7', 100), ok('u6', 200)],
    rosterSize: 8,
    want: [700, 600, 500, 400, 300, 200, 100, 0].map((s, i) => placed(`u${i + 1}`, 'ok', s, i + 1, 7 - i)),
  },
  {
    name: '1v1 tie',
    rows: [ok('b', 420), ok('a', 420)],
    rosterSize: 2,
    want: [placed('a', 'ok', 420, 1, 1), placed('b', 'ok', 420, 1, 1)],
  },
  {
    name: '500/300/300',
    rows: [ok('c', 300), ok('a', 500), ok('b', 300)],
    rosterSize: 3,
    want: [placed('a', 'ok', 500, 1, 2), placed('b', 'ok', 300, 2, 1), placed('c', 'ok', 300, 2, 1)],
  },
  {
    name: 'one ok, one void, one dnf',
    rows: [bad('c', 'dnf'), bad('b', 'void'), ok('a', 50)],
    rosterSize: 3,
    want: [placed('a', 'ok', 50, 1, 2), placed('b', 'void', 0, 2, 0), placed('c', 'dnf', 0, 2, 0)],
  },
  {
    name: 'all void',
    rows: [bad('b', 'void'), bad('a', 'void'), bad('c', 'dnf')],
    rosterSize: 3,
    want: [placed('a', 'void', 0, 1, 0), placed('b', 'void', 0, 1, 0), placed('c', 'dnf', 0, 1, 0)],
  },
];

const ko = (userId: string, score: number, standing: number | null): Row => ({ userId, status: 'ok', score, standing });

/**
 * Knockout rounds rank by standing (alive: STANDING_ALIVE plus health in hundredths; knocked out: the
 * time of it), then score. Kept apart from PLACE_CASES, whose rows the classic tests store without a
 * standing. supabase/tests/arcade.test.ts runs these on the SQL and the fake.
 */
export const PLACE_STANDING_CASES: readonly { name: string; rows: readonly Row[]; rosterSize: number; want: Placed[] }[] = [
  {
    name: 'alive above knocked out, a later knockout above an earlier one, whatever the scores',
    rows: [ko('a', 900, 30000), ko('b', 200, 1_000_040), ko('c', 700, 45000), bad('d', 'dnf')],
    rosterSize: 4,
    want: [placed('b', 'ok', 200, 1, 3), placed('c', 'ok', 700, 2, 2), placed('a', 'ok', 900, 3, 1), placed('d', 'dnf', 0, 4, 0)],
  },
  {
    name: 'equal standing: the score breaks it, equal scores share a place',
    rows: [ko('a', 300, 1_000_050), ko('c', 500, 1_000_050), ko('b', 500, 1_000_050), ko('d', 999, 1_000_049)],
    rosterSize: 4,
    want: [placed('b', 'ok', 500, 1, 3), placed('c', 'ok', 500, 1, 3), placed('a', 'ok', 300, 3, 1), placed('d', 'ok', 999, 4, 0)],
  },
  {
    name: 'mixed: a row without standing ranks by its score, and a tie with a standing goes to the score',
    rows: [ko('a', 900, null), ko('b', 100, 1_000_000), ko('c', 500, 30000), ok('e', 30000), bad('d', 'void')],
    rosterSize: 5,
    want: [placed('b', 'ok', 100, 1, 4), placed('e', 'ok', 30000, 2, 3), placed('c', 'ok', 500, 3, 2), placed('a', 'ok', 900, 4, 1), placed('d', 'void', 0, 5, 0)],
  },
];

export const MATCH_CASES: readonly {
  name: string;
  match: RoomMatch;
  members: readonly string[];
  rounds: readonly { rows: readonly Row[]; rosterSize: number }[];
  want: { standings: Standing[]; over: boolean; winners: string[] };
}[] = [
  {
    name: 'one round, 1v1 tie: both win',
    match: 'one',
    members: ['a', 'b'],
    rounds: [{ rows: [ok('a', 420), ok('b', 420)], rosterSize: 2 }],
    want: {
      standings: [{ userId: 'a', wins: 1, points: 1, best: 420 }, { userId: 'b', wins: 1, points: 1, best: 420 }],
      over: true,
      winners: ['a', 'b'],
    },
  },
  {
    name: 'one round, all void: no winner',
    match: 'one',
    members: ['a', 'b'],
    rounds: [{ rows: [bad('a', 'void'), bad('b', 'dnf')], rosterSize: 2 }],
    want: {
      standings: [{ userId: 'a', wins: 0, points: 0, best: 0 }, { userId: 'b', wins: 0, points: 0, best: 0 }],
      over: true,
      winners: [],
    },
  },
  {
    name: 'ft3, not over at 2 wins',
    match: 'ft3',
    members: ['a', 'b', 'c'],
    rounds: [
      { rows: [ok('a', 500), ok('b', 300), ok('c', 100)], rosterSize: 3 },
      { rows: [ok('a', 600), ok('b', 700), bad('c', 'void')], rosterSize: 3 },
      { rows: [ok('a', 800), ok('b', 200), ok('c', 300)], rosterSize: 3 },
    ],
    want: {
      standings: [
        { userId: 'a', wins: 2, points: 5, best: 800 },
        { userId: 'b', wins: 1, points: 3, best: 700 },
        { userId: 'c', wins: 0, points: 1, best: 300 },
      ],
      over: false,
      winners: [],
    },
  },
  {
    name: 'ft3, a shared first takes two to 3: co-winners',
    match: 'ft3',
    members: ['a', 'b', 'c'],
    rounds: [
      { rows: [ok('a', 500), ok('b', 300), ok('c', 100)], rosterSize: 3 },
      { rows: [ok('a', 300), ok('b', 500), ok('c', 100)], rosterSize: 3 },
      { rows: [ok('a', 500), ok('b', 300), ok('c', 100)], rosterSize: 3 },
      { rows: [ok('a', 300), ok('b', 500), ok('c', 100)], rosterSize: 3 },
      { rows: [ok('a', 400), ok('b', 400), ok('c', 100)], rosterSize: 3 },
    ],
    want: {
      standings: [
        { userId: 'a', wins: 3, points: 8, best: 500 },
        { userId: 'b', wins: 3, points: 8, best: 500 },
        { userId: 'c', wins: 0, points: 0, best: 100 },
      ],
      over: true,
      winners: ['a', 'b'],
    },
  },
  {
    name: 'a left member leaves the standings',
    match: 'ft3',
    members: ['a', 'c'],
    rounds: [
      { rows: [ok('b', 900), ok('a', 500), ok('c', 100)], rosterSize: 3 },
      { rows: [ok('b', 900), ok('a', 100), ok('c', 950)], rosterSize: 3 },
      { rows: [ok('b', 900), ok('a', 500), ok('c', 100)], rosterSize: 3 },
    ],
    want: {
      standings: [
        { userId: 'c', wins: 1, points: 2, best: 950 },
        { userId: 'a', wins: 0, points: 2, best: 500 },
      ],
      over: false,
      winners: [],
    },
  },
];

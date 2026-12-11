// The fake's awards, as pure transforms of its state: what the database's award functions and revoke
// triggers do (supabase/migrations/20261204000020_badges.sql), shared by the fake's server store
// (server.ts) and the fixtures. The rules are badgeRules.ts; the comparisons in supabase/tests hold
// the two equal.
//
// The database deletes on a hide or a ban (its triggers). The fake deletes as those triggers do
// (revoked) in the same step as the hide or ban: hideRun and banPlayer for pure states, and the fake
// backend on every state it loads or is set to (control.set), so an unhidden run or an unbanned player
// gets nothing back until it is earned again, at the new time, as in SQL. Each award prunes first too,
// and liveBadges filters on read, for a state built with the flags already set.

import { BADGES, RUN_BOUND, type BadgeId } from '../badges';
import { badgesDue, rankAwards, ruleRunOf, type Award } from '../badgeRules';
import { BOARDS, isBoard, type Board } from '../boards';
import { finishedSeasons, seasonWindow } from '../periods';
import { counted, ranked, shown, type FakeBadge, type FakeState } from './state';

const RARITY: ReadonlyMap<string, number> = new Map(BADGES.map((b, i) => [b.id, i]));
const runKey = (userId: string, runId: string) => `${userId}/${runId}`;
const iso = (ms: number) => new Date(ms).toISOString();
const DAY_MS = 86_400_000;

function hiddenRuns(s: FakeState): Set<string> {
  return new Set(s.runs.filter((r) => r.hidden).map((r) => runKey(r.userId, r.summary.id)));
}

/**
 * What the revoke triggers leave: a run-bound badge without its hidden runs, and gone when none is
 * left; a banned player's run-bound badges gone. The rest as stored.
 */
function pruned(s: FakeState): FakeBadge[] {
  const banned = new Set(s.profiles.filter((p) => p.banned).map((p) => p.id));
  const hidden = hiddenRuns(s);
  return (s.badges ?? []).flatMap((b) => {
    if (!RUN_BOUND.includes(b.badge)) return [b];
    if (banned.has(b.userId)) return [];
    const runs = b.runs.filter((r) => !hidden.has(runKey(b.userId, r.runId)));
    return runs.length === 0 ? [] : [runs.length === b.runs.length ? b : { ...b, runs }];
  });
}

/** The state with its awards as the revoke triggers leave them (runs_badges_hidden, profiles_badges_banned). */
export function revoked(s: FakeState): FakeState {
  return s.badges === undefined ? s : { ...s, badges: pruned(s) };
}

/** Moderation as the owner does it: the run's hidden flag set (or cleared), and the hide's revokes at once. */
export function hideRun(s: FakeState, userId: string, runId: string, hidden = true): FakeState {
  return revoked({ ...s, runs: s.runs.map((r) => (r.userId === userId && r.summary.id === runId ? { ...r, hidden } : r)) });
}

/** Moderation as the owner does it: the player's banned flag set (or cleared), and the ban's revokes at once. */
export function banPlayer(s: FakeState, userId: string, banned = true): FakeState {
  return revoked({ ...s, profiles: s.profiles.map((p) => (p.id === userId ? { ...p, banned } : p)) });
}

/**
 * supporter_add as the owner's script calls it, for seeding (e2e/account.ts): `days` more supporter time,
 * from the end of the time the player has or from the fake's clock when it has lapsed, and `months` more
 * months; the supporter badge at once the months reach 1, unless the player is banned (who gets the time).
 * Nothing for a user without a profile.
 */
export function grantFakeSupporter(s: FakeState, userId: string, days: number, months: number): FakeState {
  const p = s.profiles.find((x) => x.id === userId);
  if (p === undefined) return s;
  const now = Date.now() + s.skewMs;
  const from = Math.max(p.supporterUntil == null ? now : Date.parse(p.supporterUntil), now);
  const next = { ...p, supporterUntil: iso(from + days * DAY_MS), supporterMonths: (p.supporterMonths ?? 0) + months };
  const badges = pruned(s);
  if (next.supporterMonths >= 1 && !p.banned) grant(badges, userId, { badge: 'supporter', runs: [] }, iso(now));
  return { ...s, profiles: s.profiles.map((x) => (x.id === userId ? next : x)), badges };
}

/** badge_grant: the badge, new at `at` unless held, and the award's runs added to it once each. `badges` is changed in place. */
function grant(badges: FakeBadge[], userId: string, a: Award, at: string): void {
  const i = badges.findIndex((b) => b.userId === userId && b.badge === a.badge);
  if (i < 0) {
    badges.push({ userId, badge: a.badge, at, runs: a.runs.map((r) => ({ runId: r.runId, board: { ...r.board } })), backfill: false });
    return;
  }
  const fresh = a.runs.filter((r) => !badges[i].runs.some((x) => x.runId === r.runId));
  if (fresh.length > 0) badges[i] = { ...badges[i], runs: [...badges[i].runs, ...fresh.map((r) => ({ runId: r.runId, board: { ...r.board } }))] };
}


/**
 * award_badges: every badge the player's account and runs earn (badgesDue), and when `place` is a
 * counted run of theirs ranked 1 on its all-time board, first (rankAwards) for that run; each new one
 * at `now`. Nothing for a user without a profile or a banned player.
 */
export function awardFor(s: FakeState, userId: string, place: { runId: string; rank: number } | null, now: number): FakeState {
  const badges = pruned(s);
  const p = shown(s).get(userId);
  if (p === undefined) return { ...s, badges };
  const mine = s.runs.filter((r) => r.userId === userId);
  const due = badgesDue(p.createdAt, mine.map(ruleRunOf));
  if (place !== null && place.rank === 1) {
    const r = mine.find((x) => x.summary.id === place.runId && x.verified && !x.held && !x.hidden && isBoard(x.summary));
    if (r) due.push(...rankAwards(place.rank, { drill: r.summary.drill, durationMs: r.summary.durationMs }, r.summary.id));
  }
  for (const a of due) grant(badges, userId, a, iso(now));
  return { ...s, badges };
}

/**
 * award_ranks: first for each board's all-time #1, and podium for each board's top 3 of
 * every season finished by `now` (seasonStandings' months), each for the run that holds the place.
 */
export function awardRanksAt(s: FakeState, now: number): FakeState {
  const badges = pruned(s);
  const at = iso(now);
  const live = counted(s);
  for (const board of BOARDS) {
    for (const r of ranked(live, board, null).slice(0, 1)) for (const a of rankAwards(r.rank, board, r.runId)) grant(badges, r.userId, a, at);
  }
  for (const month of finishedSeasons(new Date(now))) {
    const { since, until } = seasonWindow(month);
    for (const board of BOARDS) {
      for (const r of ranked(live, board, since, until).slice(0, 3)) grant(badges, r.userId, { badge: 'podium', runs: [{ runId: r.runId, board }] }, at);
    }
  }
  return { ...s, badges };
}

/**
 * The launch backfill: awardRanksAt, then awardFor (no place) for each shown player by id, and every
 * row marked as backfilled. Dev goes to two live accounts by id, none of which the fake holds.
 */
export function awardAll(s: FakeState, now: number): FakeState {
  let next = awardRanksAt(s, now);
  for (const id of [...shown(next).keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) next = awardFor(next, id, null, now);
  return { ...next, badges: (next.badges ?? []).map((b) => ({ ...b, backfill: true })) };
}

/**
 * The player's badges as the reads see them, rarest first: none for a banned player or a user
 * without a profile; a run-bound badge without its hidden runs, and only while one is left.
 */
export function liveBadges(s: FakeState, userId: string): FakeBadge[] {
  const p = s.profiles.find((x) => x.id === userId);
  if (p === undefined || p.banned) return [];
  const hidden = hiddenRuns(s);
  return (s.badges ?? [])
    .filter((b) => b.userId === userId)
    .flatMap((b) => {
      if (!RUN_BOUND.includes(b.badge)) return [b];
      const runs = b.runs.filter((r) => !hidden.has(runKey(userId, r.runId)));
      return runs.length === 0 ? [] : [{ ...b, runs }];
    })
    .sort((a, b) => RARITY.get(a.badge)! - RARITY.get(b.badge)!);
}

/** The boards of a badge's runs, once each, in BOARDS order. */
export function boardsOf(b: FakeBadge): Board[] {
  return BOARDS.filter((x) => b.runs.some((r) => r.board.drill === x.drill && r.board.durationMs === x.durationMs)).map((x) => ({ ...x }));
}

/** The ids of the badges the player holds, rarest first. */
export const liveIds = (s: FakeState, userId: string): BadgeId[] => liveBadges(s, userId).map((b) => b.badge);

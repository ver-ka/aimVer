// What the room pages render, from the room's state: pure, so it is tested here and the pages only draw it.

import type { NameColourId } from '../../account/nameColours';
import { formatScoreFigure } from '../../game/setup';
import { PRESENT_MS, START_ANYWAY_MS } from '../../rooms/constants';
import { matchWinners, standingsOf } from '../../rooms/score';
import type { RoomMember, RoomRead, RoomResult, RoomRoundView, RoomState } from '../../rooms/state';
import type { ArenaEnd } from './RoomArena';

export interface MemberRow {
  userId: string;
  handle: string;
  avatarUrl: string | null;
  /** The member's name colour while they are a supporter (room_state), else null. */
  nameColour: NameColourId | null;
  host: boolean;
  ready: boolean;
  watching: boolean;
  online: boolean;
  me: boolean;
}

/**
 * Present (the online dot, the start rule, `next round`): in presence while the bus is up, or seen
 * within PRESENT_MS of `now` (the corrected server clock; the server's own roster rule). With the bus
 * down presence is ignored. A member whose WebSocket is blocked never shows in presence, but their
 * polling keeps `seenAt` fresh, so the server counts them: so does the page.
 */
export function isPresent(m: RoomMember, online: ReadonlySet<string>, now: number, busUp: boolean): boolean {
  return (busUp && online.has(m.userId)) || m.seenAt >= now - PRESENT_MS;
}

/** The lobby's member list: the host first, then by `joinedAt`; `online` as isPresent. */
export function memberRows(state: RoomState, me: string, online: ReadonlySet<string>, now: number, busUp: boolean): MemberRow[] {
  return [...state.members]
    .sort((a, b) => Number(b.userId === state.host) - Number(a.userId === state.host) || a.joinedAt - b.joinedAt)
    .map((m) => ({
      userId: m.userId,
      handle: m.handle,
      avatarUrl: m.avatarUrl,
      nameColour: m.nameColour,
      host: m.userId === state.host,
      ready: m.readyAt !== null,
      watching: m.watching,
      online: isPresent(m, online, now, busUp),
      me: m.userId === me,
    }));
}

/** The present (isPresent) non-watching members: who the start rule and `next round` count. */
export function presentPlayers(state: RoomState, online: ReadonlySet<string>, now: number, busUp: boolean): RoomMember[] {
  return state.members.filter((m) => !m.watching && isPresent(m, online, now, busUp));
}

/**
 * The lobby's start rule as room_start judges it, with present as presentPlayers has it (the server's
 * check stays the authority): `start` when 2 or more present non-watching members are all ready;
 * `anyway` when not, but 2 or more of them are ready and the second-earliest ready is START_ANYWAY_MS
 * old at `now` (the corrected server clock).
 */
export function startRule(state: RoomState, online: ReadonlySet<string>, now: number, busUp: boolean): { start: boolean; anyway: boolean } {
  const present = presentPlayers(state, online, now, busUp);
  const ready = present.map((m) => m.readyAt).filter((t): t is number => t !== null).sort((a, b) => a - b);
  const start = present.length >= 2 && ready.length === present.length;
  const anyway = !start && ready.length >= 2 && now - ready[1] >= START_ANYWAY_MS;
  return { start, anyway };
}

export interface LiveRow { userId: string; handle: string; avatarUrl: string | null; place: number; score: number; me: boolean; disconnected: boolean; gap: string | null }

/**
 * The live sidebar: the round's roster (a roster player no longer a member is left out: no name to
 * show) by score descending, a missing score 0, equal scores sharing a place. The viewer's score is
 * `myScore` when given (its own run, not the network); the viewer's `gap` to the leader reads `−340`
 * (the drill's figure, U+2212 minus), null when leading or level. `disconnected`: not in presence.
 */
export function liveRows(
  round: RoomRoundView,
  members: readonly RoomMember[],
  live: ReadonlyMap<string, number>,
  me: string,
  myScore: number | null,
  online: ReadonlySet<string>,
): LiveRow[] {
  const byId = new Map(members.map((m) => [m.userId, m]));
  const rows = round.roster.flatMap((userId) => {
    const m = byId.get(userId);
    if (m === undefined) return [];
    const score = userId === me && myScore !== null ? myScore : (live.get(userId) ?? 0);
    return [{ userId, handle: m.handle, avatarUrl: m.avatarUrl, score, me: userId === me, disconnected: !online.has(userId) }];
  });
  const top = rows.reduce((n, r) => Math.max(n, r.score), 0);
  return rows
    .map((r) => {
      const place = 1 + rows.filter((o) => o.score > r.score).length;
      const gap = r.me && r.score < top ? '−' + formatScoreFigure(round.config.drill, top - r.score) : null;
      return { ...r, place, gap };
    })
    // Equal places keep the roster's order (the sort is stable).
    .sort((a, b) => a.place - b.place);
}

export interface StandingRow { userId: string; handle: string; avatarUrl: string | null; wins: number; points: number; me: boolean }

/**
 * The results screen: the match standings of the current members (leader first), the latest closed
 * round's rows by place, the history of this match's closed rounds with each round's winner (the
 * handles of its `ok` firsts, joined `, ` for a shared first; null when none), and the match's
 * winners (user ids; empty while it runs and when it has none).
 */
export function resultsView(state: RoomState, me: string): { standings: StandingRow[]; round: RoomResult[]; history: { round: number; winner: string | null }[]; winners: string[] } {
  const byId = new Map(state.members.map((m) => [m.userId, m]));
  const standings = standingsOf(state.results, state.members.map((m) => m.userId));
  const rounds = [...new Set(state.results.map((r) => r.round))].sort((a, b) => a - b);
  const rowsOf = (n: number): RoomResult[] =>
    state.results.filter((r) => r.round === n).sort((a, b) => a.place - b.place || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
  return {
    standings: standings.map((s) => {
      const m = byId.get(s.userId);
      return { userId: s.userId, handle: m?.handle ?? '', avatarUrl: m?.avatarUrl ?? null, wins: s.wins, points: s.points, me: s.userId === me };
    }),
    round: rounds.length === 0 ? [] : rowsOf(rounds[rounds.length - 1]),
    history: rounds.map((n) => {
      const firsts = rowsOf(n).filter((r) => r.status === 'ok' && r.place === 1);
      return { round: n, winner: firsts.length === 0 ? null : firsts.map((r) => r.handle).join(', ') };
    }),
    winners: matchWinners(state.settings.match, rounds.length, standings),
  };
}

/** The host's results buttons: `next` between rounds with 2 or more present non-watching members (presentPlayers), `endMatch` between rounds whoever is present (owner), `rematch` once over. */
export function hostButtons(state: RoomState, online: ReadonlySet<string>, now: number, busUp: boolean): { next: boolean; rematch: boolean; endMatch: boolean } {
  const enough = presentPlayers(state, online, now, busUp).length >= 2;
  // end match between rounds whoever is present (owner, 2026-12-09): a tied or void first to 3 can always end
  return { next: state.phase === 'between' && enough, rematch: state.phase === 'over', endMatch: state.phase === 'between' };
}

/**
 * The reload rule: a round already open at this page load's first `in` read, with the player on its
 * roster, was being played by a page that is gone, so it is forfeited (once). A round that opens
 * while the page is open is this page's to play and never forfeited here.
 */
export class ReloadRule {
  /** Undefined until the first `in` read; then the round open at it, or null. */
  private openAtLoad: number | null | undefined = undefined;
  private done = false;

  /** The round to forfeit after this `in` read, or null. `act` false (a tab not holding the room) only notes the first read. */
  read(state: RoomState, me: string, act = true): number | null {
    const open = state.round !== null && !state.round.closed ? state.round : null;
    if (this.openAtLoad === undefined) this.openAtLoad = open === null ? null : open.round;
    if (!act || this.done || open === null || open.round !== this.openAtLoad || !open.roster.includes(me)) return null;
    this.done = true;
    return open.round;
  }
}

/**
 * The last `in` state to keep showing while a read that decides nothing answers (`too_fast`, or
 * `failed`) during a round: the arena of a round being played stays mounted until an `in` read says
 * the round closed, or a read says the player is out or the room gone. Null otherwise.
 */
export function heldRound(read: 'loading' | 'failed' | 'too_fast' | 'banned' | RoomRead, last: RoomState | null): RoomState | null {
  return (read === 'too_fast' || read === 'failed') && last !== null && last.phase === 'round' ? last : null;
}

/** How long an arcade run's arena stays once the run has ended, so its recap (and `knocked out`) show before the standings. */
export const ARCADE_RECAP_MS = 3000;

/**
 * Whether this end of a run holds the arena for ARCADE_RECAP_MS: an arcade run that ended with its run
 * (`submitted`: time up, knocked out or last standing). A forfeit and a classic run go to the standings at once.
 */
export function holdsRecap(status: ArenaEnd, arcade: boolean): boolean {
  return arcade && status === 'submitted';
}

/**
 * Whether a player's open round shows their arena: `seat` (on the roster, the round seeded, not
 * forfeited at load), until their run ends (`ended`), or while an arcade run's recap holds it.
 */
export function arenaShows(seat: boolean, ended: ArenaEnd | null, recap: boolean): boolean {
  return seat && (ended === null || recap);
}

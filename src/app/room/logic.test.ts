import { describe, expect, it } from 'vitest';
import { labelCaseOk } from '../copy';
import { resolveRoomSettings, type RoomMatch } from '../../rooms/settings';
import type { RoomMember, RoomResult, RoomRoundView, RoomState } from '../../rooms/state';
import type { RoomStatus } from '../../rooms/score';
import type { DrillId } from '../../sim';
import { ARCADE_RECAP_MS, arenaShows, heldRound, holdsRecap, hostButtons, liveRows, memberRows, presentPlayers, ReloadRule, resultsView, startRule } from './logic';

const NOW = 1_000_000_000;

function member(userId: string, over: Partial<RoomMember> = {}): RoomMember {
  return { userId, handle: userId + '_h', avatarUrl: null, nameColour: null, readyAt: null, watching: false, joinedAt: NOW - 100000, seenAt: NOW, ...over };
}

function settings(drill: DrillId = 'gridshot', match: RoomMatch = 'one') {
  const s = resolveRoomSettings({ drill, durationMs: 30000, twist: null, match }, '2026-12-09');
  if (s === null || s === 'one_drill') throw new Error('settings');
  return s;
}

function state(over: Partial<RoomState> = {}): RoomState {
  const s = settings();
  return {
    id: 'room-1',
    code: 'K7QX',
    host: 'a',
    public: false,
    locked: false,
    settings: s,
    match: 1,
    phase: 'lobby',
    members: [member('a'), member('b'), member('c')],
    round: null,
    results: [],
    now: NOW,
    ...over,
  };
}

function round(over: Partial<RoomRoundView> = {}, drill: DrillId = 'gridshot'): RoomRoundView {
  return { round: 1, match: 1, config: settings(drill).config, seed: 7, twist: null, goAt: NOW, deadline: NOW + 55000, roster: ['a', 'b', 'c'], closed: false, ...over };
}

function result(r: number, userId: string, status: RoomStatus, score: number, place: number, points: number): RoomResult {
  return { round: r, userId, handle: userId + '_h', avatarUrl: null, status, score, hits: 0, shots: 0, accuracy: 0, place, points };
}

describe('startRule', () => {
  const all = new Set(['a', 'b', 'c']);
  it('every online non-watching member ready: start', () => {
    const s = state({ members: [member('a', { readyAt: NOW - 1000 }), member('b', { readyAt: NOW - 500 }), member('c', { readyAt: NOW - 100 })] });
    expect(startRule(s, all, NOW, true)).toEqual({ start: true, anyway: false });
  });
  it('one unready online member: no start', () => {
    const s = state({ members: [member('a', { readyAt: NOW - 1000 }), member('b', { readyAt: NOW - 500 }), member('c')] });
    expect(startRule(s, all, NOW, true).start).toBe(false);
  });
  it('an unready offline member (not in presence, not seen within 45 s) does not block', () => {
    const s = state({ members: [member('a', { readyAt: NOW - 1000 }), member('b', { readyAt: NOW - 500 }), member('c', { seenAt: NOW - 46000 })] });
    expect(startRule(s, new Set(['a', 'b']), NOW, true).start).toBe(true);
  });
  it('a watcher does not block', () => {
    const s = state({ members: [member('a', { readyAt: NOW - 1000 }), member('b', { readyAt: NOW - 500 }), member('c', { watching: true })] });
    expect(startRule(s, all, NOW, true).start).toBe(true);
  });
  it('needs 2 ready', () => {
    const s = state({ members: [member('a', { readyAt: NOW - 1000 }), member('b', { watching: true })] });
    expect(startRule(s, all, NOW, true)).toEqual({ start: false, anyway: false });
  });
  it('start anyway only once the second ready is 15 s old, with 2 ready', () => {
    const s = state({ members: [member('a', { readyAt: NOW - 30000 }), member('b', { readyAt: NOW - 14999 }), member('c')] });
    expect(startRule(s, all, NOW, true)).toEqual({ start: false, anyway: false });
    expect(startRule(s, all, NOW + 1, true)).toEqual({ start: false, anyway: true });
    const one = state({ members: [member('a', { readyAt: NOW - 30000 }), member('b'), member('c')] });
    expect(startRule(one, all, NOW + 60000, true).anyway).toBe(false);
  });
});

describe('present: in presence while the bus is up, or seen within 45 s', () => {
  const none = new Set<string>();
  it('bus up: a member not in presence but seen 10 s ago is present and online; seen 46 s ago is not', () => {
    const s = state({ members: [member('a', { seenAt: NOW - 10000, readyAt: NOW - 1000 }), member('b', { seenAt: NOW - 10000, readyAt: NOW - 500 })] });
    expect(startRule(s, none, NOW, true).start).toBe(true);
    expect(memberRows(s, 'a', none, NOW, true).map((r) => r.online)).toEqual([true, true]);
    const stale = state({ members: [member('a', { seenAt: NOW }), member('b', { seenAt: NOW - 46000 })] });
    expect(presentPlayers(stale, none, NOW, true).map((m) => m.userId)).toEqual(['a']);
    expect(memberRows(stale, 'a', none, NOW, true).map((r) => r.online)).toEqual([true, false]);
  });
  it("a member row carries the member's name colour", () => {
    const s = state({ members: [member('a', { nameColour: 'teal' }), member('b')] });
    expect(memberRows(s, 'a', none, NOW, true).map((r) => r.nameColour)).toEqual(['teal', null]);
  });
  it('bus up: a member in presence with an old seenAt is present', () => {
    const old = state({ members: [member('a', { seenAt: NOW }), member('b', { seenAt: NOW - 300000 })] });
    expect(presentPlayers(old, new Set(['b']), NOW, true).map((m) => m.userId)).toEqual(['a', 'b']);
    expect(memberRows(old, 'a', new Set(['b']), NOW, true).map((r) => r.online)).toEqual([true, true]);
  });
  it('bus down: presence is ignored, only seenAt counts (45 s exactly still present)', () => {
    const stale = state({ members: [member('a', { seenAt: NOW, readyAt: NOW - 1000 }), member('b', { seenAt: NOW - 46000, readyAt: NOW - 500 })] });
    expect(presentPlayers(stale, new Set(['a', 'b']), NOW, false).map((m) => m.userId)).toEqual(['a']);
    expect(startRule(stale, new Set(['a', 'b']), NOW, false).start).toBe(false);
    expect(memberRows(stale, 'a', new Set(['a', 'b']), NOW, false).map((r) => r.online)).toEqual([true, false]);
    expect(presentPlayers(state({ members: [member('a', { seenAt: NOW - 45000 })] }), none, NOW, false)).toHaveLength(1);
  });
  it('next round and end match by seenAt while the bus is down', () => {
    const between = state({ phase: 'between', members: [member('a', { seenAt: NOW - 5000 }), member('b', { seenAt: NOW - 20000 })] });
    expect(hostButtons(between, none, NOW, false)).toEqual({ next: true, rematch: false, endMatch: true });
    expect(hostButtons(between, none, NOW + 30000, false)).toEqual({ next: false, rematch: false, endMatch: true });
  });
  it('end match between rounds whoever is present (owner)', () => {
    const between = state({ phase: 'between', members: [member('a', { seenAt: NOW - 5000 }), member('b', { seenAt: NOW - 20000 })] });
    expect(hostButtons(between, none, NOW, false)).toEqual({ next: true, rematch: false, endMatch: true });
  });
});

describe('memberRows', () => {
  it('puts the host first, then by joinedAt, and marks ready, watching, online and me', () => {
    const s = state({
      host: 'c',
      members: [member('b', { joinedAt: 30, readyAt: 5, seenAt: NOW - 60000 }), member('a', { joinedAt: 10, watching: true }), member('c', { joinedAt: 20 })],
    });
    const rows = memberRows(s, 'a', new Set(['a', 'c']), NOW, true);
    expect(rows.map((r) => r.userId)).toEqual(['c', 'a', 'b']);
    expect(rows[0]).toEqual({ userId: 'c', handle: 'c_h', avatarUrl: null, nameColour: null, host: true, ready: false, watching: false, online: true, me: false });
    expect(rows[1]).toMatchObject({ host: false, watching: true, online: true, me: true });
    expect(rows[2]).toMatchObject({ ready: true, online: false, me: false });
  });
});

describe('liveRows', () => {
  const members = [member('a'), member('b'), member('c'), member('d')];
  const all = new Set(['a', 'b', 'c', 'd']);

  it('orders the roster by score, equal scores share a place, missing scores are 0', () => {
    const live = new Map([['a', 500], ['b', 800], ['c', 500]]);
    const rows = liveRows(round({ roster: ['a', 'b', 'c', 'd'] }), members, live, 'zz', null, all);
    expect(rows.map((r) => [r.userId, r.place, r.score])).toEqual([['b', 1, 800], ['a', 2, 500], ['c', 2, 500], ['d', 4, 0]]);
  });

  it("the viewer's own score over the network's, and the gap to the leader", () => {
    const live = new Map([['a', 100], ['b', 800]]);
    const rows = liveRows(round({ roster: ['a', 'b'] }), members, live, 'a', 460, all);
    const mine = rows.find((r) => r.me);
    expect(mine).toMatchObject({ userId: 'a', score: 460, place: 2, gap: '−340' });
    expect(rows.find((r) => r.userId === 'b')?.gap).toBeNull();
  });

  it('no gap when leading or level with the leader', () => {
    const live = new Map([['b', 300]]);
    expect(liveRows(round({ roster: ['a', 'b'] }), members, live, 'a', 460, all)[0]).toMatchObject({ userId: 'a', gap: null });
    expect(liveRows(round({ roster: ['a', 'b'] }), members, live, 'a', 300, all).find((r) => r.me)?.gap).toBeNull();
  });

  it("the gap is the drill's figure", () => {
    const live = new Map([['b', 3.5]]);
    const rows = liveRows(round({ roster: ['a', 'b'] }, 'flicks'), members, live, 'a', 2.25, all);
    expect(rows.find((r) => r.me)?.gap).toBe('−1.25');
  });

  it('marks a roster player missing from presence disconnected, and ignores a live score off the roster', () => {
    const live = new Map([['a', 100], ['d', 9999]]);
    const rows = liveRows(round({ roster: ['a', 'b'] }), members, live, 'a', null, new Set(['a']));
    expect(rows.map((r) => r.userId)).toEqual(['a', 'b']);
    expect(rows.find((r) => r.userId === 'b')?.disconnected).toBe(true);
    expect(rows.find((r) => r.userId === 'a')?.disconnected).toBe(false);
  });
});

describe('resultsView', () => {
  it('standings by wins then points, the latest round ranked, history winners', () => {
    const s = state({
      phase: 'between',
      settings: settings('gridshot', 'ft3'),
      results: [
        result(1, 'a', 'ok', 500, 1, 2), result(1, 'b', 'ok', 300, 2, 1), result(1, 'c', 'ok', 100, 3, 0),
        result(2, 'b', 'ok', 700, 1, 2), result(2, 'a', 'ok', 600, 2, 1), result(2, 'c', 'void', 0, 3, 0),
        result(3, 'c', 'dnf', 0, 3, 0), result(3, 'a', 'ok', 800, 1, 2), result(3, 'b', 'ok', 200, 2, 1),
      ],
    });
    const v = resultsView(s, 'b');
    expect(v.standings.map((r) => [r.userId, r.wins, r.points])).toEqual([['a', 2, 5], ['b', 1, 4], ['c', 0, 0]]);
    expect(v.standings.find((r) => r.userId === 'b')).toMatchObject({ handle: 'b_h', me: true });
    expect(v.round.map((r) => [r.round, r.userId])).toEqual([[3, 'a'], [3, 'b'], [3, 'c']]);
    expect(v.history).toEqual([{ round: 1, winner: 'a_h' }, { round: 2, winner: 'b_h' }, { round: 3, winner: 'a_h' }]);
    expect(v.winners).toEqual([]);
  });

  it('a shared first names both in the history; co-winners of a first to 3', () => {
    const s = state({
      phase: 'over',
      settings: settings('gridshot', 'ft3'),
      members: [member('a'), member('b')],
      results: [
        result(4, 'a', 'ok', 500, 1, 1), result(4, 'b', 'ok', 300, 2, 0),
        result(5, 'b', 'ok', 500, 1, 1), result(5, 'a', 'ok', 300, 2, 0),
        result(6, 'a', 'ok', 500, 1, 1), result(6, 'b', 'ok', 300, 2, 0),
        result(7, 'b', 'ok', 500, 1, 1), result(7, 'a', 'ok', 300, 2, 0),
        result(8, 'a', 'ok', 400, 1, 1), result(8, 'b', 'ok', 400, 1, 1),
      ],
    });
    const v = resultsView(s, 'a');
    expect(v.history.at(-1)).toEqual({ round: 8, winner: 'a_h, b_h' });
    expect(v.winners).toEqual(['a', 'b']);
    expect(v.round.map((r) => r.place)).toEqual([1, 1]);
  });

  it('a round with no ok first has no winner; a left player stays in the round rows only', () => {
    const s = state({
      phase: 'over',
      members: [member('a'), member('b')],
      results: [result(1, 'a', 'void', 0, 1, 0), result(1, 'b', 'dnf', 0, 1, 0), result(1, 'gone', 'dnf', 0, 1, 0)],
    });
    const v = resultsView(s, 'a');
    expect(v.history).toEqual([{ round: 1, winner: null }]);
    expect(v.winners).toEqual([]);
    expect(v.standings.map((r) => r.userId)).toEqual(['a', 'b']);
    expect(v.round.map((r) => r.userId)).toEqual(['a', 'b', 'gone']);
  });

  it('nothing before a round closes', () => {
    expect(resultsView(state(), 'a')).toMatchObject({ round: [], history: [], winners: [] });
  });
});

describe('hostButtons', () => {
  it('next round between rounds with 2 present players, end match between rounds always, rematch when over', () => {
    const between = state({ phase: 'between' });
    expect(hostButtons(between, new Set(['a', 'b']), NOW, true)).toEqual({ next: true, rematch: false, endMatch: true });
    // b and c not in presence and last seen 46 s ago
    const gone = state({ phase: 'between', members: [member('a'), member('b', { seenAt: NOW - 46000 }), member('c', { seenAt: NOW - 46000 })] });
    expect(hostButtons(gone, new Set(['a']), NOW, true)).toEqual({ next: false, rematch: false, endMatch: true });
    const watcher = state({ phase: 'between', members: [member('a'), member('b', { watching: true })] });
    expect(hostButtons(watcher, new Set(['a', 'b']), NOW, true)).toEqual({ next: false, rematch: false, endMatch: true });
    expect(hostButtons(state({ phase: 'over' }), new Set(['a', 'b']), NOW, true)).toEqual({ next: false, rematch: true, endMatch: false });
    expect(hostButtons(state({ phase: 'lobby' }), new Set(['a', 'b']), NOW, true)).toEqual({ next: false, rematch: false, endMatch: false });
    expect(hostButtons(state({ phase: 'round' }), new Set(['a', 'b']), NOW, true)).toEqual({ next: false, rematch: false, endMatch: false });
  });
});

describe('ReloadRule', () => {
  const lobby = state();
  const open = (n: number, roster = ['a', 'b']) => state({ phase: 'round', round: round({ round: n, roster }) });
  const closed = (n: number) => state({ phase: 'between', round: round({ round: n, closed: true }) });

  it('forfeits, once, a round already open at the first in read that has the player on its roster', () => {
    const r = new ReloadRule();
    expect(r.read(open(3), 'a')).toBe(3);
    expect(r.read(open(3), 'a')).toBeNull();
  });

  it('never forfeits a round that opens while the page is open', () => {
    const r = new ReloadRule();
    expect(r.read(lobby, 'a')).toBeNull();
    expect(r.read(open(1), 'a')).toBeNull();
    expect(r.read(open(1), 'a')).toBeNull();
    const after = new ReloadRule();
    expect(after.read(open(2), 'a')).toBe(2);
    expect(after.read(closed(2), 'a')).toBeNull();
    expect(after.read(open(3), 'a')).toBeNull();
  });

  it('a player off the open round roster watches it', () => {
    expect(new ReloadRule().read(open(1, ['b', 'c']), 'a')).toBeNull();
  });
});

describe('labels', () => {
  it('every label the views produce passes labelCaseOk', () => {
    const members = [member('a'), member('b')];
    const labels: string[] = [];
    for (const drill of ['gridshot', 'flicks', 'tracking', 'precision', 'clusters'] as DrillId[]) {
      for (const row of liveRows(round({ roster: ['a', 'b'] }, drill), members, new Map([['b', 1234.567]]), 'a', 3.21, new Set(['a']))) {
        labels.push(row.handle);
        if (row.gap !== null) labels.push(row.gap);
      }
    }
    const v = resultsView(state({ phase: 'over', members, results: [result(1, 'a', 'ok', 5, 1, 1), result(1, 'b', 'ok', 5, 1, 1)] }), 'a');
    for (const h of v.history) if (h.winner !== null) labels.push(h.winner);
    for (const r of [...v.standings, ...v.round]) labels.push(r.handle);
    for (const r of v.round) labels.push(r.status);
    for (const r of memberRows(state(), 'a', new Set(), NOW, true)) labels.push(r.handle);
    expect(labels.length).toBeGreaterThan(10);
    for (const l of labels) expect(labelCaseOk(l), l).toBe(true);
  });
});

describe('ReloadRule, a tab not holding the room', () => {
  it('notes the first read without forfeiting, and forfeits that round once it holds the room', () => {
    const open = state({ phase: 'round', round: round({ round: 4, roster: ['a', 'b'] }) });
    const r = new ReloadRule();
    expect(r.read(open, 'a', false)).toBeNull();
    expect(r.read(open, 'a')).toBe(4);
    const lobbyFirst = new ReloadRule();
    expect(lobbyFirst.read(state(), 'a', false)).toBeNull();
    expect(lobbyFirst.read(open, 'a')).toBeNull();
  });
});

describe('heldRound', () => {
  const playing = state({ phase: 'round', round: round() });
  it('a moment of too_fast or a failed read during a round keeps the last in state, so the arena stays mounted', () => {
    expect(heldRound('too_fast', playing)).toBe(playing);
    expect(heldRound('failed', playing)).toBe(playing);
  });
  it('nothing held outside a round, without a last state, or for an answer that decides (banned, gone, outside)', () => {
    expect(heldRound('too_fast', state())).toBeNull();
    expect(heldRound('too_fast', null)).toBeNull();
    expect(heldRound('banned', playing)).toBeNull();
    expect(heldRound('loading', playing)).toBeNull();
    expect(heldRound({ kind: 'none' }, playing)).toBeNull();
  });
});

describe('the arena past a run\'s end', () => {
  it('a classic run goes to the standings the moment it ends; a forfeit too', () => {
    expect(holdsRecap('submitted', false)).toBe(false);
    expect(holdsRecap('dnf', false)).toBe(false);
    expect(arenaShows(true, null, false)).toBe(true);
    expect(arenaShows(true, 'submitted', false)).toBe(false);
  });

  it('an arcade run that ended with its run (time up, knocked out, last standing) keeps its arena for the recap, then the standings', () => {
    expect(ARCADE_RECAP_MS).toBeGreaterThanOrEqual(2000);
    expect(holdsRecap('submitted', true)).toBe(true);
    expect(arenaShows(true, 'submitted', true)).toBe(true);
    // the stored status can come back while the recap shows: the arena stays until the hold ends
    expect(arenaShows(true, 'ok', true)).toBe(true);
    expect(arenaShows(true, 'ok', false)).toBe(false);
  });

  it('an arcade forfeit has no recap; nothing shows the arena to a player off the round', () => {
    expect(holdsRecap('dnf', true)).toBe(false);
    expect(holdsRecap('void', true)).toBe(false);
    expect(holdsRecap('ok', true)).toBe(false);
    expect(arenaShows(false, null, false)).toBe(false);
    expect(arenaShows(false, 'submitted', true)).toBe(false);
  });
});

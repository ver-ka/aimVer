import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { FAKE_TAB_SESSION_KEY } from '../src/account/client';
import type { Backend } from '../src/account/backend';
import { PROVIDER_USERS, emptyState, type FakeRoom, type FakeRoomMember, type FakeRound, type FakeState, type StoredProfile } from '../src/account/fake/state';
import { DEFAULT_ROOM_SETTINGS, resolveRoomSettings, roundRunConfig, type RoomMatch, type RoomSettingsInput, type StoredRoomSettings } from '../src/rooms/settings';
import { Run, type ArcadeWin, type DrillId, type RunConfig } from '../src/sim';
import { K, clickScript, countsTo, type Ev } from './scripts';
import { useFake as fakeBackend } from './account';

// Rooms over the fake: each page is one player (its tab session, FAKE_TAB_SESSION_KEY), and the pages
// of one browser context share the fake's state (localStorage) and its room bus (BroadcastChannel).
// Two pages in one context are two players in one room.

export const ALICE = { id: PROVIDER_USERS.discord, handle: 'alice' } as const;
export const BOB = { id: PROVIDER_USERS.google, handle: 'bob' } as const;
export const CAROL = { id: PROVIDER_USERS.x, handle: 'carol' } as const;

/** Player `i` (0-based): alice, bob, carol, then p4, p5… with made-up ids. */
export function player(i: number): { id: string; handle: string } {
  if (i === 0) return ALICE;
  if (i === 1) return BOB;
  if (i === 2) return CAROL;
  return { id: `00000000-0000-4000-8000-${String(100 + i).padStart(12, '0')}`, handle: `p${i + 1}` };
}

function profile(id: string, handle: string): StoredProfile {
  return {
    id,
    handle,
    bio: '',
    country: null,
    socials: {},
    setup: null,
    finder: null,
    createdAt: '2026-11-01T12:00:00.000Z',
    showSetup: true,
    showFinder: true,
    handleChangedAt: null,
    avatarUrl: null,
    banned: false,
  };
}

/** A fake state with `n` players with profiles and no stored session (each page names its player: asPlayer). */
export function roomsState(n: number): FakeState {
  const ps = Array.from({ length: n }, (_, i) => player(i));
  return { ...emptyState(), session: null, users: ps.map((p) => ({ id: p.id, avatarUrl: null })), profiles: ps.map((p) => profile(p.id, p.handle)) };
}

/** The stored settings of an input, as a room row holds them. */
export function stored(input: RoomSettingsInput = DEFAULT_ROOM_SETTINGS): StoredRoomSettings {
  const s = resolveRoomSettings(input, new Date().toISOString());
  if (s === null || s === 'one_drill') throw new Error('settings');
  return s;
}

/**
 * An open room in the lobby with these members (the first is host), all seen now and joined a second
 * apart; for states a test sets up before any page opens. Times are the fake's clock (skew 0).
 */
export function seededRoom(code: string, members: readonly string[], over: Partial<FakeRoom> = {}, at = Date.now()): FakeRoom {
  const rows: FakeRoomMember[] = members.map((userId, i) => ({ userId, joinedAt: at - (members.length - i) * 1000, seenAt: at, readyAt: null, watching: false, kicked: false, leftAt: null }));
  return {
    id: crypto.randomUUID(),
    code,
    host: members[0] ?? null,
    public: false,
    locked: false,
    settings: stored(),
    match: 1,
    createdAt: at - 60_000,
    touchedAt: at,
    closedAt: null,
    members: rows,
    rounds: [],
    results: [],
    ...over,
  };
}

/** The page is player `userId` from its next load on (its tab session). */
export async function asPlayer(page: Page, userId: string): Promise<void> {
  await page.addInitScript(([key, id]) => sessionStorage.setItem(key, id), [FAKE_TAB_SESSION_KEY, userId] as const);
}

/** Two pages of one context over the fake (`state`, by default two players): `a` is alice, `b` is bob. Nothing is loaded yet. */
export async function twoPlayers(context: BrowserContext, state: FakeState = roomsState(2)): Promise<{ a: Page; b: Page }> {
  const a = await context.newPage();
  const b = await context.newPage();
  await fakeBackend(a, state);
  await fakeBackend(b, state);
  await asPlayer(a, ALICE.id);
  await asPlayer(b, BOB.id);
  return { a, b };
}

/** Another page of the context as player `userId` (the fake already chosen: the context's state is stored). */
export async function playerPage(context: BrowserContext, userId: string, state?: FakeState): Promise<Page> {
  const p = await context.newPage();
  await fakeBackend(p, state);
  await asPlayer(p, userId);
  return p;
}

/** Makes a room from /rooms with `make a room`; answers its code once the lobby shows. */
export async function makeRoom(a: Page): Promise<string> {
  await a.goto('/rooms');
  await a.getByRole('button', { name: 'make a room', exact: true }).click();
  await a.waitForURL(/\/room\/[A-Z2-9]{4}$/);
  const code = new URL(a.url()).pathname.split('/').pop()!;
  await expect(a.getByTestId('lobby')).toBeVisible();
  return code;
}

/** Opens the room's link and joins it with `join`; waits for the lobby. */
export async function joinRoom(p: Page, code: string): Promise<void> {
  await p.goto(`/room/${code}`);
  await p.getByTestId('room-outside').getByRole('button', { name: 'join', exact: true }).click();
  await expect(p.getByTestId('lobby')).toBeVisible();
}

/** A member's row in the lobby, by handle. */
export const memberRow = (p: Page, handle: string) => p.getByTestId('member').filter({ has: p.getByText(handle, { exact: true }) });

/**
 * The host kicks `handle`: the first click arms the row, the second (past the 400 ms guard) kicks. Both
 * clicks happen inside the page: the confirm waits on a 450 ms timer, which is due before the row's 3 s
 * disarm timer and so always fires first, however slow the machine; no step races the wall clock.
 */
export async function kick(p: Page, handle: string): Promise<void> {
  await p.evaluate(
    (h) =>
      new Promise<void>((done, fail) => {
        const row = [...document.querySelectorAll('[data-testid=member]')].find((r) => r.querySelector('[data-player]')?.textContent === h);
        const icon = row?.querySelector<HTMLButtonElement>('button[aria-label="kick"]');
        if (!row || !icon) return fail(new Error(`no kick for ${h}`));
        icon.click();
        setTimeout(() => {
          const armed = row.querySelector<HTMLButtonElement>('[data-testid=kick-armed]');
          if (!armed) return fail(new Error(`not armed: ${h}`));
          armed.click();
          done();
        }, 450);
      }),
    handle,
  );
}

/**
 * A room of `members` (the first hosts) with closed rounds of the current match: `winners[i]` won round
 * i + 1 (2 points, the other members 1 and 0 in order). `open` adds an open round after them.
 */
export function roomWithRounds(code: string, members: readonly string[], match: 'one' | 'ft3', winners: readonly string[], over: Partial<FakeRoom> = {}, open = false): FakeRoom {
  const now = Date.now();
  const room = seededRoom(code, members, { settings: stored({ drill: 'gridshot', durationMs: 30000, twist: null, match }), ...over });
  const config = room.settings.config;
  const roster = [...members];
  const at = (n: number) => now - 100_000 * (winners.length + 1 - n);
  room.rounds = winners.map((_, i) => ({ round: i + 1, match: 1, config, seed: 1000 + i, twist: null, goAt: at(i + 1), deadline: at(i + 1) + 50_000, roster, closedAt: at(i + 1) + 31_000 }));
  room.results = winners.flatMap((w, i) =>
    [w, ...members.filter((m) => m !== w)].map((userId, place) => ({ round: i + 1, userId, status: 'ok' as const, reason: null, score: 8000 - place * 500, hits: 80, shots: 90, accuracy: 0.9, place: place + 1, points: Math.max(0, 2 - place), at: at(i + 1) + 30_000 })),
  );
  if (open) room.rounds.push({ round: winners.length + 1, match: 1, config, seed: 2000, twist: null, goAt: now + 5_000, deadline: now + 60_000, roster, closedAt: null });
  return room;
}

/** Moves the fake's clock on by `ms`, under the fake's lock (so no other tab's write is lost or loses it). */
export async function advance(p: Page, ms: number): Promise<void> {
  await p.evaluate(
    (n) => navigator.locks.request('aimver-fake-state', () => (window as unknown as { __aimverFake: { advance(ms: number): void } }).__aimverFake.advance(n)),
    ms,
  );
}

/** Bob's join of `code` called straight on this page's fake: its error, or `ok`. */
export function joinDirect(p: Page, code: string): Promise<string> {
  return p.evaluate(async (c) => {
    const r = await (window as unknown as { __aimverFake: { backend: Backend } }).__aimverFake.backend.roomJoin(c);
    return r.ok ? 'ok' : r.error;
  }, code);
}

// The clarity screens' states (clarity.spec.ts, clarity-screens.spec.ts): each from the screen's fresh page.

/** /rooms with one public room of alice's, seen by bob. */
export async function readyRooms(page: Page): Promise<void> {
  const s = roomsState(2);
  s.rooms = [seededRoom('K7QX', [ALICE.id], { public: true })];
  await fakeBackend(page, s);
  await asPlayer(page, BOB.id);
  await page.goto('/rooms');
  await expect(page.getByTestId('room-row')).toHaveCount(1);
}

/** The host's lobby (alice) with bob and carol in it, all three pages open, bob ready, and bob reacting `gg` every 2.1 s. */
export async function readyRoomLobby(page: Page): Promise<void> {
  const s = roomsState(3);
  s.rooms = [seededRoom('K7QX', [ALICE.id, BOB.id, CAROL.id])];
  s.rooms[0].members[1].readyAt = Date.now();
  await fakeBackend(page, s);
  await asPlayer(page, ALICE.id);
  const ctx = page.context();
  const bob = await playerPage(ctx, BOB.id, s);
  const carol = await playerPage(ctx, CAROL.id, s);
  await page.goto('/room/K7QX');
  await bob.goto('/room/K7QX');
  await carol.goto('/room/K7QX');
  for (const p of [page, bob, carol]) await expect(p.getByTestId('lobby')).toBeVisible();
  await expect(page.getByLabel('online', { exact: true })).toHaveCount(3);
  await bob.evaluate(() => {
    const send = () => (document.querySelector('[data-react="gg"]') as HTMLButtonElement | null)?.click();
    send();
    setInterval(send, 2100);
  });
  await expect(memberRow(page, BOB.handle).getByTestId('react')).toHaveText('gg');
  await page.bringToFront();
}

/** The host's lobby (alice) with bob and carol, bob ready, and bob's `kick` armed (the text button, for its 3 s). */
export async function readyRoomKickArmed(page: Page): Promise<void> {
  const s = roomsState(3);
  s.rooms = [seededRoom('K7QX', [ALICE.id, BOB.id, CAROL.id])];
  s.rooms[0].members[1].readyAt = Date.now();
  await fakeBackend(page, s);
  await asPlayer(page, ALICE.id);
  await page.goto('/room/K7QX');
  await expect(page.getByTestId('member')).toHaveCount(3);
  await memberRow(page, BOB.handle).getByRole('button', { name: 'kick', exact: true }).click();
  await expect(memberRow(page, BOB.handle).getByTestId('kick-armed')).toBeVisible();
  await page.mouse.move(0, 0);
}

/** The room seen from outside by a signed-in player who has not joined (bob): its facts and `join`. */
export async function readyRoomPeek(page: Page): Promise<void> {
  const s = roomsState(2);
  s.rooms = [seededRoom('K7QX', [ALICE.id])];
  await fakeBackend(page, s);
  await asPlayer(page, BOB.id);
  await page.goto('/room/K7QX');
  await expect(page.getByTestId('room-outside').getByRole('button', { name: 'join', exact: true })).toBeVisible();
}

/** The watch view mid-round (alice forfeited): the full live standings, bob and carol `disconnected` (no page open). */
export async function readyRoomWatch(page: Page): Promise<void> {
  const s = roomsState(3);
  const now = Date.now();
  const room = seededRoom('K7QX', [ALICE.id, BOB.id, CAROL.id], { settings: stored({ drill: 'gridshot', durationMs: 60000, twist: null, match: 'ft3' }) });
  const roster = [ALICE.id, BOB.id, CAROL.id];
  room.rounds = [{ round: 1, match: 1, config: room.settings.config, seed: 1001, twist: null, goAt: now - 10_000, deadline: now + 70_000, roster, closedAt: null }];
  room.results = [{ round: 1, userId: ALICE.id, status: 'dnf', reason: 'forfeit', score: 0, hits: 0, shots: 0, accuracy: 0, place: null, points: null, at: now - 5_000 }];
  s.rooms = [room];
  await fakeBackend(page, s);
  await asPlayer(page, ALICE.id);
  await page.goto('/room/K7QX');
  await expect(page.getByTestId('room-watch')).toBeVisible();
  await expect(page.getByTestId('live-row')).toHaveCount(3);
  await expect(page.getByText('disconnected', { exact: true })).toHaveCount(2);
}

/** A room seen from outside after a refused join: `full` (orange) beside `join`. */
export async function readyRoomFull(page: Page): Promise<void> {
  const s = roomsState(9);
  s.rooms = [seededRoom('K7QX', Array.from({ length: 8 }, (_, i) => player(i).id))];
  await fakeBackend(page, s);
  await asPlayer(page, player(8).id);
  await page.goto('/room/K7QX');
  await page.getByTestId('room-outside').getByRole('button', { name: 'join', exact: true }).click();
  await expect(page.getByTestId('room-outside')).toContainText('full');
}

/** A locked room seen from outside before any join: `locked` (orange) among its facts, `join` beside. */
export async function readyRoomLocked(page: Page): Promise<void> {
  const s = roomsState(2);
  s.rooms = [seededRoom('K7QX', [ALICE.id], { locked: true })];
  await fakeBackend(page, s);
  await asPlayer(page, BOB.id);
  await page.goto('/room/K7QX');
  await expect(page.getByTestId('room-locked')).toHaveText('locked');
}

/** A kicked player's view of the room: `kicked` (orange), no `join`. */
export async function readyRoomKicked(page: Page): Promise<void> {
  const s = roomsState(2);
  s.rooms = [seededRoom('K7QX', [ALICE.id, BOB.id])];
  s.rooms[0].members[1].kicked = true;
  await fakeBackend(page, s);
  await asPlayer(page, BOB.id);
  await page.goto('/room/K7QX');
  await expect(page.getByTestId('room-outside')).toContainText('kicked');
}

/** /rooms with its list read failing: `busy` (orange) in place of the list. */
export async function readyRoomsBusy(page: Page): Promise<void> {
  const s = roomsState(2);
  s.failing = ['roomsPublic'];
  await fakeBackend(page, s);
  await asPlayer(page, BOB.id);
  await page.goto('/rooms');
  await expect(page.getByTestId('rooms').getByText('busy', { exact: true })).toBeVisible();
}

/**
 * From the page's next load on, every call of the fake backend's room methods (roomState, roomPeek,
 * roomJoin, roomBus, …) is counted in `window.__roomCalls`, from the backend's construction on: the
 * fake publishes its control on `window` as it is made, before any call.
 */
export async function countRoomCalls(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __roomCalls: string[]; __aimverFakeHeld?: unknown };
    w.__roomCalls = [];
    Object.defineProperty(window, '__aimverFake', {
      configurable: true,
      get: () => w.__aimverFakeHeld,
      set: (v: { backend: Record<string, unknown> }) => {
        const b = v.backend;
        let proto: object | null = Object.getPrototypeOf(b);
        const names = new Set<string>();
        for (; proto !== null && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) for (const n of Object.getOwnPropertyNames(proto)) if (n.startsWith('room')) names.add(n);
        for (const n of names) {
          const orig = b[n] as (...a: unknown[]) => unknown;
          b[n] = (...a: unknown[]) => {
            w.__roomCalls.push(n);
            return orig.apply(b, a);
          };
        }
        w.__aimverFakeHeld = v;
      },
    });
  });
}

/** The room methods called on this page's fake so far (countRoomCalls). */
export const roomCalls = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __roomCalls: string[] }).__roomCalls);

/** For `ms`, every 100 ms: `check` holds (nothing shows up late). */
export async function holds(page: Page, check: () => Promise<void>, ms = 1000): Promise<void> {
  for (let t = 0; t < ms; t += 100) {
    await check();
    await page.waitForTimeout(100);
  }
  await check();
}

/**
 * The room's page in test mode (`?e2e=1`): the arena takes the fake input and exposes
 * `window.__aimverRoom`, as the play pages do.
 */
export const ROOM_E2E = (code: string) => `/room/${code}?e2e=1`;

// A round over the fake. Runs are scripted (e2e/scripts.ts) on the round's own config and seed, sent
// stamped from the page's go instant (`window.__aimverRoom.goLocal`), so a whole run is played at once;
// the fake's clock is then moved on by the round's length before held submissions go, so the server
// judges each run as played in time.

/** Patches the fake's state under its lock. */
export async function steer(p: Page, patch: Partial<FakeState>): Promise<void> {
  await p.evaluate(
    (patch) =>
      navigator.locks.request('aimver-fake-state', () => {
        const f = (window as unknown as { __aimverFake: { set(x: unknown): void } }).__aimverFake;
        f.set(patch);
      }),
    patch as Record<string, unknown>,
  );
}

/** The latest round of the open room `code`, as the fake holds it. */
export async function roundOf(p: Page, code: string): Promise<FakeRound> {
  const read = () => p.evaluate((c) => {
    const s = (window as unknown as { __aimverFake: { get(): FakeState } }).__aimverFake.get();
    const room = (s.rooms ?? []).find((x) => x.code === c && x.closedAt === null);
    return room ? room.rounds.reduce<FakeRound | null>((a, x) => (a === null || x.round > a.round ? x : a), null) : null;
  }, code);
  await expect.poll(read).not.toBeNull();
  return (await read())!;
}

/** The lobby's `ready` on both pages, then the host's (`a`) `start`; both show the round's stage. */
export async function startRound(a: Page, b: Page, wait = 5000): Promise<void> {
  for (const p of [a, b]) {
    const ready = p.getByTestId('lobby').getByRole('button', { name: 'ready', exact: true });
    await ready.click();
    await expect(ready).toHaveAttribute('aria-pressed', 'true', { timeout: wait });
  }
  const start = a.getByRole('button', { name: 'start', exact: true });
  await expect(start).toBeEnabled({ timeout: wait });
  await start.click();
  for (const p of [a, b]) await expect(p.getByTestId('room-arena').or(p.getByTestId('room-watch'))).toBeAttached({ timeout: 15_000 + wait });
}

/**
 * `next round` on the host's results; waits for the stage, as long as startRound does: the round reaches
 * the page within about a second, but the arena's three.js setup then holds the page's thread for about
 * 4 s under headless Chromium's software WebGL, and no check can run until it lets go.
 */
export async function nextRound(a: Page): Promise<void> {
  await a.getByRole('button', { name: 'next round', exact: true }).click();
  await expect(a.getByTestId('room-arena')).toBeAttached({ timeout: 15_000 });
}

/** A click on `click to lock in`: the session opens on the round's go instant. */
export async function lockIn(p: Page): Promise<void> {
  await p.getByTestId('room-lock').click();
  await p.waitForFunction(() => window.__aimverRoom?.targets !== undefined);
}

/**
 * The round's scripted run (`salt` varies it per player), sent once the page's clock is past go:
 * stamped from go, then a move past the end. With `until` (ms of script time) only the events before
 * it go, and the run is left going unless `finish`. Answers the run's score, replayed on the same config.
 *
 * The session clamps an event stamped before its clock to that clock, so a script sent late (a busy
 * page reached go+20 long after go) would land all at once: then the whole script is shifted to start
 * just after the page's clock (`off`), and the score is replayed with the same shift.
 */
export async function playRound(p: Page, round: FakeRound, salt = 0, until: number | null = null, finish = until === null): Promise<number> {
  const cfg = roundRunConfig(round.config, round.seed, K);
  const script = clickScript(cfg, salt);
  const cut = until === null ? script.evs : script.evs.filter(([t]) => t < until);
  // where the page's run clock is, once past go
  const late = await p.evaluate(async () => {
    const go = window.__aimverRoom!.goLocal;
    while (performance.now() < go + 20) await new Promise((r) => setTimeout(r, 10));
    return performance.now() - go;
  });
  const off = late > 60 ? Math.ceil(late) + 250 : 0;
  const evs = cut.map(([t, kind, dx, dy]): Ev => [t + off, kind, dx, dy]).filter(([t]) => t < cfg.durationMs);
  const score = (() => {
    const run = new Run(cfg);
    for (const [t, kind, dx, dy] of evs) {
      if (kind === 0) run.move(t, dx, dy);
      else run.down(t);
    }
    run.advance(cfg.durationMs);
    return run.result().score;
  })();
  if (off === 0 && until === null && score !== script.score) throw new Error('playRound: the replayed score differs from the script');
  await p.evaluate(
    ({ evs, ms, finish }) => {
      const go = window.__aimverRoom!.goLocal;
      const input = window.__aimverInput!;
      input.emitMove(performance.now(), 0, 0); // the first sample after a lock is dropped
      for (const [t, kind, dx, dy] of evs) {
        if (kind === 0) input.emitMove(go + t, dx, dy);
        else input.emitDown(go + t);
      }
      if (finish) input.emitMove(go + ms + 5, 0, 0);
    },
    { evs, ms: cfg.durationMs, finish },
  );
  return score;
}

/** Ends a run left going (playRound with `until`): one move past the end, stamped from go. */
export async function endRun(p: Page, round: FakeRound): Promise<void> {
  await p.evaluate((ms) => window.__aimverInput!.emitMove(window.__aimverRoom!.goLocal + ms + 5, 0, 0), round.config.durationMs);
}

/** Holds (or lets go) every room submission of the fake. */
export const holdSubmits = (p: Page, on: boolean): Promise<void> => steer(p, { roomSubmitsHeld: on });

/** Moves the fake's clock on by the round's length, then lets the held submissions go: each is judged as played in time. */
export async function release(p: Page, round: FakeRound): Promise<void> {
  await advance(p, round.config.durationMs);
  await holdSubmits(p, false);
}

/** Two players' lobby on `code` (alice host), both ready, with these settings; the pages are loaded and show the lobby. */
export async function readyPair(context: BrowserContext, code: string, settings: RoomSettingsInput = DEFAULT_ROOM_SETTINGS, n = 2): Promise<{ a: Page; b: Page; s: FakeState }> {
  const s = roomsState(n);
  s.rooms = [seededRoom(code, [ALICE.id, BOB.id], { settings: stored(settings) })];
  const { a, b } = await twoPlayers(context, s);
  await a.goto(ROOM_E2E(code));
  await b.goto(ROOM_E2E(code));
  for (const p of [a, b]) await expect(p.getByTestId('lobby')).toBeVisible();
  return { a, b, s };
}

/** The countdown as alice sees it before her click: `click to lock in` (and the `live standings` toggle) over the arena, her live place in the HUD's row. */
export async function readyRoomCountdown(page: Page): Promise<void> {
  const s = roomsState(2);
  s.rooms = [seededRoom('K7QX', [ALICE.id, BOB.id], { settings: stored({ drill: 'gridshot', durationMs: 60000, twist: null, match: 'ft3' }) })];
  await fakeBackend(page, s);
  await asPlayer(page, ALICE.id);
  const bob = await playerPage(page.context(), BOB.id, s);
  await page.goto(ROOM_E2E('K7QX'));
  await bob.goto(ROOM_E2E('K7QX'));
  await startRound(page, bob);
  await expect(page.getByTestId('room-lock')).toBeVisible();
  await expect(page.getByTestId('live-line-num')).toHaveText('1 / 2');
  await page.bringToFront();
}

/** Alice and bob mid-run in a 60 s round, bob ahead: alice's live place and gap in the HUD's row (`2 / 2 · −…`). */
export async function readyRoomLive(page: Page): Promise<void> {
  const s = roomsState(2);
  s.rooms = [seededRoom('K7QX', [ALICE.id, BOB.id], { settings: stored({ drill: 'gridshot', durationMs: 60000, twist: null, match: 'ft3' }) })];
  await fakeBackend(page, s);
  await asPlayer(page, ALICE.id);
  const bob = await playerPage(page.context(), BOB.id, s);
  await page.goto(ROOM_E2E('K7QX'));
  await bob.goto(ROOM_E2E('K7QX'));
  await startRound(page, bob);
  const round = await roundOf(page, 'K7QX');
  await lockIn(page);
  await lockIn(bob);
  // alice only aims (no clicks): bob, a few seconds in, leads her
  await playRound(page, round, 0, 0);
  await playRound(bob, round, 1, 4000);
  // bob's run reaches 4 s of play, then his live score comes through the bus
  await expect(bob.getByTestId('live-line-num')).toHaveText(/^1 \/ 2 · \+\d+$/, { timeout: 20_000 });
  await expect(page.getByTestId('live-line-num')).toHaveText(/^2 \/ 2 · −\d+$/, { timeout: 20_000 });
  await page.bringToFront();
}

/** Between rounds of a first-to-3 match of three (alice host): two rounds closed, alice and bob one win each, carol a dnf in the second. */
export async function readyRoomResults(page: Page): Promise<void> {
  const s = roomsState(3);
  const now = Date.now();
  const room = seededRoom('K7QX', [ALICE.id, BOB.id, CAROL.id], { settings: stored({ drill: 'gridshot', durationMs: 30000, twist: null, match: 'ft3' }) });
  const config = room.settings.config;
  const roster = [ALICE.id, BOB.id, CAROL.id];
  const closed = (n: number, at: number): FakeRound => ({ round: n, match: 1, config, seed: 1000 + n, twist: null, goAt: at, deadline: at + 50_000, roster, closedAt: at + 31_000 });
  room.rounds = [closed(1, now - 200_000), closed(2, now - 100_000)];
  const row = (round: number, userId: string, status: 'ok' | 'dnf', score: number, place: number, points: number) => ({ round, userId, status, reason: status === 'ok' ? null : 'forfeit', score, hits: Math.round(score / 100), shots: Math.round(score / 90), accuracy: status === 'ok' ? 0.9 : 0, place, points, at: now - 150_000 });
  room.results = [
    row(1, ALICE.id, 'ok', 8120, 1, 2),
    row(1, BOB.id, 'ok', 7640, 2, 1),
    row(1, CAROL.id, 'ok', 5310, 3, 0),
    row(2, BOB.id, 'ok', 8450, 1, 2),
    row(2, ALICE.id, 'ok', 8010, 2, 1),
    row(2, CAROL.id, 'dnf', 0, 3, 0),
  ];
  s.rooms = [room];
  await fakeBackend(page, s);
  await asPlayer(page, ALICE.id);
  await page.goto(ROOM_E2E('K7QX'));
  await expect(page.getByTestId('room-results')).toBeVisible();
  await expect(page.getByTestId('result-row')).toHaveCount(3);
}

// Arcade rounds. A streak is worked out on a mirror of the player's own run (the round's config and
// seed with their seat), replaying everything sent to that page before, so each hit lands on a real
// target; it hits only plain targets (never gold), so no power-up changes the run behind the
// script's back. It is sent stamped just ahead of the page's run clock, so the sends it makes carry
// a sent time the server's clock accepts, and so it lands exactly where the mirror put it.

/** An arcade room's settings: its win format, drill and length. */
export function arcadeSettings(win: ArcadeWin, drill: DrillId, ms: number, match: RoomMatch = 'one'): RoomSettingsInput {
  return { drill, durationMs: ms, twist: null, match, arcade: { win } };
}

/** A player's arcade run as scripted from here: their page, the run's config with their seat, and every event sent so far. */
export interface ArcadeScript {
  page: Page;
  cfg: RunConfig;
  evs: Ev[];
  /** The first movement sample after the lock has been sent (the session drops it). */
  primed: boolean;
}

/** `userId`'s run of `round` on `page`, to script; nothing sent yet. */
export function arcadeScript(page: Page, round: FakeRound, userId: string): ArcadeScript {
  const slot = round.roster.indexOf(userId);
  if (slot < 0) throw new Error('arcadeScript: off the roster');
  return { page, cfg: roundRunConfig(round.config, round.seed, K, { slot, roster: round.roster.length }), evs: [], primed: false };
}

/** The page's run time now: ms since its go instant. */
export const runNow = (p: Page): Promise<number> => p.evaluate(() => performance.now() - window.__aimverRoom!.goLocal);

/** Waits until the page's run clock reads `t` ms. */
export async function runReaches(p: Page, t: number): Promise<void> {
  await p.waitForFunction((at) => performance.now() - window.__aimverRoom!.goLocal >= at, t, { timeout: 60_000 });
}

/**
 * Hits on plain targets, `gap` ms apart, the first `lead` ms ahead of the page's run clock (and after
 * anything sent before): `hits` of them, or as many as it takes the run to make `sends` more sends (a
 * target that expires on the way breaks the combo, and the mirror sees it). Sent all at once; if the
 * page's clock has already passed the first hit by then, nothing is sent and the streak is worked out
 * again. Answers the last hit's run time.
 */
export async function streak(s: ArcadeScript, want: { hits: number } | { sends: number }, o: { lead?: number; gap?: number } = {}): Promise<number> {
  const lead = o.lead ?? 300;
  const gap = o.gap ?? 40;
  for (let tries = 0; tries < 6; tries++) {
    const now = await runNow(s.page);
    const last = s.evs.length > 0 ? s.evs[s.evs.length - 1][0] : 0;
    const t0 = Math.max(Math.ceil(now) + lead, Math.ceil(last) + gap);
    const run = new Run(s.cfg);
    for (const [t, kind, dx, dy] of s.evs) {
      if (kind === 0) run.move(t, dx, dy);
      else run.down(t);
    }
    const sends = () => run.arcade?.sends.length ?? 0;
    const goal = 'sends' in want ? sends() + want.sends : 0;
    const evs: Ev[] = [];
    for (let i = 0; 'hits' in want ? i < want.hits : sends() < goal; i++) {
      if (i >= 60) throw new Error('streak: no send in 60 hits');
      const t = t0 + i * gap;
      run.advance(t);
      const tg = run.targets().find((x) => !run.isGold(x.id));
      if (tg === undefined) throw new Error('streak: no plain target');
      const [dx, dy] = countsTo(run.aim, tg, K);
      run.move(t, dx, dy);
      evs.push([t, 0, dx, dy]);
      if (!run.down(t + 1)) throw new Error(`streak: hit ${i + 1} would miss`);
      evs.push([t + 1, 1, 0, 0]);
    }
    const sent = await s.page.evaluate(
      ({ evs, t0, prime }) => {
        const go = window.__aimverRoom!.goLocal;
        const input = window.__aimverInput!;
        if (performance.now() - go > t0 - 25) return false;
        if (prime) input.emitMove(performance.now(), 0, 0); // the first sample after a lock is dropped
        for (const [t, kind, dx, dy] of evs) {
          if (kind === 0) input.emitMove(go + t, dx, dy);
          else input.emitDown(go + t);
        }
        return true;
      },
      { evs, t0, prime: !s.primed },
    );
    if (sent) {
      s.evs.push(...evs);
      s.primed = true;
      return evs[evs.length - 1][0];
    }
  }
  throw new Error('streak: the page\'s clock kept passing the script');
}

/** The pitch the misses aim at: open sky, far above every drill's targets. */
const SKY_DEG = 45;

/**
 * Aims at the open sky and clicks there every `gap` ms on the page's own clock (never more than the
 * shape rules' clicks a second), until the arena says `knocked out` or `max` clicks. Returns at once.
 */
export async function missUntilOut(p: Page, gap = 40, max = 200): Promise<void> {
  await p.evaluate(
    ({ dy, gap, max }) => {
      const input = window.__aimverInput!;
      input.emitMove(performance.now(), 0, 0); // the first sample after a lock is dropped
      input.emitMove(performance.now(), 0, dy);
      let n = 0;
      let last = -Infinity;
      const tick = () => {
        if (n >= max || document.querySelector('[data-testid="arcade-ko"]') !== null) return;
        const now = performance.now();
        if (now - last >= gap) {
          input.emitDown(now);
          last = now;
          n++;
        }
        setTimeout(tick, gap / 4);
      };
      tick();
    },
    { dy: -Math.round(SKY_DEG / K), gap, max },
  );
}

/** The attack rows of the room's latest round as the fake holds them, oldest first. */
export async function attackRows(p: Page, code: string): Promise<{ from: string; to: string; seq: number; kind: string; level: number; sentMs: number }[]> {
  return p.evaluate((c) => {
    const room = (window.__aimverFake!.get().rooms ?? []).find((x) => x.code === c && x.closedAt === null)!;
    const n = room.rounds.reduce((m, r) => Math.max(m, r.round), 0);
    return (room.attacks ?? []).filter((k) => k.round === n).map((k) => ({ from: k.from, to: k.to, seq: k.seq, kind: k.kind, level: k.level, sentMs: k.sentMs }));
  }, code);
}

/**
 * Moves the fake's clock to the round's planned end (if it is not past it), then lets the held
 * submissions go: each run, ended early by its script, is judged as played in time, well before the deadline.
 */
export async function releaseAtEnd(p: Page, round: FakeRound): Promise<void> {
  const ahead = await p.evaluate((at) => at - (Date.now() + window.__aimverFake!.get().skewMs), round.goAt + round.config.durationMs + 100);
  if (ahead > 0) await advance(p, ahead);
  await holdSubmits(p, false);
}

/**
 * Alice mid-run in a three-player knockout (precision, 60 s; carol rostered, her page never opened):
 * bob aims at the weakest (key 4: alice, since carol has no live health and counts as full) and his
 * streaks send two attacks, one landed (active) while the other is incoming. Alice's HUD shows both
 * bands: the modes, combo, meter, health and opponents, the incoming queue and the active attack.
 */
export async function readyRoomArcade(page: Page): Promise<void> {
  test.slow();
  const s = roomsState(3);
  const room = seededRoom('K7QX', [ALICE.id, BOB.id, CAROL.id], { settings: stored(arcadeSettings('knockout', 'precision', 60000)) });
  room.members[2].readyAt = Date.now();
  s.rooms = [room];
  await fakeBackend(page, s);
  await asPlayer(page, ALICE.id);
  const bob = await playerPage(page.context(), BOB.id, s);
  await page.goto(ROOM_E2E('K7QX'));
  await bob.goto(ROOM_E2E('K7QX'));
  await startRound(page, bob);
  const round = await roundOf(page, 'K7QX');
  expect(round.roster).toEqual([ALICE.id, BOB.id, CAROL.id]);
  await lockIn(page);
  await lockIn(bob);
  await expect(bob.getByTestId('arcade-modes')).toBeVisible();
  await bob.keyboard.press('4');
  await expect(bob.getByTestId('arcade-modes').getByRole('button', { name: '4 weak' })).toHaveAttribute('aria-pressed', 'true');
  await runReaches(bob, 200);
  const sb = arcadeScript(bob, round, BOB.id);
  const incoming = page.getByTestId('arcade-incoming').locator('span');
  const active = page.getByTestId('arcade-active').locator('span');
  const first = await streak(sb, { sends: 1 });
  await expect(incoming).toHaveCount(1, { timeout: 10_000 });
  // the second goes up 2 s after the first, which lands a second later and stays at least 2 s more
  await runReaches(bob, first + 2000 - 300);
  await streak(sb, { sends: 1 });
  await expect.poll(async () => (await incoming.count()) > 0 && (await active.count()) > 0, { timeout: 10_000, intervals: [50] }).toBe(true);
  await page.bringToFront();
}

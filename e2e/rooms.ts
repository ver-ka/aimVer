import { expect, type BrowserContext, type Page } from '@playwright/test';
import { FAKE_TAB_SESSION_KEY } from '../src/account/client';
import type { Backend } from '../src/account/backend';
import { PROVIDER_USERS, emptyState, type FakeRoom, type FakeRoomMember, type FakeState, type StoredProfile } from '../src/account/fake/state';
import { DEFAULT_ROOM_SETTINGS, resolveRoomSettings, type RoomSettingsInput, type StoredRoomSettings } from '../src/rooms/settings';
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
    bannerChoice: null,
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

/** The room seen from outside by a signed-in player who has not joined (bob): its facts and `join`. */
export async function readyRoomPeek(page: Page): Promise<void> {
  const s = roomsState(2);
  s.rooms = [seededRoom('K7QX', [ALICE.id])];
  await fakeBackend(page, s);
  await asPlayer(page, BOB.id);
  await page.goto('/room/K7QX');
  await expect(page.getByTestId('room-outside').getByRole('button', { name: 'join', exact: true })).toBeVisible();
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

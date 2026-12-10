import { expect, test, type Page } from '@playwright/test';
import { ROOMS_OPEN_MAX } from '../src/rooms/constants';
import { defaultStep, encodePreset } from '../src/preset';
import { fakeState, useFake } from './account';
import { noSentences } from './helpers';
import { ALICE, BOB, CAROL, advance, countRoomCalls, holds, roomCalls, joinDirect, joinRoom, makeRoom, memberRow, player, playerPage, roomsState, seededRoom, twoPlayers } from './rooms';

// The rooms list, the room page from outside and the lobby, over the fake: each page is a player, and
// the pages of one context share the fake's state and room bus.

test.describe.configure({ timeout: 90_000 });

const startBtn = (p: Page) => p.getByRole('button', { name: 'start', exact: true });
const anywayBtn = (p: Page) => p.getByRole('button', { name: 'start anyway', exact: true });
const readyBtn = (p: Page) => p.getByTestId('lobby').getByRole('button', { name: 'ready', exact: true });

test('make a room, the second tab joins by link; both see both members, the host crown and online dots', async ({ context }) => {
  const { a, b } = await twoPlayers(context);
  const code = await makeRoom(a);
  await expect(a.getByTestId('room-code')).toHaveText(code);
  await joinRoom(b, code);
  for (const p of [a, b]) {
    await expect(p.getByTestId('member')).toHaveCount(2);
    await expect(memberRow(p, ALICE.handle).getByLabel('host', { exact: true })).toBeVisible();
    await expect(memberRow(p, BOB.handle).getByLabel('host', { exact: true })).toHaveCount(0);
    await expect(memberRow(p, ALICE.handle).getByLabel('online', { exact: true })).toBeVisible();
    await expect(memberRow(p, BOB.handle).getByLabel('online', { exact: true })).toBeVisible();
  }
  // the host's row controls are on the others' rows only, and only for the host
  await expect(memberRow(a, BOB.handle).getByRole('button', { name: 'kick', exact: true })).toBeVisible();
  await expect(memberRow(a, ALICE.handle).getByRole('button', { name: 'kick', exact: true })).toHaveCount(0);
  await expect(b.getByRole('button', { name: 'kick', exact: true })).toHaveCount(0);
});

test('ready toggles show on the other tab; a settings change by the host shows on both and clears ready', async ({ context }) => {
  const { a, b } = await twoPlayers(context);
  const code = await makeRoom(a);
  await joinRoom(b, code);
  await readyBtn(b).click();
  await expect(readyBtn(b)).toHaveAttribute('aria-pressed', 'true');
  await expect(memberRow(a, BOB.handle).getByTestId('member-state')).toHaveText('ready');
  await expect(memberRow(a, ALICE.handle).getByTestId('member-state')).toHaveText('not ready');
  // the host picks 60 s
  await a.getByRole('group', { name: 'length' }).getByRole('button', { name: '60 s', exact: true }).click();
  for (const p of [a, b]) {
    await expect(p.getByTestId('room-settings')).toHaveText('gridshot · 60 s · one round');
    await expect(memberRow(p, BOB.handle).getByTestId('member-state')).toHaveText('not ready');
  }
  // only the host has the picker
  await expect(b.getByRole('group', { name: 'length' })).toHaveCount(0);
  // clusters reads its kills, with no length; a twist and the match
  await a.getByRole('group', { name: 'drill' }).getByRole('button', { name: 'clusters', exact: true }).click();
  await expect(a.getByTestId('room-kills')).toHaveText('150 kills');
  await expect(a.getByRole('group', { name: 'length' })).toHaveCount(0);
  await a.getByRole('group', { name: 'match' }).getByRole('button', { name: 'first to 3', exact: true }).click();
  await expect(b.getByTestId('room-settings')).toHaveText('clusters · 150 kills · first to 3');
});

test('start is enabled only when every online non-watching member is ready; a watcher does not block', async ({ context }) => {
  const { a, b } = await twoPlayers(context, roomsState(3));
  const code = await makeRoom(a);
  await joinRoom(b, code);
  const c = await playerPage(context, CAROL.id);
  await joinRoom(c, code);
  await expect(a.getByTestId('member')).toHaveCount(3);
  await expect(startBtn(a)).toBeDisabled();
  await readyBtn(a).click();
  await readyBtn(b).click();
  await expect(memberRow(a, BOB.handle).getByTestId('member-state')).toHaveText('ready');
  // carol is online and not ready
  await expect(startBtn(a)).toBeDisabled();
  await c.getByRole('button', { name: 'watching', exact: true }).click();
  await expect(memberRow(a, CAROL.handle).getByTestId('member-state')).toHaveText('watching');
  await expect(startBtn(a)).toBeEnabled();
  // the others have no start
  await expect(startBtn(b)).toHaveCount(0);
  await startBtn(a).click();
  await expect(a.getByTestId('lobby')).toHaveCount(0);
  // the arena's chunk may still be compiling on the dev server's first round
  await expect(b.getByTestId('room-arena')).toBeAttached({ timeout: 20_000 });
});

test('start anyway appears after 15 s with 2 ready', async ({ context }) => {
  const { a, b } = await twoPlayers(context, roomsState(3));
  const code = await makeRoom(a);
  await joinRoom(b, code);
  const c = await playerPage(context, CAROL.id);
  await joinRoom(c, code);
  await readyBtn(a).click();
  await readyBtn(b).click();
  await expect(memberRow(a, BOB.handle).getByTestId('member-state')).toHaveText('ready');
  await expect(startBtn(a)).toBeDisabled();
  await expect(anywayBtn(a)).toHaveCount(0);
  await advance(a, 15_000);
  // a fresh page load samples the moved clock
  await a.reload();
  await expect(a.getByTestId('lobby')).toBeVisible();
  await expect(anywayBtn(a)).toBeVisible();
  await anywayBtn(a).click();
  await expect(a.getByTestId('room-arena')).toBeAttached({ timeout: 20_000 });
});

test('kick: the kicked tab shows `kicked`; joining again is refused', async ({ context }) => {
  const { a, b } = await twoPlayers(context);
  const code = await makeRoom(a);
  await joinRoom(b, code);
  await memberRow(a, BOB.handle).getByRole('button', { name: 'kick', exact: true }).click();
  await expect(a.getByTestId('member')).toHaveCount(1);
  await expect(b.getByTestId('room-outside')).toContainText('kicked');
  await expect(b.getByRole('button', { name: 'join', exact: true })).toHaveCount(0);
  await b.reload();
  await expect(b.getByTestId('room-outside')).toContainText('kicked');
  expect(await joinDirect(b, code)).toBe('kicked');
});

test('make host moves the crown; host passes on its own when the host is away 61 s', async ({ context }) => {
  const { a, b } = await twoPlayers(context);
  const code = await makeRoom(a);
  await joinRoom(b, code);
  await memberRow(a, BOB.handle).getByRole('button', { name: 'make host', exact: true }).click();
  for (const p of [a, b]) await expect(memberRow(p, BOB.handle).getByLabel('host', { exact: true })).toBeVisible();
  await expect(b.getByRole('group', { name: 'drill' })).toBeVisible();
  await expect(a.getByRole('group', { name: 'drill' })).toHaveCount(0);
  // the host's page closes (it stays a member), 61 s pass, and alice's page reads
  await b.close();
  await advance(a, 61_000);
  await a.reload();
  await expect(memberRow(a, ALICE.handle).getByLabel('host', { exact: true })).toBeVisible();
  await expect(memberRow(a, BOB.handle).getByLabel('away', { exact: true })).toBeVisible();
  await expect(a.getByRole('group', { name: 'drill' })).toBeVisible();
});

test('a reload keeps the member in the room, host and ready', async ({ context }) => {
  const { a, b } = await twoPlayers(context);
  const code = await makeRoom(a);
  await joinRoom(b, code);
  await readyBtn(a).click();
  await expect(memberRow(b, ALICE.handle).getByTestId('member-state')).toHaveText('ready');
  await a.reload();
  await expect(a.getByTestId('lobby')).toBeVisible();
  await expect(memberRow(a, ALICE.handle).getByLabel('host', { exact: true })).toBeVisible();
  await expect(readyBtn(a)).toHaveAttribute('aria-pressed', 'true');
  await expect(memberRow(b, ALICE.handle).getByTestId('member-state')).toHaveText('ready');
  await expect(b.getByTestId('member')).toHaveCount(2);
  const room = (await fakeState(b)).rooms!.find((r) => r.code === code)!;
  expect(room.host).toBe(ALICE.id);
});

test('lock: a third page\'s join shows `locked`; a 9th player gets `full`', async ({ context }) => {
  const s = roomsState(9);
  // a full room: eight members, the 9th player outside
  s.rooms = [seededRoom('ZZZZ', Array.from({ length: 8 }, (_, i) => player(i).id))];
  const { a, b } = await twoPlayers(context, s);
  // alice already is in ZZZZ: make a room sends her to it (have_room)
  expect(await makeRoom(a)).toBe('ZZZZ');
  await a.getByRole('button', { name: 'lock', exact: true }).click();
  await expect(a.getByRole('button', { name: 'lock', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await b.goto('/room/ZZZZ');
  await expect(b.getByTestId('lobby')).toBeVisible();
  const ninth = await playerPage(context, player(8).id);
  await ninth.goto('/room/ZZZZ');
  await ninth.getByRole('button', { name: 'join', exact: true }).click();
  await expect(ninth.getByTestId('room-outside')).toContainText('locked');
  await expect(ninth.getByRole('button', { name: 'join', exact: true })).toHaveCount(0);
  // unlocked: the 9th is refused as full
  await a.getByRole('button', { name: 'lock', exact: true }).click();
  await expect(a.getByRole('button', { name: 'lock', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await ninth.reload();
  await ninth.getByRole('button', { name: 'join', exact: true }).click();
  await expect(ninth.getByTestId('room-outside')).toContainText('full');
});

test('public: listed on /rooms; private: not listed', async ({ context }) => {
  const { a, b } = await twoPlayers(context);
  const code = await makeRoom(a);
  await b.goto('/rooms');
  await expect(b.getByText('no public rooms', { exact: true })).toBeVisible();
  await a.getByRole('button', { name: 'public', exact: true }).click();
  await expect(a.getByRole('button', { name: 'public', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await b.reload();
  const row = b.getByTestId('room-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('gridshot · 30 s · one round');
  await expect(row).toContainText('1 / 8');
  await expect(row).toContainText('lobby');
  await expect(row.getByRole('link', { name: 'join', exact: true })).toHaveAttribute('href', `/room/${code}`);
  await a.getByRole('button', { name: 'private', exact: true }).click();
  await expect(a.getByRole('button', { name: 'private', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await b.reload();
  await expect(b.getByText('no public rooms', { exact: true })).toBeVisible();
  await expect(b.getByTestId('room-row')).toHaveCount(0);
});

/** The visitor's page shows `sign in to join` and, held for a second (a late read or peek would show by then), no room facts, no room call and no new limit row. */
async function noFacts(page: Page, code: string, limitsBefore: number): Promise<void> {
  await expect(page.getByRole('link', { name: 'sign in to join', exact: true })).toHaveAttribute('href', '/account');
  await holds(page, async () => {
    expect(await page.getByTestId('room-settings').count()).toBe(0);
    const text = await page.locator('main').innerText();
    expect(text).not.toContain('gridshot');
    expect(text).not.toContain(code);
    expect(await page.getByRole('button', { name: 'join', exact: true }).count()).toBe(0);
    expect(await roomCalls(page)).toEqual([]);
    expect((await fakeState(page)).roomLimits?.length ?? 0).toBe(limitsBefore);
  });
}

test('signed out: the link shows `sign in to join` and no room facts', async ({ context }) => {
  const { a } = await twoPlayers(context);
  const code = await makeRoom(a);
  const out = await context.newPage();
  await useFake(out);
  await countRoomCalls(out);
  const before = (await fakeState(a)).roomLimits?.length ?? 0;
  await out.goto(`/room/${code}`);
  await noFacts(out, code, before);
  // the list: still shown signed out, with sign in in place of make a room
  await out.goto('/rooms');
  await expect(out.getByRole('link', { name: 'sign in to join', exact: true })).toHaveAttribute('href', '/account');
  await expect(out.getByRole('button', { name: 'make a room', exact: true })).toHaveCount(0);
  await expect(out.getByText('no public rooms', { exact: true })).toBeVisible();
});

test('signed in without a handle: the link shows `sign in to join`, no room facts and no room call', async ({ context }) => {
  const s = roomsState(2);
  const nameless = player(5).id;
  s.users.push({ id: nameless, avatarUrl: null });
  const { a } = await twoPlayers(context, s);
  const code = await makeRoom(a);
  const p = await playerPage(context, nameless);
  await countRoomCalls(p);
  const before = (await fakeState(a)).roomLimits?.length ?? 0;
  await p.goto(`/room/${code}`);
  await noFacts(p, code, before);
});

test('a bad code shows `room not found`; `/room/k7qx` reaches `K7QX`', async ({ context }) => {
  const s = roomsState(2);
  s.rooms = [seededRoom('K7QX', [ALICE.id])];
  const { a, b } = await twoPlayers(context, s);
  for (const bad of ['LLLL', 'K7Q', 'K7QXX']) {
    await b.goto(`/room/${bad}`);
    await expect(b.getByText('room not found', { exact: true })).toBeVisible();
    await expect(b.getByRole('link', { name: 'make a room', exact: true })).toHaveAttribute('href', '/rooms');
  }
  // a good code with no room: the same block
  await b.goto('/room/ZZZZ');
  await expect(b.getByText('room not found', { exact: true })).toBeVisible();
  await a.goto('/room/k7qx');
  await expect(a.getByTestId('lobby')).toBeVisible();
  await expect(a.getByTestId('room-code')).toHaveText('K7QX');
});

test('reactions show beside the sender on the other tab, keys 1–4 send, and mute hides them', async ({ context }) => {
  const { a, b } = await twoPlayers(context);
  const code = await makeRoom(a);
  await joinRoom(b, code);
  await expect(memberRow(a, BOB.handle).getByLabel('online', { exact: true })).toBeVisible();
  await a.getByRole('button', { name: 'gg', exact: true }).click();
  await expect(memberRow(b, ALICE.handle).getByTestId('react')).toHaveText('gg');
  await expect(memberRow(a, ALICE.handle).getByTestId('react')).toHaveText('gg');
  // gone after 3 s
  await expect(memberRow(b, ALICE.handle).getByTestId('react')).toHaveCount(0, { timeout: 6000 });
  await b.keyboard.press('1');
  await expect(memberRow(a, BOB.handle).getByTestId('react')).toHaveText('glhf');
  await b.waitForTimeout(2100);
  await b.keyboard.press('4');
  await expect(memberRow(a, BOB.handle).getByTestId('react')).toHaveText('wp');
  // muted: alice sees no reactions, and the choice is kept
  const mute = a.getByRole('button', { name: 'mute reactions', exact: true });
  await mute.click();
  await expect(mute).toHaveAttribute('aria-pressed', 'true');
  await b.waitForTimeout(2100);
  await b.getByRole('button', { name: 'nice', exact: true }).click();
  await expect(memberRow(b, BOB.handle).getByTestId('react')).toHaveText('nice');
  // delivered within milliseconds and shown 3 s: watched for 1 s, it never shows on the muted page
  for (let i = 0; i < 10; i++) {
    expect(await memberRow(a, BOB.handle).getByTestId('react').count()).toBe(0);
    await a.waitForTimeout(100);
  }
  await a.reload();
  await expect(a.getByRole('button', { name: 'mute reactions', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('the same player in two tabs: the second shows `open in another tab`; `use here` takes over', async ({ context }) => {
  const { a } = await twoPlayers(context);
  const code = await makeRoom(a);
  const a2 = await playerPage(context, ALICE.id);
  await a2.goto(`/room/${code}`);
  await expect(a2.getByText('open in another tab', { exact: true })).toBeVisible();
  await expect(a2.getByTestId('lobby')).toHaveCount(0);
  await expect(a2.locator('main').getByRole('button')).toHaveCount(1);
  await a2.getByRole('button', { name: 'use here', exact: true }).click();
  await expect(a2.getByTestId('lobby')).toBeVisible();
  await expect(a.getByText('open in another tab', { exact: true })).toBeVisible();
  await expect(a.getByTestId('lobby')).toHaveCount(0);
});

test('a code drill\'s preset name is never in either page\'s text', async ({ context }) => {
  const { a, b } = await twoPlayers(context);
  const code = await makeRoom(a);
  await joinRoom(b, code);
  const name = 'secretsauce';
  const step = { ...defaultStep('flicks'), durationMs: 45000 };
  const preset = encodePreset({ id: 'x', name, steps: [step], createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' });
  const field = a.getByRole('textbox', { name: 'code', exact: true });
  await field.fill(preset);
  await field.press('Enter');
  for (const p of [a, b]) {
    await expect(p.getByTestId('room-settings')).toHaveText('custom · flicks · 45 s · one round');
    expect(await p.locator('body').innerText()).not.toContain(name);
    expect(await p.content()).not.toContain(name);
  }
  // after a reload too (the field is empty then)
  await b.reload();
  await expect(b.getByTestId('room-settings')).toHaveText('custom · flicks · 45 s · one round');
  expect(await b.content()).not.toContain(name);
  // a two-step code is refused
  const two = encodePreset({ id: 'y', name: 'two', steps: [step, step], createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' });
  await field.fill(two);
  await field.press('Enter');
  await expect(a.getByText('one drill only', { exact: true })).toBeVisible();
});

test('rooms are full: with 40 open rooms, make a room shows `rooms are full, try again soon`', async ({ context }) => {
  const s = roomsState(2);
  s.rooms = Array.from({ length: ROOMS_OPEN_MAX }, (_, i) => seededRoom(`Z${'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[i % 31]}${i < 31 ? 'A' : 'B'}Z`, [player(100 + i).id]));
  const { a } = await twoPlayers(context, s);
  await a.goto('/rooms');
  await a.getByRole('button', { name: 'make a room', exact: true }).click();
  await expect(a.getByText('rooms are full, try again soon', { exact: true })).toBeVisible();
  await expect(a).toHaveURL(/\/rooms$/);
});

test('the copy guard on /rooms, the lobby and the peek', async ({ context }) => {
  const { a, b } = await twoPlayers(context);
  const code = await makeRoom(a);
  await a.getByRole('button', { name: 'public', exact: true }).click();
  await expect(a.getByRole('button', { name: 'public', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await noSentences(a, a.locator('main'), [code]);
  await b.goto(`/room/${code}`);
  await expect(b.getByTestId('room-outside').getByRole('button', { name: 'join', exact: true })).toBeVisible();
  await noSentences(b, b.locator('main'), [code]);
  await b.goto('/rooms');
  await expect(b.getByTestId('room-row')).toHaveCount(1);
  await noSentences(b, b.locator('main'), [code]);
  await joinRoom(b, code);
  await noSentences(b, b.locator('main'), [code]);
});

/** Changes the open room `code` in the fake's state with no nudge (a missed notice): its host, or closes it. */
async function unseenChange(p: Page, code: string, change: { host?: string; close?: boolean }): Promise<void> {
  await p.evaluate(
    ([c, host, close]) =>
      navigator.locks.request('aimver-fake-state', () => {
        type Room = { code: string; closedAt: number | null; host: string | null };
        const f = (window as unknown as { __aimverFake: { get(): { rooms?: Room[]; skewMs: number }; set(p: { rooms: Room[] }): void } }).__aimverFake;
        const s = f.get();
        const room = s.rooms!.find((r) => r.code === c && r.closedAt === null)!;
        if (host !== null) room.host = host;
        if (close) room.closedAt = Date.now() + s.skewMs;
        f.set({ rooms: s.rooms! });
      }),
    [code, change.host ?? null, change.close ?? false] as const,
  );
}

test('a refused host call reads again: a former host loses the host controls; a closed room shows not found', async ({ context }) => {
  const { a, b } = await twoPlayers(context);
  const code = await makeRoom(a);
  await joinRoom(b, code);
  // host moves to bob with no notice to alice's page
  await unseenChange(b, code, { host: BOB.id });
  const lock = a.getByRole('button', { name: 'lock', exact: true });
  await expect(lock).toBeVisible();
  await lock.click();
  await expect(a.getByRole('button', { name: 'lock', exact: true })).toHaveCount(0);
  await expect(a.getByRole('group', { name: 'drill' })).toHaveCount(0);
  await expect(memberRow(a, BOB.handle).getByLabel('host', { exact: true })).toBeVisible();
  // bob's picker on a room closed with no notice: the settings call's refusal reads, and the room is gone
  await b.reload();
  await expect(b.getByRole('group', { name: 'drill' })).toBeVisible();
  await unseenChange(b, code, { close: true });
  await b.getByRole('group', { name: 'drill' }).getByRole('button', { name: 'flicks', exact: true }).click();
  await expect(b.getByText('room not found', { exact: true })).toBeVisible();
});

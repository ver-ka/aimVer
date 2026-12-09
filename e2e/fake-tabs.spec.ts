import { expect, test, type Page } from '@playwright/test';
import { FAKE_STATE_KEY, FAKE_TAB_SESSION_KEY } from '../src/account/client';
import type { Backend } from '../src/account/backend';
import { PROVIDER_USERS, emptyState, type FakeState } from '../src/account/fake/state';
import { signedIn, useFake } from './account';

// Two tabs of one browser are two players of the fake (a tab session each), writing one shared state
// (localStorage) under the fake's Web Lock. Each tab is its own renderer, with its own copy of
// localStorage, so this checks that no write of one tab is lost under the other's.

const A = PROVIDER_USERS.discord;
const B = PROVIDER_USERS.google;

function twoPlayers(): Partial<FakeState> {
  const one = signedIn('tab_one');
  const p = one.profiles![0];
  return { session: null, users: [{ id: A, avatarUrl: null }, { id: B, avatarUrl: null }], profiles: [p, { ...p, id: B, handle: 'tab_two' }] };
}

type Fake = { backend: Backend };

/**
 * The fake's state as this tab reads it inside the fake's lock: right after another tab's last write,
 * a plain read of this tab's localStorage copy can still be behind; under the lock it is not.
 */
async function lockedState(page: Page): Promise<FakeState> {
  const raw = await page.evaluate((key) => navigator.locks.request('aimver-fake-state', () => localStorage.getItem(key)), FAKE_STATE_KEY);
  return { ...emptyState(), ...(raw === null ? {} : (JSON.parse(raw) as Partial<FakeState>)) };
}

/** Opens the page as player `uid` (its tab session); the fake is already selected on it (useFake). */
async function openTab(page: Page, uid: string): Promise<void> {
  await page.addInitScript(([key, id]) => sessionStorage.setItem(key, id), [FAKE_TAB_SESSION_KEY, uid] as const);
  await page.goto('/');
  await page.waitForFunction(() => (window as unknown as { __aimverFake?: Fake }).__aimverFake !== undefined);
  expect(await page.evaluate(async () => (await (window as unknown as { __aimverFake: Fake }).__aimverFake.backend.session())?.id)).toBe(uid);
}

test('two tabs writing at once lose no write', async ({ context }) => {
  test.setTimeout(120_000);
  const state = twoPlayers();
  const [pa, pb] = [await context.newPage(), await context.newPage()];
  await useFake(pa, state);
  await useFake(pb, state);
  await openTab(pa, A);
  await openTab(pb, B);

  // Each peek writes a limit row: 100 from each tab at once, every one of them kept.
  const peeks = (page: Page) =>
    page.evaluate(async (n) => {
      const b = (window as unknown as { __aimverFake: Fake }).__aimverFake.backend;
      for (let i = 0; i < n; i++) {
        const r = await b.roomPeek('0000');
        if (!r.ok) throw new Error(`peek ${i}: ${r.error}`);
      }
    }, 100);
  await Promise.all([peeks(pa), peeks(pb)]);
  let s = await lockedState(pa);
  const rows = (uid: string, kind: string) => (s.roomLimits ?? []).filter((l) => l.userId === uid && l.kind === kind).length;
  expect([rows(A, 'peek'), rows(B, 'peek')]).toEqual([100, 100]);

  // A makes a room; then A toggles ready while B joins it again and again (a route call each), at once.
  const code = await pa.evaluate(async () => {
    const r = await (window as unknown as { __aimverFake: Fake }).__aimverFake.backend.roomCreate({ drill: 'gridshot', durationMs: 15000, twist: null, match: 'one' });
    if (!r.ok) throw new Error(r.error);
    return r.data.code;
  });
  const toggles = pa.evaluate(async (c) => {
    const b = (window as unknown as { __aimverFake: Fake }).__aimverFake.backend;
    for (let i = 0; i < 51; i++) {
      const r = await b.roomAct(c, { kind: 'ready', on: i % 2 === 0 });
      if (!r.ok) throw new Error(`ready ${i}: ${r.error}`);
    }
  }, code);
  const joins = pb.evaluate(async (c) => {
    const b = (window as unknown as { __aimverFake: Fake }).__aimverFake.backend;
    for (let i = 0; i < 50; i++) {
      const r = await b.roomJoin(c);
      if (!r.ok) throw new Error(`join ${i}: ${r.error}`);
    }
  }, code);
  await Promise.all([toggles, joins]);
  s = await lockedState(pb);
  expect(rows(B, 'join')).toBe(50);
  expect(rows(A, 'create')).toBe(1);
  const room = s.rooms!.find((r) => r.code === code)!;
  expect(room.members.map((m) => m.userId).sort()).toEqual([A, B].sort());
  // The last toggle (the 51st) is on.
  expect(room.members.find((m) => m.userId === A)!.readyAt).not.toBeNull();
});

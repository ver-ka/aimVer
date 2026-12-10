import { expect, test, type Page } from '@playwright/test';
import { ROUND_LEAD_MS } from '../src/rooms/constants';
import { HUD_BAND_PX } from '../src/app/room/live';
import { noSentences } from './helpers';
import {
  ALICE,
  ROOM_E2E,
  BOB,
  CAROL,
  advance,
  countRoomCalls,
  endRun,
  holdSubmits,
  lockIn,
  makeRoom,
  nextRound,
  playRound,
  playerPage,
  readyPair,
  release,
  roomCalls,
  roundOf,
  roomWithRounds,
  roomsState,
  startRound,
  steer,
  twoPlayers,
} from './rooms';

// A room's round over the fake: two pages of one context are alice (host) and bob. Each run is
// scripted on the round's config and seed and sent stamped from the page's own go instant; held
// submissions go once the fake's clock has moved on by the round's length.

test.describe.configure({ timeout: 120_000 });

const FT3 = { drill: 'gridshot', durationMs: 15000, twist: null, match: 'ft3' } as const;
const ONE = { drill: 'gridshot', durationMs: 15000, twist: null, match: 'one' } as const;

const row = (p: Page, handle: string) => p.getByTestId('result-row').filter({ has: p.getByText(handle, { exact: true }) });
const liveRow = (p: Page, handle: string) => p.getByTestId('live-row').filter({ has: p.getByText(handle, { exact: true }) });
/** Starts recording the stage's cue (the session's 3, 2, 1, then the page's `go`) as it changes, every 30 ms, until 300 ms past go. */
async function recordCue(p: Page): Promise<void> {
  await p.evaluate(() => {
    const w = window as unknown as { __cues: string[] };
    w.__cues = [];
    const t = setInterval(() => {
      const room = window.__aimverRoom;
      const cue = document.querySelector('[data-testid="start-cue"]')?.textContent ?? '';
      const go = document.querySelector('[data-testid="room-go"]')?.textContent ?? '';
      const now = go !== '' ? go : cue;
      if (now !== '' && w.__cues[w.__cues.length - 1] !== now) w.__cues.push(now);
      if (room && performance.now() > room.goLocal + 300) clearInterval(t);
    }, 30);
  });
}

/** The cues recorded (recordCue), once past go. */
async function cuesSeen(p: Page): Promise<string[]> {
  await p.waitForFunction(() => performance.now() > window.__aimverRoom!.goLocal + 400);
  return p.evaluate(() => (window as unknown as { __cues: string[] }).__cues);
}

/** The run clock as shown, after two frames, beside the seconds since go on this page's clock. */
const clockRead = (p: Page) =>
  p.evaluate(async () => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return { shown: Number(document.querySelector('[data-testid="hud-time"]')!.textContent), since: (performance.now() - window.__aimverRoom!.goLocal) / 1000 };
  });

/** The page's go instant on the wall clock (each page's performance clock has its own origin). */
const goEpoch = (p: Page) => p.evaluate(() => performance.timeOrigin + window.__aimverRoom!.goLocal);

/** How far the page's go instant is from the round's goAt on the same wall clock (the fake's clock is Date.now() + skewMs). */
async function goOff(p: Page, goAt: number): Promise<number> {
  const at = await p.evaluate(() => ({ go: performance.timeOrigin + window.__aimverRoom!.goLocal, skew: window.__aimverFake!.get().skewMs }));
  return Math.abs(at.go - (goAt - at.skew));
}

test('countdown: both tabs show `click to lock in`, then 3, 2, 1, and the run starts at go on both; both runs\' first targets are equal', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', ONE);
  await startRound(a, b);
  for (const p of [a, b]) await expect(p.getByTestId('room-lock')).toHaveText(/click to lock in/);
  for (const p of [a, b]) await recordCue(p);
  // the seconds left to go as each locks in: the cue counts from the second it is in (3 when locked more than 2 s ahead)
  const left: number[] = [];
  for (const p of [a, b]) {
    await lockIn(p);
    left.push(await p.evaluate(() => (window.__aimverRoom!.goLocal - window.__aimverRoom!.openedAt!) / 1000));
  }
  // the two pages' go instants agree, from the server's go time on each page's corrected clock
  const round = await roundOf(a, 'K7QX');
  // each page's go instant is the round's goAt, through its own corrected clock (the fake's reads take a few ms)
  for (const p of [a, b]) expect(await goOff(p, round.goAt)).toBeLessThan(100);
  expect(Math.abs((await goEpoch(a)) - (await goEpoch(b)))).toBeLessThan(100);
  // the go instant is the round's goAt on this page's clock, ROUND_LEAD_MS after the start at most
  expect(await a.evaluate(() => window.__aimverRoom!.goLocal - performance.now())).toBeLessThanOrEqual(ROUND_LEAD_MS);
  for (const [i, p] of [a, b].entries()) {
    // the cue counts from the second the page locked in (all of 3, 2, 1 when more than 2 s were left)
    const from = Math.max(0, Math.min(3, Math.ceil(left[i])));
    const seen = await cuesSeen(p);
    const all = [...['3', '2', '1'].slice(3 - from), 'go'];
    // the first frame after the session opened may already be past a second's turn
    if (left[i] >= 0.5) expect([all, all.slice(1)]).toContainEqual(seen);
    else expect(seen.filter((c) => c !== '1' && c !== 'go')).toEqual([]);
  }
  // the same targets on both: the round's config and seed
  const [ta, tb] = [await a.evaluate(() => window.__aimverRoom!.targets), await b.evaluate(() => window.__aimverRoom!.targets)];
  expect(ta).toBe(tb);
  expect(JSON.parse(ta!).length).toBeGreaterThan(0);
  expect(round.roster.sort()).toEqual([ALICE.id, BOB.id].sort());
  // the run clock runs from go on both: the time shown is the length less the time since go
  for (const p of [a, b]) {
    const read = await clockRead(p);
    expect(Math.abs(15 - read.since - read.shown)).toBeLessThan(0.3);
  }
});

test('lock in after go: the run is already 1 s in, and the clock matches the other tab\'s', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', ONE);
  await startRound(a, b);
  await lockIn(a);
  // bob waits past go + 1 s: still `click to lock in`
  await b.waitForFunction(() => performance.now() > window.__aimverRoom!.goLocal + 1100);
  await expect(b.getByTestId('room-lock')).toBeVisible();
  await expect(b.getByTestId('room-go')).toHaveCount(0);
  // the site footer (its palette button) is not drawn over the arena
  await expect(b.getByTestId('footer')).toBeHidden();
  // the countdown's copy, before the click
  await noSentences(b, 'room-arena', ['K7QX']);
  await lockIn(b);
  for (const p of [a, b]) {
    const read = await clockRead(p);
    expect(read.since).toBeGreaterThan(1);
    expect(read.shown).toBeLessThanOrEqual(14);
    expect(Math.abs(15 - read.since - read.shown)).toBeLessThan(0.3);
  }
  const round = await roundOf(a, 'K7QX');
  for (const p of [a, b]) expect(await goOff(p, round.goAt)).toBeLessThan(100);
});

test('live standings: during a run only the HUD row carries the place and gap, within the solo HUD\'s band; once not playing, the full standings show each final live score, which is the result', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', ONE);
  await holdSubmits(a, true);
  await startRound(a, b);
  const round = await roundOf(a, 'K7QX');
  await lockIn(a);
  await lockIn(b);
  // nothing over the playfield: no standings list, the place in the HUD's row
  await expect(a.getByTestId('live')).toHaveCount(0);
  await expect(a.getByTestId('live-line-num')).toHaveText('1 / 2');
  const sa = await playRound(a, round, 0, 3000);
  expect(sa).toBeGreaterThan(0);
  // the run's clock first reaches 3 s of play
  await expect(a.getByTestId('live-line-num')).toHaveText(`1 / 2 · +${sa}`, { timeout: 15_000 });
  // the line lies inside the HUD row's band: no lower than the solo HUD's numbers, and that band is HUD_BAND_PX at most
  const boxes = await a.evaluate(() => {
    const r = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
    return { line: r('live-line').toJSON(), time: r('hud-time').toJSON(), hud: r('hud').toJSON() };
  });
  expect(boxes.line.bottom).toBeLessThanOrEqual(boxes.time.bottom + 0.5);
  expect(boxes.line.top).toBeGreaterThanOrEqual(boxes.hud.top - 0.5);
  expect(boxes.hud.bottom).toBeLessThanOrEqual(HUD_BAND_PX);
  await noSentences(a, 'hud');
  // alice's run ends at that score; bob, still playing, is behind by it: her last live message
  await endRun(a, round);
  await expect(a.getByTestId('room-watch')).toBeVisible();
  await expect(b.getByTestId('live-line-num')).toHaveText(`2 / 2 · −${sa}`);
  const sb = await playRound(b, round, 3, round.config.durationMs / 2, true);
  // both finished, results held: the full standings on each page, with both final live scores
  for (const p of [a, b]) {
    await expect(p.getByTestId('room-watch')).toBeVisible();
    await expect(liveRow(p, ALICE.handle).getByTestId('live-score')).toHaveText(String(sa));
    await expect(liveRow(p, BOB.handle).getByTestId('live-score')).toHaveText(String(sb));
  }
  const [lead, trail] = sa > sb ? [a, b] : [b, a];
  await expect(trail.locator('[data-testid="live-row"][data-me]').getByTestId('live-gap')).toHaveText(`−${Math.abs(sa - sb)}`);
  await expect(lead.getByTestId('live-gap')).toHaveCount(0);
  await noSentences(a, 'room-watch', ['K7QX']);
  // the last live value each sent is their final score: the round's results read the same
  await release(a, round);
  await expect(row(b, ALICE.handle).getByTestId('result-score')).toHaveText(String(sa));
  await expect(row(a, BOB.handle).getByTestId('result-score')).toHaveText(String(sb));
});

test('results: after release, the round results rank both by the replayed score with the right points; first to 3 shows standings and history; the leader is on top', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', FT3);
  await holdSubmits(a, true);
  await startRound(a, b);
  const round = await roundOf(a, 'K7QX');
  await lockIn(a);
  await lockIn(b);
  const sa = await playRound(a, round, 0);
  const sb = await playRound(b, round, 3, round.config.durationMs / 2, true);
  // both runs over (each page's frame loop took its events) before the clock moves past the deadline
  for (const p of [a, b]) await expect(p.getByTestId('room-watch')).toBeVisible();
  await release(a, round);
  const [win, lose, ws, ls] = sa > sb ? [ALICE, BOB, sa, sb] : [BOB, ALICE, sb, sa];
  await expect(a.getByTestId('room-results')).toBeVisible();
  for (const p of [a, b]) {
    await expect(p.getByTestId('room-results')).toBeVisible();
    // the arena is gone: the footer is back
    await expect(p.getByTestId('footer')).toBeVisible();
    await expect(p.getByTestId('result-row').first()).toContainText(win.handle);
    await expect(row(p, win.handle).getByTestId('result-place')).toHaveText('1');
    await expect(row(p, win.handle).getByTestId('result-score')).toHaveText(String(ws));
    await expect(row(p, win.handle).getByTestId('result-points')).toHaveText('1');
    await expect(row(p, lose.handle).getByTestId('result-place')).toHaveText('2');
    await expect(row(p, lose.handle).getByTestId('result-score')).toHaveText(String(ls));
    await expect(row(p, lose.handle).getByTestId('result-points')).toHaveText('0');
    // standings: the leader on top, with a win and a point
    await expect(p.getByTestId('standing').first()).toContainText(win.handle);
    await expect(p.getByTestId('standing').first().getByTestId('standing-wins')).toHaveText('1');
    await expect(p.getByTestId('history')).toHaveText(`round 1 · ${win.handle}`);
  }
  await expect(row(a, ALICE.handle)).toHaveAttribute('data-me');
  await expect(row(b, BOB.handle)).toHaveAttribute('data-me');
  // the host has `next round` and `end match` (owner: between rounds whoever is present); bob has neither
  await expect(a.getByRole('button', { name: 'next round', exact: true })).toBeVisible();
  await expect(a.getByRole('button', { name: 'end match', exact: true })).toBeVisible();
  await expect(b.getByRole('button', { name: 'next round', exact: true })).toHaveCount(0);
  await expect(b.getByRole('button', { name: 'end match', exact: true })).toHaveCount(0);
  // the results' member list shows no ready / not ready (a lobby state)
  for (const p of [a, b]) {
    await expect(p.getByTestId('room-results').getByTestId('member')).toHaveCount(2);
    await expect(p.getByTestId('room-results').getByTestId('member-state')).toHaveCount(0);
  }
  await expect(a.getByRole('button', { name: /share/ })).toHaveCount(0);
  await noSentences(a, 'room-results', ['K7QX']);
});

test('a forged submission is void', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', ONE);
  await steer(a, { roomSubmitsHeld: true, roomForge: [BOB.id] });
  await startRound(a, b);
  const round = await roundOf(a, 'K7QX');
  await lockIn(a);
  await lockIn(b);
  await playRound(a, round, 0);
  // bob's script scores more, but his summary is raised by 100: the replay does not match
  await playRound(b, round, 3);
  await release(a, round);
  for (const p of [a, b]) {
    await expect(row(p, BOB.handle).getByTestId('result-tag')).toHaveText('void');
    await expect(row(p, BOB.handle).getByTestId('result-points')).toHaveText('0');
    await expect(row(p, ALICE.handle).getByTestId('result-place')).toHaveText('1');
    await expect(row(p, ALICE.handle).getByTestId('result-points')).toHaveText('1');
  }
});

test('a tab closed mid-round is dnf', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', ONE);
  await holdSubmits(a, true);
  await startRound(a, b);
  const round = await roundOf(a, 'K7QX');
  await lockIn(a);
  await lockIn(b);
  await b.close();
  await playRound(a, round, 0);
  await release(a, round);
  // alice's result is in; past the deadline, alice's next read closes the round with bob's dnf
  await advance(a, round.deadline - round.goAt);
  await a.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(a.getByTestId('room-results')).toBeVisible({ timeout: 15_000 });
  await expect(row(a, BOB.handle).getByTestId('result-tag')).toHaveText('dnf');
  await expect(row(a, ALICE.handle).getByTestId('result-place')).toHaveText('1');
});

test('a reload mid-round forfeits at once and watches; the next round puts the player back on the roster', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', FT3);
  await holdSubmits(a, true);
  await startRound(a, b);
  const round = await roundOf(a, 'K7QX');
  await lockIn(a);
  await lockIn(b);
  await holdSubmits(a, false);
  await b.reload();
  await expect(b.getByTestId('room-watch')).toBeVisible();
  await expect(b.getByTestId('watch-tag')).toHaveText('watching');
  await expect(b.getByTestId('room-arena')).toHaveCount(0);
  await expect.poll(async () => (await a.evaluate(() => window.__aimverFake!.get().rooms![0].results.map((r) => `${r.userId}:${r.status}`)))).toContain(`${BOB.id}:dnf`);
  // bob is still a member
  await expect.poll(async () => (await a.evaluate(() => window.__aimverFake!.get().rooms![0].members.filter((m) => m.leftAt === null).length))).toBe(2);
  await holdSubmits(a, true);
  await playRound(a, round, 0);
  await release(a, round);
  for (const p of [a, b]) await expect(row(p, BOB.handle).getByTestId('result-tag')).toHaveText('dnf');
  await nextRound(a);
  await expect(b.getByTestId('room-lock')).toBeVisible();
  expect((await roundOf(a, 'K7QX')).roster).toContain(BOB.id);
});

test('Esc during a run does not end it: the result still comes, and a click re-locks', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', ONE);
  await holdSubmits(a, true);
  await startRound(a, b);
  const round = await roundOf(a, 'K7QX');
  await lockIn(a);
  await lockIn(b);
  await a.waitForFunction(() => performance.now() > window.__aimverRoom!.goLocal + 200);
  // Esc: the browser releases the lock; the page stays, the run goes on
  await a.evaluate(() => window.__aimverInput!.loseLock());
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('room-lock')).toBeVisible();
  await expect(a.getByRole('button', { name: 'forfeit', exact: true })).toBeVisible();
  expect(new URL(a.url()).pathname).toBe('/room/K7QX');
  const t1 = Number(await a.getByTestId('hud-time').textContent());
  await expect.poll(async () => Number(await a.getByTestId('hud-time').textContent())).toBeLessThan(t1);
  // a click on the stage locks again
  const locks = await a.evaluate(() => window.__aimverInput!.locks);
  await a.getByTestId('room-lock').click();
  await expect(a.getByTestId('room-lock')).toHaveCount(0);
  expect(await a.evaluate(() => window.__aimverInput!.locks)).toBe(locks + 1);
  expect(await a.evaluate(() => window.__aimverInput!.locked)).toBe(true);
  const sa = await playRound(a, round, 0);
  await playRound(b, round, 3);
  await release(a, round);
  await expect(row(a, ALICE.handle).getByTestId('result-score')).toHaveText(String(sa));
  await expect(row(a, ALICE.handle).getByTestId('result-tag')).toHaveCount(0);
});

test('forfeit gives dnf at once', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', ONE);
  await startRound(a, b);
  await lockIn(a);
  await lockIn(b);
  await b.evaluate(() => window.__aimverInput!.loseLock());
  await b.getByRole('button', { name: 'forfeit', exact: true }).click();
  await expect(b.getByTestId('watch-tag')).toHaveText('dnf');
  await expect.poll(async () => (await a.evaluate(() => window.__aimverFake!.get().rooms![0].results.map((r) => `${r.userId}:${r.status}`)))).toEqual([`${BOB.id}:dnf`]);
});

test('a late joiner watches the live standings full-width and plays from the next round', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', FT3, 3);
  await holdSubmits(a, true);
  await startRound(a, b);
  const round = await roundOf(a, 'K7QX');
  const c = await playerPage(context, CAROL.id);
  await c.goto(ROOM_E2E('K7QX'));
  await c.getByTestId('room-outside').getByRole('button', { name: 'join', exact: true }).click();
  await expect(c.getByTestId('room-watch')).toBeVisible();
  await expect(c.getByTestId('watch-tag')).toHaveText('watching');
  await expect(c.getByTestId('live-row')).toHaveCount(2);
  await expect(c.getByTestId('room-arena')).toHaveCount(0);
  await lockIn(a);
  await lockIn(b);
  await playRound(a, round, 0);
  await playRound(b, round, 3);
  await release(a, round);
  await expect(c.getByTestId('room-results')).toBeVisible();
  await nextRound(a);
  await expect(c.getByTestId('room-lock')).toBeVisible();
  expect((await roundOf(a, 'K7QX')).roster).toContain(CAROL.id);
});

test('a watcher leaves from the watch view: back to the list, no longer a member', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', FT3, 3);
  await holdSubmits(a, true);
  await startRound(a, b);
  const c = await playerPage(context, CAROL.id);
  await c.goto(ROOM_E2E('K7QX'));
  await c.getByTestId('room-outside').getByRole('button', { name: 'join', exact: true }).click();
  await expect(c.getByTestId('room-watch')).toBeVisible();
  await c.getByTestId('room-watch').getByRole('button', { name: 'leave', exact: true }).click();
  await c.waitForURL(/\/rooms$/);
  const room = await a.evaluate(() => window.__aimverFake!.get().rooms![0]);
  expect(room.members.find((m) => m.userId === CAROL.id)?.leftAt).not.toBeNull();
});

test('the host ends a tied first to 3 between rounds with both present', async ({ context }) => {
  const s = roomsState(2);
  // round 1 to alice, round 2 to bob: 1–1
  s.rooms = [roomWithRounds('K7QX', [ALICE.id, BOB.id], 'ft3', [ALICE.id, BOB.id])];
  const { a, b } = await twoPlayers(context, s);
  await a.goto(ROOM_E2E('K7QX'));
  await b.goto(ROOM_E2E('K7QX'));
  for (const p of [a, b]) await expect(p.getByTestId('room-results')).toBeVisible();
  await expect(a.getByLabel('online', { exact: true })).toHaveCount(2);
  await expect(a.getByRole('button', { name: 'next round', exact: true })).toBeVisible();
  await a.getByRole('button', { name: 'end match', exact: true }).click();
  for (const p of [a, b]) await expect(p.getByTestId('lobby')).toBeVisible();
  const room = await a.evaluate(() => window.__aimverFake!.get().rooms![0]);
  expect(room.match).toBe(2);
});

test('first to 3 runs to `over`; rematch returns both to the lobby with ready cleared', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', FT3);
  await startRound(a, b);
  for (let n = 1; n <= 3; n++) {
    if (n > 1) await nextRound(a);
    await holdSubmits(a, true);
    const round = await roundOf(a, 'K7QX');
    expect(round.round).toBe(n);
    await lockIn(a);
    await lockIn(b);
    // alice wins each: bob forfeits
    await b.evaluate(() => window.__aimverInput!.loseLock());
    await b.getByRole('button', { name: 'forfeit', exact: true }).click();
    await playRound(a, round, n);
    await release(a, round);
    await expect(a.getByTestId('room-results')).toBeVisible();
    await expect(a.getByTestId('standing').first().getByTestId('standing-wins')).toHaveText(String(n));
  }
  await expect(a.getByRole('button', { name: 'rematch', exact: true })).toBeVisible();
  await expect(a.getByRole('button', { name: 'next round', exact: true })).toHaveCount(0);
  await expect(a.getByTestId('history').getByRole('listitem')).toHaveCount(3);
  await a.getByRole('button', { name: 'rematch', exact: true }).click();
  for (const p of [a, b]) {
    await expect(p.getByTestId('lobby')).toBeVisible();
    await expect(p.getByTestId('member-state')).toHaveText(['not ready', 'not ready']);
  }
});

test('1v1 first to 3 whose opponent left: `end match`, no winner, lobby', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', FT3);
  await holdSubmits(a, true);
  await startRound(a, b);
  const round = await roundOf(a, 'K7QX');
  await lockIn(a);
  await lockIn(b);
  await playRound(a, round, 0);
  await playRound(b, round, 3);
  await release(a, round);
  await expect(b.getByTestId('room-results')).toBeVisible();
  await b.getByRole('button', { name: 'leave', exact: true }).click();
  await b.waitForURL(/\/rooms$/);
  await expect(a.getByRole('button', { name: 'end match', exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(a.getByRole('button', { name: 'next round', exact: true })).toHaveCount(0);
  await a.getByRole('button', { name: 'end match', exact: true }).click();
  await expect(a.getByTestId('lobby')).toBeVisible();
  // the match ended with no winner: a new match, no results
  const room = await a.evaluate(() => window.__aimverFake!.get().rooms![0]);
  expect(room.match).toBe(2);
});

test('the fake bus down: `live off`, rounds still start and close by polling', async ({ context }) => {
  const s = roomsState(2);
  const { a, b } = await twoPlayers(context, s);
  const code = await makeRoom(a);
  await a.goto(ROOM_E2E(code));
  await b.goto(ROOM_E2E(code));
  await b.getByTestId('room-outside').getByRole('button', { name: 'join', exact: true }).click();
  for (const p of [a, b]) await expect(p.getByTestId('lobby')).toBeVisible();
  await steer(a, { roomBusDown: true });
  await holdSubmits(a, true);
  await startRound(a, b, 30_000);
  for (const p of [a, b]) await expect(p.getByTestId('room-lock')).toBeVisible({ timeout: 20_000 });
  await expect(a.getByTestId('live-line-tag')).toHaveText('live off', { timeout: 15_000 });
  const round = await roundOf(a, code);
  await lockIn(a);
  await lockIn(b);
  await playRound(a, round, 0);
  await playRound(b, round, 3);
  await release(a, round);
  for (const p of [a, b]) await expect(p.getByTestId('room-results')).toBeVisible({ timeout: 20_000 });
  // a reaction cannot go out with the bus down: the buttons are off
  for (const p of [a, b]) {
    await expect(p.locator('[data-react]')).toHaveCount(4);
    for (const btn of await p.locator('[data-react]').all()) await expect(btn).toBeDisabled();
  }
});

test('the backend failing mid-round: reads fail and the arena stays; the submit fails twice, then goes, and the result is ok', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', ONE);
  await countRoomCalls(a);
  await a.reload();
  await expect(a.getByTestId('lobby')).toBeVisible();
  await holdSubmits(a, true);
  await startRound(a, b);
  const round = await roundOf(a, 'K7QX');
  await lockIn(a);
  await lockIn(b);
  // the backend goes: reads fail mid-round, and the arena stays
  await steer(a, { offline: true });
  await a.waitForTimeout(3000);
  await expect(a.getByTestId('room-arena')).toBeAttached();
  await expect(a.getByTestId('room-lost')).toHaveCount(0);
  await playRound(a, round, 0);
  await playRound(b, round, 3);
  for (const p of [a, b]) await expect(p.getByTestId('room-watch')).toBeVisible();
  // the held submissions go into the outage: alice's is refused twice (at once, then 1 s on) …
  await release(a, round);
  const submits = async () => (await roomCalls(a)).filter((n) => n === 'roomSubmit').length;
  await expect.poll(submits, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  // … and the third, 3 s later, gets through
  await steer(a, { offline: false });
  await expect(a.getByTestId('room-results')).toBeVisible({ timeout: 20_000 });
  expect(await submits()).toBe(3);
  await expect(row(a, ALICE.handle).getByTestId('result-tag')).toHaveCount(0);
});

test('a submit that never gets through is dnf after the deadline', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', ONE);
  await countRoomCalls(a);
  await a.reload();
  await expect(a.getByTestId('lobby')).toBeVisible();
  await holdSubmits(a, true);
  await startRound(a, b);
  const round = await roundOf(a, 'K7QX');
  await lockIn(a);
  await lockIn(b);
  await b.close();
  await playRound(a, round, 0);
  await expect(a.getByTestId('room-watch')).toBeVisible();
  await steer(a, { offline: true });
  await release(a, round);
  // every try is refused: at most 6, then the page gives up
  const submits = async () => (await roomCalls(a)).filter((n) => n === 'roomSubmit').length;
  await expect.poll(submits, { timeout: 30_000 }).toBeGreaterThanOrEqual(4);
  await a.waitForTimeout(6_000);
  const sent = await submits();
  expect(sent).toBeLessThanOrEqual(6);
  // the backend comes back after the deadline: the round closes with alice's dnf
  await steer(a, { offline: false });
  await advance(a, round.deadline - round.goAt);
  await a.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(a.getByTestId('room-results')).toBeVisible({ timeout: 20_000 });
  await expect(row(a, ALICE.handle).getByTestId('result-tag')).toHaveText('dnf');
  expect(await submits()).toBe(sent);
});

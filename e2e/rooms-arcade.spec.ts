import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { BOTTOM_BAND_PX, HUD_BAND_PX } from '../src/app/room/live';
import { STANDING_ALIVE } from '../src/sim/arcade/tuning';
import { withTheme } from './helpers';
import {
  ALICE,
  BOB,
  CAROL,
  ROOM_E2E,
  arcadeScript,
  arcadeSettings,
  attackRows,
  endRun,
  holdSubmits,
  joinRoom,
  lockIn,
  makeRoom,
  memberRow,
  missUntilOut,
  readyPair,
  releaseAtEnd,
  roomsState,
  roundOf,
  runReaches,
  seededRoom,
  startRound,
  stored,
  streak,
  twoPlayers,
} from './rooms';

// Arcade rounds over the fake: alice (host) and bob are two pages of one context. Streaks are
// scripted on a mirror of each player's own run and sent just ahead of the page's run clock, so the
// sends they make go up as attack rows the server's clock accepts; the rows come back to the target
// through room_arcade (on its timer and the bus's attack ping), as in play.

test.describe.configure({ timeout: 120_000 });

const SCORE = arcadeSettings('score', 'precision', 30000);
const row = (p: Page, handle: string) => p.getByTestId('result-row').filter({ has: p.getByText(handle, { exact: true }) });
const spans = (p: Page, id: string) => p.getByTestId(id).locator('span');

/** Both pages locked in, past go on both. */
async function playing(a: Page, b: Page): Promise<void> {
  await lockIn(a);
  await lockIn(b);
  await runReaches(a, 200);
  await runReaches(b, 200);
}

test('score race: A\'s streak sends an attack that shows on B\'s incoming with a countdown, then lands; the judge takes both runs', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', SCORE);
  await holdSubmits(a, true);
  await startRound(a, b);
  const round = await roundOf(a, 'K7QX');
  await playing(a, b);
  // A's own HUD: B is the target, the meter starts empty
  await expect(a.getByTestId('arcade-opponents')).toHaveText(/^▸bob \d+$/);
  await expect(a.getByTestId('arcade-combo')).toHaveText('0');
  await streak(arcadeScript(a, round, ALICE.id), { sends: 1 });
  await expect.poll(() => attackRows(a, 'K7QX'), { timeout: 10_000 }).toHaveLength(1);
  const [sent] = await attackRows(a, 'K7QX');
  expect(sent).toMatchObject({ from: ALICE.id, to: BOB.id, seq: 1 });
  // on B: the sender, its kind and level, and the seconds left, counting down
  const entry = spans(b, 'arcade-incoming');
  await expect(entry).toHaveCount(1, { timeout: 10_000 });
  const shape = new RegExp(`^alice ${sent.kind}·${sent.level} (\\d\\.\\d)$`);
  await expect(entry).toHaveText(shape);
  const left = async () => Number(shape.exec((await entry.textContent()) ?? '')?.[1] ?? NaN);
  const first = await left();
  // 3 s from its send time, which the script put a little ahead of B's clock
  expect(first).toBeGreaterThan(1);
  expect(first).toBeLessThanOrEqual(4);
  await expect.poll(left, { timeout: 3000 }).toBeLessThan(first);
  // it lands: off the queue, and its kind is active on B for its level's time
  await expect(entry).toHaveCount(0, { timeout: 6000 });
  await expect(spans(b, 'arcade-active')).toHaveText([new RegExp(`^${sent.kind} \\d\\.\\d$`)]);
  // both runs end; each recap shows, then the results: neither run is void
  await endRun(a, round);
  await endRun(b, round);
  await expect(a.getByTestId('arcade-recap')).toHaveText(/^best combo \d+ · sent 1 · blocked 0 · took 0 · golds 0$/);
  await expect(b.getByTestId('arcade-recap')).toHaveText('best combo 0 · sent 0 · blocked 0 · took 1 · golds 0');
  for (const p of [a, b]) await expect(p.getByTestId('room-watch')).toBeVisible();
  await releaseAtEnd(a, round);
  for (const p of [a, b]) {
    await expect(p.getByTestId('room-results')).toBeVisible();
    await expect(row(p, ALICE.handle).getByTestId('result-place')).toHaveText('1');
    await expect(row(p, BOB.handle).getByTestId('result-place')).toHaveText('2');
    await expect(p.getByTestId('result-tag')).toHaveCount(0);
  }
});

test('B blocks one: B\'s streak while A\'s attack is incoming empties the queue, nothing lands, and nobody\'s count of sends moves', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', SCORE);
  await holdSubmits(a, true);
  await startRound(a, b);
  const round = await roundOf(a, 'K7QX');
  await playing(a, b);
  // A's attack carries a send time 1 s ahead of the server's clock (within its 3 s window), so B has about 4 s to block it
  await streak(arcadeScript(a, round, ALICE.id), { sends: 1 }, { lead: 1000 });
  await expect.poll(() => attackRows(a, 'K7QX'), { timeout: 10_000 }).toHaveLength(1);
  const [sent] = await attackRows(a, 'K7QX');
  const entry = spans(b, 'arcade-incoming');
  await expect(entry).toHaveCount(1, { timeout: 10_000 });
  // B fills the meter while it waits: the full meter blocks it instead of sending
  const last = await streak(arcadeScript(b, round, BOB.id), { sends: 1 }, { lead: 150, gap: 30 });
  expect(last).toBeLessThan(sent.sentMs + 3000);
  await expect(entry).toHaveCount(0);
  // past the time it would have landed, nothing is active on B
  await runReaches(b, sent.sentMs + 3500);
  await expect(spans(b, 'arcade-active')).toHaveCount(0);
  // A's sends: still the one; B's: none (the block took B's full meter)
  const rows = await attackRows(a, 'K7QX');
  expect(rows.filter((r) => r.from === ALICE.id)).toHaveLength(1);
  expect(rows.filter((r) => r.from === BOB.id)).toHaveLength(0);
  await endRun(a, round);
  await endRun(b, round);
  await expect(a.getByTestId('arcade-recap')).toHaveText(/ · sent 1 · blocked 0 · took 0 · /);
  await expect(b.getByTestId('arcade-recap')).toHaveText(/ · sent 0 · blocked 1 · took 0 · /);
  await releaseAtEnd(a, round);
  for (const p of [a, b]) {
    await expect(p.getByTestId('room-results')).toBeVisible();
    await expect(p.getByTestId('result-tag')).toHaveCount(0);
  }
});

test('knockout: B misses until knocked out; A sees B out, stops on last standing, and places 1st', async ({ context }) => {
  const { a, b } = await readyPair(context, 'K7QX', arcadeSettings('knockout', 'flicks', 90000));
  await startRound(a, b);
  const round = await roundOf(a, 'K7QX');
  await playing(a, b);
  await expect(b.getByTestId('arcade-hp')).toContainText('hp ');
  // B's result is held until B's knockout has been seen: once stored, A stops within a poll and the
  // round closes, often inside one HUD write (LIVE_DOM_MS), so B's knockout would not be drawn at all.
  await holdSubmits(a, true);
  await missUntilOut(b);
  // B: the knockout in the band, the canvas greyed, and the recap
  await expect(b.getByTestId('arcade-ko')).toHaveText('knocked out', { timeout: 20_000 });
  await expect(b.getByTestId('room-arena')).toHaveClass(/\brm-ko\b/);
  await expect(b.getByTestId('arcade-recap')).toHaveText(/^best combo 0 · sent 0 · blocked 0 · took 0 · golds 0$/);
  // A: bob greyed out in the opponents row (on bob's live ko, cosmetic)
  await expect(a.getByTestId('arcade-opponents')).toHaveText(/^▸?bob ko$/, { timeout: 10_000 });
  // B's result goes; A's run ends there (last standing) and, A's result being the round's last, the
  // round closes: the results, long before A's 90 s were up. The feed's "bob is out" comes only from
  // the stored result (the read that lists bob out), and in a 1v1 that same read stops A's run at
  // once, so the results take the screen first.
  await holdSubmits(a, false);
  for (const p of [a, b]) {
    await expect(p.getByTestId('room-results')).toBeVisible({ timeout: 20_000 });
    await expect(row(p, ALICE.handle).getByTestId('result-place')).toHaveText('1');
    await expect(row(p, BOB.handle).getByTestId('result-place')).toHaveText('2');
    await expect(p.getByTestId('result-tag')).toHaveCount(0);
  }
  const since = await a.evaluate((goAt) => Date.now() + window.__aimverFake!.get().skewMs - goAt, round.goAt);
  expect(since).toBeLessThan(round.config.durationMs - 5000);
  // the server's standings: A alive at the stop (the judge took it), B at the time of the knockout
  const results = await a.evaluate(() => window.__aimverFake!.get().rooms![0].results.map((r) => ({ userId: r.userId, status: r.status, standing: r.standing ?? null })));
  const of = (id: string) => results.find((r) => r.userId === id)!;
  expect(of(ALICE.id)).toMatchObject({ status: 'ok' });
  expect(of(ALICE.id).standing).toBeGreaterThan(STANDING_ALIVE);
  expect(of(BOB.id)).toMatchObject({ status: 'ok' });
  expect(of(BOB.id).standing).toBeLessThan(STANDING_ALIVE);
});

type Box = { left: number; top: number; right: number; bottom: number };

/**
 * The box around what an element draws: its own box and every descendant's (text may overflow its
 * box), each cut to the ancestors inside it that clip (an `.ah-list` holds entries that do not fit on
 * a hidden line). Also how many entries of each `.ah-list` in it show whole.
 */
function drawn(p: Page, sel: string): Promise<Box & { whole: number[] }> {
  return p.evaluate((s) => {
    const root = document.querySelector(s)!;
    const cut = (e: Element) => {
      const r = e.getBoundingClientRect();
      let [left, top, right, bottom] = [r.left, r.top, r.right, r.bottom];
      for (let a = e.parentElement; a !== null && root.contains(a); a = a.parentElement) {
        if (getComputedStyle(a).overflow === 'visible') continue;
        const c = a.getBoundingClientRect();
        [left, top, right, bottom] = [Math.max(left, c.left), Math.max(top, c.top), Math.min(right, c.right), Math.min(bottom, c.bottom)];
      }
      return { left, top, right, bottom, own: r };
    };
    const boxes = [root, ...root.querySelectorAll('*')].map(cut).filter((b) => b.right - b.left > 0 && b.bottom - b.top > 0);
    const whole = [...root.querySelectorAll('.ah-list')].map(
      (l) =>
        [...l.children].filter((e) => {
          const b = cut(e);
          return b.left === b.own.left && b.right === b.own.right && b.top === b.own.top && b.bottom === b.own.bottom && b.own.width > 0;
        }).length,
    );
    return {
      left: Math.min(...boxes.map((b) => b.left)),
      top: Math.min(...boxes.map((b) => b.top)),
      right: Math.max(...boxes.map((b) => b.right)),
      bottom: Math.max(...boxes.map((b) => b.bottom)),
      whole,
    };
  }, sel);
}

const overlaps = (x: Box, y: Box) => x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom;

/**
 * The fullest top band the HUD can draw beside the widest HUD row, laid out on copies of both (fixed,
 * the same classes) so the live ones are untouched: two feed lines, six incoming from 16-letter handles
 * and three active; the row with clusters' kills, a 5-figure score and gap, and `live off`. Answers
 * what each draws.
 */
async function worstTop(p: Page): Promise<{ top: Box & { whole: number[] }; hud: Box }> {
  await p.evaluate(() => {
    const handle = 'wwwwwwwwwwwwwwww';
    const copy = (sel: string, mark: string) => {
      const live = document.querySelector(sel)!;
      const c = live.cloneNode(true) as HTMLElement;
      c.removeAttribute('data-testid');
      c.dataset.worst = mark;
      live.parentElement!.appendChild(c);
      return c;
    };
    const fill = (list: Element, texts: string[]) => {
      list.replaceChildren(...texts.map((t) => Object.assign(document.createElement('span'), { textContent: t })));
    };
    const top = copy('[data-testid="arcade-top"]', 'top');
    fill(top.querySelector('[data-testid="arcade-feed"]')!, [`${handle} is out`, `${handle} is out`]);
    fill(top.querySelector('[data-testid="arcade-incoming"]')!, Array.from({ length: 6 }, () => `${handle} blackout·4 2.9`));
    fill(top.querySelector('[data-testid="arcade-active"]')!, ['blackout 4.4', 'shrink 5.9', 'mirror 2.9']);
    const hud = copy('[data-testid="hud"]', 'hud');
    const set = (id: string, t: string) => {
      hud.querySelector(`[data-testid="${id}"]`)!.textContent = t;
    };
    set('hud-primary', '99999');
    set('hud-secondary', '100%');
    set('hud-time', '150 / 150');
    set('live-line-num', '8 / 8 · −99999');
    set('live-line-tag', 'live off');
  });
  const out = { top: await drawn(p, '[data-worst="top"]'), hud: await drawn(p, '[data-worst="hud"]') };
  await p.evaluate(() => document.querySelectorAll('[data-worst]').forEach((e) => e.remove()));
  return out;
}

for (const theme of [{ theme: 'ice', mode: 'dark' }, { theme: 'frost', mode: 'light' }] as const) {
  test.describe(`at 1440 × 900 in ${theme.theme}`, () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the HUD bands keep off the playfield and the top group off the HUD row; no modes in 1v1, and keys 1–4 do nothing', async ({ context }) => {
      const s = roomsState(2);
      s.rooms = [seededRoom('K7QX', [ALICE.id, BOB.id], { settings: stored(arcadeSettings('knockout', 'precision', 60000)) })];
      const { a, b } = await twoPlayers(context, s);
      for (const p of [a, b]) await withTheme(p, theme);
      await a.goto(ROOM_E2E('K7QX'));
      await b.goto(ROOM_E2E('K7QX'));
      await startRound(a, b);
      const round = await roundOf(a, 'K7QX');
      await playing(a, b);
      // two attacks on B, 2 s apart: one lands while the other is still incoming
      const sa = arcadeScript(a, round, ALICE.id);
      const first = await streak(sa, { sends: 1 });
      await expect(spans(b, 'arcade-incoming')).toHaveCount(1, { timeout: 10_000 });
      await runReaches(a, first + 2000 - 300);
      await streak(sa, { sends: 1 });
      const both = async () => (await spans(b, 'arcade-incoming').count()) > 0 && (await spans(b, 'arcade-active').count()) > 0;
      await expect.poll(both, { timeout: 10_000, intervals: [50] }).toBe(true);
      await b.bringToFront();
      const canvas = (await b.locator('[data-testid="room-arena"] canvas').first().boundingBox())!;
      const [top, bottom, hud] = [await drawn(b, '[data-testid="arcade-top"]'), await drawn(b, '[data-testid="arcade-bottom"]'), await drawn(b, '[data-testid="hud"]')];
      // the canvas fills the view; its playfield, where hudBand.test.ts and bottomBand.test.ts keep every target, lies between the bands
      expect(canvas.y).toBeLessThanOrEqual(0);
      expect(canvas.y + canvas.height).toBeGreaterThanOrEqual(900);
      const field = { left: canvas.x, right: canvas.x + canvas.width, top: HUD_BAND_PX, bottom: 900 - BOTTOM_BAND_PX };
      expect(overlaps(top, field), JSON.stringify({ top, field })).toBe(false);
      expect(overlaps(bottom, field), JSON.stringify({ bottom, field })).toBe(false);
      // the incoming and active group sits beside the HUD row (time, score, place), not over it, and shows every entry whole
      expect(overlaps(top, hud), JSON.stringify({ top, hud })).toBe(false);
      expect(top.whole).toEqual([await spans(b, 'arcade-incoming').count(), await spans(b, 'arcade-active').count()]);
      // so does the fullest top band beside the widest row, in its band: the oldest incoming (the first to land) and every active one whole
      const worst = await worstTop(b);
      expect(overlaps(worst.top, worst.hud), JSON.stringify(worst)).toBe(false);
      expect(worst.top.bottom, JSON.stringify(worst)).toBeLessThanOrEqual(HUD_BAND_PX);
      expect(worst.top.whole[0], JSON.stringify(worst)).toBeGreaterThanOrEqual(2);
      expect(worst.top.whole[1], JSON.stringify(worst)).toBe(3);
      // 1v1: no modes, and keys 1–4 change nothing (B's target stays alice)
      await expect(b.getByTestId('arcade-modes')).toHaveCount(0);
      await expect(b.getByTestId('arcade-opponents')).toHaveText(/^▸alice /);
      for (const k of ['1', '2', '3', '4']) await b.keyboard.press(k);
      await b.waitForTimeout(500);
      await expect(b.getByTestId('arcade-modes')).toHaveCount(0);
      await expect(b.getByTestId('arcade-opponents')).toHaveText(/^▸alice /);
    });
  });
}

/** Alice and bob's lobby with carol rostered too: her page never opens (seen and ready, so she is on the round's roster). */
async function threePlayers(context: BrowserContext, settings = SCORE): Promise<{ a: Page; b: Page }> {
  const s = roomsState(3);
  const room = seededRoom('K7QX', [ALICE.id, BOB.id, CAROL.id], { settings: stored(settings) });
  room.members[2].readyAt = Date.now();
  s.rooms = [room];
  const { a, b } = await twoPlayers(context, s);
  await a.goto(ROOM_E2E('K7QX'));
  await b.goto(ROOM_E2E('K7QX'));
  for (const p of [a, b]) await expect(p.getByTestId('lobby')).toBeVisible();
  return { a, b };
}

test('keys 1–4 send reactions in the lobby and pick modes during a 3-player arcade run', async ({ context }) => {
  const { a, b } = await threePlayers(context);
  await expect(memberRow(a, BOB.handle).getByLabel('online', { exact: true })).toBeVisible();
  // the lobby: a reaction
  await a.keyboard.press('1');
  await expect(memberRow(b, ALICE.handle).getByTestId('react')).toHaveText('glhf');
  await startRound(a, b);
  const round = await roundOf(a, 'K7QX');
  expect(round.roster).toEqual([ALICE.id, BOB.id, CAROL.id]);
  await playing(a, b);
  // bob scores (no send): he leads, carol (no live score) is last
  await streak(arcadeScript(b, round, BOB.id), { hits: 4 });
  await expect(a.getByTestId('arcade-opponents').locator('span')).toHaveText([/^▸?bob [1-9]\d*$/, /^▸?carol 0$/]);
  const modes = a.getByTestId('arcade-modes');
  // the four key labels: the current mode is marked aria-current, none is a button
  const pressed = modes.locator('[aria-current="true"]');
  await expect(pressed).toHaveText('1 rnd');
  await a.keyboard.press('2');
  await expect(pressed).toHaveText('2 lead');
  await expect(a.getByTestId('arcade-opponents').locator('span').first()).toHaveText(/^▸bob /);
  await a.keyboard.press('4');
  await expect(pressed).toHaveText('4 weak');
  await expect(a.getByTestId('arcade-opponents').locator('span').nth(1)).toHaveText(/^▸carol /);
  await a.keyboard.press('3');
  await expect(pressed).toHaveText('3 atk');
  await a.keyboard.press('1');
  await expect(pressed).toHaveText('1 rnd');
  await expect(modes.locator('span')).toHaveCount(4);
  await expect(modes.locator('[aria-current]')).toHaveCount(1);
  await expect(modes.getByRole('button')).toHaveCount(0);
});

test('the host switches classic → arcade → knockout → classic: the room takes each, and the rules card shows only for arcade', async ({ context }) => {
  const { a, b } = await twoPlayers(context);
  const code = await makeRoom(a);
  await joinRoom(b, code);
  const mode = a.getByRole('group', { name: 'mode' });
  const settingsOf = () => a.evaluate((c) => window.__aimverFake!.get().rooms!.find((r) => r.code === c)!.settings, code);
  await expect(mode.getByRole('button', { name: 'classic', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await mode.getByRole('button', { name: 'arcade', exact: true }).click();
  for (const p of [a, b]) {
    await expect(p.getByTestId('room-settings')).toHaveText('arcade · score race · gridshot · 30 s · one round');
    await expect(p.getByTestId('arcade-rules')).toContainText('arcade · score race');
  }
  await expect(a.getByRole('group', { name: 'twist' })).toHaveCount(0);
  expect((await settingsOf()).arcade).toEqual({ win: 'score' });
  await a.getByRole('group', { name: 'win by' }).getByRole('button', { name: 'knockout', exact: true }).click();
  for (const p of [a, b]) {
    await expect(p.getByTestId('room-settings')).toHaveText('arcade · knockout · gridshot · 90 s · one round');
    await expect(p.getByTestId('arcade-rules')).toContainText('arcade · knockout');
  }
  // back to classic: the input carries `arcade: null`, which the room takes
  await mode.getByRole('button', { name: 'classic', exact: true }).click();
  for (const p of [a, b]) {
    await expect(p.getByTestId('room-settings')).toHaveText('gridshot · 30 s · one round');
    await expect(p.getByTestId('arcade-rules')).toHaveCount(0);
  }
  await expect(mode.getByRole('button', { name: 'classic', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(a.getByRole('group', { name: 'twist' })).toBeVisible();
  const back = await settingsOf();
  expect(back.arcade).toBeUndefined();
  expect(back.config.arcade).toBeUndefined();
  await expect(a.getByTestId('settings-picker').getByRole('status')).toHaveCount(0);
});

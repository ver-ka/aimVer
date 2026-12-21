import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { badgeDef, shownBadge, type BadgeId } from '../src/account/badges';
import { BOARDS, BOARD_LENGTHS, boardSegments, topLabel, type Board } from '../src/account/boards';
import { liveIds } from '../src/account/fake/badges';
import { FIXTURE_NOW, fixtureState } from '../src/account/fake/fixtures';
import { counted, ranked, seasonStandings, type FakeRun, type FakeState } from '../src/account/fake/state';
import { periodStart, type Period } from '../src/account/periods';
import { easternDay } from '../src/time/eastern';
import { boardText } from '../src/app/play/result/stats';
import { CLUSTERS_CAP_MS, DRILL_IDS } from '../src/sim';
import { SETTINGS_KEY } from '../src/store/settings';
import type { RunSummary } from '../src/store';
import { SEASONS_NOW, asPlayer, everyonePicks, fakeState, useFake, withJanuaryRuns, withLoggedRun, withPicks, withSupporter } from './account';
import { seedHistory, summary } from './history-seed';
import { THEMES, contrast, expectPng, noSentences, paletteColour, withTheme } from './helpers';

// The leaderboards at /leaderboards, against the in-page fake and its seeded fixture. The page's
// clock (and so the fake's) is pinned to the fixture's Friday: on a Monday this week would be today.

const boards = (page: Page) => page.getByTestId('boards');
const rows = (page: Page) => page.getByTestId('lb-row');
const grid30: Board = { drill: 'gridshot', durationMs: 30000 };
const NOW = new Date(FIXTURE_NOW);

/** Opens `url` with the page's clock pinned to the fixture's; the test has stored the fake's state. */
async function open(page: Page, url: string): Promise<void> {
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.goto(url);
}

/** A board's players as the fake ranks them, at the pinned clock. */
function standings(state: FakeState, board: Board, period: Period = 'all') {
  return ranked(counted(state), board, periodStart(period, NOW));
}

function handleOf(state: FakeState, userId: string): string {
  return state.profiles.find((p) => p.id === userId)!.handle;
}

/**
 * Opens gridshot 30 s with this device's run stored, as the board page finds it; the test has stored
 * the fake's state with `reads` set, so the fake counts its board reads.
 */
async function boardWithLocalRun(page: Page, run: RunSummary): Promise<{ reads: () => Promise<number> }> {
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.goto('/leaderboards/gridshot/30');
  await seedHistory(page, { runs: [run] });
  await page.reload();
  await expect(rows(page)).toHaveCount(100);
  // Counted from the reload's read, which is the one shown: `reads` starts at 1.
  await page.evaluate(() => window.__aimverFake!.set({ reads: { board: 1 } }));
  return { reads: async () => (await fakeState(page)).reads?.board ?? 0 };
}

/** The sync engine's word that a run was checked and counted (`onAnyRunStatus`). */
async function sayVerified(page: Page, runId: string): Promise<void> {
  await page.evaluate((id) => window.__aimverFake!.runStatus(id, { state: 'verified', rank: 1, total: 200, newBest: true }), runId);
}

/** The account's verified row of this run. */
function serverRun(userId: string, s: RunSummary): FakeRun {
  return { userId, summary: s, verified: true, held: false, hidden: false, logPath: null, updatedAt: s.at };
}

test.describe('boards', () => {
  test('the bare path is gridshot at the stored length; a deep link selects its drill, length and period', async ({ page }) => {
    await page.addInitScript(([key]) => localStorage.setItem(key, JSON.stringify({ durationMs: 60000 })), [SETTINGS_KEY] as const);
    await useFake(page, fixtureState(FIXTURE_NOW));
    await open(page, '/leaderboards');
    const current = (id: string) => page.getByTestId(id).locator('[aria-current="page"]');
    await expect(current('lb-drills')).toHaveText('gridshot');
    await expect(current('lb-lengths')).toHaveText('60 s');
    await expect(current('lb-periods')).toHaveText('all time');
    await expect(rows(page).first()).toBeVisible();
    await expect(page).toHaveTitle('leaderboard · aimVer');
    // The switches are groups; the pager is the page's one navigation landmark.
    for (const name of ['drill', 'length', 'period']) await expect(boards(page).getByRole('group', { name, exact: true })).toBeVisible();
    await expect(boards(page).getByRole('navigation')).toHaveCount(1);
    await expect(boards(page).getByRole('navigation')).toHaveAttribute('data-testid', 'lb-pager');

    await page.goto('/leaderboards/flicks/60?period=week');
    await expect(current('lb-drills')).toHaveText('flicks');
    await expect(current('lb-lengths')).toHaveText('60 s');
    await expect(current('lb-periods')).toHaveText('this week');
    await expect(rows(page).first()).toBeVisible();
  });

  test('boards page lists both new drills at 15/30/60', async ({ page }) => {
    await useFake(page, fixtureState(FIXTURE_NOW));
    for (const [drill, name] of [['switchtrack', 'switch tracking'], ['switchflick', 'switch flicking']] as const) {
      await open(page, `/leaderboards/${drill}/30`);
      await expect(page.getByTestId('lb-drills').getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(page.getByTestId('lb-lengths').getByRole('link')).toHaveText(['15 s', '30 s', '60 s']);
      await expect(rows(page).first()).toBeVisible();
    }
    expect(BOARDS.filter((b) => b.drill === 'switchtrack' || b.drill === 'switchflick').map((b) => `${b.drill}${b.durationMs / 1000}`)).toEqual(['switchtrack15', 'switchtrack30', 'switchtrack60', 'switchflick15', 'switchflick30', 'switchflick60']);
  });

  test('pages of 100 ranked rows; prev and next; the periods hold different players', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const all = standings(state, grid30);
    expect(all.length).toBeGreaterThan(100);
    await useFake(page, state);
    await open(page, '/leaderboards/gridshot/30');

    await expect(rows(page)).toHaveCount(100);
    const ranks = await rows(page).getByTestId('lb-rank').allInnerTexts();
    expect(ranks).toEqual(Array.from({ length: 100 }, (_, i) => String(i + 1)));
    const scores = (await rows(page).getByTestId('lb-score').allInnerTexts()).map(Number);
    for (let i = 1; i < scores.length; i++) expect(scores[i]).toBeLessThanOrEqual(scores[i - 1]);
    expect(scores).toEqual(all.slice(0, 100).map((r) => r.score));
    await expect(page.getByTestId('lb-page')).toHaveText('1 / 2');
    await expect(page.getByRole('status')).toHaveText(`${all.length} players`);
    // No way back from page 1: nothing there at all.
    await expect(page.getByTestId('lb-pager')).toHaveText('1 / 2');

    await page.getByTestId('lb-pager').getByRole('link', { name: 'next page', exact: true }).click();
    await expect(page).toHaveURL(/\/leaderboards\/gridshot\/30\?page=2$/);
    await expect(rows(page)).toHaveCount(all.length - 100);
    await expect(rows(page).first().getByTestId('lb-rank')).toHaveText('101');
    await expect(page.getByTestId('lb-page')).toHaveText('2 / 2');
    await expect(page.getByTestId('lb-pager')).toHaveText('2 / 2');
    await page.getByTestId('lb-pager').getByRole('link', { name: 'previous page', exact: true }).click();
    await expect(page).toHaveURL(/\/leaderboards\/gridshot\/30$/);
    await expect(rows(page)).toHaveCount(100);

    // The period links, from the keyboard: each period's players, all different counts.
    const week = standings(state, grid30, 'week').length;
    const today = standings(state, grid30, 'today').length;
    expect(new Set([100, week, today]).size).toBe(3);
    expect(today).toBeGreaterThan(0);
    await page.getByTestId('lb-periods').getByRole('link', { name: 'this week', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\?period=week$/);
    await expect(rows(page)).toHaveCount(week);
    await expect(page.getByTestId('lb-page')).toHaveText('1 / 1');
    await page.getByTestId('lb-periods').getByRole('link', { name: 'today', exact: true }).click();
    await expect(page).toHaveURL(/\?period=today$/);
    await expect(rows(page)).toHaveCount(today);
    await page.getByTestId('lb-periods').getByRole('link', { name: 'all time', exact: true }).click();
    await expect(page).toHaveURL(/\/leaderboards\/gridshot\/30$/);
    await expect(rows(page)).toHaveCount(100);
  });

  test('podium colours, profile links, and a score links its run only with a log', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const all = standings(state, grid30).slice(0, 100);
    expect(all.some((r) => r.hasLog)).toBe(true);
    expect(all.some((r) => !r.hasLog)).toBe(true);
    await useFake(page, state);
    await open(page, '/leaderboards/gridshot/30');
    await expect(rows(page)).toHaveCount(100);

    for (const [i, cls] of ['lb-r1', 'lb-r2', 'lb-r3'].entries()) await expect(rows(page).nth(i)).toHaveClass(new RegExp(`\\b${cls}\\b`));
    await expect(rows(page).nth(3)).not.toHaveClass(/\blb-r\d\b/);

    const first = rows(page).first();
    const handle = handleOf(state, all[0].userId);
    await expect(first.getByRole('link', { name: handle })).toHaveAttribute('href', `/u/${handle}`);

    const hrefs = await rows(page)
      .getByTestId('lb-score')
      .evaluateAll((els) => els.map((e) => e.querySelector('a')?.getAttribute('href') ?? null));
    expect(hrefs).toEqual(all.map((r) => (r.hasLog ? `/run/${r.userId}/${r.runId}` : null)));
    // A score link is named by its score and player.
    const logged = all.find((r) => r.hasLog)!;
    await expect(boards(page).getByRole('link', { name: `${logged.score} ${handleOf(state, logged.userId)}`, exact: true })).toHaveAttribute('href', `/run/${logged.userId}/${logged.runId}`);
  });

  test('while another board loads, nothing shows in the wrong format, and stale rows are dimmed and inert', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const top = standings(state, grid30)[0];
    const flicksTop = standings(state, { drill: 'flicks', durationMs: 30000 })[0];
    await useFake(page, state);
    await open(page, '/leaderboards/gridshot/30');
    await expect(rows(page)).toHaveCount(100);
    await page.evaluate(() => window.__aimverFake!.set({ delayMs: 3000 }));
    const board = page.locator('section.lb-board');
    const thead = page.getByTestId('lb-table').locator('thead');

    // Another drill: no gridshot score is ever drawn as flicks.
    await page.getByTestId('lb-drills').getByRole('link', { name: 'flicks', exact: true }).click();
    await expect(boards(page).getByRole('heading', { level: 1 })).toHaveText('flicks 30 s');
    const scores = await rows(page).getByTestId('lb-score').allInnerTexts();
    // Either nothing yet, or gridshot's last page as gridshot's (whole points, no flicks unit), dimmed.
    if (scores.length > 0) {
      expect(scores[0]).toBe(String(top.score));
      await expect(board).toHaveClass(/\blb-stale\b/);
      await expect(thead).not.toContainText('bits/s');
    }
    await expect(board).not.toHaveClass(/\blb-stale\b/, { timeout: 8000 });
    await expect(thead).toContainText('bits/s', { timeout: 8000 });
    await expect(rows(page).first().getByTestId('lb-score')).toHaveText(flicksTop.score.toFixed(2));

    // Another period of the same board: the last rows stay, dimmed, inert and in their own format.
    await page.getByTestId('lb-periods').getByRole('link', { name: 'this week', exact: true }).click();
    await expect(page).toHaveURL(/\?period=week$/);
    await expect(board).toHaveClass(/\blb-stale\b/);
    await expect(board).toHaveAttribute('inert', '');
    await expect(rows(page).first().getByTestId('lb-score')).toHaveText(flicksTop.score.toFixed(2));
    await expect(thead).toContainText('bits/s');
    await expect(board).not.toHaveClass(/\blb-stale\b/, { timeout: 8000 });
    await expect(board).not.toHaveAttribute('inert');
  });

  test('this month: its tab, its URL and its players', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const month = standings(state, grid30, 'month');
    // Not vacuous: the month holds players, and not those of all time or of the week.
    expect(month.length).toBeGreaterThan(3);
    expect(month.length).toBeLessThan(standings(state, grid30, 'week').length);
    await useFake(page, state);
    await open(page, '/leaderboards/gridshot/30');
    const periods = boards(page).getByRole('group', { name: 'period', exact: true });
    await expect(periods.getByRole('link')).toHaveText(['all time', 'this month', 'this week', 'today']);

    await periods.getByRole('link', { name: 'this month', exact: true }).click();
    await expect(page).toHaveURL(/\/leaderboards\/gridshot\/30\?period=month$/);
    await expect(periods.getByRole('link', { name: 'this month', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(rows(page)).toHaveCount(Math.min(month.length, 100));
    const first = month.slice(0, 5).map((r) => handleOf(state, r.userId));
    expect((await rows(page).locator('.lb-handle').allInnerTexts()).slice(0, first.length)).toEqual(first);
  });

  // The controls row at both widths: no option wraps (at 390 the drills group alone may take a second line), none is clipped or hidden, no two groups overlap.
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    for (const url of ['/leaderboards/gridshot/30', '/leaderboards/clusters/150?period=today', '/leaderboards/tracking/15?period=week']) {
      test(`controls row at ${width}: every option on one line (the drills group may wrap at 390), whole and visible, the groups apart (${url})`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await useFake(page, fixtureState(FIXTURE_NOW));
        await open(page, url);
        await expect(page.getByTestId('lb-seasons')).toBeVisible();
        const read = await page.evaluate(() => {
          const rect = (e: Element) => {
            const r = e.getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
          };
          const groups = ['lb-periods', 'lb-drills', 'lb-lengths'].map((id) => {
            const g = document.querySelector(`[data-testid="${id}"]`)!;
            return { id, box: rect(g), clipped: g.scrollWidth > g.clientWidth + 1, options: [...g.querySelectorAll('a')].map((a) => ({ text: a.textContent, ...rect(a) })) };
          });
          const link = document.querySelector('[data-testid="lb-seasons"]')!;
          const title = document.querySelector('.lb-title')!;
          return { groups, link: { id: 'lb-seasons', text: link.textContent, box: rect(link) }, title: { id: 'lb-title', box: rect(title) }, width: document.documentElement.clientWidth };
        });
        // Not vacuous: all four periods, every drill, and the board's lengths are there to be checked.
        expect(read.groups.map((g) => [g.id, g.options.length])).toEqual([
          ['lb-periods', 4],
          ['lb-drills', new Set(BOARDS.map((b) => b.drill)).size],
          ['lb-lengths', url.includes('clusters') ? 1 : BOARD_LENGTHS.length],
        ]);
        expect(read.groups[0].options.map((o) => o.text)).toEqual(['all time', 'this month', 'this week', 'today']);
        const inside = (o: { left: number; right: number }, b: { left: number; right: number }) => o.left >= b.left - 0.5 && o.right <= b.right + 0.5;
        for (const g of read.groups) {
          // One line: every option shares the first's top and bottom.
          for (const o of g.options) {
            // at 390 seven drills are wider than the screen: that group alone may take a second line, an option never breaks
            if (!(width === 390 && g.id === 'lb-drills')) expect(Math.abs(o.top - g.options[0].top), `${g.id} ${o.text} wraps`).toBeLessThanOrEqual(1);
            expect(inside(o, g.box), `${g.id} ${o.text} is clipped by its group`).toBe(true);
            expect(o.left >= 0 && o.right <= read.width, `${g.id} ${o.text} is off screen`).toBe(true);
          }
          expect(g.clipped, `${g.id} scrolls inside itself`).toBe(false);
        }
        expect(read.link.box.left >= 0 && read.link.box.right <= read.width, 'past seasons is off screen').toBe(true);
        // No two of the groups, the link and the title overlap.
        const boxes = [...read.groups.map((g) => ({ id: g.id, ...g.box })), { id: read.link.id, ...read.link.box }, { id: read.title.id, ...read.title.box }];
        for (const [i, a] of boxes.entries())
          for (const b of boxes.slice(i + 1)) {
            const apart = a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5;
            expect(apart, `${a.id} overlaps ${b.id}`).toBe(true);
          }
      });
    }
  }

  test('an unknown period is all time', async ({ page }) => {
    await useFake(page, fixtureState(FIXTURE_NOW));
    await open(page, '/leaderboards/gridshot/30?period=bogus');
    await expect(page.getByTestId('lb-periods').locator('[aria-current="page"]')).toHaveText('all time');
    await expect(rows(page)).toHaveCount(100);
    await expect(page.getByTestId('lb-page')).toHaveText('1 / 2');
  });

  test('the own row: pinned under the table off its page, with its rank and top n%', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const all = standings(state, grid30);
    const own = all[104];
    expect(own.rank).toBe(105);
    await useFake(page, asPlayer(state, handleOf(state, own.userId)));
    await open(page, '/leaderboards/gridshot/30');

    const pin = page.getByTestId('lb-pinned');
    await expect(pin).toBeVisible();
    await expect(pin.getByTestId('lb-rank')).toHaveText('#105');
    // Past the top half, as on the profile: no `top n%`.
    expect(topLabel(105, all.length)).toBeNull();
    await expect(pin.locator('.lb-top')).toHaveCount(0); // its badge's tip may say `top 10`
    await expect(pin.getByRole('link', { name: handleOf(state, own.userId), exact: true })).toBeVisible();
    // It sticks to the screen's foot over the rows, so its cells are opaque: the rows never show through.
    const fills = await pin.locator('td').evaluateAll((tds) => tds.map((td) => getComputedStyle(td).backgroundColor));
    // no alpha: neither `rgba(...)` nor `color(srgb ... / a)`
    for (const fill of fills) expect(fill).not.toMatch(/rgba|\/|transparent/);
    const pinFill = fills[0];

    await page.getByTestId('lb-pager').getByRole('link', { name: 'next page', exact: true }).click();
    await expect(rows(page).first().getByTestId('lb-rank')).toHaveText('101');
    await expect(pin).toHaveCount(0);
    // On its page the own row is marked in place, in the pinned row's tint.
    await expect(page.locator('[data-testid="lb-row"].lb-me')).toHaveCount(1);
    await expect(page.locator('[data-testid="lb-row"].lb-me').getByTestId('lb-rank')).toHaveText('105');
    expect(await page.locator('[data-testid="lb-row"].lb-me td').first().evaluate((td) => getComputedStyle(td).backgroundColor)).toBe(pinFill);
  });

  for (const t of THEMES) {
    test(`the own row's text reads at 4.5:1 or more on its tint (the theme's accent) on every drill's board, in every theme (${t.theme})`, async ({ page }) => {
      // demo plays every board: in place on gridshot's first page (on the podium), pinned or in place on the others.
      await useFake(page, asPlayer(fixtureState(FIXTURE_NOW), 'demo'));
      await withTheme(page, t);
      const low: string[] = [];
      for (const drill of DRILL_IDS) {
        const board = BOARDS.find((b) => b.drill === drill && (drill === 'clusters' || b.durationMs === 30000))!;
        await open(page, `/leaderboards/${boardSegments(board).join('/')}`);
        const own = page.locator('tr.lb-me').first();
        await expect(own).toBeVisible();
        await expect(boards(page).locator('.lb-board')).not.toHaveClass(/\blb-stale\b/);
        // Every text in the row against its cell's fill, both read back as pixels (the fill is a
        // color-mix); the avatar's initial sits on its own disc.
        const pairs = await own.evaluate((tr) => {
          const px = (c: string) => {
            const cv = document.createElement('canvas');
            cv.width = cv.height = 1;
            const g = cv.getContext('2d')!;
            g.fillStyle = c;
            g.fillRect(0, 0, 1, 1);
            const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
            return `rgb(${r}, ${gr}, ${b})`;
          };
          const out: { text: string; ink: string; fill: string }[] = [];
          for (const td of tr.querySelectorAll('td')) {
            const fill = px(getComputedStyle(td).backgroundColor);
            const walk = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
            for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) {
              const el = n.parentElement!;
              if (n.textContent!.trim() === '' || el.closest('.av') !== null) continue;
              out.push({ text: n.textContent!.trim(), ink: px(getComputedStyle(el).color), fill });
            }
          }
          return out;
        });
        expect(pairs.length).toBeGreaterThanOrEqual(5);
        for (const p of pairs) if (contrast(p.ink, p.fill) < 4.5) low.push(`${t.theme} ${drill} ${p.text}: ${contrast(p.ink, p.fill).toFixed(2)}`);
      }
      expect(low).toEqual([]);
    });
  }

  test('a top-10 player: in place on page 1, pinned with top n% on page 2 and past the last page', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const all = standings(state, grid30);
    const demo = state.profiles.find((p) => p.handle === 'demo')!;
    const mine = all.find((r) => r.userId === demo.id)!;
    expect(mine.rank).toBeLessThanOrEqual(10);
    await useFake(page, asPlayer(state, 'demo'));
    await open(page, '/leaderboards/gridshot/30');
    await expect(page.locator('[data-testid="lb-row"].lb-me')).toHaveCount(1);
    await expect(page.getByTestId('lb-pinned')).toHaveCount(0);

    const pin = page.getByTestId('lb-pinned');
    await page.goto('/leaderboards/gridshot/30?page=2');
    await expect(rows(page).first().getByTestId('lb-rank')).toHaveText('101');
    await expect(pin.getByTestId('lb-rank')).toHaveText(`#${mine.rank}`);
    await expect(pin).toContainText(topLabel(mine.rank, all.length)!);

    // A page past the end: empty, and the own row still pinned.
    await page.goto('/leaderboards/gridshot/30?page=3');
    await expect(page.getByTestId('lb-empty')).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    await expect(pin.getByTestId('lb-rank')).toHaveText(`#${mine.rank}`);
    await expect(pin).toContainText(topLabel(mine.rank, all.length)!);
    await expect(page.getByTestId('lb-pager')).toHaveText('3 / 2');
    await expect(page.getByTestId('lb-pager').getByRole('link', { name: 'previous page', exact: true })).toHaveAttribute('href', '/leaderboards/gridshot/30?page=2');
  });

  // demo's logged run is second on gridshot 30 among `n` players, one verified run each.
  const withPlayers = (n: number) => {
    const base = fixtureState(FIXTURE_NOW);
    const demo = base.profiles.find((p) => p.handle === 'demo')!;
    const { state, run } = withLoggedRun(base, demo.id, new Date(FIXTURE_NOW - 3_600_000).toISOString());
    const others = state.profiles.filter((p) => p.id !== demo.id && !p.banned).slice(0, n - 1);
    expect(others).toHaveLength(n - 1);
    const theirs = others.map((p, i) => ({ ...run, userId: p.id, logPath: null, summary: { ...run.summary, id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, score: run.summary.score + (i === 0 ? 100 : -(i + 1)) } }));
    return { state: asPlayer({ ...state, runs: [run, ...theirs] }, 'demo'), demo, run };
  };
  for (const [n, label] of [
    [20, 'top 10%'],
    [19, null],
  ] as const) {
    test(`a board of ${n} players ${label === null ? 'gives no top n%' : 'gives top n%'}`, async ({ page }) => {
      const { state, demo, run } = withPlayers(n);
      const all = standings(state, grid30);
      expect(all).toHaveLength(n);
      expect(all.find((r) => r.userId === demo.id)!.rank).toBe(2);
      await useFake(page, state);
      await open(page, '/leaderboards/gridshot/30');
      const mine = page.locator('[data-testid="lb-row"].lb-me');
      await expect(mine).toHaveCount(1);
      if (label === null) await expect(mine.locator('.lb-top')).toHaveCount(0);
      else await expect(mine.locator('.lb-top')).toHaveText(label);
      // Other players' rows carry none.
      await expect(page.locator('.lb-top')).toHaveCount(label === null ? 0 : 1);
      await page.goto(`/run/${demo.id}/${run.summary.id}`);
      await expect(page.getByTestId('result-board')).toHaveText(label === null ? '#2' : `#2 · ${label}`);
    });
  }

  test('this week\'s pinned row has no top n%', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const demo = state.profiles.find((p) => p.handle === 'demo')!;
    const mine = standings(state, grid30, 'week').find((r) => r.userId === demo.id)!;
    expect(mine).toBeDefined();
    await useFake(page, asPlayer(state, 'demo'));
    // Past the last page the own row is pinned, as on the all-time board, where it carries top n%.
    await open(page, '/leaderboards/gridshot/30?period=week&page=2');
    const pin = page.getByTestId('lb-pinned');
    await expect(pin.getByTestId('lb-rank')).toHaveText(`#${mine.rank}`);
    await expect(pin.locator('.lb-top')).toHaveCount(0);
  });

  test('an empty board, a bad path, and clusters', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const clusters: Board = { drill: 'clusters', durationMs: CLUSTERS_CAP_MS };
    expect(standings(state, clusters, 'today')).toHaveLength(0);
    await useFake(page, state);
    await open(page, '/leaderboards/clusters/150?period=today');
    await expect(page.getByTestId('lb-empty')).toHaveText('no scores');
    await expect(page.getByTestId('lb-empty').locator('.state-empty')).toHaveCount(1);
    // the board's whole answer: in ink, at the section labels' size (a list's empty row stays quiet)
    const label = page.getByTestId('lb-empty').locator('.state-empty');
    await expect(label).toHaveCSS('color', await paletteColour(page, '--fg'));
    await expect(label).toHaveCSS('font-size', '16px');
    // on a screen taller than the page, the board's rows stack from the top: the panel follows the drills
    // switch, not pushed down by the main growing to the viewport
    await page.setViewportSize({ width: 1440, height: 900 });
    const drills = (await page.getByTestId('lb-drills').boundingBox())!;
    const lengths = (await page.getByTestId('lb-lengths').boundingBox())!;
    const panel = (await page.getByTestId('lb-empty').boundingBox())!;
    // at 1440 the drills take a line and the lengths the line below: the panel follows the lower of the two
    expect(lengths.y).toBeGreaterThanOrEqual(drills.y + drills.height);
    expect(panel.y - (lengths.y + lengths.height)).toBeLessThanOrEqual(40);
    expect(panel.y + panel.height).toBeLessThan(600);
    await expect(rows(page)).toHaveCount(0);
    await expect(page.getByTestId('lb-lengths')).toHaveText('150 kills');
    await expect(page.getByTestId('lb-page')).toHaveCount(0);

    await page.goto('/leaderboards/clusters/150');
    await expect(rows(page).first()).toBeVisible();
    await expect(page.getByTestId('lb-lengths')).toHaveText('150 kills');
    // From clusters, a timed drill opens at the stored length.
    await expect(page.getByTestId('lb-drills').getByRole('link', { name: 'gridshot', exact: true })).toHaveAttribute('href', '/leaderboards/gridshot/30');

    for (const bad of ['/leaderboards/gridshot/45', '/leaderboards/aim/30', '/leaderboards/clusters/120', '/leaderboards/gridshot/30/x']) {
      // Outside the prerendered boards the path is Next's 404, not the in-page not-found.
      expect((await page.goto(bad))?.status(), bad).toBe(404);
      await expect(boards(page)).toHaveCount(0);
    }
    // The profile's not-found links here, and it resolves.
    await page.goto('/u/nobody');
    await page.getByTestId('profile').getByRole('link', { name: 'leaderboard', exact: true }).click();
    await expect(page).toHaveURL(/\/leaderboards$/);
    await expect(rows(page).first()).toBeVisible();
  });

  test('offline shows its label and retry; a failed read fails in its own place', async ({ page }) => {
    await useFake(page, { ...fixtureState(FIXTURE_NOW), offline: true });
    await open(page, '/leaderboards/gridshot/30');
    const failed = page.getByTestId('lb-failed');
    await expect(failed).toHaveText('offlineretry');
    // The switches stay: only the table's place fails.
    await expect(page.getByTestId('lb-drills')).toBeVisible();
    await page.evaluate(() => window.__aimverFake!.set({ offline: false }));
    await failed.getByRole('button', { name: 'retry', exact: true }).click();
    await expect(rows(page)).toHaveCount(100);
    await expect(failed).toHaveCount(0);

    await page.evaluate(() => window.__aimverFake!.set({ failing: ['board'] }));
    await page.getByTestId('lb-periods').getByRole('link', { name: 'this week', exact: true }).click();
    await expect(failed).toHaveText('failedretry');
    await page.evaluate(() => window.__aimverFake!.set({ failing: [] }));
    await failed.getByRole('button', { name: 'retry', exact: true }).click();
    await expect(rows(page).first()).toBeVisible();
  });

  test('a failed first read retries on its own, without the button', async ({ page }) => {
    await useFake(page, { ...fixtureState(FIXTURE_NOW), offline: true });
    await open(page, '/leaderboards/gridshot/30');
    await expect(page.getByTestId('lb-failed')).toHaveText('offlineretry');
    await page.evaluate(() => window.__aimverFake!.set({ offline: false }));
    await expect(rows(page)).toHaveCount(100, { timeout: 10_000 });
  });

  test('an open board re-reads in place: every minute while visible, on return when stale, never while hidden', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const top = standings(state, grid30)[0];
    await useFake(page, state);
    await page.clock.install({ time: FIXTURE_NOW });
    await page.goto('/leaderboards/gridshot/30');
    await expect(rows(page)).toHaveCount(100);
    const first = rows(page).first();
    await expect(first).toContainText(handleOf(state, top.userId));
    // The top player's handle changes on the server.
    const rename = (to: string, id: string) =>
      page.evaluate(
        ([to, id]) => {
          const f = window.__aimverFake!;
          f.set({ profiles: f.get().profiles.map((p) => (p.id === id ? { ...p, handle: to } : p)) });
        },
        [to, id] as const,
      );
    const setVisible = (v: 'visible' | 'hidden') =>
      page.evaluate((v) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
        document.dispatchEvent(new Event('visibilitychange'));
      }, v);

    await rename('renamed1', top.userId);
    await page.clock.runFor(30_000);
    await expect(first).not.toContainText('renamed1');
    await page.clock.runFor(31_000);
    await expect(first).toContainText('renamed1');
    await expect(rows(page)).toHaveCount(100);

    // Hidden: the timer reads nothing.
    await setVisible('hidden');
    await rename('renamed2', top.userId);
    await page.clock.runFor(130_000);
    await expect(first).toContainText('renamed1');
    // Back, and older than 15 s: read at once.
    await setVisible('visible');
    await expect(first).toContainText('renamed2');
  });

  test('a verified run of the board shown re-reads it once, and its new row appears without a reload', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const all = standings(state, grid30);
    const climber = all[all.length - 1];
    const run = summary({ id: randomUUID(), at: NOW.toISOString(), drill: 'gridshot', durationMs: 30000, score: all[0].score + 1000 });
    await useFake(page, { ...state, reads: {} });
    const { reads } = await boardWithLocalRun(page, run);
    await expect(rows(page).first()).not.toContainText(handleOf(state, climber.userId));
    // Checked on the server: the run is on the board, and this page is told it is verified.
    await page.evaluate((r) => {
      const f = window.__aimverFake!;
      f.set({ runs: [...f.get().runs, r] });
    }, serverRun(climber.userId, run));
    await sayVerified(page, run.id);
    await expect(rows(page).first()).toContainText(handleOf(state, climber.userId));
    await expect(rows(page).first().getByTestId('lb-score')).toHaveText(String(run.score));
    await expect(rows(page)).toHaveCount(100);
    await expect.poll(() => reads()).toBe(2);
    await page.waitForTimeout(500);
    expect(await reads()).toBe(2);
  });

  test('a hidden board does not read on a verified run; it reads once when the player returns', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const all = standings(state, grid30);
    const climber = all[all.length - 1];
    const run = summary({ id: randomUUID(), at: NOW.toISOString(), drill: 'gridshot', durationMs: 30000, score: all[0].score + 1000 });
    await useFake(page, { ...state, reads: {} });
    const { reads } = await boardWithLocalRun(page, run);
    const setVisible = (v: 'visible' | 'hidden') =>
      page.evaluate((v) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
        document.dispatchEvent(new Event('visibilitychange'));
      }, v);
    // The player plays in another tab: this one is hidden when the run is verified.
    await setVisible('hidden');
    await page.evaluate((r) => {
      const f = window.__aimverFake!;
      f.set({ runs: [...f.get().runs, r] });
    }, serverRun(climber.userId, run));
    await sayVerified(page, run.id);
    await page.waitForTimeout(1000);
    expect(await reads()).toBe(1);
    await expect(rows(page).first()).not.toContainText(handleOf(state, climber.userId));
    // Back on the tab: read at once, though the last read is under 15 s old by the page's clock.
    await setVisible('visible');
    await expect(rows(page).first()).toContainText(handleOf(state, climber.userId));
    await expect.poll(() => reads()).toBe(2);
    await page.waitForTimeout(500);
    expect(await reads()).toBe(2);
  });

  test('a verified run of another board does not re-read the one shown', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const run = summary({ id: randomUUID(), at: NOW.toISOString(), drill: 'flicks', durationMs: 60000, score: 99_999 });
    await useFake(page, { ...state, reads: {} });
    const { reads } = await boardWithLocalRun(page, run);
    await sayVerified(page, run.id);
    // A status of a run this device does not hold is no run of this board either.
    await sayVerified(page, randomUUID());
    await page.waitForTimeout(1000);
    expect(await reads()).toBe(1);
  });

  test('verified runs during a re-read make one more read, after it', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const run = summary({ id: randomUUID(), at: NOW.toISOString(), drill: 'gridshot', durationMs: 30000 });
    await useFake(page, { ...state, reads: {} });
    const { reads } = await boardWithLocalRun(page, run);
    await page.evaluate(() => window.__aimverFake!.set({ stalled: ['board'] }));
    await sayVerified(page, run.id);
    // The re-read is out, held by the fake; three more statuses come meanwhile.
    await page.waitForTimeout(300);
    for (let i = 0; i < 3; i++) await sayVerified(page, run.id);
    await page.waitForTimeout(300);
    expect(await reads()).toBe(1);
    await page.evaluate(() => window.__aimverFake!.set({ stalled: [] }));
    await expect.poll(() => reads()).toBe(3);
    await page.waitForTimeout(1000);
    expect(await reads()).toBe(3);
    await expect(rows(page)).toHaveCount(100);
  });

  test('a failed re-read keeps the rows shown', async ({ page }) => {
    await useFake(page, fixtureState(FIXTURE_NOW));
    await page.clock.install({ time: FIXTURE_NOW });
    await page.goto('/leaderboards/gridshot/30');
    await expect(rows(page)).toHaveCount(100);
    await page.evaluate(() => window.__aimverFake!.set({ failing: ['board'] }));
    await page.clock.runFor(61_000);
    await page.clock.runFor(25_000);
    await expect(rows(page)).toHaveCount(100);
    await expect(page.getByTestId('lb-failed')).toHaveCount(0);
  });

  test('the own row read fails alone', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const own = standings(state, grid30)[104];
    await useFake(page, { ...asPlayer(state, handleOf(state, own.userId)), failing: ['boardRank'] });
    await open(page, '/leaderboards/gridshot/30');
    await expect(rows(page)).toHaveCount(100);
    const failed = page.getByTestId('lb-own-failed');
    await expect(failed).toHaveText('failedretry');
    await page.evaluate(() => window.__aimverFake!.set({ failing: [] }));
    await failed.getByRole('button', { name: 'retry', exact: true }).click();
    await expect(page.getByTestId('lb-pinned').getByTestId('lb-rank')).toHaveText('#105');
  });

  test('rows show one badge beside the handle: the pick, and none without one', async ({ page }) => {
    const state = withSupporter(fixtureState(FIXTURE_NOW), 'demo');
    const demo = state.profiles.find((p) => p.handle === 'demo')!;
    expect(liveIds(state, demo.id)).toContain('beta');
    const all = standings(state, grid30);
    // a badge is opt-in: some players pick one, the rest show none
    withPicks(state, all.map((r) => r.userId));
    demo.badgeChoice = 'beta';
    const own = all[104];
    // the pinned own row picks one too
    state.profiles.find((p) => p.id === own.userId)!.badgeChoice = 'beta';
    // every fixture player holds one (beta tester): #20 is stripped of theirs, for a row without
    state.badges = state.badges!.filter((b) => b.userId !== all[19].userId);
    await useFake(page, asPlayer(state, handleOf(state, own.userId)));
    await open(page, '/leaderboards/gridshot/30');
    await expect(rows(page)).toHaveCount(100);

    const want = (userId: string): BadgeId | null => {
      const p = state.profiles.find((x) => x.id === userId)!;
      return shownBadge(p.badgeChoice ?? null, liveIds(state, userId));
    };
    const expected = all.slice(0, 100).map((r) => want(r.userId));
    // the page has rows with a badge and rows without, and more than one kind of badge
    expect(expected.some((b) => b === null)).toBe(true);
    expect(new Set(expected.filter((b) => b !== null)).size).toBeGreaterThan(1);
    const shown = await rows(page).evaluateAll((trs) =>
      trs.map((tr) => {
        const bs = [...tr.querySelectorAll('[data-testid=lb-badge]')];
        return { n: bs.length, id: bs[0]?.getAttribute('data-badge') ?? null, afterHandle: bs[0] === undefined || bs[0].previousElementSibling?.classList.contains('lb-handle') === true };
      }),
    );
    expect(shown.map((x) => x.id)).toEqual(expected);
    for (const x of shown) {
      expect(x.n).toBeLessThanOrEqual(1);
      expect(x.afterHandle).toBe(true);
    }
    // demo's row shows the pick
    const demoRow = rows(page).filter({ has: page.getByRole('link', { name: 'demo', exact: true }) });
    await expect(demoRow.getByTestId('lb-badge')).toHaveAttribute('data-badge', 'beta');
    // the pinned own row shows its badge too
    const ownBadge = want(own.userId);
    expect(ownBadge).not.toBeNull();
    await expect(page.getByTestId('lb-pinned').getByTestId('lb-badge')).toHaveAttribute('data-badge', ownBadge!);
    await expect(page.getByTestId('lb-pinned').getByTestId('lb-badge')).toHaveCount(1);
  });

  test("a badge is named as a badge; its tip gives its name and what it is for, on hover and focus", async ({ page }) => {
    const state = everyonePicks(fixtureState(FIXTURE_NOW));
    const top = standings(state, grid30)[0];
    const id = shownBadge(state.profiles.find((p) => p.id === top.userId)!.badgeChoice ?? null, liveIds(state, top.userId))!;
    const def = badgeDef(id);
    await useFake(page, state);
    await open(page, '/leaderboards/gridshot/30');
    const badge = rows(page).first().getByTestId('lb-badge');
    await expect(badge).toHaveAttribute('data-badge', id);
    await expect(rows(page).first().getByRole('img', { name: `${def.name} badge`, exact: true })).toBeVisible();
    // the glyph and the drawn tip are decorative: the holder alone is named
    await expect(badge.locator('.bdg')).toHaveAttribute('aria-hidden', 'true');
    const tip = badge.locator('.lb-tip');
    await expect(tip).toHaveAttribute('aria-hidden', 'true');
    await expect(tip).toBeHidden();
    await badge.hover();
    await expect(tip).toBeVisible();
    await expect(tip.locator('.lb-tip-name')).toHaveText(def.name);
    await expect(tip.locator('.lb-tip-about')).toHaveText(def.about);
    // above its badge, its caret on it
    const [t, g] = [(await tip.boundingBox())!, (await badge.boundingBox())!];
    expect(t.y + t.height).toBeLessThanOrEqual(g.y);
    expect(t.x).toBeLessThanOrEqual(g.x + g.width / 2);
    expect(t.x + t.width).toBeGreaterThanOrEqual(g.x + g.width / 2);
    // one at a time: another badge hovered shows only its own
    await rows(page).nth(1).getByTestId('lb-badge').hover();
    await expect(rows(page).nth(1).locator('.lb-tip')).toBeVisible();
    await expect(tip).toBeHidden();
    // a click focuses it and keeps its tip up once the pointer leaves
    await badge.click();
    await expect(badge).toBeFocused();
    await page.mouse.move(0, 0);
    await expect(tip).toBeVisible();
    // a click elsewhere lets go of it
    await page.getByTestId('lb-pager').locator('.lb-page').click();
    await expect(badge).not.toBeFocused();
    await expect(tip).toBeHidden();
    await noSentences(page, 'boards');
  });

  test('row badges are not tab stops: Tab from the period switch reaches the first row link, then the next link', async ({ page }) => {
    await useFake(page, everyonePicks(fixtureState(FIXTURE_NOW)));
    await open(page, '/leaderboards/gridshot/30');
    const first = rows(page).first();
    await expect(first.getByTestId('lb-badge')).toBeVisible();
    await expect(first.getByTestId('lb-badge')).toHaveAttribute('tabindex', '-1');
    await boards(page).getByRole('group', { name: 'period', exact: true }).getByRole('link', { name: 'today', exact: true }).focus();
    const inTable = () => page.evaluate(() => document.activeElement?.closest('[data-testid=lb-table]') !== null);
    for (let i = 0; i < 40 && !(await inTable()); i++) await page.keyboard.press('Tab');
    await expect(first.locator('.lb-handle')).toBeFocused();
    // the next stop is a link (its score's run, or the next row's player), never the badge
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => [document.activeElement?.tagName, document.activeElement?.closest('[data-testid=lb-badge]') === null])).toEqual(['A', true]);
    // still named for screen readers (browse mode reads it in the row)
    await expect(first.getByRole('img', { name: /badge$/ })).toHaveCount(1);
  });

  test('on a touch screen a tap shows a badge\'s tip, a tap on another moves it, a tap elsewhere hides it', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark' });
    const page = await ctx.newPage();
    await useFake(page, everyonePicks(fixtureState(FIXTURE_NOW)));
    await open(page, '/leaderboards/gridshot/30');
    expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(false);
    const [one, two] = [rows(page).nth(3).getByTestId('lb-badge'), rows(page).nth(4).getByTestId('lb-badge')];
    await expect(one.locator('.lb-tip')).toBeHidden();
    await one.tap();
    await expect(one.locator('.lb-tip')).toBeVisible();
    // whole on the screen, inside the gutter
    const t = (await one.locator('.lb-tip').boundingBox())!;
    expect(t.x).toBeGreaterThanOrEqual(15);
    expect(t.x + t.width).toBeLessThanOrEqual(390 - 15);
    await two.tap();
    await expect(two.locator('.lb-tip')).toBeVisible();
    await expect(one.locator('.lb-tip')).toBeHidden();
    // a tap on another row's cell hides it
    await rows(page).nth(8).getByTestId('lb-rank').tap();
    await expect(two.locator('.lb-tip')).toBeHidden();
    await expect(two).not.toBeFocused();
    // the site's [data-tip] tooltips are not left up by a tap either (a touch screen keeps the tapped
    // control "hovered"): one dropped into the page, under the page's styles
    await page.evaluate(() => {
      const b = document.createElement('button');
      b.setAttribute('data-tip', 'probe');
      b.setAttribute('data-testid', 'tip-probe');
      b.textContent = 'probe';
      document.querySelector('[data-testid=boards]')!.prepend(b);
    });
    await page.getByTestId('tip-probe').tap();
    expect(await page.getByTestId('tip-probe').evaluate((e) => e.matches(':hover'))).toBe(true);
    expect(await page.getByTestId('tip-probe').evaluate((e) => getComputedStyle(e, '::after').visibility)).toBe('hidden');
    await ctx.close();
  });

  test('no extra board reads: the badge comes with the rows (guard)', async ({ page }) => {
    const state = everyonePicks(fixtureState(FIXTURE_NOW));
    const own = standings(state, grid30)[104];
    await useFake(page, { ...asPlayer(state, handleOf(state, own.userId)), reads: {} });
    await open(page, '/leaderboards/gridshot/30');
    await expect(rows(page)).toHaveCount(100);
    await expect(page.getByTestId('lb-pinned').getByTestId('lb-badge')).toHaveCount(1);
    // Counted from a view opened in the page (a first load's effects run twice in development).
    await page.evaluate(() => window.__aimverFake!.set({ reads: {} }));
    const periods = boards(page).getByRole('group', { name: 'period', exact: true });
    await periods.getByRole('link', { name: 'this week', exact: true }).click();
    await expect(page).toHaveURL(/period=week$/);
    await expect(rows(page).first().getByTestId('lb-badge')).toBeVisible();
    // one read of the page and one of the own row, as before
    await expect.poll(async () => (await fakeState(page)).reads).toEqual({ board: 1, boardRank: 1 });
    await page.waitForTimeout(500);
    expect((await fakeState(page)).reads).toEqual({ board: 1, boardRank: 1 });
  });

  test('390 px with a 16-character handle: no sideways scroll, the badge is whole inside the cell', async ({ page }) => {
    const state = everyonePicks(fixtureState(FIXTURE_NOW));
    const all = standings(state, grid30);
    const top = state.profiles.find((p) => p.id === all[0].userId)!;
    top.handle = 'longest_handle16';
    expect(top.handle).toHaveLength(16);
    const ownP = state.profiles.find((p) => p.id === all[104].userId)!;
    ownP.handle = 'pinned_handle_16';
    for (const p of [top, ownP]) expect(shownBadge(p.badgeChoice ?? null, liveIds(state, p.id))).not.toBeNull();
    await page.setViewportSize({ width: 390, height: 844 });
    await useFake(page, asPlayer(state, ownP.handle));
    await open(page, '/leaderboards/gridshot/30');
    await expect(rows(page)).toHaveCount(100);
    for (const tr of [rows(page).first(), page.getByTestId('lb-pinned')]) {
      const box = await tr.evaluate((row) => {
        const r = (e: Element) => e.getBoundingClientRect();
        const cell = r(row.querySelector('td.lb-player')!);
        const badge = r(row.querySelector('[data-testid=lb-badge]')!);
        const glyph = r(row.querySelector('[data-testid=lb-badge] svg')!);
        const handle = r(row.querySelector('.lb-handle')!);
        return { cell: { l: cell.left, r: cell.right, t: cell.top, b: cell.bottom }, badge: { l: badge.left, r: badge.right, t: badge.top, b: badge.bottom }, glyph: { w: glyph.width, h: glyph.height }, mid: { badge: (badge.top + badge.bottom) / 2, handle: (handle.top + handle.bottom) / 2 } };
      });
      expect(box.glyph).toEqual({ w: 16, h: 16 });
      expect(box.badge.l).toBeGreaterThanOrEqual(box.cell.l);
      expect(box.badge.r).toBeLessThanOrEqual(box.cell.r);
      expect(box.badge.t).toBeGreaterThanOrEqual(box.cell.t);
      expect(box.badge.b).toBeLessThanOrEqual(box.cell.b);
      // on the handle's line, centred on it
      expect(Math.abs(box.mid.badge - box.mid.handle)).toBeLessThanOrEqual(1.5);
    }
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(await sideways()).toBe(0);
    // its tip open still widens nothing, and sits inside the screen
    await rows(page).first().getByTestId('lb-badge').hover();
    const tip = rows(page).first().locator('.lb-tip');
    await expect(tip).toBeVisible();
    const t = (await tip.boundingBox())!;
    expect(t.x).toBeGreaterThanOrEqual(15);
    expect(t.x + t.width).toBeLessThanOrEqual(390 - 15);
    expect(await sideways()).toBe(0);
  });

  test('390 px: a short handle stays whole beside its badge and its top n%', async ({ page }) => {
    const state = everyonePicks(fixtureState(FIXTURE_NOW));
    await page.setViewportSize({ width: 390, height: 844 });
    await useFake(page, asPlayer(state, 'demo'));
    await open(page, '/leaderboards/gridshot/30');
    const me = page.locator('[data-testid="lb-row"].lb-me');
    await expect(me.getByTestId('lb-badge')).toBeVisible();
    await expect(me.locator('.lb-top')).toBeVisible();
    // not cut to `d…`
    expect(await me.locator('.lb-handle').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  });

  test('labels only, and no sideways scroll on a phone', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const own = standings(state, grid30)[104];
    await useFake(page, asPlayer(state, handleOf(state, own.userId)));
    await open(page, '/leaderboards/gridshot/30');
    await expect(page.getByTestId('lb-pinned')).toBeVisible();
    // handles are the players' own text: exempt from the case rule
    await expect(rows(page).first().locator('.lb-handle')).toHaveAttribute('data-player', '');
    await expect(page.getByTestId('lb-pinned').locator('.lb-handle')).toHaveAttribute('data-player', '');
    await expect(boards(page).getByRole('columnheader')).toHaveText(['#', 'player', /^score/, 'acc', 'cm/360', 'date']);
    await noSentences(page, 'boards');
    // One dash glyph on the page: `-`.
    expect(await boards(page).innerText()).not.toMatch(/[–—]/);
    await page.goto('/leaderboards/flicks/60?period=today');
    await expect(page.getByTestId('lb-table')).toBeVisible();
    await noSentences(page, 'boards');
    // a failed read keeps to the rule too
    await page.evaluate(() => window.__aimverFake!.set({ failing: ['boardRank'] }));
    await page.goto('/leaderboards/gridshot/30');
    await expect(page.getByTestId('lb-own-failed')).toBeVisible();
    await noSentences(page, 'boards');
    await page.evaluate(() => window.__aimverFake!.set({ failing: [] }));
    await page.setViewportSize({ width: 390, height: 844 });
    for (const url of ['/leaderboards/gridshot/30', '/leaderboards/tracking/15?period=week', '/leaderboards/clusters/150?period=today']) {
      await page.goto(url);
      await expect(page.getByTestId('lb-drills')).toBeVisible();
      await expect(page.locator('[data-testid="lb-row"], [data-testid="lb-empty"]').first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    }
  });
});

test.describe('past seasons', () => {
  test('a link beside the periods; none yet at the fixture\'s now', async ({ page }) => {
    await useFake(page, fixtureState(FIXTURE_NOW));
    await open(page, '/leaderboards/gridshot/30');
    const link = page.getByTestId('lb-seasons');
    await expect(link).toHaveText('past seasons');
    await link.click();
    await expect(page).toHaveURL(/\/leaderboards\/seasons$/);
    // The seasons page, not the board page's in-page not found.
    await expect(page.getByTestId('seasons')).toBeVisible();
    await expect(page).toHaveTitle('past seasons · aimVer');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('past seasons');
    await expect(page.locator('.state-empty')).toHaveText('no seasons');
    await expect(page.getByTestId('season')).toHaveCount(0);
    await noSentences(page, 'seasons');
    await page.getByTestId('seasons').getByRole('link', { name: 'leaderboard', exact: true }).click();
    await expect(page.getByTestId('boards')).toBeVisible();
  });

  test('each finished month newest first with every board\'s top 3', async ({ page }) => {
    const state = withJanuaryRuns(fixtureState(FIXTURE_NOW));
    const now = Date.parse(SEASONS_NOW);
    const standing = seasonStandings(state, now);
    const dec30 = standing.filter((r) => r.month === '2026-12' && r.board.drill === 'gridshot' && r.board.durationMs === 30000);
    // Not vacuous: December has a full podium, and January's board is the added runs'.
    expect(dec30.map((r) => r.rank)).toEqual([1, 2, 3]);
    const banned = state.profiles.find((p) => p.banned)!;
    await useFake(page, state);
    await page.clock.setFixedTime(SEASONS_NOW);
    await page.goto('/leaderboards/seasons');
    const months = page.getByTestId('season');
    await expect(months).toHaveCount(2);
    expect(await months.evaluateAll((els) => els.map((e) => e.getAttribute('data-month')))).toEqual(['2027-01', '2026-12']);
    await expect(months.locator('h2')).toHaveText(['jan 2027', 'dec 2026']);

    const december = months.nth(1);
    const board = december.getByTestId('season-board').filter({ hasText: 'gridshot 30 s' });
    const places = board.locator('.ss-place');
    await expect(places).toHaveText(dec30.map((r) => handleOf(state, r.userId)));
    await expect(places.first()).toHaveClass(/\brk-1\b/);
    await expect(places.nth(1)).toHaveClass(/\brk-2\b/);
    await expect(places.nth(2)).toHaveClass(/\brk-3\b/);
    await expect(places.first()).toHaveAttribute('href', `/u/${handleOf(state, dec30[0].userId)}`);
    // The banned player is on no podium, whatever they scored.
    await expect(page.getByTestId('seasons')).not.toContainText(banned.handle);
    // A board with no place in a month is left out of it.
    const janBoards = await months.first().getByTestId('season-board').locator('.ss-label').allInnerTexts();
    expect(janBoards).toEqual(['gridshot 30 s', 'flicks 15 s']);
    // handles are the players' own text
    await expect(places.first()).toHaveAttribute('data-player', '');
    await noSentences(page, 'seasons');
  });

  // Each board's label keeps to its own column: whole, on one line, clear of the places beside it.
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    test(`at ${width} every board label keeps to its column, clear of its places`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useFake(page, withJanuaryRuns(fixtureState(FIXTURE_NOW)));
      await page.clock.setFixedTime(SEASONS_NOW);
      await page.goto('/leaderboards/seasons');
      await expect(page.getByTestId('season')).toHaveCount(2);
      const months = await page.getByTestId('season').evaluateAll((els) =>
        els.map((month) =>
          [...month.querySelectorAll('[data-testid="season-board"]')].map((board) => {
            const box = (r: DOMRect) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
            const label = board.querySelector('.ss-label')!;
            // The text's own extent, not its cell's.
            const range = document.createRange();
            range.selectNodeContents(label);
            return {
              label: label.textContent ?? '',
              text: box(range.getBoundingClientRect()),
              lines: range.getClientRects().length,
              clipped: label.scrollWidth > label.clientWidth,
              cell: box(label.getBoundingClientRect()),
              places: box(board.querySelector('.ss-places')!.getBoundingClientRect()),
              board: box(board.getBoundingClientRect()),
              width: document.documentElement.clientWidth,
            };
          }),
        ),
      );
      const all = months.flat();
      // Not vacuous: December's boards, clusters' label the longest of them.
      expect(months[1].length).toBe(BOARDS.length);
      expect(all.map((b) => b.label)).toContain('clusters 150 kills');
      for (const b of all) {
        expect(b.lines, `${b.label} wraps`).toBe(1);
        expect(b.clipped, `${b.label} overflows its column`).toBe(false);
        expect(b.text.right <= b.cell.right + 0.5, `${b.label} runs past its column`).toBe(true);
        expect(b.text.right <= b.places.left + 0.5, `${b.label} runs into its places`).toBe(true);
        expect(b.text.left >= b.board.left - 0.5 && b.board.right <= b.width, `${b.label} is off its board or the screen`).toBe(true);
      }
      // In a month every board's places start at one edge per column: its labels' column fits the longest.
      for (const boards of months) {
        const columns = width === 1440 ? Math.min(2, boards.length) : 1;
        expect(new Set(boards.map((b) => Math.round(b.places.left))).size).toBe(columns);
      }
    });
  }

  test('a read that fails says so in place, and retries', async ({ page }) => {
    await useFake(page, { ...fixtureState(FIXTURE_NOW), failing: ['seasons'] });
    await open(page, '/leaderboards/seasons');
    const failed = page.getByTestId('seasons-failed');
    await expect(failed).toHaveText('failedretry');
    await page.evaluate(() => window.__aimverFake!.set({ failing: [] }));
    await failed.getByRole('button', { name: 'retry', exact: true }).click();
    await expect(page.locator('.state-empty')).toHaveText('no seasons');
    await expect(failed).toHaveCount(0);
  });
});

/** The local `aimver` database's run count; 0 when the database or its store was never made. */
async function localRunCount(page: Page): Promise<number> {
  return page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((d) => d.name === 'aimver')) return 0;
    return new Promise<number>((resolve, reject) => {
      const req = indexedDB.open('aimver');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('runs')) {
          db.close();
          resolve(0);
          return;
        }
        const count = db.transaction('runs').objectStore('runs').count();
        count.onsuccess = () => {
          db.close();
          resolve(count.result);
        };
        count.onerror = () => reject(count.error);
      };
    });
  });
}

/** The fixture with a real logged run of demo's on gridshot 30 s, an hour before the fixture's now. */
function demoRun(log: 'real' | 'none' | 'corrupt' = 'real') {
  const base = fixtureState(FIXTURE_NOW);
  const demo = base.profiles.find((p) => p.handle === 'demo')!;
  return { demo, ...withLoggedRun(base, demo.id, new Date(FIXTURE_NOW - 3_600_000).toISOString(), log) };
}

test.describe('board runs', () => {
  test('a board score opens its run', async ({ page }) => {
    const { state, run, demo } = demoRun();
    const all = standings(state, grid30);
    const standing = all.find((r) => r.runId === run.summary.id)!;
    expect(standing.hasLog).toBe(true);
    expect(standing.rank).toBeLessThanOrEqual(100);
    await useFake(page, state);
    await open(page, '/leaderboards/gridshot/30');
    const link = boards(page).locator(`a[href="/run/${demo.id}/${run.summary.id}"]`);
    const cell = await link.innerText();
    const workers: string[] = [];
    page.on('worker', (w) => workers.push(w.url()));
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/run/${demo.id}/${run.summary.id}$`));

    const view = page.getByTestId('result');
    await expect(view.getByTestId('result-score')).toHaveText(cell);
    await expect(view.getByTestId('result-graph')).toBeVisible();
    await expect(view.getByTestId('result-hitmap')).toBeVisible();
    await expect(view.getByTestId('result-stat-kps')).toBeVisible();
    // The log was replayed off the main thread (development mounts the view twice: one worker each).
    expect(workers.length).toBeGreaterThan(0);
    for (const url of workers) expect(decodeURIComponent(decodeURIComponent(url))).toContain('replay_worker');
    // Read-only: no restart (the share control is the one button), no best of the viewer's own.
    await expect(view.locator('button:not([data-testid="result-share"])')).toHaveCount(0);
    await expect(view.getByTestId('result-best')).toHaveCount(0);
    // Whose run, which board, when, its rank and sensitivity.
    await expect(view.getByRole('heading', { level: 1 })).toHaveText('gridshot');
    await expect(view.locator('.rv-len')).toHaveText('30 s');
    await expect(view.getByRole('link', { name: 'demo', exact: true })).toHaveAttribute('href', '/u/demo');
    await expect(view.getByRole('img', { name: 'United States' })).toHaveAttribute('src', '/flags/us.svg');
    await expect(view.getByTestId('run-day')).toHaveText(easternDay(run.summary.at));
    await expect(view.getByTestId('run-cm360')).toHaveText('31.5 cm/360');
    await expect(view.getByTestId('result-board')).toHaveText(boardText({ state: 'verified', rank: standing.rank, total: all.length }));
    await noSentences(page, 'run');
    await expect(view.getByTestId('graph-legend').locator('li')).toHaveText(['average', 'every second', 'miss']);
    // Nothing of another player's run lands in this browser's history.
    expect(await localRunCount(page)).toBe(0);

    await view.getByRole('link', { name: 'board gridshot 30 s', exact: true }).click();
    await expect(page).toHaveURL(/\/leaderboards\/gridshot\/30$/);
    await expect(rows(page).first()).toBeVisible();
  });

  test("a counted run's page has share", async ({ page }) => {
    const { state, run, demo } = demoRun();
    await useFake(page, state);
    await open(page, `/run/${demo.id}/${run.summary.id}`);
    const view = page.getByTestId('result');
    await expect(view.getByTestId('result-share')).toHaveCount(1);
    // Signed out: the message names the player.
    await view.getByTestId('result-share').click();
    const x = new URL((await page.getByTestId('share-x').getAttribute('href'))!);
    expect(x.searchParams.get('text')!.startsWith('demo got ')).toBe(true);
    expect(x.searchParams.get('url')).toBe(`http://localhost:3100/run/${demo.id}/${run.summary.id}`);
    await noSentences(page, 'run');
  });

  for (const [who, starts] of [
    ['someone else', 'demo got '],
    ['demo', 'i got '],
  ] as const) {
    test(`a run viewed signed in as ${who}: the message starts with ${starts.trim()}`, async ({ page }) => {
      const { state, run, demo } = demoRun();
      const viewer = who === 'demo' ? demo : state.profiles.find((p) => p.id !== demo.id)!;
      await useFake(page, asPlayer(state, viewer.handle));
      await open(page, `/run/${demo.id}/${run.summary.id}`);
      await page.getByTestId('result-share').click();
      const text = new URL((await page.getByTestId('share-x').getAttribute('href'))!).searchParams.get('text')!;
      expect(text.startsWith(starts)).toBe(true);
    });
  }

  test('share shows even when the bests read fails', async ({ page }) => {
    const { state, run, demo } = demoRun();
    await useFake(page, { ...state, failing: ['bests'] });
    await open(page, `/run/${demo.id}/${run.summary.id}`);
    const view = page.getByTestId('result');
    // Counted, but its rank could not be read.
    await expect(view.getByTestId('result-board')).toHaveText('ranked');
    await expect(view.getByTestId('result-share')).toHaveCount(1);
  });

  test('a run with no stored log shows its numbers alone', async ({ page }) => {
    const { state, run, demo } = demoRun('none');
    await useFake(page, state);
    await open(page, `/run/${demo.id}/${run.summary.id}`);
    const view = page.getByTestId('result');
    await expect(view.getByTestId('result-score')).toHaveText(String(run.summary.score));
    await expect(view.getByTestId('result-accuracy')).toHaveText(`${(run.summary.accuracy * 100).toFixed(1)}%`);
    await expect(view.getByTestId('run-day')).toBeVisible();
    await expect(view.getByTestId('result-graph')).toHaveCount(0);
    await expect(view.getByTestId('result-hitmap')).toHaveCount(0);
    await expect(view.getByTestId('run-log')).toHaveCount(0);
  });

  test('corrupt log bytes show the numbers alone', async ({ page }) => {
    const errors: Error[] = [];
    page.on('pageerror', (e) => errors.push(e));
    const { state, run, demo } = demoRun('corrupt');
    await useFake(page, state);
    await open(page, `/run/${demo.id}/${run.summary.id}`);
    const view = page.getByTestId('result');
    await expect(view.getByTestId('result-score')).toHaveText(String(run.summary.score));
    await expect(view.getByTestId('run-log')).toHaveText('failed');
    await expect(view.getByRole('alert').filter({ hasText: 'failed' })).toBeVisible();
    // Reading a corrupt log again cannot help: no retry.
    await expect(view.locator('button:not([data-testid="result-share"])')).toHaveCount(0);
    await expect(view.getByTestId('result-graph')).toHaveCount(0);
    await expect(view.getByTestId('result-hitmap')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('an unknown id, a malformed one, and a run off the boards show not found; offline retries', async ({ page }) => {
    const { state, run, demo } = demoRun();
    const held = state.runs.find((r) => r.held)!;
    await useFake(page, state);
    const lost = page.getByTestId('run');
    for (const url of [
      `/run/${demo.id}/00000000-0000-4000-8000-00000000abcd`,
      `/run/${held.userId}/${held.summary.id}`,
      `/run/${demo.id}/${run.summary.id.toUpperCase()}`,
      `/run/demo/${run.summary.id}`,
      `/run/${demo.id}/x`,
    ]) {
      await open(page, url);
      await expect(lost.getByRole('alert').getByRole('heading', { level: 1 })).toHaveText('not found');
      await expect(lost.getByRole('link', { name: 'leaderboard' })).toHaveAttribute('href', '/leaderboards');
    }

    // The last of those reads nothing: wait for the fake to have loaded before steering it.
    await page.waitForFunction(() => window.__aimverFake !== undefined);
    await page.evaluate(() => window.__aimverFake!.set({ offline: true }));
    await open(page, `/run/${demo.id}/${run.summary.id}`);
    await expect(lost.getByRole('alert').getByRole('heading', { level: 1 })).toHaveText('offline');
    await page.evaluate(() => window.__aimverFake!.set({ offline: false }));
    await lost.getByRole('button', { name: 'retry', exact: true }).click();
    await expect(page.getByTestId('result-graph')).toBeVisible();
  });

  test('a log read that is offline offers retry', async ({ page }) => {
    const { state, run, demo } = demoRun();
    await useFake(page, { ...state, delayMs: 1500 });
    await open(page, `/run/${demo.id}/${run.summary.id}`);
    // The run is read; while its log is read the service goes.
    await expect(page.getByTestId('run-wait')).toBeVisible();
    await page.evaluate(() => window.__aimverFake!.set({ offline: true }));
    const view = page.getByTestId('result');
    await expect(view.getByTestId('run-log')).toHaveText('offline');
    await page.evaluate(() => window.__aimverFake!.set({ offline: false, delayMs: 0 }));
    await view.getByRole('button', { name: 'retry', exact: true }).click();
    await expect(view.getByTestId('result-graph')).toBeVisible();
    await expect(view.getByTestId('run-log')).toHaveCount(0);
  });

  test('leaving while the log loads makes no worker', async ({ page }) => {
    const { state, run, demo } = demoRun();
    await useFake(page, { ...state, delayMs: 1500 });
    const workers: string[] = [];
    page.on('worker', (w) => workers.push(w.url()));
    await open(page, `/run/${demo.id}/${run.summary.id}`);
    await expect(page.getByTestId('run-wait')).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: '-' })).toBeVisible();
    await page.getByRole('link', { name: 'board gridshot 30 s', exact: true }).click();
    await expect(page).toHaveURL(/\/leaderboards\/gridshot\/30$/);
    // The log read answers meanwhile; nothing replays it.
    await page.waitForTimeout(2500);
    expect(workers).toEqual([]);
  });

  test('run share card: twitter card, open graph image and a 1200 x 630 png; the wordmark for runs that are not shown', async ({ request }) => {
    // As a link unfurler asks: a bot that reads the head without running scripts. The server reads the fixture.
    const bot = { 'user-agent': 'Twitterbot/1.0' };
    const state = fixtureState(FIXTURE_NOW);
    const demo = state.profiles.find((p) => p.handle === 'demo')!;
    const best = standings(state, grid30).find((r) => r.userId === demo.id)!;
    const path = `/run/${demo.id}/${best.runId}`;
    const html = await (await request.get(path, { headers: bot })).text();
    const meta = (key: string) => new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`).exec(html)?.[1] ?? null;
    expect(/<title>([^<]*)<\/title>/.exec(html)?.[1]).toBe('run · aimVer');
    expect(meta('twitter:card')).toBe('summary_large_image');
    const og = meta('og:image');
    const tw = meta('twitter:image');
    expect(og).toMatch(new RegExp(`^http://localhost:3100${path}/opengraph-image(\\?|$)`));
    expect(tw).toMatch(new RegExp(`^http://localhost:3100${path}/twitter-image(\\?|$)`));

    // A run's card is kept ten minutes by the CDN; the wordmark, for any run not shown, a day.
    const card = 'public, max-age=0, s-maxage=600';
    const wordmark = 'public, max-age=0, s-maxage=86400, stale-while-revalidate=86400';
    await expectPng(request, og!, 'run', card);
    await expectPng(request, tw!, 'run-twitter', card);
    const held = state.runs.find((r) => r.held)!;
    const hidden = state.runs.find((r) => r.hidden)!;
    for (const [name, other] of [
      ['run-held', `/run/${held.userId}/${held.summary.id}`],
      ['run-hidden', `/run/${hidden.userId}/${hidden.summary.id}`],
      ['run-unknown', '/run/00000000-0000-4000-8000-00000000abcd/00000000-0000-4000-8000-00000000abce'],
      ['run-malformed', '/run/x/y'],
    ]) {
      await expectPng(request, og!.replace(path, other), name, wordmark);
    }
  });

  test('home shows the rank', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const demo = state.profiles.find((p) => p.handle === 'demo')!;
    const rankOn = (b: Board) => standings(state, b).find((r) => r.userId === demo.id)!.rank;
    const [r30, r60] = [rankOn(grid30), rankOn({ drill: 'gridshot', durationMs: 60000 })];
    expect(r30).not.toBe(r60);
    await useFake(page, asPlayer(state, 'demo'));
    await open(page, '/');
    await page.getByRole('button', { name: '30', exact: true }).click();
    await expect(page.getByTestId('rank-gridshot')).toHaveText(`#${r30}`);
    // Read as words by a screen reader (hidden text, not a name on a span).
    await expect(page.getByText(`rank ${r30} gridshot 30 s`, { exact: true })).toBeAttached();
    // Clusters at its own board, whatever the length.
    await page.getByTestId('bar-drill-clusters').click();
    await expect(page.getByTestId('rank-clusters')).toHaveText(`#${rankOn({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS })}`);
    await page.getByTestId('bar-drill-gridshot').click();
    await page.getByRole('button', { name: '60', exact: true }).click();
    await expect(page.getByTestId('rank-gridshot')).toHaveText(`#${r60}`);

    // Signed out: the stage as it was, no rank tag.
    await page.evaluate(() => window.__aimverFake!.set({ session: null }));
    await page.reload();
    await expect(page.getByRole('link', { name: 'sign in', exact: true })).toBeVisible();
    await expect(page.getByTestId('stage')).toBeVisible();
    await expect(page.getByTestId('drill-bar').locator('[data-testid^="bar-drill-"]')).toHaveCount(7);
    await expect(page.locator('[data-testid^="rank-"]')).toHaveCount(0);
  });
});

// Screenshots of the boards for review, not assertions: skipped unless SCREENS names the directory
// to write them to.
test.describe('screens', () => {
  const DIR = process.env.SCREENS;
  test.skip(!DIR, 'set SCREENS to a directory to write board screenshots');
  test.use({ reducedMotion: 'reduce' });

  async function shoot(page: Page, name: string): Promise<void> {
    for (const [w, h] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(DIR!, `boards-${name}-${w}.png`) });
      await page.screenshot({ path: path.join(DIR!, `boards-${name}-${w}-full.png`), fullPage: true });
    }
  }

  test('run screens', async ({ page }) => {
    const { state, run, demo } = demoRun();
    const corrupt = withLoggedRun(state, state.profiles[10].id, new Date(FIXTURE_NOW - 7_200_000).toISOString(), 'corrupt');
    await useFake(page, asPlayer(corrupt.state, 'demo'));
    await open(page, `/run/${demo.id}/${run.summary.id}`);
    await expect(page.getByTestId('result-graph')).toBeVisible();
    await shoot(page, 'run');
    await open(page, `/run/${corrupt.run.userId}/${corrupt.run.summary.id}`);
    await expect(page.getByTestId('run-log')).toBeVisible();
    await shoot(page, 'run-log-failed');
    await open(page, `/run/${demo.id}/00000000-0000-4000-8000-00000000abcd`);
    await expect(page.getByTestId('run').getByRole('heading')).toHaveText('not found');
    await shoot(page, 'run-not-found');
    await open(page, '/');
    await expect(page.getByTestId('rank-clusters')).toBeVisible();
    await shoot(page, 'home-ranks');
  });

  test('board screens', async ({ page }) => {
    const state = fixtureState(FIXTURE_NOW);
    const own = standings(state, grid30)[104];
    await useFake(page, asPlayer(state, handleOf(state, own.userId)));
    await open(page, '/leaderboards/gridshot/30');
    await expect(page.getByTestId('lb-pinned')).toBeVisible();
    await shoot(page, 'all-pinned');
    await page.goto('/leaderboards/gridshot/30?period=week');
    await expect(rows(page).first()).toBeVisible();
    await shoot(page, 'week');
    await page.goto('/leaderboards/gridshot/30?period=today');
    await expect(rows(page).first()).toBeVisible();
    await shoot(page, 'today');
    await page.goto('/leaderboards/tracking/60');
    await expect(rows(page).first()).toBeVisible();
    await shoot(page, 'tracking');
    await page.goto('/leaderboards/gridshot/30?page=2');
    await expect(rows(page).first()).toBeVisible();
    await shoot(page, 'page-2');
    await page.goto('/leaderboards/clusters/150?period=today');
    await expect(page.getByTestId('lb-empty')).toBeVisible();
    await shoot(page, 'empty');
    await page.goto('/leaderboards/gridshot/30?page=3');
    await expect(page.getByTestId('lb-pinned')).toBeVisible();
    await shoot(page, 'past-end-pinned');
    await page.goto('/leaderboards/gridshot/45');
    // outside the prerendered boards: the site's 404 page
    await expect(page.getByTestId('not-found').getByRole('heading', { level: 1 })).toHaveText('not found');
    await shoot(page, 'not-found');
    await page.evaluate(() => window.__aimverFake!.set({ failing: ['boardRank'] }));
    await page.goto('/leaderboards/gridshot/30');
    await expect(page.getByTestId('lb-own-failed')).toBeVisible();
    await shoot(page, 'own-failed');
    await page.evaluate(() => window.__aimverFake!.set({ failing: [], offline: true }));
    await page.goto('/leaderboards/gridshot/30');
    await expect(page.getByTestId('lb-failed')).toBeVisible();
    await shoot(page, 'offline');
  });
});

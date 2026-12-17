import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { FIXTURE_NOW } from '../src/account/fake/fixtures';
import { dailyRanked, dailyStreakFor } from '../src/account/fake/daily';
import { FIXTURE_DAILY_EPOCH, PROVIDER_USERS, type FakeState } from '../src/account/fake/state';
import { dailyFor } from '../src/daily/def';
import { easternDay, nextEasternMidnight } from '../src/time/eastern';
import { TWIST_NAME } from '../src/daily/twists';
import { drillName } from '../src/app/copy';
import { runLabel } from '../src/app/play/result/stats';
import { compactScore } from '../src/app/history/logic';
import { asPlayer, fakeState, useFake as fakeBackend } from './account';
import { BOARD_TODAY as TODAY, addDaily, dailyWorld as world, idOf, scoreAt } from './daily';
import { seedHistory, summary } from './history-seed';
import { noSentences } from './helpers';

// The daily page at /daily against the in-page fake and its fixture. The page's clock (and so the
// fake's) is pinned to the fixture's now: today is daily #34 of the fixture's epoch, and the fixture's
// daily runs are on the ten days before it. Today's board is filled here.

const DAY_MS = 86_400_000;
const handleOf = (s: FakeState, id: string) => s.profiles.find((p) => p.id === id)!.handle;
const rows = (page: Page) => page.getByTestId('lb-row');
const title = (page: Page) => page.getByTestId('daily').getByRole('heading', { level: 1 });

async function open(page: Page, state: FakeState, url = '/daily'): Promise<void> {
  await fakeBackend(page, state);
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.goto(url);
}

test.describe('the daily page', () => {
  test("today's board: best per player, a held run absent, a hidden run absent; the own row pinned", async ({ page }) => {
    const s = asPlayer(world(), 'demo');
    await open(page, s);
    await expect(title(page)).toHaveText(`daily #${TODAY}`);
    const def = dailyFor(easternDay(FIXTURE_NOW), FIXTURE_DAILY_EPOCH)!;
    await expect(page.getByTestId('dl-tags').locator('li')).toHaveText([drillName(def.drill), runLabel(def.drill, def.durationMs), TWIST_NAME[def.twist]]);
    await expect(page.getByTestId('dl-play')).toHaveAttribute('href', '/play/daily');
    const want = dailyRanked(s, TODAY);
    expect(want).toHaveLength(31);
    await expect(rows(page)).toHaveCount(31);
    await expect(rows(page).locator('.lb-handle')).toHaveText(want.map((r) => handleOf(s, r.userId)));
    // the held and hidden runs would be first: their players' best counted runs show instead
    await expect(rows(page).first().getByTestId('lb-score')).toHaveText(compactScore(def.drill, scoreAt(def.drill, 0.95)));
    // demo's best of two, in place, marked as theirs; no score links a run page (a daily run has none)
    const mine = rows(page).filter({ hasText: 'demo' });
    await expect(mine).toHaveClass(/lb-me/);
    await expect(mine.getByTestId('lb-score')).toHaveText(compactScore(def.drill, scoreAt(def.drill, 0.61)));
    await expect(page.locator('a[href^="/run/"]')).toHaveCount(0);
    // past the last page the own row is pinned under the empty page
    await page.goto('/daily?day=34&page=2');
    await expect(page.getByTestId('lb-pinned').getByTestId('lb-rank')).toHaveText(`#${want.findIndex((r) => r.userId === idOf(s, 'demo')) + 1}`);
    await expect(page.getByTestId('lb-pinned').locator('.lb-top')).toHaveCount(0);
  });

  test('streak and best streak for the demo player', async ({ page }) => {
    const s = asPlayer(world(), 'demo');
    expect(dailyStreakFor(s, idOf(s, 'demo'))).toEqual({ best: 4, lastDay: TODAY, lastRun: 4 });
    await open(page, s);
    await expect(page.getByTestId('dl-streak-now')).toHaveText('4');
    await expect(page.getByTestId('dl-streak-best')).toHaveText('4');
    // a past day's page shows the same streak (it is the player's, counted to today)
    await page.goto('/daily?day=20');
    await expect(page.getByTestId('dl-streak-now')).toHaveText('4');
    await noSentences(page, 'daily');
  });

  test('signed out: the board, and the prompt in place of the streak', async ({ page: out }) => {
    await open(out, world());
    await expect(out.getByTestId('lb-row')).toHaveCount(31);
    await expect(out.getByTestId('dl-prompt')).toHaveText('sign in for the leaderboard and streak');
    await expect(out.getByTestId('dl-prompt')).toHaveAttribute('href', '/account');
    await expect(out.getByTestId('dl-streak-now')).toHaveCount(0);
    await expect(out.getByTestId('dl-mark')).toHaveCount(0);
    await noSentences(out, 'daily');
  });

  test('signed in with no handle yet: the board, and the prompt to claim one (here and on home)', async ({ page }) => {
    const me = PROVIDER_USERS.discord;
    const s = world();
    await open(page, { ...s, session: me, users: [...s.users, { id: me, avatarUrl: null }] });
    await expect(rows(page)).toHaveCount(31);
    await expect(page.getByTestId('dl-prompt')).toHaveText('claim a handle for the leaderboard and streak');
    await expect(page.getByTestId('dl-prompt')).toHaveAttribute('href', '/account');
    await noSentences(page, 'daily');
    await page.goto('/');
    await expect(page.getByTestId('daily-card-prompt')).toHaveText('claim a handle for the leaderboard and streak');
  });

  test("past days: previous day shows yesterday's number, drill and twist; no next day on today; ?day=0 is not found", async ({ page }) => {
    await open(page, world());
    await expect(title(page)).toHaveText(`daily #${TODAY}`);
    await expect(page.getByRole('link', { name: 'next day' })).toHaveCount(0);
    await page.getByRole('link', { name: 'previous day' }).click();
    await expect(page).toHaveURL(`/daily?day=${TODAY - 1}`);
    const y = dailyFor(easternDay(FIXTURE_NOW - DAY_MS), FIXTURE_DAILY_EPOCH)!;
    await expect(title(page)).toHaveText(`daily #${y.number}`);
    await expect(page.getByTestId('dl-tags').locator('li')).toHaveText([drillName(y.drill), runLabel(y.drill, y.durationMs), TWIST_NAME[y.twist]]);
    await expect(page.getByTestId('dl-date')).toHaveText('dec 3');
    // a past day has no play
    await expect(page.getByTestId('dl-play')).toHaveCount(0);
    const board = dailyRanked(await fakeState(page), y.number);
    await expect(rows(page)).toHaveCount(board.length);
    await page.getByRole('link', { name: 'next day' }).click();
    await expect(page).toHaveURL('/daily');
    await expect(title(page)).toHaveText(`daily #${TODAY}`);
    // day 1 has no previous day
    await page.goto('/daily?day=1');
    await expect(title(page)).toHaveText('daily #1');
    await expect(page.getByRole('link', { name: 'previous day' })).toHaveCount(0);
    for (const bad of ['0', String(TODAY + 1), '012', '1.5', 'x']) {
      await page.goto(`/daily?day=${bad}`);
      await expect(page.getByTestId('dl-lost').getByRole('heading', { level: 1 })).toHaveText('not found');
      await expect(page.getByTestId('dl-lost').getByRole('link', { name: 'daily' })).toHaveAttribute('href', '/daily');
    }
    await noSentences(page, 'daily');
  });

  test('left open past midnight: today is read again, so yesterday is no longer called today', async ({ page }) => {
    const end = nextEasternMidnight(FIXTURE_NOW);
    await fakeBackend(page, world());
    await page.clock.install({ time: end - 10_000 });
    await page.goto(`/daily?day=${TODAY}`);
    await expect(title(page)).toHaveText(`daily #${TODAY}`);
    await expect(page.getByTestId('dl-date')).toHaveText('today');
    await expect(page.getByRole('link', { name: 'next day' })).toHaveCount(0);
    await page.clock.fastForward(15_000);
    // the day shown is now a past day: its date, a next day, no play
    await expect(page.getByTestId('dl-date')).toHaveText('dec 4');
    await expect(page.getByRole('link', { name: 'next day' })).toHaveAttribute('href', '/daily');
    await expect(page.getByTestId('dl-play')).toHaveCount(0);
    await page.getByRole('link', { name: 'next day' }).click();
    await expect(title(page)).toHaveText(`daily #${TODAY + 1}`);
    await expect(page.getByTestId('dl-date')).toHaveText('today');
  });

  test('the calendar: each daily of the month links its board, today ringed, the days played marked with their rank', async ({ page }) => {
    const s = asPlayer(world(), 'demo');
    const demo = idOf(s, 'demo');
    // a held run alone on a day: played, off the board (a dot)
    addDaily(s, demo, TODAY - 6, 1, { held: true });
    await open(page, s);
    const cal = page.getByTestId('dl-calendar');
    await expect(page.getByTestId('dl-month')).toHaveText('dec 2026');
    // dec 1 to 4 are dailies 31 to 34
    await expect(cal.getByTestId('dl-day')).toHaveCount(4);
    const today = cal.locator(`[data-day="${TODAY}"]`);
    await expect(today).toHaveClass(/dl-today/);
    await expect(today).toHaveAttribute('aria-current', 'page');
    const rankOf = (day: number) => dailyRanked(s, day).findIndex((r) => r.userId === demo) + 1;
    await expect(today).toHaveAccessibleName(`daily #${TODAY} · dec 4 · today · rank ${rankOf(TODAY)} of ${dailyRanked(s, TODAY).length}`);
    await expect(today.getByTestId('dl-mark')).toHaveText(`#${rankOf(TODAY)}`);
    await expect(cal.getByTestId('dl-mark')).toHaveCount(4);
    // november: its 30 dailies, the held day a dot
    await expect(cal.getByRole('button', { name: 'next month' })).toBeDisabled();
    await cal.getByRole('button', { name: 'previous month' }).click();
    await expect(page.getByTestId('dl-month')).toHaveText('nov 2026');
    await expect(cal.getByTestId('dl-day')).toHaveCount(30);
    await expect(cal.getByRole('button', { name: 'previous month' })).toBeDisabled();
    const held = cal.locator(`[data-day="${TODAY - 6}"]`);
    await expect(held).toHaveAccessibleName(/· played$/);
    await expect(held.locator('.dl-dot')).toHaveCount(1);
    // a click opens that day's board
    await cal.locator('[data-day="20"]').click();
    await expect(page).toHaveURL('/daily?day=20');
    await expect(title(page)).toHaveText('daily #20');
    await expect(page.getByTestId('dl-month')).toHaveText('nov 2026');
    await expect(cal.locator('[data-day="20"]')).toHaveAttribute('aria-current', 'page');
    await noSentences(page, 'daily');
  });

  test('one dailyBoard and one dailyMe read per view (reads)', async ({ page }) => {
    await open(page, asPlayer(world(), 'demo'));
    await expect(rows(page)).toHaveCount(31);
    await expect(page.getByTestId('dl-streak-now')).toHaveText('4');
    // counted from a view the page moves to (the first load's effects run twice under the dev server's strict mode)
    await page.waitForTimeout(500);
    await page.evaluate(() => window.__aimverFake!.set({ reads: {} }));
    await page.getByRole('link', { name: 'previous day' }).click();
    await expect(title(page)).toHaveText(`daily #${TODAY - 1}`);
    await expect(rows(page).first()).toBeVisible();
    await page.waitForTimeout(1000);
    // the calendar's month is the same: it is not read again
    expect((await fakeState(page)).reads).toEqual({ dailyBoard: 1, dailyMe: 1 });
  });

  test('a verified daily run re-reads the board in place', async ({ page }) => {
    const s = world();
    const climber = s.profiles.find((p) => p.handle === 'quiet')!.id;
    const def = dailyFor(easternDay(FIXTURE_NOW), FIXTURE_DAILY_EPOCH)!;
    const run = summary({ id: randomUUID(), at: new Date(FIXTURE_NOW).toISOString(), drill: def.drill, durationMs: def.durationMs, score: 9000, daily: TODAY, twist: def.twist });
    await open(page, { ...s, reads: {} });
    await seedHistory(page, { runs: [run] });
    await page.reload();
    await expect(rows(page)).toHaveCount(31);
    await page.evaluate(() => window.__aimverFake!.set({ reads: { dailyBoard: 1 } }));
    // checked on the server: the run is on today's board, and this page is told it is verified
    await page.evaluate(
      ({ climber, run, day }) => {
        const f = window.__aimverFake!;
        const st = f.get();
        f.set({
          runs: [...st.runs, { userId: climber, summary: run, verified: false, held: false, hidden: false, logPath: null, updatedAt: run.at }],
          daily: [...(st.daily ?? []), { userId: climber, runId: run.id, day, at: run.at, score: run.score, accuracy: run.accuracy, cm360: run.cm360, held: false }],
        });
        f.runStatus(run.id, { state: 'verified', rank: 1, total: 32, newBest: true });
      },
      { climber, run, day: TODAY },
    );
    await expect(rows(page).first()).toContainText('quiet');
    await expect(rows(page)).toHaveCount(32);
    await expect.poll(async () => (await fakeState(page)).reads?.dailyBoard).toBe(2);
    // a verified run of another day does not re-read it
    const other = summary({ id: randomUUID(), at: new Date(FIXTURE_NOW).toISOString(), daily: TODAY - 1 });
    await seedHistory(page, { runs: [other] });
    await page.evaluate((id) => window.__aimverFake!.runStatus(id, { state: 'verified', rank: 1, total: 2, newBest: true }), other.id);
    await page.waitForTimeout(800);
    expect((await fakeState(page)).reads?.dailyBoard).toBe(2);
  });

  test('a failed board read retries on its own, then shows retry', async ({ page }) => {
    await open(page, { ...world(), failing: ['dailyBoard'] });
    const failed = page.getByTestId('lb-failed');
    await expect(failed).toHaveText('failedretry');
    // the page's own parts stay: only the board's place fails
    await expect(title(page)).toHaveText(`daily #${TODAY}`);
    await page.evaluate(() => window.__aimverFake!.set({ failing: [] }));
    await expect(rows(page)).toHaveCount(31, { timeout: 10_000 });
    await expect(failed).toHaveCount(0);
  });

  test('the own row read fails alone, with its retry', async ({ page }) => {
    await open(page, { ...asPlayer(world(), 'demo'), failing: ['dailyMe'] });
    await expect(rows(page)).toHaveCount(31);
    const failed = page.getByTestId('lb-own-failed');
    await expect(failed).toHaveText('failedretry');
    await expect(page.getByTestId('dl-streak-now')).toHaveText('-');
    await page.evaluate(() => window.__aimverFake!.set({ failing: [] }));
    await failed.getByRole('button', { name: 'retry', exact: true }).click();
    await expect(page.getByTestId('dl-streak-now')).toHaveText('4');
  });

  test("today's read failing: its own retry; before day 1: no daily yet", async ({ page }) => {
    await open(page, { ...world(), failing: ['daily'] });
    const failed = page.getByTestId('dl-today-failed');
    await expect(failed).toHaveText('failedretry');
    await page.evaluate(() => window.__aimverFake!.set({ failing: [] }));
    await failed.getByRole('button', { name: 'retry' }).click();
    await expect(title(page)).toHaveText(`daily #${TODAY}`);
    await page.evaluate(() => window.__aimverFake!.set({ dailyEpoch: '2099-01-01' }));
    await page.reload();
    await expect(page.getByTestId('dl-lost').getByRole('heading', { level: 1 })).toHaveText('no daily yet');
    await noSentences(page, 'daily');
  });
});

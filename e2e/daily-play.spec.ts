import { expect, test, type Page } from '@playwright/test';
import { dailyShareMessage, dailyShareUrl } from '../src/app/play/result/share';
import { counted, ranked, type FakeState } from '../src/account/fake/state';
import { addDays, dailyFor } from '../src/daily/def';
import { easternDay } from '../src/time/eastern';
import { dailyNote } from '../src/daily/label';
import { formatScore } from '../src/game/setup';
import type { RunSummary } from '../src/store';
import { fakeState, useFake } from './account';
import { DAILY_PLAY as PLAY, DAY_MS, DEF, EPOCH, countdownSettings as storeSettings, dailyScript as script, dailyState as state, dailyToday as today, newDailyUp, playRankedDaily, steerFake as fake } from './daily';
import { noSentences, playScript } from './helpers';
import { seedHistory, summary } from './history-seed';

// The daily play page: ranked on a daily ticket when signed in with a handle, else unranked on today's
// public seed; it never takes a client seed or length; a day that ends while the page is open offers
// the new daily; the share line is the daily's.

function localRuns(page: Page): Promise<RunSummary[]> {
  return page.evaluate(
    () =>
      new Promise<RunSummary[]>((resolve, reject) => {
        const req = indexedDB.open('aimver');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const all = db.transaction('runs').objectStore('runs').getAll();
          all.onsuccess = () => {
            db.close();
            resolve(all.result as RunSummary[]);
          };
          all.onerror = () => reject(all.error);
        };
      }),
  );
}

const gridshot15 = (s: FakeState) => ranked(counted(s), { drill: 'gridshot', durationMs: 15000 }, null).map((r) => `${r.userId}:${r.score}`);

test.describe('the daily play page', () => {
  test.beforeEach(async ({ page }) => {
    // no share sheet on the device: the menu has X, Discord and copy link
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'share', { configurable: true, value: undefined }));
  });

  test('signed in: a ranked daily is verified and ranked on the daily board, not on gridshot 15 s', async ({ page }) => {
    const before = await playRankedDaily(page);
    await expect(page.getByTestId('result').getByRole('heading', { level: 1 })).toHaveText(`daily #${DEF.number}`);
    await expect(page.locator('.rv-len')).toHaveText(dailyNote(DEF));
    const after = await fakeState(page);
    const daily = (after.daily ?? []).filter((d) => d.userId === before.session);
    expect(daily).toHaveLength(1);
    expect(daily[0].day).toBe(DEF.number);
    expect(daily[0].held).toBe(false);
    // its summary is in runs, unverified and labelled, so no drill board sees it
    const run = after.runs.find((r) => r.summary.id === daily[0].runId)!;
    expect(run.verified).toBe(false);
    expect(run.summary.daily).toBe(DEF.number);
    expect(run.summary.twist).toBe(DEF.twist);
    expect(run.summary.seed).toBe((await today()).seed);
    expect(gridshot15(after)).toEqual(gridshot15(before));
    await noSentences(page, 'result');
  });

  test("the share menu's X link carries the daily message with rank; the message is not in the page's text", async ({ page }) => {
    await playRankedDaily(page);
    const s = await fakeState(page);
    const score = s.daily!.find((d) => d.userId === s.session && d.day === DEF.number)!.score;
    const message = dailyShareMessage({ number: DEF.number, drill: 'gridshot', score, rank: 1, total: 1 });
    const url = dailyShareUrl('http://localhost:3100', DEF.number);
    await expect(page.locator('.keys')).toContainText('share');
    await page.keyboard.press('s');
    await expect(page.getByTestId('share-menu')).toBeVisible();
    const x = new URL((await page.getByTestId('share-x').getAttribute('href'))!);
    expect(x.searchParams.get('text')).toBe(message);
    expect(x.searchParams.get('url')).toBe(url);
    const text = await page.locator('body').innerText();
    expect(text).not.toContain(message);
    const rest = await page.locator('body').evaluate((root) => {
      const copy = root.cloneNode(true) as HTMLElement;
      copy.querySelector('[data-testid="share-x"]')?.removeAttribute('href');
      return copy.outerHTML;
    });
    expect(rest).not.toContain(`daily #${DEF.number} · `);
    expect(rest).not.toContain('/daily?day=');
  });

  test('signed out: plays unranked on today\'s seed; share has no rank; the best is the local one', async ({ page }) => {
    await storeSettings(page);
    const before = state();
    await useFake(page, before);
    await page.goto('/settings');
    // a run of this daily, and a higher one of yesterday's that is not its best
    await seedHistory(page, {
      runs: [
        summary({ id: 'd-today', at: new Date().toISOString(), durationMs: 15000, score: 1234, daily: DEF.number, twist: DEF.twist }),
        summary({ id: 'd-before', at: new Date().toISOString(), durationMs: 15000, score: 99999, daily: DEF.number - 1, twist: DEF.twist }),
      ],
    });
    await page.goto(PLAY);
    await expect(page.getByTestId('overlay-note')).toHaveText(dailyNote(DEF));
    await expect(page.getByTestId('overlay-best')).toHaveText(formatScore('gridshot', 1234));
    await noSentences(page, 'overlay');
    const { evs, score } = await script();
    await playScript(page, evs, DEF.durationMs);
    // no board line: it could never rank
    await expect(page.getByTestId('result-board')).toHaveCount(0);
    await expect(page.getByTestId('result-score')).toHaveText(formatScore('gridshot', score));
    const runs = (await localRuns(page)).filter((r) => r.daily === DEF.number && r.id !== 'd-today');
    expect(runs).toHaveLength(1);
    expect(runs[0].seed).toBe((await today()).seed);
    expect(runs[0].twist).toBe(DEF.twist);
    await page.getByTestId('result-share').click();
    const x = new URL((await page.getByTestId('share-x').getAttribute('href'))!);
    expect(x.searchParams.get('text')).toBe(dailyShareMessage({ number: DEF.number, drill: 'gridshot', score, rank: null, total: null }));
    expect(x.searchParams.get('url')).toBe(dailyShareUrl('http://localhost:3100', DEF.number));
    await page.keyboard.press('Escape');
    await noSentences(page, 'result');
    // nothing went to the fake
    expect((await fakeState(page)).daily ?? []).toEqual(before.daily ?? []);
  });

  test('the page never takes ?seed= or ?ms=', async ({ page }) => {
    await storeSettings(page);
    await useFake(page, state());
    await page.goto('/play/daily?seed=5&ms=1000&e2e=1');
    await expect(page.getByTestId('hud-time')).toHaveText('15.0');
    const { evs, score } = await script();
    await playScript(page, evs, DEF.durationMs);
    await expect(page.getByTestId('result-score')).toHaveText(formatScore('gridshot', score));
    // the result shows before the local save commits: wait for the run to land
    await expect.poll(async () => (await localRuns(page)).length).toBe(1);
    const [run] = await localRuns(page);
    expect(run.seed).toBe((await today()).seed);
    expect(run.durationMs).toBe(15000);
  });

  test('across midnight: a start held past Eastern midnight offers the new daily', async ({ page }) => {
    const before = await newDailyUp(page);
    await expect(page.getByTestId('overlay').getByRole('heading', { level: 1 })).toHaveText(`daily #${DEF.number + 1}`);
    const next = dailyFor(addDays(DEF.date, 1)!, EPOCH)!;
    await expect(page.getByTestId('overlay-note')).toHaveText(dailyNote(next));
    await noSentences(page, 'overlay');
    // no run was played, nor saved
    expect(await localRuns(page).catch(() => [])).toEqual([]);
    expect((await fakeState(page)).runs.filter((r) => r.userId === before.session)).toEqual([]);
  });

  test('signed out, past the day\'s end by the device\'s clock: a start offers the new daily', async ({ page }) => {
    await storeSettings(page);
    // the fake's day is yesterday's (Eastern): this device is past its end
    await useFake(page, { ...state(), skewMs: -DAY_MS });
    await page.goto(PLAY);
    const shown = dailyFor(easternDay(Date.now() - DAY_MS), EPOCH)!;
    await expect(page.getByTestId('overlay').getByRole('heading', { level: 1 })).toHaveText(`daily #${shown.number}`);
    // the server turns over too
    await fake(page, { set: { skewMs: 0 } });
    await page.getByTestId('overlay').click();
    await expect(page.getByTestId('overlay-flag')).toHaveText('a new daily is up', { timeout: 10000 });
    await expect(page.getByTestId('overlay').getByRole('heading', { level: 1 })).toHaveText(`daily #${shown.number + 1}`);
    expect(await localRuns(page).catch(() => [])).toEqual([]);
  });

  test('a new day\'s read that answers the day that ended is tried once more, then says failed with retry', async ({ page }) => {
    await storeSettings(page);
    await useFake(page, { ...state(), skewMs: -DAY_MS });
    await page.goto(PLAY);
    const shown = dailyFor(easternDay(Date.now() - DAY_MS), EPOCH)!;
    await expect(page.getByTestId('overlay').getByRole('heading', { level: 1 })).toHaveText(`daily #${shown.number}`);
    await page.getByTestId('overlay').click();
    // the server still answers the old day: a click never does nothing
    await expect(page.getByTestId('overlay-status')).toHaveText('failed', { timeout: 10000 });
    await expect(page.getByRole('button', { name: 'retry' })).toBeVisible();
    await noSentences(page, 'overlay');
    // the server turns over: retry reads the new daily
    await fake(page, { set: { skewMs: 0 } });
    await page.getByRole('button', { name: 'retry' }).click();
    await expect(page.getByTestId('overlay').getByRole('heading', { level: 1 })).toHaveText(`daily #${shown.number + 1}`);
  });

  test('no daily yet: before day 1 the page says so, with a home link', async ({ page }) => {
    await useFake(page, state({ dailyEpoch: '2099-01-01' }));
    await page.goto(PLAY);
    await expect(page.getByTestId('overlay-status')).toHaveText('no daily yet');
    await expect(page.getByTestId('overlay').getByRole('link', { name: 'home' })).toHaveAttribute('href', '/');
    await noSentences(page, 'overlay');
  });

  test('a failed read says failed, and retry reads again', async ({ page }) => {
    await useFake(page, state({ failing: ['daily'] }));
    await page.goto(PLAY);
    await expect(page.getByTestId('overlay-status')).toHaveText('failed');
    await noSentences(page, 'overlay');
    await fake(page, { set: { failing: [] } });
    await page.getByRole('button', { name: 'retry' }).click();
    await expect(page.getByTestId('overlay').getByRole('heading', { level: 1 })).toHaveText(`daily #${DEF.number}`);
  });
});

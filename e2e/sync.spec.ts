import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { PROVIDER_USERS, type FakeRun } from '../src/account/fake/state';
import { resolveParams, type RunConfig } from '../src/sim';
import { DEFAULT_SETTINGS, SETTINGS_KEY, type RunSummary } from '../src/store';
import { themeAttr } from '../src/app/mode';
import { TICKETS_KEY } from '../src/sync/tickets';
import { fakeState, signedIn, useFake } from './account';
import { THEMES, playScript, textContrasts } from './helpers';
import { seedHistory, summary } from './history-seed';
import { K, microEvs, scriptFor, type Ev } from './scripts';

// Background sync against the in-page fake: ranked runs on server tickets, the result screen that
// never waits for them, offline runs sent after a reload, settings and history that follow the
// account, and nothing at all while signed out.

const MS = 15000;
const PLAY = '/play/gridshot?e2e=1';

/** The settings, 15 s runs under the countdown start (playScript's timing), stored before the first load only. */
async function storeSettings(page: Page): Promise<void> {
  const value = JSON.stringify({ ...DEFAULT_SETTINGS, durationMs: MS, start: 'countdown' });
  await page.addInitScript(([key, v]) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, v);
  }, [SETTINGS_KEY, value] as const);
}

/** Waits until the pool holds a ticket and answers the seed of the one the next run takes (the oldest). */
async function poolSeed(page: Page): Promise<number> {
  const handle = await page.waitForFunction(
    (key) => {
      const pool = JSON.parse(localStorage.getItem(key) ?? 'null') as { tickets: { ticket: { seed: number; iat: number }; receivedAt: number }[] } | null;
      if (!pool || pool.tickets.length === 0) return null;
      const [next] = [...pool.tickets].sort((a, b) => a.receivedAt - b.receivedAt || a.ticket.iat - b.ticket.iat);
      return next.ticket.seed;
    },
    TICKETS_KEY,
    { timeout: 15000 },
  );
  return (await handle.jsonValue()) as number;
}

/** A gridshot run on this seed as the play page builds it, every time on whole microseconds. */
function scriptOn(seed: number): Ev[] {
  const cfg: RunConfig = { drill: 'gridshot', seed, durationMs: MS, degPerCount: K, params: resolveParams('gridshot') };
  return microEvs(scriptFor(cfg).evs);
}

/** Steers the fake from the page, once its backend has loaded. */
async function fake(page: Page, change: { set?: Record<string, unknown>; advance?: number }): Promise<void> {
  await page.waitForFunction(() => window.__aimverFake !== undefined);
  await page.evaluate(({ set, advance }) => {
    const f = window.__aimverFake!;
    if (set) f.set(set);
    if (advance) f.advance(advance);
  }, change);
}

/** The local `aimver` database's run summaries. */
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

function accountRun(userId: string, at: string): FakeRun {
  return { userId, summary: summary({ id: randomUUID(), at }), verified: false, held: false, hidden: false, logPath: null, updatedAt: at };
}

/** The account's one run as its page's URL on this server. */
async function runUrl(page: Page): Promise<string> {
  const [run] = (await fakeState(page)).runs;
  return `http://localhost:3100/run/${run.userId}/${run.summary.id}`;
}

/** A ranked gridshot 15 s run on the pool's next ticket, from the play page's load to its result. */
async function playRanked(page: Page): Promise<void> {
  await page.goto(PLAY);
  const seed = await poolSeed(page);
  await fake(page, { advance: 20000 });
  await playScript(page, scriptOn(seed), MS);
}

test.describe('signed in', () => {
  test('a ranked run', async ({ page }) => {
    await storeSettings(page);
    await useFake(page, signedIn('player'));
    await page.goto(PLAY);
    const seed = await poolSeed(page);
    await fake(page, { advance: 20000 });
    await playScript(page, scriptOn(seed), MS);
    await expect(page.getByTestId('result-board')).toHaveText('#1', { timeout: 15000 });
    const runs = (await fakeState(page)).runs;
    expect(runs).toHaveLength(1);
    expect(runs[0].summary.seed).toBe(seed);
    expect(runs[0].verified).toBe(true);
    expect(runs[0].logPath).not.toBeNull();
  });

  test("a first ranked run: share on the new best copies the run's link", async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    // No system share sheet: the link is copied.
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'share', { value: undefined, configurable: true }));
    await storeSettings(page);
    await useFake(page, signedIn('player'));
    await playRanked(page);
    await expect(page.getByTestId('result-board')).toHaveText('#1', { timeout: 15000 });
    const share = page.getByTestId('result-share');
    await expect(share).toHaveText('share');
    // The result sits on the play stage, which keeps ice: the button reads the same in every theme.
    const inks = new Set<string>();
    for (const t of THEMES) {
      await page.evaluate(
        ([mode, theme]) => {
          const html = document.documentElement;
          if (mode === 'light') html.setAttribute('data-mode', 'light');
          else html.removeAttribute('data-mode');
          if (theme === null) html.removeAttribute('data-theme');
          else html.setAttribute('data-theme', theme);
        },
        [t.mode, themeAttr(t.theme)] as const,
      );
      const [read] = await textContrasts(page, '[data-testid="result-share"]');
      expect(read.ratio, t.theme).toBeGreaterThanOrEqual(4.5);
      inks.add(await share.evaluate((e) => getComputedStyle(e).color));
    }
    expect(inks.size).toBe(1);
    await share.click();
    await expect(share).toHaveText('copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await runUrl(page));
    await page.waitForTimeout(2500);
    await expect(share).toHaveText('share');
  });

  test('share uses the system share sheet where there is one', async ({ page }) => {
    await page.addInitScript(() => {
      const shared: unknown[] = [];
      Object.defineProperty(window, '__shared', { value: shared });
      Object.defineProperty(Navigator.prototype, 'share', {
        configurable: true,
        value: (d: unknown) => {
          shared.push(d);
          return Promise.resolve();
        },
      });
    });
    await storeSettings(page);
    await useFake(page, signedIn('player'));
    await playRanked(page);
    await expect(page.getByTestId('result-board')).toHaveText('#1', { timeout: 15000 });
    const share = page.getByTestId('result-share');
    await share.click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared)).toEqual([{ url: await runUrl(page) }]);
    await expect(share).toHaveText('share');
  });

  test("a run below the player's best has no share", async ({ page }) => {
    const best: FakeRun = { ...accountRun(PROVIDER_USERS.discord, '2026-12-01T10:00:00.000Z'), verified: true };
    best.summary = { ...best.summary, durationMs: MS, score: 1e9 };
    await storeSettings(page);
    await useFake(page, { ...signedIn('player'), runs: [best] });
    await playRanked(page);
    // Ranked by the player's best, which this run does not beat.
    await expect(page.getByTestId('result-board')).toHaveText(/^#1/, { timeout: 15000 });
    await expect(page.getByTestId('result-share')).toHaveCount(0);
  });

  test('a run far past the board\'s best is held', async ({ page }) => {
    const me = signedIn('player');
    const other = '00000000-0000-4000-8000-0000000000ff';
    const top: FakeRun = { ...accountRun(other, '2026-12-01T10:00:00.000Z'), verified: true };
    top.summary = { ...top.summary, durationMs: MS, score: 1 };
    await storeSettings(page);
    await useFake(page, {
      ...me,
      users: [...me.users!, { id: other, avatarUrl: null }],
      profiles: [...me.profiles!, { ...me.profiles![0], id: other, handle: 'other' }],
      runs: [top],
    });
    await page.goto(PLAY);
    const seed = await poolSeed(page);
    await fake(page, { advance: 20000 });
    await playScript(page, scriptOn(seed), MS);
    await expect(page.getByTestId('result-board')).toHaveText('held', { timeout: 15000 });
    const mine = (await fakeState(page)).runs.find((r) => r.summary.seed === seed);
    expect(mine).toMatchObject({ verified: true, held: true });
  });

  test('restarts in a row keep the pool: the run after five of them still takes a ticket', async ({ page }) => {
    await storeSettings(page);
    await useFake(page, signedIn('player'));
    await page.goto(PLAY);
    await poolSeed(page);
    const pool = () =>
      page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{"tickets":[],"taken":[]}') as { tickets: unknown[]; taken: unknown[] }, TICKETS_KEY);
    await page.getByTestId('overlay').click();
    await expect(page.getByTestId('overlay')).toBeHidden();
    await expect.poll(async () => (await pool()).taken.length).toBe(1);
    for (let i = 0; i < 5; i++) {
      // The restart before refilled the pool in the background: the next run finds a ticket.
      await expect.poll(async () => (await pool()).tickets.length).toBeGreaterThan(0);
      await page.keyboard.press('r');
      await expect.poll(async () => (await pool()).taken.length).toBe(i + 2);
    }
  });

  test('the result never waits', async ({ page }) => {
    await storeSettings(page);
    await useFake(page, signedIn('player'));
    await page.goto(PLAY);
    const seed = await poolSeed(page);
    await fake(page, { set: { delayMs: 5000 }, advance: 20000 });
    const { sent } = await playScript(page, scriptOn(seed), MS);
    // The page's own clock from the run's last event to its score on screen.
    const shown = await page.waitForFunction(() => document.querySelector('[data-testid="result-score"]') !== null && performance.now());
    expect((await shown.jsonValue()) as number - sent).toBeLessThan(2000);
    await expect(page.getByTestId('result-board')).toHaveText('-');
    await expect(page.getByTestId('result-board')).toHaveText('#1', { timeout: 40000 });
  });

  test('starting never waits', async ({ page }) => {
    await storeSettings(page);
    await useFake(page, { ...signedIn('player'), delayMs: 5000 });
    await page.goto(PLAY);
    // Not signed in yet (every answer takes 5 s) and no ticket: the run plays at once on the test seed.
    // The page's own clock from the click to the whole run sent: well under one 5 s answer.
    const { clicked, sent } = await playScript(page, scriptOn(1), MS);
    expect(sent - clicked).toBeLessThan(2000);
    await expect(page.getByTestId('result-board')).toHaveCount(0);
    await expect.poll(async () => (await localRuns(page)).map((r) => r.seed)).toEqual([1]);
    expect(await page.evaluate((key) => localStorage.getItem(key), TICKETS_KEY)).toBeNull();
  });

  test('an offline run is sent after a reload', async ({ page }) => {
    await storeSettings(page);
    await useFake(page, signedIn('player'));
    await page.goto(PLAY);
    const seed = await poolSeed(page);
    await fake(page, { set: { offline: true }, advance: 20000 });
    await playScript(page, scriptOn(seed), MS);
    await expect(page.getByTestId('result-board')).toHaveText('-');
    await expect.poll(async () => (await localRuns(page)).length).toBe(1);
    expect((await fakeState(page)).runs).toHaveLength(0);

    await page.reload();
    await fake(page, { set: { offline: false } });
    // The network is back: the account is read again and the queue drains.
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect
      .poll(async () => (await fakeState(page)).runs.map((r) => [r.summary.seed, r.verified]), { timeout: 30000 })
      .toEqual([[seed, true]]);
    expect((await fakeState(page)).submissions).toHaveLength(1);
  });

  test('settings follow the account', async ({ page }) => {
    await storeSettings(page);
    await useFake(page, signedIn('player'));
    await page.goto('/');
    await expect(page.getByTestId('chip')).toContainText('34.0');
    // First sign-in here: the account had no settings, so this device's went up.
    await expect.poll(async () => (await fakeState(page)).docs.filter((d) => d.kind === 'settings').length).toBe(1);
    await page.evaluate(() => {
      const f = window.__aimverFake!;
      const s = f.get();
      const at = new Date(Date.now() + s.skewMs + 1000).toISOString();
      f.set({ docs: s.docs.map((d) => (d.kind === 'settings' ? { ...d, data: { ...(d.data as object), cm360: 47.5 }, changedAt: at, updatedAt: at } : d)) });
    });
    await page.reload();
    await expect(page.getByTestId('chip')).toContainText('47.5');
  });

  test('first sign-in merges history', async ({ page }) => {
    const me = PROVIDER_USERS.discord;
    const theirs = [accountRun(me, '2026-11-20T10:00:00.000Z'), accountRun(me, '2026-11-21T10:00:00.000Z')];
    await useFake(page, { ...signedIn('player'), session: null, runs: theirs });
    await page.goto('/history');
    const mine = ['2026-12-01T10:00:00.000Z', '2026-12-02T10:00:00.000Z', '2026-12-03T10:00:00.000Z'].map((at) => summary({ id: randomUUID(), at }));
    await seedHistory(page, { runs: mine });
    // Signed in, with every answer slow: the page shows the local runs first, then the pulled ones
    // once the sync engine tells it a pull wrote rows.
    await fake(page, { set: { session: me, delayMs: 1500 } });
    await page.reload();
    await expect(page.getByTestId('hist-runs')).toHaveText('3');
    await expect(page.getByTestId('hist-runs')).toHaveText('5', { timeout: 30000 });
    await expect.poll(async () => (await fakeState(page)).runs.length, { timeout: 30000 }).toBe(5);
    expect(new Set((await localRuns(page)).map((r) => r.id))).toEqual(new Set([...theirs.map((r) => r.summary.id), ...mine.map((r) => r.id)]));
  });
});

test('signed out, nothing changes', async ({ page }) => {
  await storeSettings(page);
  await page.goto(PLAY);
  await playScript(page, scriptOn(1), MS);
  await expect(page.getByTestId('result-best')).not.toHaveText('-');
  await expect(page.getByTestId('result-board')).toHaveCount(0);
  await expect(page.getByTestId('result-share')).toHaveCount(0);
  await expect.poll(async () => (await localRuns(page)).length).toBe(1);
  expect(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).not.toContain('aimver-sync');
});

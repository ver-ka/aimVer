import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { shareLine, shareMessage, type ShareRun } from '../src/app/play/result/share';
import { PROVIDER_USERS, type FakeRun } from '../src/account/fake/state';
import { resolveParams, type RunConfig } from '../src/sim';
import { DEFAULT_SETTINGS, SETTINGS_KEY, type RunSummary } from '../src/store';
import { themeAttr } from '../src/app/mode';
import { TICKET_WAIT_MS } from '../src/sync/play';
import { TICKETS_KEY } from '../src/sync/tickets';
import { fakeState, signedIn, useFake } from './account';
import { ACCENT_TOKEN, THEMES, declaredToken, noSentences, playScript, textContrasts } from './helpers';
import { seedHistory, summary } from './history-seed';
import { K, microEvs, scriptFor, type Ev } from './scripts';

// Background sync against the in-page fake: ranked runs on server tickets, a start that waits for its
// ticket only when the pool has none or the account is still being read (2 s at most in all), the
// result screen that never waits for them,
// offline runs sent after a reload, settings and history that follow the account, and nothing at all
// while signed out.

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
/** `#rrggbb` as the browser computes it. */
function hexRgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
}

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

/**
 * From now on, records every text the start cue is given, in order (cuesShown reads them). With
 * `release`, that change is set on the fake once the cue shows `ranking…` (the start is waiting by
 * then): `{ ticketsHeld: false }` lets a held tickets answer go, `{ stalled: [] }` a held profile read.
 */
async function recordCues(page: Page, release?: Record<string, unknown>): Promise<void> {
  await page.getByTestId('start-cue').waitFor({ state: 'attached' });
  await page.evaluate((release) => {
    const cue = document.querySelector('[data-testid="start-cue"]')!;
    const seen: string[] = [];
    (window as unknown as { __cues: string[] }).__cues = seen;
    new MutationObserver((records) => {
      for (const r of records)
        for (const n of r.addedNodes) {
          seen.push(n.textContent ?? '');
          if (release && n.textContent === 'ranking…') window.__aimverFake!.set(release);
        }
    }).observe(cue, { childList: true });
  }, release ?? null);
}

/**
 * Once the fake has minted (its answer held: ticketsHeld), moves its clock past a run's length and
 * lets the answer go, in the page: for a ticket minted after the click, which the run, played at once
 * from the script, must still outlast on the fake's clock.
 */
async function releaseTicketsOnMint(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__aimverFake !== undefined);
  await page.evaluate(() => {
    const f = window.__aimverFake!;
    const poll = setInterval(() => {
      if (f.get().mints.length === 0) return;
      clearInterval(poll);
      f.advance(20000);
      f.set({ ticketsHeld: false });
    }, 10);
  });
}

function cuesShown(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __cues: string[] }).__cues);
}

/** The pool's tickets (none when nothing is stored). */
function pooled(page: Page): Promise<unknown[]> {
  return page.evaluate((key) => (JSON.parse(localStorage.getItem(key) ?? '{"tickets":[]}') as { tickets: unknown[] }).tickets, TICKETS_KEY);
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
    await recordCues(page);
    await playScript(page, scriptOn(seed), MS);
    // Its ticket was in the pool: the start went straight to the countdown, with no ranking cue.
    const cues = await cuesShown(page);
    expect(cues).toContain('3');
    expect(cues).not.toContain('ranking…');
    await expect(page.getByTestId('result-board')).toHaveText('#1', { timeout: 15000 });
    const runs = (await fakeState(page)).runs;
    expect(runs).toHaveLength(1);
    expect(runs[0].summary.seed).toBe(seed);
    expect(runs[0].verified).toBe(true);
    expect(runs[0].logPath).not.toBeNull();
  });

  test('a leaderboard open in another tab shows the ranked run once it is verified, without a reload', async ({ page, context }) => {
    await storeSettings(page);
    await useFake(page, signedIn('player'));
    await page.goto(PLAY);
    const seed = await poolSeed(page);
    await fake(page, { advance: 20000 });
    // The board in a second tab of the same browser, open (and read, empty) before the run.
    const board = await context.newPage();
    await board.goto(`/leaderboards/gridshot/${MS / 1000}`);
    await expect(board.getByTestId('lb-empty')).toBeVisible();
    // Gone if the page were loaded again.
    await board.evaluate(() => Object.defineProperty(window, '__kept', { value: true }));
    const opened = Date.now();
    await page.bringToFront();
    await playScript(page, scriptOn(seed), MS);
    await expect(page.getByTestId('result-board')).toHaveText('#1', { timeout: 15000 });
    // Read again on the play tab's word, not on the board's one-minute timer, and with no reload.
    await expect(board.getByTestId('lb-row')).toHaveCount(1, { timeout: 10000 });
    await expect(board.getByTestId('lb-row').first()).toContainText('player');
    expect(Date.now() - opened).toBeLessThan(60_000);
    expect(await board.evaluate(() => (window as { __kept?: boolean }).__kept)).toBe(true);
  });

  test.describe('share menu', () => {
    // Signed in with 15 s runs and no share sheet on the device (a test that wants one adds its own before playing).
    test.beforeEach(async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.addInitScript(() => {
        const calls: unknown[] = [];
        Object.defineProperty(window, '__shared', { value: calls });
        Object.defineProperty(Navigator.prototype, 'share', { configurable: true, value: undefined });
      });
      await storeSettings(page);
      await useFake(page, signedIn('player'));
    });

    /** A verified first run on the result. */
    async function playShared(page: Page): Promise<void> {
      await playRanked(page);
      await expect(page.getByTestId('result-board')).toHaveText('#1', { timeout: 15000 });
    }

    /** What the result's menu shares for this run, as the page builds it. */
    async function sharedRun(page: Page): Promise<ShareRun> {
      const [run] = (await fakeState(page)).runs;
      return { drill: run.summary.drill, durationMs: run.summary.durationMs, score: run.summary.score, handle: null };
    }

    const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

    test('share is an icon that opens a menu', async ({ page }) => {
      await playShared(page);
      const share = page.getByTestId('result-share');
      await expect(share).toHaveText('');
      await expect(share).toHaveAttribute('aria-label', 'share');
      await expect(share).toHaveAttribute('aria-expanded', 'false');
      await expect(page.getByRole('menu')).toHaveCount(0);
      // The icon is the theme's blue under each theme, and the menu's labels read on its panel.
      await share.click();
      await expect(share).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByRole('menuitem')).toHaveText(['X', 'Discord', 'copy link']);
      await expect(page.getByTestId('share-more')).toHaveCount(0);
      await noSentences(page);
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
        for (const read of await textContrasts(page, '[data-testid="share-menu"]')) expect(read.ratio, `${t.theme} ${read.text}`).toBeGreaterThanOrEqual(4.5);
        expect(await share.evaluate((e) => getComputedStyle(e).color), t.theme).toBe(hexRgb(declaredToken(t.theme, ACCENT_TOKEN[t.theme])));
      }
      // The message and the link are nowhere in the page but the X item's target.
      const run = await sharedRun(page);
      const text = await page.getByTestId('result').innerText();
      const link = await runUrl(page);
      expect(text).not.toContain(shareMessage(run));
      expect(text).not.toContain(link);
      const rest = await page.getByTestId('result').evaluate((root) => {
        const copy = root.cloneNode(true) as HTMLElement;
        copy.querySelector('[data-testid="share-x"]')?.removeAttribute('href');
        return copy.outerHTML;
      });
      expect(rest).not.toContain('aimVer');
      expect(rest).not.toContain(link);
    });

    test('X carries the message and the run link, in a new tab', async ({ page }) => {
      await playShared(page);
      await page.getByTestId('result-share').click();
      const x = page.getByTestId('share-x');
      const url = new URL((await x.getAttribute('href'))!);
      expect(url.origin + url.pathname).toBe('https://x.com/intent/tweet');
      expect(url.searchParams.get('text')).toBe(shareMessage(await sharedRun(page)));
      expect(url.searchParams.get('url')).toBe(await runUrl(page));
      await expect(x).toHaveAttribute('target', '_blank');
      expect(await x.getAttribute('rel')).toContain('noopener');
    });

    test('Discord copies the line, then the menu closes and the icon has focus', async ({ page }) => {
      await playShared(page);
      const share = page.getByTestId('result-share');
      await share.click();
      await page.getByTestId('share-discord').click();
      await expect(page.getByTestId('share-discord')).toHaveText('copied');
      await expect(page.getByRole('menu')).toBeVisible();
      expect(await clipboard(page)).toBe(shareLine(await sharedRun(page), await runUrl(page)));
      await expect(page.getByRole('menu')).toHaveCount(0, { timeout: 5000 });
      await expect(share).toBeFocused();
    });

    test('copy link copies the link alone', async ({ page }) => {
      await playShared(page);
      await page.getByTestId('result-share').click();
      await page.getByTestId('share-copy').click();
      await expect(page.getByTestId('share-copy')).toHaveText('copied');
      expect(await clipboard(page)).toBe(await runUrl(page));
    });

    test('more is there only where the device has a share sheet', async ({ page }) => {
      await page.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, 'share', {
          configurable: true,
          value: (d: unknown) => ((window as unknown as { __shared: unknown[] }).__shared.push(d), Promise.resolve()),
        });
      });
      await playShared(page);
      await page.getByTestId('result-share').click();
      await expect(page.getByRole('menuitem')).toHaveText(['X', 'Discord', 'copy link', 'more']);
      await page.getByTestId('share-more').click();
      const calls = () => page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared);
      await expect.poll(calls).toEqual([{ text: shareMessage(await sharedRun(page)), url: await runUrl(page) }]);
      await expect(page.getByRole('menu')).toHaveCount(0);
    });

    test("the menu's keys do not reach the play page", async ({ page }) => {
      await playShared(page);
      const share = page.getByTestId('result-share');
      const items = ['share-x', 'share-discord', 'share-copy'].map((id) => page.getByTestId(id));
      await share.click();
      await expect(items[0]).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(items[1]).toBeFocused();
      await page.keyboard.press('ArrowUp');
      await expect(items[0]).toBeFocused();
      await page.keyboard.press('ArrowUp');
      await expect(items[2]).toBeFocused();
      // R and Tab with the menu open do not restart the run.
      await page.keyboard.press('KeyR');
      await page.keyboard.press('Tab');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(page.getByTestId('result')).toBeVisible();
      await expect(share).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(items[0]).toBeFocused();
      await page.keyboard.press('KeyR');
      await expect(page.getByTestId('result')).toBeVisible();
      // Enter on Copy link copies it.
      await page.keyboard.press('ArrowUp');
      await expect(items[2]).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(items[2]).toHaveText('copied');
      expect(await clipboard(page)).toBe(await runUrl(page));
      // Escape closes the menu and stays on the result.
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(share).toBeFocused();
      await expect(page.getByTestId('result')).toBeVisible();
      expect(new URL(page.url()).pathname).toBe('/play/gridshot');
      // With focus still on the closed icon, the page's keys stay out: R and Escape do nothing.
      await page.keyboard.press('KeyR');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('result')).toBeVisible();
      expect(new URL(page.url()).pathname).toBe('/play/gridshot');
      // With focus off the icon the page's keys are back: R restarts.
      await share.evaluate((e) => (e as HTMLElement).blur());
      await page.keyboard.press('KeyR');
      await expect(page.getByTestId('result')).toHaveCount(0);
    });

    test('a press outside closes the menu and R restarts; Escape returns focus to the icon; no dead attribute', async ({ page }) => {
      await playShared(page);
      const share = page.getByTestId('result-share');
      await share.click();
      await expect(page.getByRole('menu')).toBeVisible();
      await expect(page.locator('[data-share-open]')).toHaveCount(0);
      await page.getByRole('heading', { level: 1 }).click();
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(share).not.toBeFocused();
      await page.keyboard.press('KeyR');
      await expect(page.getByTestId('result')).toHaveCount(0);
    });

    test('Escape closes the menu with focus on the icon', async ({ page }) => {
      await playShared(page);
      const share = page.getByTestId('result-share');
      await share.click();
      await expect(page.getByRole('menu')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(share).toBeFocused();
      await expect(page.locator('[data-share-open]')).toHaveCount(0);
    });

    test('a second press on the icon closes the menu and leaves it unfocused', async ({ page }) => {
      await playShared(page);
      const share = page.getByTestId('result-share');
      await share.click();
      await expect(page.getByRole('menu')).toBeVisible();
      await share.click();
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(share).not.toBeFocused();
    });

    test('the menu has a short capitalised name, and the message is never a label', async ({ page }) => {
      await playShared(page);
      await page.getByTestId('result-share').click();
      await expect(page.getByRole('menu', { name: 'share' })).toBeVisible();
      const labels = await page.getByTestId('result').locator('[aria-label]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
      expect(labels.join('|')).not.toContain('aimVer');
      await noSentences(page, 'result');
      // Neither the page text nor any attribute holds the message.
      const message = shareMessage(await sharedRun(page));
      const html = await page.getByTestId('result').evaluate((root) => {
        const copy = root.cloneNode(true) as HTMLElement;
        copy.querySelector('[data-testid="share-x"]')?.removeAttribute('href');
        return copy.outerHTML;
      });
      expect(html).not.toContain(message);
      expect(html).not.toContain('on aimVer');
    });

    test('a copy that lands after Escape shows nothing and does not reopen as copied', async ({ page }) => {
      await page.addInitScript(() => {
        let release: () => void = () => undefined;
        Object.defineProperty(window, '__release', { value: () => release() });
        Object.defineProperty(Navigator.prototype, 'clipboard', {
          configurable: true,
          value: { writeText: () => new Promise<void>((res) => (release = res)) },
        });
      });
      await playShared(page);
      const share = page.getByTestId('result-share');
      await share.click();
      await page.getByTestId('share-discord').click();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await page.evaluate(() => (window as unknown as { __release: () => void }).__release());
      await page.waitForTimeout(200);
      // Read once: a retrying assertion would pass when the stale copied timer ends.
      expect(await page.getByRole('status').innerText()).toBe('');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('share-discord')).toHaveText('Discord');
    });

    test('S opens the menu on the play result, and the keys line says so', async ({ page }) => {
      await playShared(page);
      await expect(page.locator('.keys')).toContainText('S share');
      await page.keyboard.press('KeyS');
      await expect(page.getByRole('menu')).toBeVisible();
      await expect(page.getByTestId('share-x')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
    });

    test('a clipboard that refuses never says copied', async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript(() => {
        const calls: string[] = [];
        Object.defineProperty(window, '__writes', { value: calls });
        Object.defineProperty(Navigator.prototype, 'clipboard', {
          configurable: true,
          value: { writeText: (t: string) => (calls.push(t), Promise.reject(new DOMException('denied', 'NotAllowedError'))) },
        });
      });
      await playShared(page);
      await page.getByTestId('result-share').click();
      for (const id of ['share-discord', 'share-copy']) {
        const writes = () => page.evaluate(() => (window as unknown as { __writes: string[] }).__writes.length);
        const before = await writes();
        await page.getByTestId(id).click();
        await expect.poll(writes).toBe(before + 1);
        await page.waitForTimeout(150);
        await expect(page.getByTestId(id)).not.toHaveText('copied');
        await expect(page.getByRole('menu')).toBeVisible();
      }
      expect(errors).toEqual([]);
    });
  });

  test("a verified run below the player's best has share", async ({ page }) => {
    const best: FakeRun = { ...accountRun(PROVIDER_USERS.discord, '2026-12-01T10:00:00.000Z'), verified: true };
    best.summary = { ...best.summary, durationMs: MS, score: 1e9 };
    await storeSettings(page);
    await useFake(page, { ...signedIn('player'), runs: [best] });
    await playRanked(page);
    // Ranked by the player's best, which this run does not beat: share is offered on any verified run.
    await expect(page.getByTestId('result-board')).toHaveText(/^#1/, { timeout: 15000 });
    await expect(page.getByTestId('result-share')).toHaveCount(1);
  });

  // A run far past #1 is held only on a board of 20 players or more: on fewer it counts.
  for (const [others, shown, held] of [
    [20, 'held', true],
    [19, '#1 · top 5%', false],
  ] as const) {
    test(`a run far past the #1 of a board of ${others}: ${held ? 'held' : 'counted'}`, async ({ page }) => {
      const me = signedIn('player');
      const ids = Array.from({ length: others }, (_, i) => `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`);
      const runs = ids.map((id, i) => {
        const r: FakeRun = { ...accountRun(id, `2026-12-01T10:00:${String(i).padStart(2, '0')}.000Z`), verified: true };
        r.summary = { ...r.summary, durationMs: MS, score: 1 };
        return r;
      });
      await storeSettings(page);
      await useFake(page, {
        ...me,
        users: [...me.users!, ...ids.map((id) => ({ id, avatarUrl: null }))],
        profiles: [...me.profiles!, ...ids.map((id, i) => ({ ...me.profiles![0], id, handle: `other${i}` }))],
        runs,
      });
      await page.goto(PLAY);
      const seed = await poolSeed(page);
      await fake(page, { advance: 20000 });
      await playScript(page, scriptOn(seed), MS);
      await expect(page.getByTestId('result-board')).toHaveText(shown, { timeout: 15000 });
      await expect(page.getByTestId('result-share')).toHaveCount(held ? 0 : 1);
      const mine = (await fakeState(page)).runs.find((r) => r.summary.seed === seed);
      expect(mine).toMatchObject({ verified: true, held });
    });
  }

  test('an empty pool: the start waits for its board\'s ticket, ranking… on the stage, then the run is ranked', async ({ page }) => {
    await storeSettings(page);
    await useFake(page, { ...signedIn('player'), ticketsHeld: true });
    await page.goto(PLAY);
    // Signed in, and the board's top-up asked for: minted, its answer held, the pool empty.
    await expect.poll(async () => (await fakeState(page)).mints.length).toBe(1);
    expect(await pooled(page)).toEqual([]);
    // The run is sent as soon as it ends: the fake's clock moves past the ticket's length first.
    await fake(page, { advance: 20000 });
    // The answer goes out once the stage shows the cue. The ticket's seed is not known here, so the
    // script is any run's: it is ranked whatever it scores.
    await recordCues(page, { ticketsHeld: false });
    await playScript(page, scriptOn(1), MS);
    expect((await cuesShown(page)).slice(0, 2)).toEqual(['ranking…', '3']);
    await expect(page.getByTestId('result-board')).toHaveText('#1', { timeout: 15000 });
    const [run] = (await fakeState(page)).runs;
    expect(run).toMatchObject({ verified: true, held: false });
    // Played on the ticket's seed, not the test's.
    expect(run.summary.seed).not.toBe(1);
  });

  test('a ticket held past 2 s: the run plays unranked, and its result says so', async ({ page }) => {
    await storeSettings(page);
    await useFake(page, { ...signedIn('player'), ticketsHeld: true });
    await page.goto(PLAY);
    await expect.poll(async () => (await fakeState(page)).mints.length).toBe(1);
    await recordCues(page);
    // No ticket within the wait: the run plays on the test seed.
    const { clicked, sent } = await playScript(page, scriptOn(1), MS);
    expect(sent - clicked).toBeGreaterThanOrEqual(TICKET_WAIT_MS - 5);
    expect((await cuesShown(page)).slice(0, 2)).toEqual(['ranking…', '3']);
    await expect(page.getByTestId('result-board')).toHaveText('unranked');
    await expect(page.getByTestId('result-share')).toHaveCount(0);
    await expect(page.locator('.keys')).not.toContainText('share');
    await noSentences(page);
    await expect.poll(async () => (await localRuns(page)).map((r) => r.seed)).toEqual([1]);
    // It goes up as an unranked summary; nothing is submitted.
    await expect.poll(async () => (await fakeState(page)).runs.map((r) => [r.summary.seed, r.verified]), { timeout: 15000 }).toEqual([[1, false]]);
    expect((await fakeState(page)).submissions).toEqual([]);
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
    // Every backend call takes 5 s here and the queue sends one job at a time: a submit queued behind
    // a card and a settings doc (10 s each: the session read, then the call) and then its own 10 s
    // lands at 30 s or more. The limit covers what the test declares: the run (MS, 15 s) and its
    // start countdown (3 s), the 40 s wait for the board below, and 32 s for the page load, the
    // ticket pool, the score check and the `checking` check.
    test.setTimeout(MS + 3000 + 40_000 + 32_000);
    await storeSettings(page);
    await useFake(page, signedIn('player'));
    await page.goto(PLAY);
    const seed = await poolSeed(page);
    await fake(page, { set: { delayMs: 5000 }, advance: 20000 });
    const { sent } = await playScript(page, scriptOn(seed), MS);
    // The page's own clock from the run's last event to its score on screen.
    const shown = await page.waitForFunction(() => document.querySelector('[data-testid="result-score"]') !== null && performance.now());
    expect((await shown.jsonValue()) as number - sent).toBeLessThan(2000);
    await expect(page.getByTestId('result-board')).toHaveText('checking');
    // Still queued: no share until the run counts.
    await expect(page.getByTestId('result-share')).toHaveCount(0);
    await expect(page.locator('.keys')).not.toContainText('share');
    await expect(page.getByTestId('result-board')).toHaveText('#1', { timeout: 40000 });
    await expect(page.getByTestId('result-share')).toHaveCount(1);
  });

  test('a cold load, the account still being read past 2 s: the start waits 2 s, then the run plays unranked, and says so', async ({ page }) => {
    await storeSettings(page);
    await useFake(page, { ...signedIn('player'), delayMs: 5000 });
    await page.goto(PLAY);
    await recordCues(page);
    // A session is held, but every answer takes 5 s: the account is read neither within the start's
    // 2 s nor by the run's end. The page's own clock from the click to the whole run sent: the 2 s.
    const { clicked, sent } = await playScript(page, scriptOn(1), MS);
    expect(sent - clicked).toBeGreaterThanOrEqual(TICKET_WAIT_MS - 5);
    expect(sent - clicked).toBeLessThan(TICKET_WAIT_MS + 1000);
    expect((await cuesShown(page)).slice(0, 2)).toEqual(['ranking…', '3']);
    await expect(page.getByTestId('result-board')).toHaveText('unranked');
    await noSentences(page);
    await expect.poll(async () => (await localRuns(page)).map((r) => r.seed)).toEqual([1]);
    // Once the account is read, the run goes up as an unranked summary; nothing is submitted.
    await fake(page, { set: { delayMs: 0 } });
    await expect.poll(async () => (await fakeState(page)).runs.map((r) => [r.summary.seed, r.verified]), { timeout: 30000 }).toEqual([[1, false]]);
    expect((await fakeState(page)).submissions).toEqual([]);
  });

  test('a cold load, the account read within the 2 s: the start waits for it, then for its ticket, and the run is ranked', async ({ page }) => {
    await storeSettings(page);
    // The profile read held, so the account stays unread until the stage shows the cue; the tickets
    // answer held until its mint is recorded.
    await useFake(page, { ...signedIn('player'), stalled: ['ownProfile'], ticketsHeld: true });
    await page.goto(PLAY);
    await recordCues(page, { stalled: [] });
    await releaseTicketsOnMint(page);
    // Unread before the click: nothing asked for.
    expect((await fakeState(page)).mints).toEqual([]);
    const { clicked, sent } = await playScript(page, scriptOn(1), MS);
    expect(sent - clicked).toBeLessThan(TICKET_WAIT_MS);
    expect((await cuesShown(page)).slice(0, 2)).toEqual(['ranking…', '3']);
    await expect(page.getByTestId('result-board')).toHaveText('#1', { timeout: 15000 });
    const state = await fakeState(page);
    // The pool's three, asked for once the account was read at the start (the run's end asks for one more).
    expect(state.mints[0]).toMatchObject({ drill: 'gridshot', durationMs: MS, count: 3 });
    expect(state.runs).toHaveLength(1);
    expect(state.runs[0]).toMatchObject({ verified: true, held: false });
    // Played on the ticket's seed, not the test's.
    expect(state.runs[0].summary.seed).not.toBe(1);
  });

  test('an offline run is sent after a reload', async ({ page }) => {
    await storeSettings(page);
    await useFake(page, signedIn('player'));
    await page.goto(PLAY);
    const seed = await poolSeed(page);
    await fake(page, { set: { offline: true }, advance: 20000 });
    await playScript(page, scriptOn(seed), MS);
    await expect(page.getByTestId('result-board')).toHaveText('waiting');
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

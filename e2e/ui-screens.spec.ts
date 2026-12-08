import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { FIXTURE_NOW, fixtureState } from '../src/account/fake/fixtures';
import { counted, ranked, seasonStandings, type FakeState } from '../src/account/fake/state';
import { periodStart } from '../src/account/periods';
import { sessionRecord, type FinderEstimate } from '../src/finder';
import { BUILTIN_PRESETS } from '../src/preset';
import { DEFAULT_SETTINGS, PRESETS_KEY, type FinderSession, type Settings } from '../src/store';
import { newPreset } from '../src/app/custom/logic';
import { DARK_THEME_KEY, LIGHT_THEME_KEY, MODE_KEY, themeAttr } from '../src/app/mode';
import { resolveParams, type RunConfig } from '../src/sim';
import { TICKETS_KEY } from '../src/sync/tickets';
import { SEASONS_NOW, asPlayer, drawnImage, signedIn, useFake, withJanuaryRuns } from './account';
import { PLAYERS, URL as FINDER_URL, drive, scriptSession, withSettings } from './finder-script';
import { CLICK_TO_START, THEMES, playScript } from './helpers';
import { K, microEvs, scriptFor } from './scripts';
import { profileSeasons } from '../src/app/u/logic';
import { openHistory, playlistWithLogs, runWithLog, seedHistory, summary } from './history-seed';

// Screenshots of every page for the design critique, not assertions: skipped unless SCREENS names the
// directory to write them to. Each state is shot whole at 1440 x 900 and 390 x 844, in the dark mode
// (ice, the default) as `<SCREENS>/<page>-<state>-<width>.png` and in the light mode (frost) under
// `<SCREENS>/light/` with the same name. Nothing may scroll sideways at either width (a soft check, so
// one bad page does not stop the others). The account pages run at the fixture's clock.

const DIR = process.env.SCREENS;
test.skip(!DIR, 'set SCREENS to a directory to write page screenshots');
test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
test.describe.configure({ mode: 'parallel' });

const WIDTHS = [
  [1440, 900],
  [390, 844],
] as const;
const MODES = ['dark', 'light'] as const;

test.beforeAll(() => {
  fs.mkdirSync(path.join(DIR!, 'light'), { recursive: true });
});

/** Shows the page in a mode now, as the navbar's toggle would: stored, marked on <html>, and told to every subscriber. */
async function showMode(page: Page, mode: (typeof MODES)[number]): Promise<void> {
  await page.evaluate(
    ([key, m]) => {
      localStorage.setItem(key, m);
      if (m === 'light') document.documentElement.setAttribute('data-mode', 'light');
      else document.documentElement.removeAttribute('data-mode');
      window.dispatchEvent(new StorageEvent('storage', { key }));
    },
    [MODE_KEY, mode] as const,
  );
}

/**
 * Waits until the page is drawn as it will stay: its fonts loaded, every image that is loading or loaded
 * (a lazy one outside the viewport has not started and is left) and every CSS background (the home
 * stills) decoded, then two frames, so a resize's layout and the observers it wakes (the mouse
 * name's height) have run and painted.
 */
async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const urls = new Set<string>();
    for (const el of document.querySelectorAll('body *')) {
      for (const pseudo of [null, '::before', '::after']) {
        for (const m of getComputedStyle(el, pseudo).backgroundImage.matchAll(/url\("?([^")]+)"?\)/g)) urls.add(m[1]);
      }
    }
    const decode = (img: HTMLImageElement) => img.decode().catch(() => undefined);
    await Promise.all([
      // A lazy image outside the viewport never starts loading, so waiting on it never ends (the board's flags
      // and avatars, below the fold); one in view does start, and is waited for.
      ...Array.from(document.images)
        .filter((img) => {
          if (img.loading !== 'lazy' || img.complete) return true;
          const box = img.getBoundingClientRect();
          return box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
        })
        .map(decode),
      ...Array.from(urls, (u) => {
        const img = new Image();
        img.src = u;
        return decode(img);
      }),
    ]);
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}

/** The page in both modes at both widths, whole. `<page>-<state>` names it. */
async function shoot(page: Page, name: string): Promise<void> {
  // The dev server's indicator is not the page.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.waitForLoadState('load');
  for (const mode of MODES) {
    await showMode(page, mode);
    for (const [w, h] of WIDTHS) {
      await page.setViewportSize({ width: w, height: h });
      await settle(page);
      const file = mode === 'dark' ? path.join(DIR!, `${name}-${w}.png`) : path.join(DIR!, 'light', `${name}-${w}.png`);
      await page.screenshot({ path: file, fullPage: true });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect.soft(over, `${name} (${mode}) at ${w} scrolls sideways`).toBeLessThanOrEqual(0);
    }
  }
  await showMode(page, 'dark');
  await page.setViewportSize({ width: 1440, height: 900 });
}

const base = (): FakeState => fixtureState(FIXTURE_NOW);

/** Opens `url` with the page's clock pinned to the fixture's. */
async function openAt(page: Page, url: string): Promise<void> {
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.goto(url);
}

const valorant: Partial<Settings> = { gameId: 'valorant' };

// Home

test('home', async ({ page }) => {
  await useFake(page, asPlayer(base(), 'demo'));
  await withSettings(page, valorant);
  await openAt(page, '/');
  await expect(page.getByTestId('week-place')).toHaveCount(3);
  await expect(page.getByTestId('rank-gridshot')).toBeVisible();
  await shoot(page, 'home-signedin');
  await page.evaluate(() => window.__aimverFake!.set({ session: null }));
  await openAt(page, '/');
  await expect(page.locator('nav').getByRole('link', { name: 'sign in' })).toBeVisible();
  await shoot(page, 'home-signedout');
});

// Every theme's home at 1440, and the light themes past frost (whose stills' inversion keys on
// data-mode) at 390 too: `<SCREENS>/themes/home-<theme>-<width>.png`, the palette button's panel open.

test('home in every theme', async ({ page }) => {
  await useFake(page, asPlayer(base(), 'demo'));
  await withSettings(page, valorant);
  await openAt(page, '/');
  await expect(page.getByTestId('week-place')).toHaveCount(3);
  await expect(page.getByTestId('rank-gridshot')).toBeVisible();
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.waitForLoadState('load');
  fs.mkdirSync(path.join(DIR!, 'themes'), { recursive: true });
  for (const t of THEMES) {
    // shown as the palette button shows it: stored, marked on <html>, and told to every subscriber
    await page.evaluate(
      ([mode, key, theme, attr, modeKey]) => {
        localStorage.setItem(modeKey, mode);
        localStorage.setItem(key, theme);
        const html = document.documentElement;
        if (mode === 'light') html.setAttribute('data-mode', 'light');
        else html.removeAttribute('data-mode');
        if (attr === null) html.removeAttribute('data-theme');
        else html.setAttribute('data-theme', attr);
        window.dispatchEvent(new StorageEvent('storage', { key }));
      },
      [t.mode, t.mode === 'dark' ? DARK_THEME_KEY : LIGHT_THEME_KEY, t.theme, themeAttr(t.theme), MODE_KEY] as const,
    );
    const widths = t.theme === 'paper' || t.theme === 'mint' ? WIDTHS : WIDTHS.slice(0, 1);
    for (const [w, h] of widths) {
      await page.setViewportSize({ width: w, height: h });
      await settle(page);
      await page.screenshot({ path: path.join(DIR!, 'themes', `home-${t.theme}-${w}.png`), fullPage: true });
      // the panel over the page's foot, at the screen's size
      await page.getByTestId('footer-theme').click();
      await expect(page.getByTestId('theme-pop')).toBeVisible();
      await page.getByTestId('theme-pop').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(DIR!, 'themes', `home-${t.theme}-${w}-palette.png`) });
      await page.keyboard.press('Escape');
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
});

// Finder

/** A first session of a scripted player, as the page saves it, with its result scaled by `scale`. */
function finderRecord(player: keyof typeof PLAYERS, id: string, at: string, over: { dpi?: number; scale?: number } = {}): FinderSession {
  const s = scriptSession(PLAYERS[player]);
  const mouse = DEFAULT_SETTINGS.mice[0];
  const rec = sessionRecord(s.progress, { id, at, mouseId: mouse.id, dpi: over.dpi ?? mouse.dpi, gameId: 'valorant' });
  const r = s.expected!;
  const k = over.scale ?? 1;
  const scaled: FinderEstimate = { ...r, cm360: r.cm360 * k, low: r.low * k, high: r.high * k, testedMin: r.testedMin * k, testedMax: r.testedMax * k };
  rec.result = scaled;
  return rec;
}

/** Stores finder sessions straight into the finder's database, creating its stores as the app would. Reload to read them. */
async function storeFinder(page: Page, sessions: readonly FinderSession[]): Promise<void> {
  await page.evaluate(
    (list) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('aimver-finder', 1);
        req.onupgradeneeded = () => {
          for (const name of ['sessions', 'logs']) {
            if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: 'id' });
          }
        };
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('sessions', 'readwrite');
          for (const s of list) tx.objectStore('sessions').put(s);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    sessions,
  );
}

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

test('finder dashboard', async ({ page }) => {
  await withSettings(page, valorant);
  await page.goto(FINDER_URL);
  await expect(page.getByTestId('finder-go')).toBeEnabled();
  await shoot(page, 'finder-dashboard-empty');
  // Three of this setup and one at another dpi (dimmed, not plotted).
  await storeFinder(page, [
    finderRecord('found', 'f1', minutesAgo(3000), { scale: 1.16 }),
    finderRecord('found', 'f2', minutesAgo(1500), { dpi: 1600, scale: 1.4 }),
    finderRecord('found', 'f3', minutesAgo(40), { scale: 1.07 }),
    finderRecord('found', 'f4', minutesAgo(5)),
  ]);
  await page.reload();
  await expect(page.getByTestId('finder-graph').getByTestId('finder-point')).toHaveCount(3);
  await shoot(page, 'finder-dashboard-three');
});

test('finder dashboard, mixed results', async ({ page }) => {
  await withSettings(page, valorant);
  await page.goto(FINDER_URL);
  await expect(page.getByTestId('finder-go')).toBeEnabled();
  // found, another dpi, an edge, then a flat: each band a run of one.
  await storeFinder(page, [
    finderRecord('found', 'm1', minutesAgo(4000), { scale: 1.1 }),
    finderRecord('found', 'm2', minutesAgo(3000), { dpi: 1600 }),
    finderRecord('edge', 'm3', minutesAgo(1500)),
    finderRecord('flat', 'm4', minutesAgo(30)),
  ]);
  await page.reload();
  await expect(page.getByTestId('finder-graph').getByTestId('finder-point')).toHaveCount(3);
  await shoot(page, 'finder-dashboard-mixed');
});

for (const state of ['found', 'flat', 'edge'] as const) {
  test(`finder result ${state}`, async ({ page }) => {
    const s = scriptSession(PLAYERS[state]);
    await withSettings(page, valorant);
    await page.goto(FINDER_URL);
    await drive(page, s.steps);
    await page.getByTestId('finder-go').click();
    await expect(page.getByTestId('finder-result')).toHaveAttribute('data-state', state, { timeout: 20000 });
    await shoot(page, `finder-result-${state}`);
  });
}

// Settings

for (const tab of ['general', 'sens', 'mouse', 'crosshair', 'display', 'sound'] as const) {
  test(`settings ${tab}`, async ({ page }) => {
    const mice = tab === 'mouse' ? [DEFAULT_SETTINGS.mice[0], { id: 'mouse-2', name: 'Logitech G Pro X Superlight 2 Dex', dpi: 1600 }] : DEFAULT_SETTINGS.mice;
    await withSettings(page, { ...valorant, mice });
    await page.goto(`/settings?tab=${tab}`);
    await expect(page.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.panel').first()).not.toHaveText('-');
    await shoot(page, `settings-${tab}`);
  });
}

// Account

const PROVIDER = 'https://cdn.discordapp.com/avatars/1/provider.png';
const AVATAR = path.join(__dirname, 'fixtures', 'avatar.png');

test('account sign in', async ({ page }) => {
  await useFake(page, base());
  await openAt(page, '/account');
  await expect(page.getByTestId('account').getByRole('button', { name: 'sign in with Discord', exact: true })).toBeVisible();
  await shoot(page, 'account-signin');
});

test('account editor', async ({ page }) => {
  // Shown by the <img>, but blocked to the copy's `cors` fetch (src/account/adoptAvatar.ts), so the
  // provider's picture stays and the upload's slot is free. Playwright's fulfil adds a CORS header
  // echoing the page when none is given, so this one names another origin.
  await page.route('https://cdn.discordapp.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': 'https://elsewhere.example' }, body: fs.readFileSync(AVATAR) }),
  );
  await useFake(
    page,
    signedIn('player', {
      avatarUrl: PROVIDER,
      bio: 'flicks, tracking and the odd 1v5',
      country: 'se',
      socials: { x: 'player_aim', twitch: 'player', kovaaks: '76561198000000000', website: 'https://demo.gg/' },
    }),
  );
  await openAt(page, '/account');
  const picker = page.getByTestId('avatar-picker');
  await expect(picker).toBeVisible();
  await expect(picker.getByTestId('avatar-reset')).toHaveCount(0);
  await shoot(page, 'account-avatarprovider');
  const image = await drawnImage(page, 'image/png', 512, 512);
  await picker.getByTestId('avatar-file').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: image });
  await expect(picker.getByTestId('avatar-reset')).toHaveText('remove');
  await shoot(page, 'account-avatarcustom');
});

// Profile

/** The head drawn and the page's own reads answered: the activity's total and the recent runs shown (both fixture players have runs). */
async function profileLoaded(page: Page): Promise<void> {
  await expect(page.getByTestId('profile-head')).toBeVisible();
  await expect(page.getByTestId('heatmap-readout')).toBeVisible();
  await expect(page.getByTestId('recent-row').first()).toBeVisible();
}

test('profile', async ({ page }) => {
  const state = base();
  state.profiles[40] = { ...state.profiles[40], setup: { mouse: 'superlight 2', dpi: 800, cm360: 41.6, gameId: 'cs2' }, finder: { state: 'found', cm360: 40.9 } };
  const other = state.profiles[40].handle;
  await useFake(page, asPlayer(state, 'demo'));
  await openAt(page, '/u/demo');
  await profileLoaded(page);
  await shoot(page, 'profile-own');
  await openAt(page, `/u/${other}`);
  await profileLoaded(page);
  await shoot(page, 'profile-other');
});

// Leaderboard

test('leaderboard', async ({ page }) => {
  const state = base();
  const all = ranked(counted(state), { drill: 'gridshot', durationMs: 30000 }, periodStart('all', new Date(FIXTURE_NOW)));
  await useFake(page, state);
  await openAt(page, '/leaderboards/gridshot/30');
  await expect(page.getByTestId('lb-row').first()).toBeVisible();
  await shoot(page, 'leaderboard-filled');
  await openAt(page, '/leaderboards/clusters/150?period=today');
  await expect(page.getByTestId('lb-empty')).toBeVisible();
  await shoot(page, 'leaderboard-empty');
  await page.evaluate((id) => window.__aimverFake!.set({ session: id }), all[104].userId);
  await openAt(page, '/leaderboards/gridshot/30');
  await expect(page.getByTestId('lb-pinned')).toBeVisible();
  await shoot(page, 'leaderboard-pinned');
});

// History

const HOUR = 3_600_000;
const ago = (h: number) => new Date(Date.now() - h * HOUR).toISOString();

test('history', async ({ page }) => {
  await page.goto('/history');
  await expect(page.getByTestId('hist-runs')).toHaveText('0');
  await expect(page.getByTestId('hist-empty')).toHaveText('no runs');
  await shoot(page, 'history-empty');
  await page.getByRole('tab', { name: 'custom', exact: true }).click();
  await expect(page.getByTestId('hist-nopreset')).toHaveText('no presets');
  await shoot(page, 'history-empty-playlists');

  const warmup = BUILTIN_PRESETS.find((p) => p.id === 'builtin-warmup')!;
  const scores = [2610, 2790, 2720, 2950, 3010, 2980, 3150, 3240];
  const grid = scores.map((score, i) => summary({ id: `g${i}`, at: ago(24 * (8 - i) + 3), score, hits: 80 + i, shots: 92 + i, accuracy: (80 + i) / (92 + i) }));
  const logged = runWithLog('g-log', ago(2), 'gridshot', 30000);
  const flicks = runWithLog('f1', ago(1.5), 'flicks', 15000);
  const pl = playlistWithLogs('pl', ago(0.5), warmup);
  await seedHistory(page, {
    runs: [...grid, logged.run, flicks.run, summary({ id: 't1', at: ago(1), drill: 'tracking', durationMs: 60000, score: 71.24, hits: 0, shots: 0, accuracy: 0 }), ...pl.runs],
    logs: [{ id: 'g-log', log: logged.log }, { id: 'f1', log: flicks.log }, ...pl.logs],
    playlists: [pl.result],
  });
  await openHistory(page);
  await expect(page.getByTestId('hist-row').first()).toBeVisible();
  await shoot(page, 'history-seeded');
});

// Custom

test('custom', async ({ page }) => {
  await page.goto('/custom');
  await expect(page.getByTestId('preset-row')).toHaveCount(BUILTIN_PRESETS.length);
  await shoot(page, 'custom-empty');
  const mine = [
    { ...newPreset('a0000000-0000-4000-8000-000000000001', '2026-12-01T10:00:00.000Z'), name: 'flick warmup' },
    { ...newPreset('a0000000-0000-4000-8000-000000000002', '2026-12-02T10:00:00.000Z'), name: 'tracking long' },
  ];
  await page.evaluate(([key, v]) => localStorage.setItem(key, v), [PRESETS_KEY, JSON.stringify(mine)] as const);
  await page.reload();
  await expect(page.getByTestId('preset-row')).toHaveCount(BUILTIN_PRESETS.length + mine.length);
  await shoot(page, 'custom-presets');
});

// Privacy and an address no page answers

test('privacy', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page.getByTestId('privacy')).toBeVisible();
  await shoot(page, 'privacy-default');
});

test('not found', async ({ page }) => {
  await page.goto('/no-such-page');
  await expect(page.getByTestId('not-found')).toBeVisible();
  await shoot(page, 'notfound-default');
});

// Quick wins: the converter, past seasons, a profile with seasons, the result's share and unranked
// labels, the ranking cue, the settings pickers, home at a mid width, and the themed pages.

test('convert linked', async ({ page }) => {
  await page.goto('/convert?game=cs2&sens=1.2&dpi=400');
  await expect(page.getByTestId('convert-cm360')).toHaveText('86.6');
  await shoot(page, 'convert-linked');
});

test('convert bad', async ({ page }) => {
  await page.goto('/convert?game=cs2&sens=abc&dpi=400');
  await expect(page.getByTestId('convert-cm360')).toHaveText('-');
  await shoot(page, 'convert-bad');
});

test('past seasons', async ({ page }) => {
  await useFake(page, base());
  await openAt(page, '/leaderboards/seasons');
  await expect(page.locator('.state-empty')).toHaveText('no seasons');
  await shoot(page, 'seasons-empty');
});

test('past seasons filled', async ({ page }) => {
  await useFake(page, withJanuaryRuns(base()));
  await page.clock.setFixedTime(SEASONS_NOW);
  await page.goto('/leaderboards/seasons');
  await expect(page.getByTestId('season')).toHaveCount(2);
  await shoot(page, 'seasons-filled');
});

test('profile with seasons', async ({ page }) => {
  const state = withJanuaryRuns(base());
  const rows = seasonStandings(state, Date.parse(SEASONS_NOW)).map((r) => {
    const p = state.profiles.find((x) => x.id === r.userId)!;
    return { month: r.month, board: r.board, rank: r.rank, userId: r.userId, handle: p.handle, avatarUrl: p.avatarUrl, score: r.score };
  });
  const who = state.profiles.find((p) => profileSeasons(rows, p.id).length > 1)!;
  await useFake(page, state);
  await page.clock.setFixedTime(SEASONS_NOW);
  await page.goto(`/u/${who.handle}`);
  await expect(page.getByTestId('profile-seasons')).toBeVisible();
  await expect(page.getByTestId('heatmap-readout')).toBeVisible();
  await shoot(page, 'profile-seasons');
});

test('settings display with the pickers', async ({ page }) => {
  await page.goto('/settings?tab=display');
  await expect(page.getByTestId('display-dark-theme-ice')).toBeVisible();
  await page.getByTestId('display-dark-theme-ember').click();
  await page.getByTestId('display-light-theme-paper').click();
  await shoot(page, 'settings-display-pickers');
});

test('home at 1024', async ({ page }) => {
  await useFake(page, asPlayer(base(), 'demo'));
  await withSettings(page, valorant);
  await openAt(page, '/');
  await expect(page.getByTestId('rank-gridshot')).toBeVisible();
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  for (const mode of MODES) {
    await showMode(page, mode);
    await page.setViewportSize({ width: 1024, height: 768 });
    await settle(page);
    await page.screenshot({ path: path.join(DIR!, mode === 'dark' ? 'home-1024.png' : 'light/home-1024.png'), fullPage: true });
  }
});

/** Home and past seasons in ember (dark) and paper (light), the palette button closed and open, at both widths: `<SCREENS>/themes/<page>-<theme>-<width>[-palette].png`. */
for (const t of THEMES.filter((x) => x.theme === 'ember' || x.theme === 'paper')) {
  for (const [name, url] of [['home', '/'], ['seasons', '/leaderboards/seasons']] as const) {
    test(`${name} in ${t.theme}`, async ({ page }) => {
      fs.mkdirSync(path.join(DIR!, 'themes'), { recursive: true });
      await useFake(page, withJanuaryRuns(asPlayer(base(), 'demo')));
      await page.addInitScript(
        ([mode, dk, lk, theme, modeKey]) => {
          localStorage.setItem(modeKey, mode);
          localStorage.setItem(mode === 'dark' ? dk : lk, theme);
        },
        [t.mode, DARK_THEME_KEY, LIGHT_THEME_KEY, t.theme, MODE_KEY] as const,
      );
      await page.clock.setFixedTime(SEASONS_NOW);
      await page.goto(url);
      await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
      if (name === 'seasons') await expect(page.getByTestId('season')).toHaveCount(2);
      else await expect(page.getByTestId('rank-gridshot')).toBeVisible();
      for (const [w, h] of WIDTHS) {
        await page.setViewportSize({ width: w, height: h });
        await settle(page);
        await page.screenshot({ path: path.join(DIR!, 'themes', `${name}-${t.theme}-${w}.png`), fullPage: true });
        await page.getByTestId('footer-theme').click();
        await expect(page.getByTestId('theme-pop')).toBeVisible();
        await page.getByTestId('theme-pop').scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(DIR!, 'themes', `${name}-${t.theme}-${w}-palette.png`) });
        await page.keyboard.press('Escape');
      }
    });
  }
}

// The play stage and the result, on the fake's tickets: a ranked run's `share`, a start waiting for its
// ticket (`ranking…`), and a run that played unranked.

const RUN_MS = 15000;

async function storeRunSettings(page: Page): Promise<void> {
  const value = JSON.stringify({ ...DEFAULT_SETTINGS, durationMs: RUN_MS, start: 'countdown' });
  await page.addInitScript(([key, v]) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, v);
  }, ['aimver.settings.v1', value] as const);
}

test('result with share', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'share', { value: undefined, configurable: true }));
  await storeRunSettings(page);
  await useFake(page, signedIn('player'));
  await page.goto('/play/gridshot?e2e=1');
  const handle = await page.waitForFunction(
    (key) => {
      const pool = JSON.parse(localStorage.getItem(key) ?? 'null') as { tickets: { ticket: { seed: number } }[] } | null;
      return pool && pool.tickets.length > 0 ? pool.tickets[0].ticket.seed : null;
    },
    TICKETS_KEY,
    { timeout: 15000 },
  );
  const seed = (await handle.jsonValue()) as number;
  const cfg: RunConfig = { drill: 'gridshot', seed, durationMs: RUN_MS, degPerCount: K, params: resolveParams('gridshot') };
  await page.evaluate(() => window.__aimverFake!.advance(20000));
  await playScript(page, microEvs(scriptFor(cfg).evs), RUN_MS);
  await expect(page.getByTestId('result-board')).toHaveText(/^#1/, { timeout: 15000 });
  await expect(page.getByTestId('result-share')).toHaveText('');
  await expect(page.getByTestId('result-share')).toHaveAttribute('aria-label', 'share');
  await page.getByTestId('result-share').click();
  await expect(page.getByTestId('share-copy')).toBeVisible();
  await shoot(page, 'result-share');
});

for (const [w, h] of WIDTHS) {
  test(`play stage ranking cue at ${w}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await storeRunSettings(page);
    await useFake(page, { ...signedIn('player'), ticketsHeld: true });
    await page.goto('/play/gridshot?e2e=1');
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
    await expect(page.getByText(CLICK_TO_START)).toBeVisible();
    await page.waitForFunction(() => window.__aimverFake!.get().mints.length === 1);
    await page.evaluate(() => (document.querySelector('[data-testid="overlay"]') as HTMLElement).click());
    await expect(page.getByTestId('start-cue')).toHaveText('ranking…');
    await page.screenshot({ path: path.join(DIR!, `play-ranking-${w}.png`) });
  });
}

test('result unranked', async ({ page }) => {
  await storeRunSettings(page);
  await useFake(page, { ...signedIn('player'), ticketsHeld: true });
  await page.goto('/play/gridshot?e2e=1');
  await page.waitForFunction(() => window.__aimverFake?.get().mints.length === 1);
  const cfg: RunConfig = { drill: 'gridshot', seed: 1, durationMs: RUN_MS, degPerCount: K, params: resolveParams('gridshot') };
  await playScript(page, microEvs(scriptFor(cfg).evs), RUN_MS);
  await expect(page.getByTestId('result-board')).toHaveText('unranked');
  await shoot(page, 'result-unranked');
});

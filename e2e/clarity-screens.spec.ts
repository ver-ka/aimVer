import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  readyAccountEditor,
  readyBadgePicker,
  readyBoard,
  readyCheck,
  readyClaim,
  readyConvert,
  readyCustomList,
  readyDaily,
  readyDailyLost,
  readyDailyNew,
  readyDailyOut,
  readyDailyPast,
  readyDailyResult,
  readyDailyUnranked,
  readyDeleteArmed,
  readyEditor,
  readyFinderCheck,
  readyFinderDashboard,
  readyHomeDaily,
  readyFinderNoMatch,
  readyFinderResult,
  readyLeaderboardBadges,
  readyLeaderboardBadgesPhone,
  readyPlaylistResult,
  readyProfile,
  readyProfileBadges,
  readyResult,
  readyRunPage,
  readySeasons,
  readySignIn,
} from './clarity-play';
import { readyRoomArcade, readyRoomCountdown, readyRoomFull, readyRoomKickArmed, readyRoomKicked, readyRoomLocked, readyRoomLive, readyRoomLobby, readyRoomPeek, readyRoomResults, readyRoomWatch, readyRooms, readyRoomsBusy } from './rooms';
import { BUILTIN_PRESETS } from '../src/preset';
import { openHistory, playlistWithLogs, seedHistory, summary } from './history-seed';
import { SHEET_THEMES, withStart, withTheme, withoutDevIndicator } from './helpers';

// The owner sheet: a screenshot of every screen of the clarity pass in ice (dark) and frost (light), as
// `<SCREENS>/<theme>/<name>.png`. Not assertions: skipped unless SCREENS names a directory. Each screen
// task adds its screens to the list.

const DIR = process.env.SCREENS;
test.skip(!DIR, 'set SCREENS to a directory to write the clarity sheet');
test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });

const HOUR = 3_600_000;
const ago = (h: number) => new Date(Date.now() - h * HOUR).toISOString();

/** A history with a few days of gridshot and two warm-up playlists: the graph has all three series. */
async function readyHistory(page: Page, tab: 'gridshot' | 'custom'): Promise<void> {
  const scores = [2610, 2790, 2720, 2950, 3010, 2980, 3150, 3240, 3100, 3300, 3220, 3410];
  const runs = scores.map((score, i) => summary({ id: `g${i}`, at: ago(24 * (scores.length - i) + 3), score, hits: 80 + i, shots: 92 + i, accuracy: (80 + i) / (92 + i) }));
  const pls = [playlistWithLogs('pl1', ago(30), BUILTIN_PRESETS[0], 11), playlistWithLogs('pl2', ago(5), BUILTIN_PRESETS[0], 12)];
  await seedHistory(page, { runs: [...runs, ...pls.flatMap((p) => p.runs)], logs: pls.flatMap((p) => p.logs), playlists: pls.map((p) => p.result) });
  await openHistory(page);
  await page.getByRole('tab', { name: tab, exact: true }).click();
  if (tab === 'gridshot') await page.getByTestId('hist-options').getByRole('button', { name: '30', exact: true }).click();
  await page.getByTestId('hist-legend').waitFor();
  await page.waitForTimeout(200);
}

const CLARITY_SCREENS: { name: string; path: string; ready: (page: Page) => Promise<void>; selector: string }[] = [
  {
    name: 'navbar',
    path: '/settings',
    ready: async (page) => {
      await page.locator('nav.nav .chip').waitFor();
    },
    selector: 'nav.nav',
  },
  {
    name: 'footer-themes',
    path: '/settings',
    ready: async (page) => {
      await page.getByTestId('footer-theme').click();
      await page.getByTestId('theme-pop').waitFor();
    },
    // the panel opens above the footer, outside its box: the whole page, so the sheet shows it
    selector: 'body',
  },
  {
    name: 'privacy',
    path: '/privacy',
    ready: async (page) => {
      await page.getByTestId('privacy').waitFor();
    },
    selector: '[data-testid=privacy]',
  },
  {
    name: 'not-found',
    path: '/no-such-page',
    ready: async (page) => {
      await page.getByTestId('not-found').waitFor();
    },
    selector: '[data-testid=not-found]',
  },
  {
    name: 'home',
    path: '/',
    ready: async (page) => {
      await expect(page.getByTestId('stage')).toBeVisible();
      await expect(page.getByTestId('drill-bar')).toBeVisible();
      await expect(page.getByTestId('home-bottom')).toBeVisible();
      // the page fades when idle: a pointer on it keeps the chrome at full ink while it is read
      await page.mouse.move(600, 300);
    },
    selector: 'html',
  },
  {
    name: 'funbox',
    path: '/funbox',
    ready: async (page) => {
      await expect(page.getByTestId('funbox-twist')).toHaveCount(7);
      await page.getByTestId('funbox-twist').nth(4).click();
    },
    selector: 'html',
  },
  {
    name: 'flashlight-run',
    path: '/play/gridshot?e2e=1&seed=1&ms=60000&twist=flashlight',
    // a flashlight gridshot, mid-run: its first shot fired at the centre (the clock running), the mask over the arena
    ready: async (page) => {
      await expect(page.getByText('click a circle to start', { exact: true })).toBeVisible();
      await page.getByTestId('overlay').click();
      await expect(page.getByTestId('flashlight')).toBeVisible();
      await page.waitForTimeout(250);
      await page.evaluate(() => {
        const input = window.__aimverInput!;
        input.emitMove(performance.now(), 0, 0);
        input.emitDown(performance.now());
      });
      await page.waitForTimeout(400);
    },
    selector: 'html',
  },
  // the daily over the fake: the overlay once a new daily is up (a start held past midnight), and a ranked daily's result with its share menu open
  { name: 'daily-play', path: '/', ready: readyDailyNew, selector: 'html' },
  { name: 'daily-result', path: '/', ready: readyDailyResult, selector: 'html' },
  { name: 'daily-unranked', path: '/', ready: readyDailyUnranked, selector: 'html' },
  {
    name: 'start-first-shot',
    path: '/play/gridshot?e2e=1&seed=1',
    ready: async (page) => {
      await expect(page.getByText('click a circle to start', { exact: true })).toBeVisible();
    },
    selector: 'html',
  },
  {
    name: 'keys',
    path: '/play/gridshot?e2e=1&seed=1',
    ready: async (page) => {
      await expect(page.locator('.keys')).toContainText('fullscreen');
    },
    selector: 'html',
  },
  {
    name: 'start-countdown',
    path: '/play/gridshot?e2e=1&seed=1',
    ready: async (page) => {
      // the countdown start, from here on (the stored setting stays for the later screens)
      await withStart(page, 'countdown');
      await page.reload();
      await expect(page.getByText('click to start', { exact: true })).toBeVisible();
    },
    selector: 'html',
  },
  {
    name: 'result',
    path: '/',
    // a run is played under the countdown start
    ready: async (page) => {
      await withStart(page, 'countdown');
      await readyResult(page);
    },
    selector: 'html',
  },
  {
    name: 'run-page',
    path: '/',
    ready: (page) => readyRunPage(page),
    selector: 'html',
  },
  {
    name: 'share-menu',
    path: '/',
    ready: (page) => readyRunPage(page, { menu: true }),
    selector: 'html',
  },
  {
    name: 'settings-general',
    path: '/settings?tab=general',
    ready: async (page) => {
      await page.getByTestId('general-panel').waitFor();
      await page.getByTestId('general-panel').locator('[data-hint]').first().waitFor({ state: 'attached' });
    },
    selector: 'html',
  },
  {
    name: 'settings-sens',
    path: '/settings?tab=sens',
    ready: async (page) => {
      await page.getByTestId('sens-panel').waitFor();
      await page.getByTestId('sens-panel').locator('[data-hint]').first().waitFor({ state: 'attached' });
    },
    selector: 'html',
  },
  {
    name: 'settings-crosshair',
    path: '/settings?tab=crosshair',
    ready: async (page) => {
      await page.getByTestId('crosshair-panel').waitFor();
      await page.getByTestId('crosshair-panel').locator('[data-hint]').first().waitFor({ state: 'attached' });
    },
    selector: 'html',
  },
  {
    name: 'settings-display',
    path: '/settings?tab=display',
    ready: async (page) => {
      await page.getByTestId('display-panel').waitFor();
      await page.getByTestId('display-panel').locator('[data-hint]').first().waitFor({ state: 'attached' });
    },
    selector: 'html',
  },
  {
    name: 'settings-sound',
    path: '/settings?tab=sound',
    ready: async (page) => {
      await page.getByTestId('sound-panel').waitFor();
      await page.getByTestId('sound-panel').locator('[data-hint]').first().waitFor({ state: 'attached' });
    },
    selector: 'html',
  },
  { name: 'custom-list', path: '/custom', ready: readyCustomList, selector: 'html' },
  { name: 'custom-editor', path: '/custom', ready: readyEditor, selector: 'html' },
  {
    // played under the first shot start
    name: 'playlist-result',
    path: '/',
    ready: readyPlaylistResult,
    selector: 'html',
  },
  // a seeded history
  { name: 'history-drill', path: '/history', ready: (page) => readyHistory(page, 'gridshot'), selector: 'html' },
  { name: 'history-custom', path: '/history', ready: (page) => readyHistory(page, 'custom'), selector: 'html' },
  // the daily's world over the fake: home's daily card and the daily page (today, a past day, signed out, a day that does not exist)
  { name: 'home-daily', path: '/', ready: (page) => readyHomeDaily(page), selector: 'html' },
  { name: 'home-daily-out', path: '/', ready: (page) => readyHomeDaily(page, true), selector: 'html' },
  { name: 'daily', path: '/', ready: readyDaily, selector: 'html' },
  { name: 'daily-past', path: '/', ready: readyDailyPast, selector: 'html' },
  { name: 'daily-out', path: '/', ready: readyDailyOut, selector: 'html' },
  { name: 'daily-not-found', path: '/', ready: readyDailyLost, selector: 'html' },
  // the boards' world over the fake; seasons with its clock in 2027
  { name: 'board', path: '/leaderboards/gridshot/30', ready: readyBoard, selector: 'html' },
  // each row's badge beside its handle, the first one's tooltip open; and at 390 px
  { name: 'leaderboard-badges', path: '/leaderboards/gridshot/30', ready: readyLeaderboardBadges, selector: 'html' },
  { name: 'leaderboard-badges-390', path: '/leaderboards/gridshot/30', ready: readyLeaderboardBadgesPhone, selector: 'html' },
  { name: 'profile', path: '/u/demo', ready: readyProfile, selector: 'html' },
  // the badges strip, a badge's tooltip open
  { name: 'profile-badges', path: '/u/demo', ready: readyProfileBadges, selector: 'html' },
  { name: 'seasons', path: '/leaderboards/seasons', ready: readySeasons, selector: 'html' },
  // sign in, the handle claim (after a taken one) and the account's editor, over the fake
  { name: 'sign-in', path: '/account', ready: readySignIn, selector: 'html' },
  { name: 'claim', path: '/account', ready: readyClaim, selector: 'html' },
  { name: 'account-editor', path: '/account', ready: readyAccountEditor, selector: 'html' },
  // the editor's badge picker: none and demo's earned badges
  { name: 'badge-picker', path: '/account', ready: readyBadgePicker, selector: 'html' },
  { name: 'delete-armed', path: '/account', ready: readyDeleteArmed, selector: 'html' },
  // the sens finder (a session played in test mode), the turn check and the converter
  { name: 'finder-dashboard', path: '/', ready: readyFinderDashboard, selector: 'html' },
  { name: 'finder-result', path: '/', ready: readyFinderResult, selector: 'html' },
  { name: 'finder-nomatch', path: '/', ready: readyFinderNoMatch, selector: 'html' },
  { name: 'finder-check', path: '/', ready: readyFinderCheck, selector: 'html' },
  { name: 'check', path: '/', ready: readyCheck, selector: 'html' },
  { name: 'convert', path: '/', ready: readyConvert, selector: 'html' },
  // rooms over the fake: the list with one public room, the host's lobby (3 members, one reacting) and a room seen from outside
  { name: 'rooms', path: '/', ready: readyRooms, selector: 'html' },
  { name: 'room-lobby', path: '/', ready: readyRoomLobby, selector: 'html' },
  { name: 'room-peek', path: '/', ready: readyRoomPeek, selector: 'html' },
  // a round: the countdown before the click, the live standings mid-run, and the results between rounds of a first to 3
  { name: 'room-countdown', path: '/', ready: readyRoomCountdown, selector: 'html' },
  { name: 'room-live', path: '/', ready: readyRoomLive, selector: 'html' },
  { name: 'room-results', path: '/', ready: readyRoomResults, selector: 'html' },
  // an arcade round mid-run (three players, knockout): alice's two HUD bands, bob's attack on her landed and another incoming
  { name: 'room-arcade', path: '/', ready: readyRoomArcade, selector: 'html' },
  // the watch view (full standings, two `disconnected` rows) and the orange refusal notes
  { name: 'room-watch', path: '/', ready: readyRoomWatch, selector: 'html' },
  { name: 'room-full', path: '/', ready: readyRoomFull, selector: 'html' },
  { name: 'room-kicked', path: '/', ready: readyRoomKicked, selector: 'html' },
  { name: 'room-locked', path: '/', ready: readyRoomLocked, selector: 'html' },
  { name: 'rooms-busy', path: '/', ready: readyRoomsBusy, selector: 'html' },
  // the host's lobby with a row's `kick` armed
  { name: 'lobby-kick-armed', path: '/', ready: readyRoomKickArmed, selector: 'html' },
];

// One test per theme and screen, each from a fresh page.
for (const t of SHEET_THEMES) {
  for (const s of CLARITY_SCREENS) {
    test(`sheet: ${s.name} in ${t.theme}`, async ({ page }) => {
      await withoutDevIndicator(page);
      await withTheme(page, t);
      fs.mkdirSync(path.join(DIR!, t.theme), { recursive: true });
      await page.goto(s.path);
      await s.ready(page);
      await page.locator(s.selector).first().screenshot({ path: path.join(DIR!, t.theme, `${s.name}.png`) });
    });
  }
}

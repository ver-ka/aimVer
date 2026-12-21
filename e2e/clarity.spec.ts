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
  readyDailyNew,
  readyDailyResult,
  readyDeleteArmed,
  readyEditor,
  readyFinderDashboard,
  readyHomeDaily,
  readyFinderCheckPaused,
  readyFinderNoMatch,
  readyFinderPaused,
  readyFinderResetAsk,
  readyFinderResult,
  readyLeaderboardBadges,
  readyPlaylistResult,
  readyProfile,
  readyProfileBadges,
  readyResult,
  readyRunPage,
  readySeasons,
  readySignIn,
  readyTooltip,
} from './clarity-play';
import { readyRoomArcade, readyRoomCountdown, readyRoomFull, readyRoomKicked, readyRoomLocked, readyRoomLive, readyRoomLobby, readyRoomPeek, readyRoomResults, readyRoomWatch, readyRooms, readyRoomsBusy } from './rooms';
import { THEMES, contrast, iconContrasts, textContrasts, withStart, withTheme, withoutDevIndicator } from './helpers';

// The contrast sweep: every screen of the clarity pass under every theme. Text must read at 4.5 or
// more. Each screen task adds its screens; the icon check (3 or more) sits beside the text one. Skipped
// while the list is empty (it asserts nothing then).

// `tip`: the element whose tooltip (its ::after, text the walk cannot see) shows on this screen, read on its own panel.
const CLARITY_SCREENS: { name: string; path: string; ready: (page: Page) => Promise<void>; selector: string; tip?: string }[] = [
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
    selector: 'footer.foot',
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
    selector: 'main.page',
  },
  {
    name: 'home-tools-menu',
    path: '/',
    ready: async (page) => {
      await page.getByTestId('tools-menu-button').click();
      await expect(page.getByTestId('tools-menu')).toBeVisible();
    },
    selector: 'nav.nav',
  },
  {
    name: 'funbox',
    path: '/funbox',
    ready: async (page) => {
      await expect(page.getByTestId('funbox-twist')).toHaveCount(7);
      // a row chosen and a row hovered, as well as plain ones
      await page.getByTestId('funbox-twist').nth(4).click();
      await page.getByTestId('funbox-twist').nth(2).hover();
    },
    selector: 'main.page',
  },
  // the daily over the fake: the overlay once a new daily is up (a start held past midnight), and a ranked daily's result with its share menu open
  { name: 'daily-play', path: '/', ready: readyDailyNew, selector: '[data-testid=overlay]' },
  { name: 'daily-result', path: '/', ready: readyDailyResult, selector: '[data-testid=result]' },
  {
    name: 'start-first-shot',
    path: '/play/gridshot?e2e=1&seed=1',
    ready: async (page) => {
      await expect(page.getByText('click a circle to start', { exact: true })).toBeVisible();
    },
    selector: '[data-testid=overlay]',
  },
  {
    name: 'keys',
    path: '/play/gridshot?e2e=1&seed=1',
    ready: async (page) => {
      await expect(page.locator('.keys')).toContainText('fullscreen');
    },
    selector: '.keys',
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
    selector: '[data-testid=overlay]',
  },
  {
    name: 'result',
    path: '/',
    // a run is played under the countdown start
    ready: async (page) => {
      await withStart(page, 'countdown');
      await readyResult(page);
    },
    selector: '[data-testid=result]',
  },
  {
    name: 'run-page',
    path: '/',
    ready: (page) => readyRunPage(page),
    selector: 'main.page',
  },
  {
    name: 'share-menu',
    path: '/',
    ready: (page) => readyRunPage(page, { menu: true }),
    selector: 'main.page',
  },
  {
    name: 'settings-general',
    path: '/settings?tab=general',
    ready: async (page) => {
      await page.getByTestId('general-panel').waitFor();
      await page.getByTestId('general-panel').locator('[data-hint]').first().waitFor({ state: 'attached' });
    },
    selector: 'main.page',
  },
  {
    name: 'settings-sens',
    path: '/settings?tab=sens',
    ready: async (page) => {
      await page.getByTestId('sens-panel').waitFor();
      await page.getByTestId('sens-panel').locator('[data-hint]').first().waitFor({ state: 'attached' });
    },
    selector: 'main.page',
  },
  {
    name: 'settings-crosshair',
    path: '/settings?tab=crosshair',
    ready: async (page) => {
      await page.getByTestId('crosshair-panel').waitFor();
      await page.getByTestId('crosshair-panel').locator('[data-hint]').first().waitFor({ state: 'attached' });
    },
    selector: 'main.page',
  },
  {
    name: 'settings-display',
    path: '/settings?tab=display',
    ready: async (page) => {
      await page.getByTestId('display-panel').waitFor();
      await page.getByTestId('display-panel').locator('[data-hint]').first().waitFor({ state: 'attached' });
    },
    selector: 'main.page',
  },
  {
    name: 'settings-sound',
    path: '/settings?tab=sound',
    ready: async (page) => {
      await page.getByTestId('sound-panel').waitFor();
      await page.getByTestId('sound-panel').locator('[data-hint]').first().waitFor({ state: 'attached' });
    },
    selector: 'main.page',
  },
  { name: 'custom-list', path: '/custom', ready: readyCustomList, selector: 'main.page' },
  { name: 'custom-editor', path: '/custom', ready: readyEditor, selector: 'main.page' },
  {
    // played under the first shot start
    name: 'playlist-result',
    path: '/',
    ready: readyPlaylistResult,
    selector: '[data-testid=result]',
  },
  // the daily's world over the fake: home's daily card and today's daily page, signed in as demo
  { name: 'home-daily', path: '/', ready: (page) => readyHomeDaily(page), selector: 'main.page' },
  { name: 'daily', path: '/', ready: readyDaily, selector: 'main.page' },
  // the boards' world over the fake; seasons with its clock in 2027
  { name: 'board', path: '/leaderboards/gridshot/30', ready: readyBoard, selector: 'main.page' },
  // each row's badge beside its handle, the first one's tooltip open (its text read with the page's)
  { name: 'leaderboard-badges', path: '/leaderboards/gridshot/30', ready: readyLeaderboardBadges, selector: 'main.page' },
  { name: 'profile', path: '/u/demo', ready: readyProfile, selector: 'main.page' },
  // the badges strip, a badge's tooltip open (its text read with the page's)
  { name: 'profile-badges', path: '/u/demo', ready: readyProfileBadges, selector: 'main.page' },
  { name: 'seasons', path: '/leaderboards/seasons', ready: readySeasons, selector: 'main.page' },
  // sign in, the handle claim (after a taken one) and the account's editor, over the fake
  { name: 'sign-in', path: '/account', ready: readySignIn, selector: 'main.page' },
  { name: 'claim', path: '/account', ready: readyClaim, selector: 'main.page' },
  { name: 'account-editor', path: '/account', ready: readyAccountEditor, selector: 'main.page' },
  // the editor's badge picker: none and demo's earned badges
  { name: 'badge-picker', path: '/account', ready: readyBadgePicker, selector: 'main.page' },
  { name: 'delete-armed', path: '/account', ready: readyDeleteArmed, selector: 'main.page' },
  // the sens finder (a session played in test mode), the turn check and the converter
  { name: 'finder-dashboard', path: '/', ready: readyFinderDashboard, selector: 'main.page' },
  { name: 'finder-result', path: '/', ready: readyFinderResult, selector: 'main.page' },
  { name: 'finder-nomatch', path: '/', ready: readyFinderNoMatch, selector: 'main.page' },
  { name: 'finder-reset-ask', path: '/', ready: readyFinderResetAsk, selector: 'main.page' },
  // the pauses over the arena (the stage's ground under the veil)
  { name: 'finder-paused', path: '/', ready: readyFinderPaused, selector: '[data-testid=finder-paused]' },
  { name: 'finder-check-paused', path: '/', ready: readyFinderCheckPaused, selector: '[data-testid=finder-check-paused]' },
  // an icon button's tooltip, hovered
  { name: 'tooltip', path: '/custom', ready: readyTooltip, selector: 'main.page', tip: '[data-testid=preset-row] [data-tip]:hover' },
  { name: 'check', path: '/', ready: readyCheck, selector: '[data-testid=overlay]' },
  { name: 'convert', path: '/', ready: readyConvert, selector: 'main.page' },
  // rooms over the fake: the list with one public room, the host's lobby (3 members, one reacting) and a room seen from outside
  { name: 'rooms', path: '/', ready: readyRooms, selector: 'main.page' },
  { name: 'room-lobby', path: '/', ready: readyRoomLobby, selector: 'main.page' },
  { name: 'room-peek', path: '/', ready: readyRoomPeek, selector: 'main.page' },
  // a round: the countdown before the click (the lock-in veil), the live place in the HUD's row mid-run, and the results between rounds of a first to 3
  { name: 'room-countdown', path: '/', ready: readyRoomCountdown, selector: '[data-testid=room-lock]' },
  { name: 'room-live', path: '/', ready: readyRoomLive, selector: '[data-testid=live-line]' },
  { name: 'room-results', path: '/', ready: readyRoomResults, selector: 'main.page' },
  // an arcade round mid-run (three players, knockout): alice's two HUD bands, bob's attack on her landed and another incoming
  { name: 'room-arcade', path: '/', ready: readyRoomArcade, selector: '[data-testid=arcade-top], [data-testid=arcade-bottom]' },
  // the watch view (full standings, two `disconnected` rows) and the orange refusal notes
  { name: 'room-watch', path: '/', ready: readyRoomWatch, selector: 'main.page' },
  { name: 'room-full', path: '/', ready: readyRoomFull, selector: 'main.page' },
  { name: 'room-kicked', path: '/', ready: readyRoomKicked, selector: 'main.page' },
  { name: 'room-locked', path: '/', ready: readyRoomLocked, selector: 'main.page' },
  { name: 'rooms-busy', path: '/', ready: readyRoomsBusy, selector: 'main.page' },
];

// One test per theme and screen, each from a fresh page: a failure names its screen, and the list can grow.
for (const t of THEMES) {
  for (const s of CLARITY_SCREENS) {
    test(`contrast of ${s.name} under ${t.theme}`, async ({ page }) => {
      await withoutDevIndicator(page);
      await withTheme(page, t);
      await page.goto(s.path);
      await s.ready(page);
      const reads = await textContrasts(page, s.selector);
      const icons = await iconContrasts(page, s.selector);
      // The lowest reads, for the report (each theme's lows over every screen).
      const low = <T extends { ratio: number }>(rs: T[]) => rs.reduce<T | null>((m, r) => (m === null || r.ratio < m.ratio ? r : m), null);
      const lt = low(reads);
      const li = low(icons);
      test.info().annotations.push({ type: 'contrast-low', description: JSON.stringify({ theme: t.theme, screen: s.name, text: lt && { ratio: lt.ratio, of: lt.text }, icon: li && { ratio: li.ratio, of: li.label } }) });
      expect(reads.length, `${s.name} has text`).toBeGreaterThan(0);
      for (const r of reads) expect(r.ratio, `${s.name} ${t.theme}: ${r.text}`).toBeGreaterThanOrEqual(4.5);
      // Icons are graphics: 3 or more (WCAG 1.4.11).
      for (const r of icons) expect(r.ratio, `${s.name} ${t.theme}: icon ${r.label}`).toBeGreaterThanOrEqual(3);
      if (s.tip) {
        const tip = await page.locator(s.tip).evaluate((e) => {
          const a = getComputedStyle(e, '::after');
          return { text: a.content, opacity: a.opacity, ink: a.color, fill: a.backgroundColor };
        });
        expect(tip.text, 'the tooltip has text').not.toBe('none');
        await expect.poll(() => page.locator(s.tip!).evaluate((e) => getComputedStyle(e, '::after').opacity)).toBe('1');
        expect(contrast(tip.ink, tip.fill), `${s.name} ${t.theme}: tooltip ${tip.text}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
}

test('iconContrasts reads an icon against the fill behind it', async ({ page }) => {
  await page.setContent(
    `<div style="background:#ffffff"><button aria-label="Pale" style="color:#eeeeee;background:none"><svg width="16" height="16"><path d="M0 0h16v16z"/></svg></button><a href="#" style="color:#000000"><svg width="16" height="16"><path d="M0 0h16v16z"/></svg>Dark</a></div>`,
  );
  const reads = await iconContrasts(page, 'div');
  expect(reads.map((r) => r.label)).toEqual(['Pale', 'Dark']);
  expect(reads[0].ratio).toBeLessThan(1.2);
  expect(reads[1].ratio).toBeGreaterThan(20);
});

test("iconContrasts reads a badge's ring against the card under it", async ({ page }) => {
  await page.setContent(
    `<div style="background:#000000"><span class="bdg" data-family="dev" style="color:#808080"><svg width="32" height="32"><circle cx="16" cy="16" r="13" stroke="currentColor" fill="none"/></svg></span></div>`,
  );
  const reads = await iconContrasts(page, 'div');
  expect(reads.map((r) => r.label)).toEqual(['badge dev']);
  // grey on black: no tile under the ring
  expect(reads[0].ratio).toBeCloseTo(5.32, 1);
});

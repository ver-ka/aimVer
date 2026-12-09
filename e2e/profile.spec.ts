import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { BANNERS, type ArtBannerId } from '../src/account/banners';
import { BOARDS, topLabel } from '../src/account/boards';
import { counted, ranked, seasonStandings, type FakeState } from '../src/account/fake/state';
import { BADGES, badgeDef, type BadgeId } from '../src/account/badges';
import { BADGE_COLOUR, badgeTierLabel } from '../src/app/u/parts/badgeColour';
import { boardsOf, liveBadges } from '../src/account/fake/badges';
import { FIXTURE_NOW, fixtureState } from '../src/account/fake/fixtures';
import { PLATFORM_LABEL } from '../src/app/copy';
import type { BestRow } from '../src/account/backend';
import type { Platform } from '../src/account/socials';
import { formatCm360 } from '../src/app/settings/logic';
import { boardName } from '../src/app/leaderboards/logic';
import { badgeLines, badgeTip, bestPlacement, heatmapCells, playedLabel, profileSeasons, setupRows } from '../src/app/u/logic';
import { SEASONS_NOW, asPlayer, drawnImage, fakeState, fixture, signedIn, useFake, withCustomBanner, withJanuaryRuns, withLoggedRun } from './account';
import { SHEET_THEMES, expectPng, noSentences, paletteColour, withTheme, withoutDevIndicator } from './helpers';

// The public profile at /u/<handle>, against the in-page fake and its seeded fixture.

const profile = (page: Page) => page.getByTestId('profile');
const nav = (page: Page) => page.locator('nav');

function player(state: FakeState, handle: string) {
  const p = state.profiles.find((x) => x.handle === handle);
  if (!p) throw new Error(`no fixture player ${handle}`);
  return p;
}

/** The handle of the player whose run the fixture holds for review. */
function heldOwner(state: FakeState): string {
  const run = state.runs.find((r) => r.held)!;
  return state.profiles.find((p) => p.id === run.userId)!.handle;
}

/**
 * Each banner on its own player who may show it (an unlockable on one who holds it, a built-in on a
 * generated player), set in `state`; the handle of each.
 */
function withBanners(state: FakeState): Map<ArtBannerId, string> {
  const board = (drill: string) => BOARDS.filter((b) => b.drill === drill);
  const rows = (boards: typeof BOARDS, max: number) => boards.flatMap((b) => ranked(counted(state), b, null).filter((r) => r.rank <= max).map((r) => r.userId));
  const candidates = (id: ArtBannerId): string[] => {
    if (id === 'podium') return [player(state, 'demo').id];
    if (id === 'top10') return rows(BOARDS, 10).filter((u) => rows(BOARDS, 3).every((x) => x !== u));
    if (id.startsWith('first-')) return rows(board(id.slice('first-'.length)), 1);
    return state.profiles.filter((p) => !p.banned && !['demo', 'empty', 'quiet'].includes(p.handle)).map((p) => p.id);
  };
  const used = new Set<string>();
  const who = new Map<ArtBannerId, string>();
  for (const b of BANNERS) {
    const id = candidates(b.id).find((u) => !used.has(u));
    if (id === undefined) continue;
    used.add(id);
    const p = state.profiles.find((x) => x.id === id)!;
    p.bannerChoice = b.id;
    who.set(b.id, p.handle);
  }
  expect(who.size).toBe(BANNERS.length);
  return who;
}

/**
 * The lowest contrast of the hero's text against what is drawn behind it, figures (the handle and
 * the numbers) and labels apart: each text's colour against the brightest pixel inside its box, read
 * from a screenshot of the hero with its text made clear. The page is left with the text clear.
 */
async function heroContrast(page: Page): Promise<{ figures: number; labels: number }> {
  const items = await page.evaluate(() =>
    [...document.querySelectorAll('.pf-top :is(.pf-handle, .pf-meta > span, .pf-label, .pf-pct, .pf-num b, .pf-place b)')].map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, color: getComputedStyle(el).color, label: el.matches('.pf-label, .pf-pct, .pf-meta > span') };
    }),
  );
  expect(items.length).toBeGreaterThanOrEqual(8);
  await page.addStyleTag({ content: '.pf-top, .pf-top * { color: transparent !important; caret-color: transparent !important; } .pf-top img.flag { visibility: hidden; }' });
  const shot = (await page.screenshot()).toString('base64');
  return page.evaluate(
    async ([png, boxes]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      const lum = (r: number, g: number, b: number) => 0.2126 * lin(r / 255) + 0.7152 * lin(g / 255) + 0.0722 * lin(b / 255);
      const out = { figures: Infinity, labels: Infinity };
      for (const b of boxes) {
        const [r, g, bl] = b.color.match(/\d+/g)!.map(Number);
        const text = lum(r, g, bl);
        const d = ctx.getImageData(Math.round(b.x), Math.round(b.y), Math.max(1, Math.round(b.w)), Math.max(1, Math.round(b.h))).data;
        let back = 0;
        for (let i = 0; i < d.length; i += 4) back = Math.max(back, lum(d[i], d[i + 1], d[i + 2]));
        const ratio = (Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05);
        const k = b.label ? 'labels' : 'figures';
        out[k] = Math.min(out[k], Math.round(ratio * 100) / 100);
      }
      return out;
    },
    [shot, items] as const,
  );
}

/** The player's badges as the profile shows them: id, name, tooltip and its lines, rarest first. */
function earned(state: FakeState, userId: string) {
  return liveBadges(state, userId).map((b) => {
    const e = { id: b.badge, at: b.at, backfill: b.backfill, boards: boardsOf(b) };
    return { id: b.badge, name: badgeDef(b.badge).name, tip: badgeTip(e), lines: badgeLines(e) };
  });
}

/** The fixture player who holds #1 on the most boards (found through the awards, not assumed). */
function firstHolder(state: FakeState) {
  const holders = state.profiles.map((p) => ({ p, first: liveBadges(state, p.id).find((b) => b.badge === 'first') })).filter((x) => x.first !== undefined);
  expect(holders.length).toBeGreaterThan(0);
  return holders.sort((a, b) => boardsOf(b.first!).length - boardsOf(a.first!).length)[0];
}

/** Keyboard focus on `el` (focus, out and back), so :focus-visible holds. */
async function keyFocus(page: Page, el: ReturnType<Page['locator']>): Promise<void> {
  await el.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(el).toBeFocused();
}

/**
 * The tooltip of a badge (`.pf-tip` inside it), as drawn: its lines, whether it shows, its box, where its
 * caret points, and its slack: how much wider the box is than its widest line.
 */
function tipOf(el: ReturnType<Page['locator']>) {
  return el.evaluate((e) => {
    const t = e.querySelector<HTMLElement>('.pf-tip')!;
    const shown = t.checkVisibility();
    const r = t.getBoundingClientRect();
    const a = getComputedStyle(t);
    const chrome = parseFloat(a.paddingLeft) + parseFloat(a.paddingRight) + parseFloat(a.borderLeftWidth) + parseFloat(a.borderRightWidth);
    // the text's line boxes only (a block line's own box is the tip's full width)
    let widest = 0;
    const walk = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n !== null && shown; n = walk.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const x of range.getClientRects()) widest = Math.max(widest, x.width);
    }
    const caret = t.getBoundingClientRect().left + parseFloat(getComputedStyle(t, '::before').left) + 4;
    const badge = e.getBoundingClientRect();
    return {
      lines: [...t.children].map((c) => c.textContent),
      shown,
      left: r.left,
      right: r.right,
      top: r.top,
      bottom: r.bottom,
      slack: r.width - chrome - widest,
      caretOff: Math.abs(caret - (badge.left + badge.width / 2)),
      hidden: t.getAttribute('aria-hidden'),
      view: document.documentElement.clientWidth,
    };
  });
}

async function open(page: Page, handle: string): Promise<void> {
  await page.goto(`/u/${handle}`);
  await expect(page.getByTestId('profile-head')).toBeVisible();
}

test.describe('profile', () => {
  test('demo: numbers, socials, setup, bests, activity and recent runs', async ({ page }) => {
    const state = fixture();
    const demo = player(state, 'demo');
    const mine = state.runs.filter((r) => r.userId === demo.id);
    await useFake(page, state);
    await open(page, 'demo');

    await expect(page.getByTestId('profile-handle')).toHaveText('demo');
    // the page's cards stack from the top, as its loading cards do: the main grows to the viewport, and a
    // grid would otherwise share the spare height of a short state between its rows
    await expect(page.getByTestId('profile')).toHaveCSS('align-content', 'start');
    await expect(page.getByTestId('profile-head').getByRole('img', { name: 'United States' })).toHaveAttribute('src', '/flags/us.svg');
    await expect(page.getByTestId('profile-runs')).toHaveText(String(mine.length));
    const playedMs = mine.reduce((t, r) => t + Math.round(r.summary.endedAtMs ?? r.summary.durationMs), 0);
    await expect(page.getByTestId('profile-time')).toHaveText(playedLabel(playedMs));
    expect(playedLabel(playedMs)).toMatch(/^\d+:\d{2}:\d{2}$/);
    await expect(page.getByTestId('profile-drills')).toHaveText(String(new Set(mine.map((r) => r.summary.drill)).size));
    await expect(page.getByTestId('profile-joined')).toHaveText(`joined ${demo.createdAt.slice(0, 10)}`);
    await expect(page.getByTestId('profile-bio')).toHaveText('low sens tracking main');
    // demo is 3rd or better on gridshot 30 s: the head names a placement at least that good.
    await expect(page.getByTestId('profile-placement')).toHaveText(/^#[123] [a-z]+ (\d+ s|150 kills)( top \d+%)?$/);
    // The flag is beside the handle's heading, not in it.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('demo');

    const hrefs = {
      x: 'https://x.com/demo_aim',
      twitch: 'https://twitch.tv/demo_aim',
      youtube: 'https://youtube.com/@demoaim',
      tiktok: 'https://tiktok.com/@demo.aim',
      kovaaks: 'https://steamcommunity.com/id/demo-aim',
      website: 'https://example.com/',
    };
    const socials = page.getByTestId('profile-socials');
    for (const [p, href] of Object.entries(hrefs)) {
      const link = socials.getByRole('link', { name: p === 'website' ? 'website example.com' : PLATFORM_LABEL[p as Platform], exact: true });
      await expect(link).toHaveAttribute('href', href);
      await expect(link).toHaveAttribute('target', '_blank');
      const rel = (await link.getAttribute('rel'))!.split(' ');
      for (const token of ['noopener', 'noreferrer', 'nofollow', 'ugc']) expect(rel).toContain(token);
    }
    await expect(socials.getByRole('link', { name: 'website example.com', exact: true }).locator('[data-player]')).toHaveText('example.com');
    await expect(socials.getByRole('link')).toHaveCount(6);
    const discord = page.getByTestId('social-discord');
    await expect(discord).toContainText('demo.aim');
    await expect(discord.locator('a')).toHaveCount(0);
    const copy = discord.getByRole('button', { name: 'copy Discord', exact: true });
    await expect(copy.locator('svg')).toHaveCount(1);
    await expect(copy).toHaveAccessibleName('copy Discord');
    // the Discord name is the player's own text
    await expect(discord.locator('.pf-discordname')).toHaveAttribute('data-player', '');

    const setup = page.getByTestId('profile-setup');
    const shown = setupRows(demo.setup, demo.finder);
    const rows = Object.fromEntries(shown.map((r) => [r.key, r.value]));
    expect(shown.map((r) => r.key)).toEqual(['mouse', 'dpi', 'cm/360', 'game', 'sens', 'finder']);
    expect(shown.map((r) => r.label)).toEqual(['mouse', 'dpi', 'cm/360', 'game', 'sens', 'finder']);
    await expect(setup.getByTestId('setup-cm360')).toHaveText(`${rows['cm/360']}cm/360`);
    await expect(setup.getByTestId('setup-sens')).toHaveText(`${rows.sens}Valorant`);
    for (const r of shown.filter((x) => ['mouse', 'dpi', 'finder'].includes(x.key))) await expect(setup.getByTestId(`setup-${r.key}`)).toHaveText(`${r.label}${r.value}`);
    await expect(setup.getByTestId('setup-mouse').locator('dd')).toHaveAttribute('data-player', '');
    await expect(setup.getByTestId('setup-finder')).toHaveText(/^finder\d+\.\d best found$/);

    // A cell is the score and the rank; hover shows the board, top n% and the day in the readout.
    const cell = page.getByTestId('best-gridshot-30000');
    await expect(cell).toHaveText(/^\d+#[123](top \d+%)?$/);
    await expect(page.getByTestId('bests-readout')).toHaveText('');
    await cell.hover();
    await expect(page.getByTestId('bests-readout')).toHaveText(/^gridshot 30 stop \d+%\d{4}-\d{2}-\d{2}$/);
    // The pointer off the table first, to the page's far left edge, where no cell can ever be: focus
    // scrolls the page, and a pointer left on a cell would then leave the table or enter another cell
    // and overwrite the focused cell's readout, as the browser sends those after the scroll.
    await page.mouse.move(0, 400);
    await expect(page.getByTestId('bests-readout')).toHaveText('');
    await page.getByTestId('best-clusters').locator('a, [tabindex="0"]').focus();
    await expect(page.getByTestId('bests-readout')).toHaveText(/^clusters 150 kills(top \d+%)?\d{4}-\d{2}-\d{2}$/);
    await expect(page.getByTestId('profile-bests').getByRole('columnheader', { name: '30 s' })).toBeVisible();
    await expect(page.getByTestId('profile-bests').getByRole('rowheader', { name: 'gridshot', exact: true })).toBeVisible();

    await expect(page.getByTestId('heatmap-day')).toHaveCount(heatmapCells([], new Date()).length);
    await expect(page.getByTestId('hist-graph').getByRole('img', { name: 'progress graph' })).toBeVisible();
    // four runs: the dots only (the lines need five), and the legend names only what is drawn
    await expect(page.getByTestId('hist-legend').locator('li')).toHaveText(['run']);

    await expect(page.getByTestId('recent-row')).toHaveCount(10);
    // Every run here is at the setup card's cm/360: no cm/360 column.
    expect(new Set(mine.map((r) => formatCm360(r.summary.cm360)))).toEqual(new Set([formatCm360(demo.setup!.cm360)]));
    await expect(page.getByTestId('profile-recent').getByRole('columnheader', { name: 'cm/360' })).toHaveCount(0);
    await expect(page.getByTestId('profile-recent').getByRole('columnheader')).toHaveText(['score', 'unit', 'drill', 'acc', 'date']);
    const newest = [...mine].filter((r) => !r.held && !r.hidden).sort((a, b) => Date.parse(b.summary.at) - Date.parse(a.summary.at)).slice(0, 10);
    const logged = newest.filter((r) => r.logPath !== null);
    const links = page.getByTestId('recent-open');
    await expect(links).toHaveCount(logged.length);
    for (const r of logged) await expect(page.locator(`a[href="/run/${demo.id}/${r.summary.id}"]`).first()).toBeVisible();

    // headings, tabs and labels in lowercase; the handle, bio and socials are the player's own text
    for (const id of ['profile-head', 'profile-numbers', 'profile-bests', 'profile-setup', 'profile-activity', 'profile-progress', 'profile-recent']) await noSentences(page, id);
    await expect(profile(page).getByRole('heading', { level: 2 })).toHaveText(['badges', 'bests', 'setup', 'activity', 'progress', 'recent']);
    await expect(page.getByTestId('profile-progress').getByRole('tab')).toHaveText(['gridshot', 'flicks', 'precision', 'tracking', 'clusters']);
    await expect(page.getByTestId('profile-handle')).toHaveAttribute('data-player', '');
    await expect(page.getByTestId('profile-bio')).toHaveAttribute('data-player', '');
    // Another's profile: no copy link, no edit.
    await expect(profile(page).getByRole('button', { name: 'copy link', exact: true })).toHaveCount(0);
    await expect(profile(page).getByRole('link', { name: 'edit', exact: true })).toHaveCount(0);
  });

  test('a player\'s own text shows exactly as typed, capitals and all, and the strict guard passes', async ({ page }) => {
    // Handles and socials are lowercase by their rules (ledger F17); the bio and the mouse name carry capitals.
    const state = fixture();
    const i = 40;
    state.profiles[i] = {
      ...state.profiles[i],
      handle: 'vexaim',
      bio: 'GG EZ',
      setup: { mouse: 'Logitech G Pro X', dpi: 800, cm360: 41.6, gameId: 'cs2' },
      socials: { discord: 'vex.aim', website: 'https://vexaim.gg/' },
    };
    await useFake(page, state);
    await open(page, 'vexaim');
    await expect(page.getByTestId('profile-handle')).toHaveText('vexaim');
    await expect(page.getByTestId('profile-bio')).toHaveText('GG EZ');
    await expect(page.getByTestId('setup-mouse')).toHaveText('mouseLogitech G Pro X');
    await expect(page.getByTestId('social-discord').locator('.pf-discordname')).toHaveText('vex.aim');
    await expect(page.getByTestId('profile-recent').getByRole('row').first()).toBeVisible();
    await noSentences(page, 'profile');
    // On the board too, the handle is the player's own.
    await page.goto('/leaderboards/gridshot/30');
    await expect(page.getByTestId('lb-row').first()).toBeVisible();
    await noSentences(page, 'boards');
  });

  test('best cells carry top n% beside the rank on boards of 20 or more', async ({ page }) => {
    const state = fixture();
    const demo = player(state, 'demo');
    const placements = BOARDS.flatMap((board) => {
      const r = ranked(counted(state), board, null);
      const mine = r.find((x) => x.userId === demo.id);
      return mine === undefined ? [] : [{ board, rank: mine.rank, total: r.length }];
    });
    const grid = placements.find((p) => p.board.drill === 'gridshot' && p.board.durationMs === 30000)!;
    // The fixture's board is a full one, so its percentile shows (demo is in its top half).
    expect(grid.total).toBeGreaterThanOrEqual(20);
    const label = topLabel(grid.rank, grid.total);
    expect(label).not.toBeNull();
    await useFake(page, state);
    await open(page, 'demo');
    const cell = page.getByTestId('best-gridshot-30000');
    await expect(cell).toContainText(`#${grid.rank}${label}`);
    await expect(cell.locator('.pf-pct')).toHaveText(label!);
    // The head's placement is the best one, with its percentile after its board.
    const best = bestPlacement(placements as BestRow[])!;
    const text = `#${best.rank} ${boardName(best.board)}`;
    const head = topLabel(best.rank, best.total);
    await expect(page.getByTestId('profile-placement')).toHaveText(head === null ? text : `${text} ${head}`);
    if (head !== null) await expect(page.getByTestId('profile-placement').locator('.pf-pct')).toHaveText(head);
  });

  test('a board of 19 players gives its cell the rank only', async ({ page }) => {
    const small = fixture();
    const them = player(small, 'demo');
    const board = BOARDS.find((b) => b.drill === 'gridshot' && b.durationMs === 30000)!;
    const rest = ranked(counted(small), board, null).filter((r) => r.userId !== them.id).slice(0, 18).map((r) => r.userId);
    small.runs = small.runs.filter((r) => !(r.summary.drill === 'gridshot' && r.summary.durationMs === 30000) || r.userId === them.id || rest.includes(r.userId));
    expect(ranked(counted(small), board, null)).toHaveLength(19);
    await useFake(page, small);
    await open(page, 'demo');
    await expect(page.getByTestId('best-gridshot-30000').locator('.pf-pct')).toHaveCount(0);
    await expect(page.getByTestId('best-gridshot-30000')).toHaveText(/^\d+#\d+$/);
  });

  test('a recent run on a profile opens the same view', async ({ page }) => {
    const base = fixture();
    const demo = player(base, 'demo');
    const { state, run } = withLoggedRun(base, demo.id, new Date(Date.now() - 60_000).toISOString());
    await useFake(page, state);
    await open(page, 'demo');
    const link = page.getByTestId('profile-recent').locator(`a[href="/run/${demo.id}/${run.summary.id}"]`);
    await expect(link).toHaveText(String(run.summary.score));
    await link.click();
    const view = page.getByTestId('result');
    await expect(view.getByTestId('result-score')).toHaveText(String(run.summary.score));
    await expect(view.getByTestId('result-graph')).toBeVisible();
    await expect(view.getByRole('button', { name: 'restart' })).toHaveCount(0);
    await expect(view.getByRole('link', { name: 'demo', exact: true })).toHaveAttribute('href', '/u/demo');
    // Back goes to the run's board, wherever it was opened from.
    await expect(view.getByRole('link', { name: 'board gridshot 30 s', exact: true })).toHaveAttribute('href', '/leaderboards/gridshot/30');
  });

  test('empty: unranked and dashes, no error; quiet: no setup card', async ({ page }) => {
    await useFake(page, fixture());
    await open(page, 'empty');
    await expect(page.getByTestId('profile-runs')).toHaveText('0');
    await expect(page.getByTestId('profile-time')).toHaveText('0:00:00');
    await expect(page.getByTestId('profile-placement')).toHaveCount(0);
    await expect(page.getByTestId('profile-drills')).toHaveText('0');
    // No bests: one quiet unranked, not a grid of dashes.
    await expect(page.getByTestId('profile-bests')).toHaveText('bestsunranked');
    await expect(page.getByTestId('heatmap-day')).toHaveCount(heatmapCells([], new Date()).length);
    await expect(page.getByTestId('profile-recent')).toHaveText('recent-');
    await expect(page.getByTestId('profile-progress')).toHaveCount(0);
    await expect(page.getByTestId('profile-setup')).toHaveCount(0);
    await expect(page.getByTestId('profile-socials')).toHaveCount(0);
    await expect(profile(page).getByRole('button', { name: 'retry', exact: true })).toHaveCount(0);
    await noSentences(page, 'profile');

    await open(page, 'quiet');
    await expect(page.getByTestId('profile-handle')).toHaveText('quiet');
    await expect(page.getByTestId('profile-setup')).toHaveCount(0);
  });

  test('handles in any case; unknown and banned players are not found', async ({ page }) => {
    const state = fixture();
    const banned = state.profiles.find((p) => p.banned)!.handle;
    await useFake(page, state);
    await open(page, 'DEMO');
    await expect(page.getByTestId('profile-handle')).toHaveText('demo');
    await expect(page).toHaveTitle('demo · aimVer');
    for (const h of ['nobody', banned]) {
      await page.goto(`/u/${h}`);
      await expect(profile(page).getByRole('heading')).toHaveText('not found');
      await expect(page).toHaveTitle('not found · aimVer');
    }
    await expect(profile(page).getByRole('link', { name: 'leaderboard', exact: true })).toHaveAttribute('href', '/leaderboards');
    await expect(profile(page).getByRole('link', { name: 'home', exact: true })).toHaveAttribute('href', '/');
    await noSentences(page, 'profile');
  });

  test('a malformed handle is not found without a lookup, and never in the title', async ({ page }) => {
    await useFake(page, fixture());
    for (const h of ['ab', '%3Cimg%20src%3Dx%3E', 'd%C4%B1mo', 'a'.repeat(17)]) {
      await page.goto(`/u/${h}`);
      await expect(profile(page).getByRole('heading')).toHaveText('not found');
      await expect(page).toHaveTitle('not found · aimVer');
    }
    // Even offline: no read is made for it. The fake is installed once the page has loaded its backend.
    await page.waitForFunction(() => window.__aimverFake !== undefined);
    await page.evaluate(() => window.__aimverFake!.set({ offline: true }));
    await page.goto('/u/ab');
    await expect(profile(page).getByRole('heading')).toHaveText('not found');
  });

  test('banner: across the head while allowed; an unearned one shows none', async ({ page }) => {
    const state = fixture();
    await useFake(page, state);
    // demo holds a podium place; quiet's is a built-in.
    for (const [handle, id] of [
      ['demo', 'podium'],
      ['quiet', 'dusk'],
    ] as const) {
      await open(page, handle);
      const banner = page.getByTestId('profile-head').locator('.pf-banner');
      await expect(banner).toHaveAttribute('data-banner', id);
      await expect(banner).toHaveAttribute('aria-hidden', 'true');
      // It spans the head, edge to edge, at both widths.
      for (const w of [1440, 390]) {
        await page.setViewportSize({ width: w, height: 844 });
        // Once laid out at this width: nothing scrolls sideways.
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: `${handle} at ${w}` }).toBe(0);
        const [b, head] = [await banner.boundingBox(), await page.getByTestId('profile-head').boundingBox()];
        expect([b!.x, b!.y, b!.width]).toEqual([head!.x, head!.y, head!.width]);
      }
      await page.setViewportSize({ width: 1280, height: 720 });
    }
    // The held run's owner claims gridshot's #1 on a run that does not count; the hidden run's owner a custom banner.
    for (const r of [state.runs.find((x) => x.held)!, state.runs.find((x) => x.hidden)!]) {
      await open(page, state.profiles.find((p) => p.id === r.userId)!.handle);
      await expect(page.getByTestId('profile-head').locator('.pf-banner')).toHaveCount(0);
    }
    await open(page, 'empty');
    await expect(page.getByTestId('profile-head').locator('.pf-banner')).toHaveCount(0);
  });

  test('banner: the head keeps one height, banner or not, and the skeleton reserves it', async ({ page }) => {
    const state = fixture();
    const heights: Record<string, number[]> = { banner: [], none: [], skeleton: [] };
    await useFake(page, state);
    for (const key of ['banner', 'none'] as const) {
      if (key === 'none') {
        await page.evaluate(() => {
          const s = window.__aimverFake!.get();
          window.__aimverFake!.set({ profiles: s.profiles.map((p) => (p.handle === 'quiet' ? { ...p, bannerChoice: null } : p)) });
        });
      }
      for (const w of [1440, 390]) {
        await page.setViewportSize({ width: w, height: 844 });
        await open(page, 'quiet');
        await expect(page.getByTestId('profile-head').locator('.pf-banner')).toHaveCount(key === 'banner' ? 1 : 0);
        heights[key].push((await page.getByTestId('profile-head').boundingBox())!.height);
      }
    }
    // The skeleton, while the profile is still being read: quiet is ranked, with no bio or socials.
    await page.evaluate(() => window.__aimverFake!.set({ delayMs: 60_000 }));
    for (const w of [1440, 390]) {
      await page.setViewportSize({ width: w, height: 844 });
      await page.goto('/u/quiet');
      heights.skeleton.push((await page.locator('.pf-skel-head').boundingBox())!.height);
    }
    expect(heights.banner).toEqual(heights.none);
    // Within a pixel: the text's line heights fall on fractions.
    heights.skeleton.forEach((h, i) => expect(Math.abs(h - heights.none[i]), `skeleton at ${[1440, 390][i]}`).toBeLessThan(1));
  });

  for (const mode of ['dark', 'light'] as const) {
  test(`banner: the head\'s text reads on every banner, at 1440 and 390, in ${mode} mode`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript((m) => localStorage.setItem('aimver.mode', m), mode);
    const state = fixture();
    const who = withBanners(state);
    await useFake(page, state);
    const worst: Record<string, { figures: number; labels: number }> = {};
    for (const w of [1440, 390]) {
      await page.setViewportSize({ width: w, height: 844 });
      // Without a banner first: the plain card's own figures.
      await open(page, 'empty');
      worst[`none ${w}`] = await heroContrast(page);
      for (const [id, handle] of who) {
        await open(page, handle);
        await expect(page.getByTestId('profile-head').locator('.pf-banner')).toHaveAttribute('data-banner', id);
        worst[`${id} ${w}`] = await heroContrast(page);
      }
    }
    if (process.env.SCREENS) fs.writeFileSync(path.join(process.env.SCREENS, `banner-contrast-${mode}.json`), JSON.stringify(worst, null, 1));
    for (const [k, c] of Object.entries(worst)) {
      expect(c.figures, `${k} figures`).toBeGreaterThanOrEqual(4.5);
      // The labels' grey (--dim) reads at 4.1 on the plain card; on a banner at least 3.7, as on the page's background.
      expect(c.labels, `${k} labels`).toBeGreaterThanOrEqual(3.7);
    }
  });
}

  test('custom banner: the player\'s image across the head, cropped to fill, decorative; the head keeps its height and its text reads', async ({ page }) => {
    const dusk = await drawnImage(page, 'image/webp');
    const bright = await drawnImage(page, 'image/png', 1500, 500, 'bright');
    await useFake(page, withCustomBanner(fixture(), 'quiet', dusk));
    const head = page.getByTestId('profile-head');
    const banner = head.locator('.pf-banner');
    const img = banner.locator('img');
    const heights: Record<string, number[]> = { custom: [], none: [] };
    for (const w of [1440, 390]) {
      await page.setViewportSize({ width: w, height: 844 });
      await open(page, 'quiet');
      await expect(banner).toHaveAttribute('data-banner', 'custom');
      await expect(banner).toHaveAttribute('aria-hidden', 'true');
      await expect(img).toHaveAttribute('alt', '');
      // Built from the player's id and the stored extension: the fake's stored bytes.
      expect(await img.getAttribute('src')).toBe(`data:image/webp;base64,${dusk.toString('base64')}`);
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0))).toBe(1500);
      expect(await img.evaluate((el) => getComputedStyle(el).objectFit)).toBe('cover');
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      const [b, h, i] = [await banner.boundingBox(), await head.boundingBox(), await img.boundingBox()];
      expect([b!.x, b!.y, b!.width]).toEqual([h!.x, h!.y, h!.width]);
      expect([i!.x, i!.y, i!.width, i!.height]).toEqual([b!.x, b!.y, b!.width, b!.height]);
      heights.custom.push(h!.height);
    }
    // Over a pale picture the handle and the numbers still read, on their panels.
    await page.evaluate((data) => {
      const s = window.__aimverFake!.get();
      const path = Object.keys(s.banners)[0].replace(/webp$/, 'png');
      const v = Date.now();
      window.__aimverFake!.set({
        banners: { [path]: { type: 'image/png', data, at: v } },
        profiles: s.profiles.map((p) => (p.handle === 'quiet' ? { ...p, bannerStamp: { ext: 'png', v } } : p)),
      });
    }, bright.toString('base64'));
    for (const w of [1440, 390]) {
      await page.setViewportSize({ width: w, height: 844 });
      await open(page, 'quiet');
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0))).toBe(1500);
      const c = await heroContrast(page);
      expect(c.figures, `figures at ${w}`).toBeGreaterThanOrEqual(4.5);
      expect(c.labels, `labels at ${w}`).toBeGreaterThanOrEqual(3.7);
    }
    // Hidden by the owner, or gone: none, and the head the same height.
    await page.evaluate(() => {
      const s = window.__aimverFake!.get();
      window.__aimverFake!.set({ profiles: s.profiles.map((p) => (p.handle === 'quiet' ? { ...p, bannerHidden: true } : p)) });
    });
    for (const w of [1440, 390]) {
      await page.setViewportSize({ width: w, height: 844 });
      await open(page, 'quiet');
      await expect(banner).toHaveCount(0);
      heights.none.push((await head.boundingBox())!.height);
    }
    expect(heights.custom).toEqual(heights.none);
    await page.evaluate(() => {
      const s = window.__aimverFake!.get();
      window.__aimverFake!.set({ banners: {}, profiles: s.profiles.map((p) => (p.handle === 'quiet' ? { ...p, bannerHidden: false, bannerStamp: null } : p)) });
    });
    await open(page, 'quiet');
    await expect(banner).toHaveCount(0);
  });

  test('share card: title, open graph and twitter tags, and a 1200 x 630 png', async ({ request }) => {
    // As a link unfurler asks: a bot that reads the head without running scripts.
    const bot = { 'user-agent': 'Twitterbot/1.0' };
    const html = await (await request.get('/u/demo', { headers: bot })).text();
    const meta = (key: string) => new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`).exec(html)?.[1] ?? null;
    expect(/<title>([^<]*)<\/title>/.exec(html)?.[1]).toBe('demo · aimVer');
    expect(meta('og:title')).toBe('demo · aimVer');
    expect(meta('og:type')).toBe('profile');
    expect(meta('og:url')).toBe('http://localhost:3100/u/demo');
    expect(meta('twitter:card')).toBe('summary_large_image');
    expect(meta('og:image:width')).toBe('1200');
    expect(meta('og:image:height')).toBe('630');
    const og = meta('og:image');
    const tw = meta('twitter:image');
    expect(og).toMatch(/^http:\/\/localhost:3100\/u\/demo\/opengraph-image(\?|$)/);
    expect(tw).toMatch(/^http:\/\/localhost:3100\/u\/demo\/twitter-image(\?|$)/);

    // One URL per player: any other case moves, permanently, to the lowercase handle.
    const upper = await request.get('/u/DEMO', { headers: bot, maxRedirects: 0 });
    expect(upper.status()).toBe(308);
    expect(upper.headers()['location']).toBe('/u/demo');
    const missing = await (await request.get('/u/nobody', { headers: bot })).text();
    expect(/<title>([^<]*)<\/title>/.exec(missing)?.[1]).toBe('not found · aimVer');
    expect(/<meta property="og:title" content="([^"]*)"/.exec(missing)?.[1]).toBe('not found · aimVer');
    expect(missing).not.toContain('og:url');

    // A player's card is kept ten minutes by the CDN; the wordmark a day.
    const card = 'public, max-age=0, s-maxage=600';
    const wordmark = 'public, max-age=0, s-maxage=86400, stale-while-revalidate=86400';
    // demo's card carries the podium banner, quiet's dusk; empty has none.
    await expectPng(request, og!, 'demo', card);
    await expectPng(request, og!.replace('/u/demo/', '/u/quiet/'), 'quiet', card);
    await expectPng(request, og!.replace('/u/demo/', '/u/empty/'), 'empty', card);
    await expectPng(request, tw!, 'demo-twitter', card);
    await expectPng(request, og!.replace('/u/demo/', '/u/nobody/'), 'nobody', wordmark);
    await expectPng(request, og!.replace('/u/demo/', '/u/%3Cb%3E/'), 'malformed', wordmark);
  });

  test('a section that fails says so in place, and retries alone', async ({ page }) => {
    await useFake(page, { ...fixture(), failing: ['bests', 'recent'] });
    await open(page, 'demo');
    await expect(page.getByTestId('bests-failed')).toHaveText('failedretry');
    await expect(page.getByTestId('recent-failed')).toBeVisible();
    await expect(page.getByTestId('profile-bests').getByText('-', { exact: true })).toHaveCount(0);
    // The rest of the page stands; with no bests there is no graph.
    await expect(page.getByTestId('heatmap-day').first()).toBeVisible();
    await expect(page.getByTestId('profile-setup')).toBeVisible();
    await expect(page.getByTestId('profile-progress')).toHaveCount(0);
    await expect(profile(page).getByRole('heading', { level: 1 })).toHaveText('demo');

    await page.evaluate(() => window.__aimverFake!.set({ failing: ['recent'] }));
    await page.getByTestId('bests-failed').getByRole('button', { name: 'retry', exact: true }).click();
    await expect(page.getByTestId('best-gridshot-30000')).toHaveText(/^\d+#\d+(top \d+%)?$/);
    await expect(page.getByTestId('profile-progress')).toBeVisible();
    await expect(page.getByTestId('recent-failed')).toBeVisible();
    await page.evaluate(() => window.__aimverFake!.set({ failing: [] }));
    await page.getByTestId('recent-failed').getByRole('button', { name: 'retry', exact: true }).click();
    await expect(page.getByTestId('recent-row')).toHaveCount(10);

    await page.evaluate(() => window.__aimverFake!.set({ failing: ['activity', 'series'] }));
    await page.reload();
    await expect(page.getByTestId('activity-failed')).toBeVisible();
    await expect(page.getByTestId('heatmap-day')).toHaveCount(0);
    await expect(page.getByTestId('progress-failed')).toHaveText('failedretry');
    await page.evaluate(() => window.__aimverFake!.set({ failing: [] }));
    await page.getByTestId('progress-failed').getByRole('button', { name: 'retry', exact: true }).click();
    await expect(page.getByTestId('hist-graph').getByRole('img', { name: 'progress graph' })).toBeVisible();
    await page.getByTestId('activity-failed').getByRole('button', { name: 'retry', exact: true }).click();
    await expect(page.getByTestId('heatmap-day')).toHaveCount(heatmapCells([], new Date()).length);
  });

  test('a section read that is offline takes the page offline', async ({ page }) => {
    await useFake(page, fixture());
    await open(page, 'demo');
    await page.evaluate(() => window.__aimverFake!.set({ failing: ['bests'] }));
    await page.reload();
    await expect(page.getByTestId('bests-failed')).toBeVisible();
    await page.evaluate(() => window.__aimverFake!.set({ failing: [], offline: true }));
    await page.getByTestId('bests-failed').getByRole('button', { name: 'retry', exact: true }).click();
    await expect(profile(page).getByRole('heading')).toHaveText('offline');
  });

  test('a renamed handle', async ({ page }) => {
    await useFake(page, asPlayer(fixture(), 'demo'));
    await page.goto('/account');
    const handle = page.getByTestId('account').getByRole('textbox', { name: 'handle', exact: true });
    await expect(handle).toBeEnabled();
    await handle.fill('demo_two');
    await page.getByTestId('account').getByRole('button', { name: 'save', exact: true }).click();
    await expect(nav(page).getByRole('link', { name: 'demo_two' })).toHaveAttribute('href', '/u/demo_two');
    await page.goto('/u/demo');
    await expect(profile(page).getByRole('heading')).toHaveText('not found');
    await open(page, 'demo_two');
    await expect(page.getByTestId('profile-handle')).toHaveText('demo_two');
    await expect(nav(page).getByRole('link', { name: 'demo_two' })).toHaveAttribute('href', '/u/demo_two');
  });

  test('hostile text is text', async ({ page }) => {
    const bio = '<img src=x onerror=alert(1)>';
    let dialogs = 0;
    page.on('dialog', (d) => {
      dialogs++;
      void d.dismiss();
    });
    await useFake(page, { ...signedIn('player', { bio }), session: null });
    await open(page, 'player');
    await expect(page.getByTestId('profile-bio')).toHaveText(bio);
    await expect(profile(page).locator('img[src="x"]')).toHaveCount(0);
    expect(dialogs).toBe(0);
  });

  test('own profile: copy link and edit; held runs only to their owner', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const state = fixture();
    const owner = heldOwner(state);
    await useFake(page, asPlayer(state, owner));
    await open(page, owner);
    const copy = profile(page).getByRole('button', { name: 'copy link', exact: true });
    await copy.click();
    await expect(profile(page).getByRole('button', { name: 'copied' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`http://localhost:3100/u/${owner}`);
    await expect(copy).toHaveText('copy link', { timeout: 3000 });
    await expect(profile(page).getByRole('link', { name: 'edit', exact: true })).toHaveAttribute('href', '/account');

    const held = page.getByTestId('recent-row').filter({ hasText: 'held' });
    await expect(held).toHaveCount(1);
    await expect(held.locator('a')).toHaveCount(0);

    await open(page, 'empty');
    await expect(profile(page).getByRole('button', { name: 'copy link', exact: true })).toHaveCount(0);
    await expect(profile(page).getByRole('link', { name: 'edit', exact: true })).toHaveCount(0);

    await page.evaluate(() => window.__aimverFake!.set({ session: null }));
    await open(page, owner);
    await expect(page.getByTestId('recent-row').first()).toBeVisible();
    await expect(page.getByTestId('profile-recent')).not.toContainText('held');
  });

  test('signing out on one\'s own profile reads it again', async ({ page }) => {
    const state = fixture();
    const owner = heldOwner(state);
    await useFake(page, asPlayer(state, owner));
    await open(page, owner);
    await expect(page.getByTestId('recent-row').filter({ hasText: 'held' })).toHaveCount(1);
    await nav(page).getByRole('button', { name: 'menu' }).click();
    await nav(page).getByRole('button', { name: 'sign out' }).click();
    await expect(profile(page).getByRole('button', { name: 'copy link', exact: true })).toHaveCount(0);
    await expect(page.getByTestId('profile-recent')).not.toContainText('held');
    await expect(page.getByTestId('recent-row').first()).toBeVisible();
  });

  test('discord copies its username', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await useFake(page, fixture());
    await open(page, 'demo');
    const discord = page.getByTestId('social-discord');
    const copy = discord.getByRole('button', { name: 'copy Discord', exact: true });
    const before = (await copy.boundingBox())!;
    const row = (await discord.boundingBox())!;
    await copy.click();
    // The feedback is the icon button's name, tooltip and icon: no word spills out of its square.
    const copied = discord.getByRole('button', { name: 'copied', exact: true });
    await expect(copied).toBeVisible();
    await expect(copied).toHaveAttribute('data-tip', 'copied');
    await expect(copied).toHaveText('');
    const after = (await copied.boundingBox())!;
    expect([after.width, after.height]).toEqual([before.width, before.height]);
    expect((await discord.boundingBox())!.width).toBe(row.width);
    await expect(discord.getByRole('status')).toHaveText('copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('demo.aim');
    // back to the copy icon after a moment
    await expect(copy).toBeVisible({ timeout: 3000 });
  });

  test('offline', async ({ page }) => {
    await useFake(page, { ...fixture(), offline: true });
    await page.goto('/u/demo');
    await expect(profile(page).getByRole('heading')).toHaveText('offline');
    const retry = profile(page).getByRole('button', { name: 'retry', exact: true });
    await expect(retry).toBeVisible();
    await noSentences(page, 'profile');
    await page.evaluate(() => window.__aimverFake!.set({ offline: false }));
    await retry.click();
    await expect(page.getByTestId('profile-handle')).toHaveText('demo');
    expect((await fakeState(page)).offline).toBe(false);
  });

  test('seasons: a podium player\'s finishes newest first in the podium colours; absent without any', async ({ page }) => {
    const state = withJanuaryRuns(fixtureState(FIXTURE_NOW));
    const standing = seasonStandings(state, Date.parse(SEASONS_NOW));
    const rows = standing.map((r) => {
      const p = state.profiles.find((x) => x.id === r.userId)!;
      return { month: r.month, board: r.board, rank: r.rank, userId: r.userId, handle: p.handle, avatarUrl: p.avatarUrl, score: r.score };
    });
    // A player with finishes in both months, one of them first.
    const who = state.profiles.find((p) => profileSeasons(rows, p.id).some((l) => l.rank === 1) && new Set(profileSeasons(rows, p.id).map((l) => l.text.slice(0, 8))).size > 1)!;
    const lines = profileSeasons(rows, who.id);
    expect(lines.length).toBeGreaterThan(1);
    await useFake(page, state);
    await page.clock.setFixedTime(SEASONS_NOW);
    await open(page, who.handle);
    const section = page.getByTestId('profile-seasons');
    await expect(section.getByRole('heading')).toHaveText('seasons');
    const items = page.getByTestId('profile-season');
    await expect(items).toHaveText(lines.map((l) => l.text));
    for (const [i, l] of lines.entries()) await expect(items.nth(i)).toHaveClass(new RegExp(`\\brk-${l.rank}\\b`));
    const gold = await paletteColour(page, '--yellow');
    const first = lines.findIndex((l) => l.rank === 1);
    expect(await items.nth(first).evaluate((e) => getComputedStyle(e).color)).toBe(gold);
    // The seasons come last: nothing already shown moves when they arrive.
    const order = await profile(page).evaluate((el) => [...el.children].map((c) => c.getAttribute('data-testid')));
    expect(order.at(-1)).toBe('profile-seasons');
    await noSentences(page, 'profile-seasons');

    // Without any: a player with no runs, and (at the fixture's clock, before a season has ended) the demo.
    await open(page, 'empty');
    await expect(page.getByTestId('profile-handle')).toHaveText('empty');
    await expect(page.getByTestId('profile-seasons')).toHaveCount(0);
    await page.clock.setFixedTime(FIXTURE_NOW);
    await open(page, 'demo');
    await expect(page.getByTestId('heatmap-day').first()).toBeVisible();
    await expect(page.getByTestId('profile-seasons')).toHaveCount(0);
  });

  test('seasons: a failed read adds nothing, and the page stands', async ({ page }) => {
    await useFake(page, { ...withJanuaryRuns(fixtureState(FIXTURE_NOW)), failing: ['seasons'] });
    await page.clock.setFixedTime(SEASONS_NOW);
    await open(page, 'demo');
    await expect(page.getByTestId('heatmap-day').first()).toBeVisible();
    await expect(page.getByTestId('profile-seasons')).toHaveCount(0);
    for (const id of ['bests-failed', 'activity-failed', 'recent-failed']) await expect(page.getByTestId(id)).toHaveCount(0);
  });

  test('badges: demo shows its earned badges in rarity order, as coloured rings with tips', async ({ page }) => {
    const state = fixture();
    const demo = player(state, 'demo');
    const mine = earned(state, demo.id);
    expect(mine.length).toBeGreaterThan(1);
    const order = BADGES.map((b) => b.id as string);
    expect(mine.map((b) => order.indexOf(b.id))).toEqual(mine.map((b) => order.indexOf(b.id)).sort((a, b) => a - b));
    await useFake(page, state);
    await open(page, 'demo');
    const section = page.getByTestId('profile-badges');
    await expect(section.getByRole('heading', { level: 2 })).toHaveText('badges');
    const items = page.getByTestId('profile-badge');
    await expect(items).toHaveCount(mine.length);
    expect(await items.evaluateAll((els) => els.map((e) => e.getAttribute('data-badge')))).toEqual(mine.map((b) => b.id));
    // icons only: a ring each, no name shown beside it
    await expect(items.locator('.bdg.bdg-tile')).toHaveCount(mine.length);
    for (const [i, b] of mine.entries()) {
      const seen = await items.nth(i).evaluate((e) => [...e.children].filter((c) => !c.matches('.sr-only') && c.checkVisibility()).map((c) => c.className));
      expect(seen, b.id).toEqual(['bdg bdg-tile']);
    }
    // A screen reader reads the name, what it is for and when, once (the drawn tip is hidden from it).
    for (const [i, b] of mine.entries()) {
      const read = await items.nth(i).ariaSnapshot();
      expect(read, b.id).toBe(`- listitem: ${b.lines.join(', ')}`);
      await expect(items.nth(i)).toHaveAttribute('data-badge-tip', b.tip);
    }
    // Right under the head: part of the first paint, so nothing drawn moves when it shows.
    const kids = await profile(page).evaluate((el) => [...el.children].map((c) => c.getAttribute('data-testid')));
    expect(kids.indexOf('profile-badges')).toBe(kids.indexOf('profile-head') + 1);
    // Hidden until asked for; keyboard focus shows the tip: name, what it is for, when.
    expect((await tipOf(items.first())).shown).toBe(false);
    await keyFocus(page, items.first());
    await expect.poll(async () => (await tipOf(items.first())).shown).toBe(true);
    const shown = await tipOf(items.first());
    expect(shown.lines).toEqual(mine[0].lines);
    expect(shown.hidden).toBe('true');
    expect((await items.first().ariaSnapshot()).split(mine[0].lines[1]).length - 1).toBe(1);
    // It opens below its badge (the heading above stays in sight), its caret on the badge, and fits its text.
    const tile = (await items.first().boundingBox())!;
    expect(shown.top).toBeGreaterThanOrEqual(tile.y + tile.height);
    expect(shown.caretOff).toBeLessThanOrEqual(1.5);
    expect(shown.slack).toBeLessThanOrEqual(2);
    // Hover shows the next one's.
    await items.nth(1).hover();
    await expect.poll(async () => (await tipOf(items.nth(1))).shown).toBe(true);
    await noSentences(page, 'profile');

    // A #1: its tip lists its boards.
    const { p, first } = firstHolder(state);
    await open(page, p.handle);
    const one = page.locator('[data-testid=profile-badge][data-badge=first]');
    const boards = boardsOf(first!).map(boardName).join(', ');
    await expect(one).toHaveAttribute('data-badge-tip', new RegExp(`^#1 · on ${boards} · earned (by )?\\d{4}-\\d{2}-\\d{2}$`));
    // its long tip wraps, its box no wider than its widest line
    await one.hover();
    await expect.poll(async () => (await tipOf(one)).shown).toBe(true);
    expect((await tipOf(one)).slack).toBeLessThanOrEqual(2);
    await noSentences(page, 'profile');
  });

  test('badges: each family its own colour in a 32 px ring, a tier its number and unit', async ({ page }) => {
    const state = fixture();
    const { p } = firstHolder(state);
    const at = new Date(Date.now() - 86_400_000).toISOString();
    const ids = ['dev', 'supporter', 'time-100h', 'runs-10000', 'streak-7', 'beta'] as const;
    state.badges = [...(state.badges ?? []).filter((b) => !(b.userId === p.id && (ids as readonly string[]).includes(b.badge))), ...ids.map((badge) => ({ userId: p.id, badge, at, runs: [], backfill: false }))];
    await useFake(page, state);
    await open(page, p.handle);
    const items = page.getByTestId('profile-badge');
    await expect(items.first()).toBeVisible();
    const drawn = await items.evaluateAll((els) =>
      els.map((e) => {
        const bdg = e.querySelector('.bdg')!;
        const probe = document.createElement('span');
        probe.style.color = `var(--${bdg.getAttribute('data-colour')})`;
        document.body.append(probe);
        const want = getComputedStyle(probe).color;
        probe.remove();
        const box = bdg.getBoundingClientRect();
        const svg = bdg.querySelector('svg')!.getBoundingClientRect();
        return { id: e.getAttribute('data-badge')!, family: bdg.getAttribute('data-family'), colour: bdg.getAttribute('data-colour'), ink: getComputedStyle(bdg).color, want, w: box.width, h: box.height, icon: svg.width, tier: bdg.querySelector('.bdg-tier')?.textContent ?? null };
      }),
    );
    for (const d of drawn) {
      const def = badgeDef(d.id as BadgeId);
      expect(d.family, d.id).toBe(def.family);
      expect(d.colour, d.id).toBe(BADGE_COLOUR[def.family]);
      expect(d.ink, d.id).toBe(d.want);
      // the 32 px ring, a tier's number with its unit beside it
      expect(d.h, d.id).toBe(32);
      expect(d.icon, d.id).toBe(32);
      if (def.tier === null) expect(d.w, d.id).toBe(32);
      else expect(d.w, d.id).toBeGreaterThan(32);
      expect(d.tier, d.id).toBe(badgeTierLabel(d.id as BadgeId));
    }
    // the families on show differ in colour where the spec says they do
    const ink = (id: string) => drawn.find((d) => d.id === id)!.ink;
    expect(new Set([ink('dev'), ink('supporter'), ink('time-100h'), ink('runs-10000'), ink('streak-7')]).size).toBe(5);
  });

  test('badges: one tip at a time: a clicked badge\'s tip gives way to a hovered one, and a click elsewhere closes it', async ({ page }) => {
    await useFake(page, fixture());
    await open(page, 'demo');
    const items = page.getByTestId('profile-badge');
    const tips = page.locator('.pf-tip');
    const visible = () => tips.evaluateAll((els) => els.filter((e) => e.checkVisibility()).length);
    await items.first().click();
    await expect(items.first()).toBeFocused();
    await expect.poll(visible).toBe(1);
    await items.nth(1).hover();
    await expect.poll(async () => (await tipOf(items.nth(1))).shown).toBe(true);
    expect(await visible()).toBe(1);
    // the pointer off the badges: the focused one's tip again, then a click elsewhere closes it
    await page.mouse.move(5, 5);
    await expect.poll(async () => (await tipOf(items.first())).shown).toBe(true);
    await page.getByTestId('profile-badges').getByRole('heading').click();
    await expect.poll(visible).toBe(0);
    await expect(items.first()).not.toBeFocused();
  });

  // A press the browser itself does not move focus for (here a bare pointerdown, with no mousedown after
  // it) still lets go of the focused badge: the page's own pointerdown listener closes the tip.
  test('badges: a press elsewhere that does not move focus still blurs a focused badge', async ({ page }) => {
    await useFake(page, fixture());
    await open(page, 'demo');
    const items = page.getByTestId('profile-badge');
    await items.first().click();
    await expect(items.first()).toBeFocused();
    // the pointer off it, so only focus holds its tip up (a hover would keep it shown on its own)
    await page.mouse.move(0, 0);
    await expect.poll(async () => (await tipOf(items.first())).shown).toBe(true);
    // a press inside the badge keeps it
    await items.first().dispatchEvent('pointerdown', { bubbles: true });
    await expect(items.first()).toBeFocused();
    await page.getByTestId('profile-badges').getByRole('heading').dispatchEvent('pointerdown', { bubbles: true });
    await expect(items.first()).not.toBeFocused();
    await expect.poll(async () => (await tipOf(items.first())).shown).toBe(false);
  });

  test('badges: the open tip is placed again when the window is resized', async ({ page }) => {
    const state = fixture();
    const { p } = firstHolder(state);
    await useFake(page, state);
    await open(page, p.handle);
    const one = page.locator('[data-testid=profile-badge][data-badge=first]');
    await keyFocus(page, one);
    await expect.poll(async () => (await tipOf(one)).shown).toBe(true);
    // narrower than the tip was laid out for: it wraps again, inside the gutter, its caret on its badge
    await page.setViewportSize({ width: 300, height: 900 });
    await expect.poll(async () => (await tipOf(one)).right).toBeLessThanOrEqual(285);
    const tip = await tipOf(one);
    expect(tip.left).toBeGreaterThanOrEqual(15);
    expect(tip.caretOff).toBeLessThanOrEqual(1.5);
    expect(tip.slack).toBeLessThanOrEqual(2);
  });

  test('badges: on a touch screen a tap shows the tip and a tap elsewhere hides it', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark' });
    const page = await ctx.newPage();
    await useFake(page, fixture());
    await open(page, 'demo');
    const items = page.getByTestId('profile-badge');
    await expect(items.first()).toBeVisible();
    expect((await tipOf(items.first())).shown).toBe(false);
    await items.first().tap();
    await expect.poll(async () => (await tipOf(items.first())).shown).toBe(true);
    const tip = await tipOf(items.first());
    expect(tip.left).toBeGreaterThanOrEqual(15);
    expect(tip.right).toBeLessThanOrEqual(tip.view - 15);
    // a tap on another badge moves the tip there
    await items.nth(1).tap();
    await expect.poll(async () => (await tipOf(items.nth(1))).shown).toBe(true);
    expect((await tipOf(items.first())).shown).toBe(false);
    // a tap elsewhere hides it
    await page.getByTestId('profile-badges').getByRole('heading').tap();
    await expect.poll(async () => (await tipOf(items.nth(1))).shown).toBe(false);
    await expect(items.nth(1)).not.toBeFocused();
    // a touch screen has no hover: nothing is shown through a hover left behind
    expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(false);
    await ctx.close();
  });

  test('badges: none earned shows no section', async ({ page }) => {
    const state = fixture();
    const empty = player(state, 'empty');
    state.badges = (state.badges ?? []).filter((b) => b.userId !== empty.id);
    await useFake(page, state);
    await open(page, 'empty');
    await expect(page.getByTestId('profile-handle')).toHaveText('empty');
    await expect(page.getByTestId('profile-bests')).toBeVisible();
    await expect(page.getByTestId('profile-badges')).toHaveCount(0);
  });

  test('badges: a banned player\'s profile is not found (guard)', async ({ page }) => {
    const state = fixture();
    const banned = state.profiles.find((p) => p.banned)!;
    state.badges = [...(state.badges ?? []), { userId: banned.id, badge: 'beta', at: new Date().toISOString(), runs: [], backfill: false }];
    await useFake(page, state);
    await page.goto(`/u/${banned.handle}`);
    await expect(profile(page).getByRole('heading')).toHaveText('not found');
    await expect(page.getByTestId('profile-badges')).toHaveCount(0);
  });

  test('badges: a #1 whose run is hidden is gone', async ({ page }) => {
    const state = fixture();
    // A #1 held through one run only.
    const holder = state.profiles.find((p) => liveBadges(state, p.id).find((b) => b.badge === 'first')?.runs.length === 1);
    expect(holder, 'a fixture player holds #1 through one run').toBeDefined();
    const run = liveBadges(state, holder!.id).find((b) => b.badge === 'first')!.runs[0];
    await useFake(page, state);
    await open(page, holder!.handle);
    await expect(page.locator('[data-testid=profile-badge][data-badge=first]')).toHaveCount(1);
    const runs = state.runs.map((r) => (r.userId === holder!.id && r.summary.id === run.runId ? { ...r, hidden: true } : r));
    await page.evaluate((rs) => window.__aimverFake!.set({ runs: rs }), runs);
    await page.reload();
    await expect(page.getByTestId('profile-head')).toBeVisible();
    await expect(page.getByTestId('profile-badges')).toBeVisible();
    await expect(page.locator('[data-testid=profile-badge][data-badge=first]')).toHaveCount(0);
  });

  test('badges: at 390 the longest tip wraps inside the screen, and nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const state = fixture();
    const { p } = firstHolder(state);
    await useFake(page, state);
    await open(page, p.handle);
    const items = page.getByTestId('profile-badge');
    await expect(items.first()).toBeVisible();
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(await sideways()).toBe(0);
    for (let i = 0; i < (await items.count()); i++) {
      await items.nth(i).hover();
      await expect.poll(async () => (await tipOf(items.nth(i))).shown).toBe(true);
      const tip = await tipOf(items.nth(i));
      const text = tip.lines.join(' / ');
      // inside the page's 16 px gutter, its caret still on its badge
      expect(tip.left, text).toBeGreaterThanOrEqual(15);
      expect(tip.right, text).toBeLessThanOrEqual(tip.view - 15);
      expect(tip.caretOff, text).toBeLessThanOrEqual(1.5);
      expect(tip.slack, text).toBeLessThanOrEqual(2);
      expect(await sideways(), text).toBe(0);
    }
  });

  test('no horizontal scroll at 390 x 844', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await useFake(page, fixture());
    await open(page, 'demo');
    await expect(page.getByTestId('heatmap-day').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });

  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [360, 780],
  ] as const) {
    test(`at ${width} the progress drill tabs and lengths are whole and visible, none scrolled out of sight`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useFake(page, fixture());
      await open(page, 'demo');
      await expect(page.getByTestId('profile-progress').getByRole('tab')).toHaveCount(5);
      const read = await page.getByTestId('profile-progress').evaluate((sec) => {
        const box = (e: Element) => {
          const r = e.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        };
        return {
          card: box(sec),
          groups: [...sec.querySelectorAll('[role=tablist], .seg')].map((g) => ({
            clipped: g.scrollWidth > g.clientWidth + 1,
            box: box(g),
            options: [...g.querySelectorAll('button')].map((b) => ({ text: b.textContent, lines: b.getClientRects().length, wraps: b.scrollWidth > b.clientWidth + 1, ...box(b) })),
          })),
        };
      });
      expect(read.groups).toHaveLength(2);
      for (const g of read.groups) {
        expect(g.clipped, 'a group scrolls inside itself').toBe(false);
        for (const o of g.options) {
          expect(o.wraps, `${o.text} is cut`).toBe(false);
          expect(o.left >= g.box.left - 0.5 && o.right <= g.box.right + 0.5, `${o.text} is outside its group`).toBe(true);
          expect(o.left >= read.card.left && o.right <= read.card.right, `${o.text} is outside the card`).toBe(true);
        }
      }
    });
  }
});

// Screenshots of the profile for review, not assertions: skipped unless SCREENS names the directory
// to write them to.
test.describe('screens', () => {
  const DIR = process.env.SCREENS;
  test.skip(!DIR, 'set SCREENS to a directory to write profile screenshots');
  test.use({ reducedMotion: 'reduce' });

  async function shoot(page: Page, name: string): Promise<void> {
    for (const [w, h] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width: w, height: h });
      // The graph sizes itself to its box after a resize.
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(DIR!, `profile-${name}-${w}.png`), fullPage: true });
    }
  }

  test('banner screens', async ({ page }) => {
    const state = fixture();
    const who = withBanners(state);
    await useFake(page, state);
    for (const [id, handle] of who) {
      await open(page, handle);
      await expect(page.getByTestId('profile-head').locator('.pf-banner')).toHaveAttribute('data-banner', id);
      for (const [w, h] of [
        [1440, 900],
        [390, 844],
      ] as const) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(150);
        await page.screenshot({ path: path.join(DIR!, `profile-banner-${id}-${w}.png`) });
      }
    }
  });

  test('custom banner screens', async ({ page }) => {
    const dusk = await drawnImage(page, 'image/webp');
    const state = withCustomBanner(fixture(), 'demo', dusk);
    await useFake(page, state);
    await open(page, 'demo');
    await expect(page.getByTestId('profile-head').locator('.pf-banner')).toHaveAttribute('data-banner', 'custom');
    for (const [w, h] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(DIR!, `profile-banner-custom-${w}.png`) });
    }
  });

  // The badges strip on players holding many (tiers, a #1 on boards, backfilled and recent ones), a few
  // and one, a tip open, in ice and frost at both widths.
  test('badge screens', async ({ page }) => {
    const state = fixture();
    const { p, first } = firstHolder(state);
    const run = first!.runs[0];
    const at = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const more = (['dev', 'supporter', 'perfect', 'podium', 'time-100h', 'runs-1000', 'streak-30', 'time-10h', 'streak-7', 'runs-100'] as const).map((badge) => ({
      userId: p.id,
      badge,
      at,
      runs: ['perfect', 'podium'].includes(badge) ? [run] : [],
      backfill: false,
    }));
    // one: a player holding beta tester alone
    const solo = state.profiles.find((x) => !x.banned && x.id !== p.id && x.handle !== 'demo' && liveBadges(state, x.id).length > 0)!;
    state.badges = [
      ...(state.badges ?? []).filter((b) => !(b.userId === p.id && more.some((m) => m.badge === b.badge)) && b.userId !== solo.id),
      ...more,
      { userId: solo.id, badge: 'beta', at, runs: [], backfill: true },
    ];
    await withoutDevIndicator(page);
    await useFake(page, state);
    for (const t of SHEET_THEMES) {
      await withTheme(page, t);
      fs.mkdirSync(path.join(DIR!, t.theme), { recursive: true });
      for (const [w, h] of [
        [1440, 900],
        [390, 844],
      ] as const) {
        await page.setViewportSize({ width: w, height: h });
        for (const [who, handle] of [
          ['many', p.handle],
          ['few', 'demo'],
          ['one', solo.handle],
        ] as const) {
          await open(page, handle);
          const strip = page.getByTestId('profile-badges');
          await strip.scrollIntoViewIfNeeded();
          await page.waitForTimeout(150);
          await page.screenshot({ path: path.join(DIR!, t.theme, `profile-badges-${who}-${w}.png`) });
          const box = (await strip.boundingBox())!;
          // the strip alone, then with a tip open (room below it for the tip)
          await strip.screenshot({ path: path.join(DIR!, t.theme, `profile-badges-${who}-strip-${w}.png`) });
          const tipped = who === 'many' ? page.locator('[data-testid=profile-badge][data-badge=first]') : page.getByTestId('profile-badge').first();
          await tipped.hover();
          await expect(tipped.locator('.pf-tip')).toBeVisible();
          await page.waitForTimeout(150);
          await page.screenshot({ path: path.join(DIR!, t.theme, `profile-badges-${who}-tip-${w}.png`), clip: { x: 0, y: Math.max(0, box.y - 8), width: w, height: box.height + 110 } });
          await page.mouse.move(0, 0);
        }
      }
    }
  });

  test('profile screens', async ({ page }) => {
    const state = fixture();
    const owner = heldOwner(state);
    // Another player: a generated one with a setup card, among the middle of the boards.
    const other = state.profiles[40].handle;
    state.profiles[40] = { ...state.profiles[40], setup: { mouse: 'superlight 2', dpi: 800, cm360: 41.6, gameId: 'cs2' }, finder: { state: 'found', cm360: 40.9 } };
    await useFake(page, asPlayer(state, owner));

    await open(page, owner);
    await shoot(page, 'own');
    await page.evaluate(() => window.__aimverFake!.set({ session: null }));
    await open(page, other);
    await shoot(page, 'other');
    await open(page, 'demo');
    await shoot(page, 'socials');
    await open(page, 'empty');
    await shoot(page, 'empty');
    await page.goto('/u/nobody');
    await expect(profile(page).getByRole('heading')).toHaveText('not found');
    await shoot(page, 'not-found');
    await page.evaluate(() => window.__aimverFake!.set({ failing: ['bests', 'recent'] }));
    await open(page, 'demo');
    await expect(page.getByTestId('bests-failed')).toBeVisible();
    await shoot(page, 'section-failed');
    await page.evaluate(() => window.__aimverFake!.set({ failing: [], offline: true }));
    await page.goto('/u/demo');
    await expect(profile(page).getByRole('button', { name: 'retry', exact: true })).toBeVisible();
    await shoot(page, 'offline');
  });
});

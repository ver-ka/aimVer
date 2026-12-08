import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { DEFAULT_DISPLAY, DEFAULT_SETTINGS, type MapTheme } from '../src/store';
import { CD, LENGTHS, PLAYERS, URL, cut, drive, savedFinder, scriptSession, seedBefore, withSettings } from './finder-script';

// Screenshots of the sens finder for review, not assertions: skipped unless SCREENS names the
// directory to write them to. 1440x900 and 390x844 (the phone's whole scrolled page as well).

const DIR = process.env.SCREENS;
test.skip(!DIR, 'set SCREENS to a directory to write finder screenshots');
test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });

async function shoot(page: Page, name: string, full = true): Promise<void> {
  for (const [w, h] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(DIR!, `${name}-${w}.png`), fullPage: full });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

const display = (theme: MapTheme) => ({ ...DEFAULT_DISPLAY, map: { ...DEFAULT_DISPLAY.map, theme } });

// The dashboard in both modes: empty, after one session (back from its result), and with older
// sessions stored (three of this setup, one of another dpi, dimmed).
for (const mode of ['dark', 'light'] as const) {
  test(`finder dashboard (${mode})`, async ({ page }) => {
    if (mode === 'light') await page.addInitScript(() => localStorage.setItem('aimver.mode', 'light'));
    await withSettings(page, { gameId: 'valorant' });
    await page.goto(URL);
    await expect(page.getByTestId('finder-go')).toBeEnabled();
    await shoot(page, `finder-dash-empty-${mode}`);
    const s = scriptSession(PLAYERS.found);
    await drive(page, s.steps);
    await page.getByTestId('finder-go').click();
    await expect(page.getByTestId('finder-result')).toHaveAttribute('data-state', 'found', { timeout: 20000 });
    await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);
    await page.waitForTimeout(200);
    await shoot(page, `finder-result-found-${mode}`);
    await page.getByTestId('finder-back').click();
    await expect(page.getByTestId('finder-session')).toHaveCount(1);
    await shoot(page, `finder-dash-one-${mode}`);
    await seedBefore(page, [
      { minutes: 3000, scale: 1.16 },
      { minutes: 1500, dpi: 1600, scale: 1.4 },
      { minutes: 40, scale: 1.07 },
    ]);
    await page.goto(URL);
    await expect(page.getByTestId('finder-graph').getByTestId('finder-point')).toHaveCount(3);
    await shoot(page, `finder-dash-three-${mode}`);
  });
}

for (const state of ['found', 'edge', 'flat'] as const) {
  test(`finder result ${state === 'flat' ? 'flat-keep' : state}`, async ({ page }) => {
    const s = scriptSession(PLAYERS[state]);
    await withSettings(page, { gameId: 'valorant' });
    await page.goto(URL);
    await drive(page, s.steps);
    await page.getByTestId('finder-go').click();
    await expect(page.getByTestId('finder-result')).toHaveAttribute('data-state', state, { timeout: 20000 });
    await page.waitForTimeout(200);
    await shoot(page, `finder-result-${state === 'flat' ? 'flat-keep' : state}`);
    if (state === 'found') return;
    // The dashboard with that session, once it is saved: a flat or an edge estimate.
    await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);
    await page.getByTestId('finder-back').click();
    await expect(page.getByTestId('finder-sessions')).toHaveText('1');
    await shoot(page, `finder-dash-${state}`);
  });
}

for (const theme of ['aimver', 'white room'] as const) {
  test(`finder block in progress, paused (${theme})`, async ({ page }) => {
    const s = scriptSession(PLAYERS.found);
    await withSettings(page, { display: display(theme) });
    await page.goto(URL);
    // Block 2: nine clicks in, the outer target up.
    await drive(page, [s.steps[0], s.steps[1], cut(s.steps[2], 9)]);
    await page.getByTestId('finder-go').click();
    await expect(page.getByTestId('hud-step')).toHaveText('2 / 10', { timeout: 15000 });
    await expect(page.getByTestId('hud-count')).toHaveText(`4 / ${LENGTHS.flicks}`);
    const tag = theme === 'aimver' ? '' : '-white';
    await shoot(page, `finder-block${tag}`, false);
    await page.evaluate(() => window.__aimverInput!.loseLock());
    await expect(page.getByTestId('finder-resume')).toHaveText('Click to resume', { timeout: 3000 });
    await shoot(page, `finder-paused${tag}`, false);
  });
}

test('finder countdown', async ({ page }) => {
  await withSettings(page);
  // Full 3 s countdowns; the warm-up plays nothing and the first block waits on its countdown.
  await page.goto(URL.replace(`cd=${CD}`, 'cd=3000'));
  await drive(page, [[]], 3000);
  await page.getByTestId('finder-go').click();
  await expect(page.getByTestId('hud-step')).toHaveText('1 / 10', { timeout: 15000 });
  await expect(page.getByTestId('start-note')).toHaveText('block 1 / 10');
  await page.screenshot({ path: path.join(DIR!, 'finder-countdown-1440.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(DIR!, 'finder-countdown-390.png') });
});

test('finder turn check and no match', async ({ page }) => {
  await withSettings(page, { gameId: 'valorant' });
  await page.goto(`${URL}&tc=1`);
  await expect(page.getByTestId('finder-go')).toBeEnabled();
  await page.getByTestId('finder-go').click();
  await expect(page.getByTestId('finder-check')).toBeVisible();
  // A quarter turn in: the marker off to the left.
  const quarter = Math.round((DEFAULT_SETTINGS.cm360 / 2.54) * DEFAULT_SETTINGS.mice[0].dpi * 0.25);
  await page.evaluate((n) => {
    const input = window.__aimverInput!;
    input.emitMove(performance.now(), 0, 0);
    input.emitMove(performance.now(), n, 0);
  }, quarter);
  await expect(page.getByTestId('finder-check-turned')).toHaveText('90.0');
  await shoot(page, 'finder-check', false);
  await page.evaluate(() => window.__aimverInput!.loseLock());
  await expect(page.getByTestId('finder-check-resume')).toHaveText('Click to resume', { timeout: 3000 });
  await shoot(page, 'finder-check-paused', false);
  await page.getByTestId('finder-check-nomatch').click();
  await expect(page.getByTestId('finder-nomatch')).toBeVisible();
  await shoot(page, 'finder-nomatch');
});

test('finder result raw off', async ({ page }) => {
  const s = scriptSession(PLAYERS.found);
  await withSettings(page, { gameId: 'valorant' });
  await page.goto(`${URL}&raw=0`);
  await drive(page, s.steps);
  await page.getByTestId('finder-go').click();
  await expect(page.getByTestId('finder-result')).toHaveAttribute('data-state', 'found', { timeout: 20000 });
  await page.waitForTimeout(200);
  await shoot(page, 'finder-result-rawoff');
  // The dashboard after that lock: raw off.
  await expect.poll(async () => (await savedFinder(page)).sessions.length).toBe(1);
  await page.goto(`${URL}&raw=0`);
  await expect(page.getByTestId('finder-raw')).toHaveText('Raw off');
  await shoot(page, 'finder-dash-rawoff');
});

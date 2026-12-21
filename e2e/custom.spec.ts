import { expect, test, type Locator, type Page } from '@playwright/test';
import { MAX_PRESETS, RETIRED_PRESETS, encodePreset, type Preset } from '../src/preset';
import { clustersFieldMax, newPreset } from '../src/app/custom/logic';
import { DEFAULT_PARAMS, type ClustersParams } from '../src/sim';
import { CLICK_TO_START, firstStepHits, noSentences as sentences, paletteColour, pastLockGuard } from './helpers';

const PRESETS_KEY = 'aimver.presets.v1';
/** A number as the editor's fields show it. */
const shown = (n: number): string => String(Number(n.toFixed(3)));
const stored = (page: Page): Promise<Preset[]> => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]') as Preset[], PRESETS_KEY);

/** Labels and numbers only, in lowercase, in the page's main. */
const noSentences = (page: Page): Promise<void> => sentences(page, page.locator('main'));

const row = (page: Page, name: string): Locator => page.getByTestId('preset-row').filter({ has: page.getByTestId('preset-name').getByText(name, { exact: true }) });
const step = (page: Page, i: number): Locator => page.getByTestId('step').nth(i);
const drills = (page: Page): Promise<string[]> => page.getByTestId('steps').locator('select').evaluateAll((s) => s.map((e) => (e as HTMLSelectElement).value));

/**
 * The player's own copies of the retired built-ins (warm-up, precision, reflex: same names and steps, their
 * own ids, no built-in mark), stored by `withMine`. /custom lists only the player's presets
 * since routines, so these stand in for the built-ins the list used to open with.
 */
const MINE: Preset[] = RETIRED_PRESETS.map((p, i) => {
  const own: Preset = { ...structuredClone(p), id: `b0000000-0000-4000-8000-00000000000${i + 1}` };
  delete own.builtin;
  return own;
});
const warmupOf = (list: readonly Preset[]) => list.find((p) => p.name === 'warm-up')!;
/** Stores MINE once, at the test's next page load (a session mark keeps later loads from overwriting what the test saves). */
async function withMine(page: Page): Promise<void> {
  await page.addInitScript(
    ([key, v]) => {
      if (sessionStorage.getItem('e2e.mine') !== null) return;
      sessionStorage.setItem('e2e.mine', '1');
      localStorage.setItem(key, v);
    },
    [PRESETS_KEY, JSON.stringify(MINE)] as const,
  );
}

async function newOne(page: Page): Promise<string> {
  await page.goto('/custom');
  await page.getByRole('button', { name: 'new', exact: true }).click();
  await expect(page).toHaveURL(/\/custom\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('name')).toBeVisible();
  return page.url().split('/').pop()!;
}

test('the list holds no built-ins: empty for a new player; the player\'s own presets with their steps, time, best and play', async ({ page }) => {
  await page.goto('/custom');
  await expect(page.getByTestId('preset-head')).toBeVisible();
  await expect(page.getByTestId('preset-row')).toHaveCount(0);
  await noSentences(page);
  await withMine(page);
  await page.reload();
  await expect(page.getByTestId('preset-row')).toHaveCount(3);
  await expect(page.getByTestId('preset-name')).toHaveText(['warm-up', 'precision', 'reflex']);
  await expect(row(page, 'warm-up').getByTestId('preset-steps')).toHaveText('3');
  await expect(row(page, 'warm-up').getByTestId('preset-time')).toHaveText('1:30');
  await expect(row(page, 'precision').getByTestId('preset-time')).toHaveText('1:30');
  await expect(page.getByTestId('preset-best')).toHaveText(['-', '-', '-']);
  // the player's own: each can be edited and deleted
  await expect(page.getByRole('link', { name: 'edit' })).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'delete' })).toHaveCount(3);
  await expect(page.getByRole('link', { name: 'play' })).toHaveCount(3);
  await expect(row(page, 'warm-up').getByRole('link', { name: 'play' })).toHaveAttribute('href', `/play/custom/${MINE[0].id}`);
  // one primary: New filled in the blue; Import plain; a row's icons are the blue ink, no fill
  const blue = await paletteColour(page, '--blue');
  await expect(page.getByRole('button', { name: 'new', exact: true })).toHaveCSS('background-color', blue);
  await expect(page.getByRole('button', { name: 'import' })).not.toHaveCSS('color', blue);
  await expect(row(page, 'warm-up').getByRole('link', { name: 'play' })).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await noSentences(page);
});

test('a custom row has four icon actions in the blue, each named with a tooltip; no row is a built-in\'s', async ({ page }) => {
  await withMine(page);
  await newOne(page);
  await page.getByTestId('name').fill('Warmup B');
  await page.goto('/custom');
  const mine = row(page, 'Warmup B');
  const blue = await paletteColour(page, '--blue');
  const actions = [
    mine.getByRole('link', { name: 'play', exact: true }),
    mine.getByRole('link', { name: 'edit', exact: true }),
    mine.getByRole('button', { name: 'duplicate', exact: true }),
    mine.getByRole('button', { name: 'delete', exact: true }),
  ];
  const size = [];
  for (const [i, a] of actions.entries()) {
    await expect(a).toHaveAttribute('data-tip', ['play', 'edit', 'duplicate', 'delete'][i]);
    await expect(a).toHaveCSS('color', blue);
    await expect(a.locator('svg')).toHaveCount(1);
    size.push(await a.evaluate((e) => [e.getBoundingClientRect().width, e.getBoundingClientRect().height, e.querySelector('svg')!.getBoundingClientRect().width]));
  }
  expect(new Set(size.map((s) => s.join('x'))).size).toBe(1);
  const tops = await Promise.all(actions.map((a) => a.evaluate((e) => e.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  // a tooltip shows on hover
  await actions[1].hover();
  expect(await actions[1].evaluate((e) => getComputedStyle(e, '::after').opacity)).toBe('1');
  // the player's own name is marked, and shown as typed, past the strict guard
  await expect(mine.getByTestId('preset-name')).toHaveAttribute('data-player', '');
  await noSentences(page);
  // no built-in is listed: every row is the player's, with all four actions and its name marked as theirs
  const warm = row(page, 'warm-up');
  await expect(page.getByTestId('preset-row')).toHaveCount(4);
  for (const r of await page.getByTestId('preset-row').all()) {
    await expect(r.locator('.btn-icon:not([aria-hidden])')).toHaveCount(4);
    await expect(r.getByTestId('preset-name')).toHaveAttribute('data-player', '');
  }
  // the icon columns line up between rows
  const xs = (r: Locator) => Promise.all(['play', 'duplicate', 'copy code'].map((n) => r.getByRole(n === 'play' ? 'link' : 'button', { name: n, exact: true }).evaluate((e) => Math.round(e.getBoundingClientRect().left))));
  expect(await xs(warm)).toEqual(await xs(mine));
});

test('a stored name exactly `preset` shows as Preset', async ({ page }) => {
  const old = JSON.stringify([{ ...newPreset('old', '2026-12-01T10:00:00.000Z'), name: 'preset' }]);
  await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [PRESETS_KEY, old]);
  await page.goto('/custom');
  await expect(page.getByTestId('preset-list').locator('[data-player]')).toHaveText('preset');
});

test('Copy code and Copied take the same room, and removing a step is a delete icon', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await withMine(page);
  await page.goto('/custom');
  const warm = row(page, 'warm-up');
  const b = warm.getByRole('button', { name: 'copy code' });
  const before = await b.evaluate((e) => e.getBoundingClientRect().width);
  await b.click();
  const after = await warm.getByRole('button', { name: 'copied' }).evaluate((e) => e.getBoundingClientRect().width);
  expect(after).toBe(before);
  await newOne(page);
  await expect(step(page, 0).getByRole('button', { name: 'remove step' })).toHaveAttribute('data-tip', 'remove step');
});

test('the editor shows its labels and step cards in lowercase', async ({ page }) => {
  await newOne(page);
  await page.getByTestId('name').fill('Warmup B');
  await expect(page.getByLabel('name', { exact: true })).toBeVisible();
  await expect(step(page, 0).getByLabel('seconds', { exact: true })).toBeVisible();
  await expect(step(page, 0).getByRole('button', { name: 'up' })).toBeVisible();
  await expect(step(page, 0).getByRole('button', { name: 'remove' })).toBeVisible();
  await expect(page.getByTestId('step-0-cols-row').getByText('columns', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'back to custom' })).toBeVisible();
  await expect(page.getByRole('option', { name: 'gridshot' })).toHaveCount(2);
  await expect(page.getByTestId('step-0-lifetime-on').locator('..')).toHaveText('lifetime');
  await noSentences(page);
});

test('a built-in id, a routine id or an unknown id shows not found in the editor', async ({ page }) => {
  await page.goto('/custom/builtin-warmup');
  await expect(page.getByText('not found')).toBeVisible();
  await page.goto('/custom/routine-core-1');
  await expect(page.getByText('not found')).toBeVisible();
  await page.goto('/custom/nope');
  await expect(page.getByText('not found')).toBeVisible();
  await noSentences(page);
});

test('build a preset: add, reorder, change a parameter and a modifier, and it survives a reload', async ({ page }) => {
  await newOne(page);
  await expect(page.getByTestId('name')).toHaveValue('preset');
  await page.getByTestId('add-drill').selectOption('flicks');
  await page.getByRole('button', { name: 'add step' }).click();
  await page.getByTestId('add-drill').selectOption('precision');
  await page.getByRole('button', { name: 'add step' }).click();
  expect(await drills(page)).toEqual(['gridshot', 'flicks', 'precision']);
  await expect(page.getByTestId('total')).toHaveText('1:30');
  await step(page, 0).getByRole('button', { name: 'down' }).click();
  expect(await drills(page)).toEqual(['flicks', 'gridshot', 'precision']);
  await expect(step(page, 0).getByRole('button', { name: 'up' })).toBeDisabled();
  await expect(step(page, 2).getByRole('button', { name: 'down' })).toBeDisabled();
  await step(page, 1).getByRole('button', { name: 'up' }).click();
  expect(await drills(page)).toEqual(['gridshot', 'flicks', 'precision']);
  await step(page, 0).getByRole('button', { name: 'down' }).click();
  expect(await drills(page)).toEqual(['flicks', 'gridshot', 'precision']);
  const name = page.getByTestId('name');
  await name.fill('mine');
  for (const empty of ['', '   ']) {
    await name.fill(empty);
    await name.blur();
    await expect(name).toHaveValue('mine');
  }
  await page.getByTestId('step-0-radius').fill('0.5');
  await page.getByTestId('step-0-seconds').fill('20');
  await page.getByTestId('step-1-sudden-on').check();
  await page.getByTestId('step-1-moving-on').check();
  await page.getByTestId('step-1-lifetime-on').check();
  await page.getByTestId('step-1-shrink-on').check();
  // shrinking needs a lifetime, so lifetime cannot be switched off under it
  await expect(page.getByTestId('step-1-lifetime-on')).toBeChecked();
  await expect(page.getByTestId('step-1-lifetime-on')).toBeDisabled();
  await expect(page.getByTestId('step-1-shrink')).toHaveValue('50');
  await expect(page.getByTestId('step-1-moving')).toHaveValue('10');
  // modifier values are typed too: shrink as a percent, stored as a fraction
  await page.getByTestId('step-1-shrink').fill('40');
  await page.getByTestId('step-1-moving').fill('12');
  await page.getByTestId('step-1-moving').blur();
  expect((await stored(page))[0].steps[1].modifiers).toMatchObject({ shrinkTo: 0.4, moveDegPerSec: 12, suddenDeath: true });
  await expect(page.getByTestId('total')).toHaveText('1:20');
  await page.reload();
  await expect(page.getByTestId('name')).toHaveValue('mine'); // waits for the editor; `drills` reads at once
  expect(await drills(page)).toEqual(['flicks', 'gridshot', 'precision']);
  await expect(page.getByTestId('step-0-radius')).toHaveValue('0.5');
  await expect(page.getByTestId('step-0-seconds')).toHaveValue('20');
  await expect(page.getByTestId('step-1-sudden-on')).toBeChecked();
  await expect(page.getByTestId('step-1-moving-on')).toBeChecked();
  await expect(page.getByTestId('step-1-moving')).toHaveValue('12');
  await expect(page.getByTestId('step-1-shrink')).toHaveValue('40');
  await expect(page.getByTestId('step-1-lifetime')).toHaveValue('1500');
  await expect(page.getByTestId('total')).toHaveText('1:20');
  // tracking has no modifiers; remove and reset
  await page.getByTestId('step-0-radius-reset').click();
  await expect(page.getByTestId('step-0-radius')).toHaveValue('0.35');
  await step(page, 1).getByRole('button', { name: 'remove' }).click();
  expect(await drills(page)).toEqual(['flicks', 'precision']);
  await page.getByTestId('step-1-drill').selectOption('tracking');
  await expect(page.getByTestId('step-1-sudden-on')).toHaveCount(0);
  await expect(page.getByTestId('step-1-speedDegPerSec')).toHaveValue('22');
  await expect(page.getByTestId('step-1-sudden-on')).toHaveCount(0);
  await noSentences(page);
});

test('a clusters step: its length fixed at its cap, no modifiers, its own params', async ({ page }) => {
  await newOne(page);
  await page.getByTestId('add-drill').selectOption('clusters');
  await page.getByRole('button', { name: 'add step' }).click();
  expect(await drills(page)).toEqual(['gridshot', 'clusters']);
  await expect(page.getByTestId('step-1-seconds')).toHaveValue('120');
  await expect(page.getByTestId('step-1-seconds')).toBeDisabled();
  await expect(page.getByTestId('total')).toHaveText('2:30');
  await expect(page.getByTestId('step-1-sudden-on')).toHaveCount(0);
  await expect(page.getByTestId('step-1-lifetime-on')).toHaveCount(0);
  for (const [key, value] of [['total', '150'], ['radius1', '0.3'], ['radius2', '0.45'], ['radius3', '0.09'], ['distance', '14'], ['spreadYawDeg', '22'], ['spreadPitchDeg', '13']]) {
    await expect(page.getByTestId(`step-1-${key}`)).toHaveValue(value);
  }
  for (const label of ['kills', 'wave 1 radius', 'wave 2 radius', 'wave 3 radius', 'distance', 'spread x', 'spread y']) await expect(step(page, 1)).toContainText(label);
  const field = async (key: string, typed: string, shown: string) => {
    await page.getByTestId(`step-1-${key}`).fill(typed);
    await page.getByTestId(`step-1-${key}`).blur();
    await expect(page.getByTestId(`step-1-${key}`)).toHaveValue(shown);
  };
  // Each field's max is the most the waves hold beside the others; bigger wave 2 targets need fewer of them.
  const d = DEFAULT_PARAMS.clusters;
  await expect(page.getByTestId('step-1-total')).toHaveAttribute('max', '216');
  await expect(page.getByTestId('step-1-total')).toHaveAttribute('min', '3');
  await expect(page.getByTestId('step-1-radius2')).toHaveAttribute('max', String(clustersFieldMax(d, 'radius2')));
  await expect(page.getByTestId('step-1-distance')).toHaveAttribute('max', '16');
  await expect(page.getByTestId('step-1-spreadYawDeg')).toHaveAttribute('max', String(clustersFieldMax(d, 'spreadYawDeg')));
  expect(clustersFieldMax(d, 'radius2')).toBeLessThan(0.6);
  await field('radius2', '0.6', '0.45');
  await field('total', '60', '60');
  await expect(page.getByTestId('step-1-radius2')).toHaveAttribute('max', String(clustersFieldMax({ ...d, total: 60 }, 'radius2')));
  expect(clustersFieldMax({ ...d, total: 60 }, 'radius2')).toBeGreaterThanOrEqual(0.6);
  await field('radius2', '0.6', '0.6');
  expect((await stored(page))[0].steps[1]).toMatchObject({ drill: 'clusters', durationMs: 120000, params: { total: 60, radius2: 0.6 } });
  // Not a multiple of 3, or more than the waves hold: the field shows the last valid value again.
  await field('total', '61', '60');
  await field('total', '300', '60');
  // A spread past what the waves can use (big targets near the eye) is kept at that, and the field shows it.
  await field('total', '9', '9');
  await field('distance', '7', '7');
  for (const key of ['radius1', 'radius2', 'radius3']) await field(key, '1', '1');
  await field('spreadYawDeg', '35', '24.969');
  await field('spreadYawDeg', '20', '20');
  // Too narrow for 3 targets that big: refused.
  await field('spreadYawDeg', '16', '20');
  const kept = (await stored(page))[0].steps[1].params as ClustersParams;
  expect(kept).toMatchObject({ total: 9, radius1: 1, radius2: 1, radius3: 1, distance: 7, spreadYawDeg: 20 });
  // The pitch spread is reduced to what the waves can use, never past the wall.
  expect(kept.spreadPitchDeg).toBeLessThan(9);
  // To a timed drill: its own default length, editable again.
  await page.getByTestId('step-1-drill').selectOption('precision');
  await expect(page.getByTestId('step-1-seconds')).toHaveValue('30');
  await expect(page.getByTestId('step-1-seconds')).toBeEnabled();
  await expect(page.getByTestId('total')).toHaveText('1:00');
  // And a timed step switched to clusters takes its cap.
  await page.getByTestId('step-0-drill').selectOption('clusters');
  await expect(page.getByTestId('step-0-seconds')).toHaveValue('120');
  await expect(page.getByTestId('total')).toHaveText('2:30');
  await noSentences(page);
});

test('the custom editor edits the switching drills: targets, kill time, lanes and lane gap; spreads and hold time', async ({ page }) => {
  await newOne(page);
  await page.getByTestId('add-drill').selectOption('switchtrack');
  await page.getByRole('button', { name: 'add step' }).click();
  expect(await drills(page)).toEqual(['gridshot', 'switchtrack']);
  await expect(step(page, 1)).toContainText('kill');
  await expect(page.getByTestId('step-1-count')).toHaveValue('3');
  await expect(page.getByTestId('step-1-killMs')).toHaveValue('500');
  // the lanes, new with the rework
  await expect(step(page, 1)).toContainText('lanes');
  await expect(step(page, 1)).toContainText('lane gap');
  await expect(page.getByTestId('step-1-lanes')).toHaveValue('3');
  await expect(page.getByTestId('step-1-laneGapDeg')).toHaveValue('6');
  await expect(page.getByTestId('step-1-holdMs')).toHaveCount(0);
  await expect(page.getByTestId('step-1-sudden-on')).toHaveCount(0);
  const field = async (key: string, typed: string, shown: string) => {
    await page.getByTestId(`step-1-${key}`).fill(typed);
    await page.getByTestId(`step-1-${key}`).blur();
    await expect(page.getByTestId(`step-1-${key}`)).toHaveValue(shown);
  };
  await field('count', '4', '4');
  await field('killMs', '800', '800');
  await field('lanes', '2', '2');
  await field('laneGapDeg', '8', '8');
  expect((await stored(page))[0].steps[1]).toMatchObject({ drill: 'switchtrack', params: { count: 4, killMs: 800, lanes: 2, laneGapDeg: 8 } });
  await page.reload();
  await expect(page.getByTestId('step-1-count')).toHaveValue('4');
  await expect(page.getByTestId('step-1-killMs')).toHaveValue('800');
  await expect(page.getByTestId('step-1-lanes')).toHaveValue('2');
  await expect(page.getByTestId('step-1-laneGapDeg')).toHaveValue('8');
  // switch flicking: a count, its two spreads and a hold time; no kill time and no lanes
  await page.getByTestId('step-1-drill').selectOption('switchflick');
  await expect(step(page, 1)).toContainText('hold time');
  await expect(step(page, 1)).toContainText('spread x');
  await expect(step(page, 1)).toContainText('spread y');
  await expect(page.getByTestId('step-1-count')).toBeVisible();
  await expect(page.getByTestId('step-1-holdMs')).toHaveValue('200');
  await expect(page.getByTestId('step-1-spreadYawDeg')).toHaveValue('20');
  await expect(page.getByTestId('step-1-spreadPitchDeg')).toHaveValue('7.5');
  await expect(page.getByTestId('step-1-killMs')).toHaveCount(0);
  await expect(page.getByTestId('step-1-lanes')).toHaveCount(0);
  await expect(page.getByTestId('step-1-laneGapDeg')).toHaveCount(0);
  await field('holdMs', '300', '300');
  await field('spreadYawDeg', '15', '15');
  expect((await stored(page))[0].steps[1]).toMatchObject({ drill: 'switchflick', params: { holdMs: 300, spreadYawDeg: 15 } });
  await noSentences(page);
});

test('a parameter field restores its last valid value on bad input and shows repaired values', async ({ page }) => {
  await newOne(page);
  const radius = page.getByTestId('step-0-radius');
  await expect(radius).toHaveValue('0.5');
  await radius.fill('0.4');
  await radius.blur();
  for (const bad of ['abc', '-1', '1e308', '', '2.5']) {
    await radius.fill(bad);
    await radius.blur();
    await expect(radius).toHaveValue('0.4');
  }
  const cols = page.getByTestId('step-0-cols');
  await cols.fill('3.5');
  await cols.blur();
  await expect(cols).toHaveValue('3');
  // a radius that needs wider spacing: the spacing field shows what the simulation would use
  await radius.fill('0.6');
  await radius.blur();
  await expect(radius).toHaveValue('0.6');
  await expect(page.getByTestId('step-0-spacingX')).toHaveValue('1.32');
  const seconds = page.getByTestId('step-0-seconds');
  for (const bad of ['4', '121', 'x', '7.5']) {
    await seconds.fill(bad);
    await seconds.blur();
    await expect(seconds).toHaveValue('30');
  }
  await page.reload();
  await expect(page.getByTestId('step-0-radius')).toHaveValue('0.6');
});

test('typing a number digit by digit never resets the field paired with it', async ({ page }) => {
  await newOne(page);
  await page.getByTestId('step-0-drill').selectOption('flicks');
  const min = page.getByTestId('step-0-minDeg');
  const max = page.getByTestId('step-0-maxDeg');
  await min.fill('15');
  await max.fill('');
  await max.pressSequentially('35'); // passes through 3, below the min angle
  await max.blur();
  await expect(max).toHaveValue('35');
  await expect(min).toHaveValue('15');
  // a value its partner rules out is refused, and the field shows the last valid one again
  await min.fill('38');
  await min.blur();
  await expect(min).toHaveValue('15');
  await expect(max).toHaveValue('35');
  await page.reload();
  await expect(page.getByTestId('step-0-minDeg')).toHaveValue('15');
  await expect(page.getByTestId('step-0-maxDeg')).toHaveValue('35');
});

test('duplicate a preset, then edit the copy', async ({ page }) => {
  await withMine(page);
  await page.goto('/custom');
  await row(page, 'reflex').getByRole('button', { name: 'duplicate' }).click();
  await expect(page).toHaveURL(/\/custom\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('name')).toHaveValue('reflex copy');
  expect(await drills(page)).toEqual(['gridshot', 'flicks']);
  await expect(page.getByTestId('step-0-lifetime')).toHaveValue('900');
  await expect(page.getByTestId('step-1-shrink')).toHaveValue('40');
  await page.getByTestId('step-0-lifetime').fill('1200');
  await page.getByTestId('name').fill('copy');
  await page.goto('/custom');
  await expect(page.getByTestId('preset-name')).toHaveText(['warm-up', 'precision', 'reflex', 'copy']);
  await row(page, 'copy').getByRole('link', { name: 'edit' }).click();
  await expect(page.getByTestId('step-0-lifetime')).toHaveValue('1200');
});

test('copy code then paste code creates an equal preset; bad codes mark the field and create nothing', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await withMine(page);
  await page.goto('/custom');
  const warm = row(page, 'warm-up');
  await warm.getByRole('button', { name: 'copy code' }).click();
  await expect(warm.getByRole('button', { name: 'copied' })).toBeVisible();
  await noSentences(page);
  await expect(warm.getByRole('button', { name: 'copy code' })).toBeVisible();
  const code = await page.evaluate(() => navigator.clipboard.readText());
  expect(code).toMatch(/^aimver1\./);
  await page.getByTestId('code').fill(`  ${code}\n`);
  await page.getByRole('button', { name: 'import' }).click();
  await expect(page).toHaveURL(/\/custom\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('name')).toHaveValue('warm-up');
  expect(await drills(page)).toEqual(['gridshot', 'flicks', 'tracking']);
  await expect(page.getByTestId('total')).toHaveText('1:30');
  // every parameter and modifier of the copy is the copied preset's
  const warmup = warmupOf(MINE);
  for (const [i, s] of warmup.steps.entries()) {
    await expect(page.getByTestId(`step-${i}-seconds`)).toHaveValue(shown(s.durationMs / 1000));
    for (const [key, v] of Object.entries(s.params)) await expect(page.getByTestId(`step-${i}-${key}`)).toHaveValue(shown(v as number));
    if (s.drill === 'tracking') continue;
    await expect(page.getByTestId(`step-${i}-lifetime-on`)).toBeChecked({ checked: s.modifiers.lifetimeMs !== null });
    await expect(page.getByTestId(`step-${i}-shrink-on`)).toBeChecked({ checked: s.modifiers.shrinkTo !== null });
    await expect(page.getByTestId(`step-${i}-moving-on`)).toBeChecked({ checked: s.modifiers.moveDegPerSec !== null });
    await expect(page.getByTestId(`step-${i}-sudden-on`)).toBeChecked({ checked: s.modifiers.suddenDeath });
  }
  expect((await stored(page))[3].steps).toEqual(JSON.parse(JSON.stringify(warmup.steps)));

  await page.goto('/custom');
  await expect(page.getByTestId('preset-row')).toHaveCount(4);
  for (const bad of ['garbage', 'aimver1.' + 'A'.repeat(20000)]) {
    await page.getByTestId('code').fill(bad);
    await page.getByRole('button', { name: 'import' }).click();
    await expect(page.getByTestId('code')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByTestId('code')).toHaveCSS('border-top-color', await paletteColour(page, '--red'));
    await expect(page.getByTestId('preset-row')).toHaveCount(4);
    await expect(page).toHaveURL(/\/custom$/);
    await noSentences(page); // no message appears with the red outline
  }
  await page.getByTestId('code').fill('x');
  await expect(page.getByTestId('code')).toHaveAttribute('aria-invalid', 'false');
  await noSentences(page);
});

test('copy code falls back to a read-only field when the clipboard fails', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, get: () => ({ writeText: () => Promise.reject(new Error('denied')) }) });
  });
  await withMine(page);
  await page.goto('/custom');
  await row(page, 'reflex').getByRole('button', { name: 'copy code' }).click();
  const out = page.getByTestId('code-out');
  await expect(out).toBeVisible();
  await expect(out).toHaveAttribute('readonly', '');
  await expect(out).toHaveValue(/^aimver1\./);
  await expect(out).toBeFocused();
  expect(await out.evaluate((e: HTMLInputElement) => e.selectionStart === 0 && e.selectionEnd === e.value.length)).toBe(true);
  await noSentences(page);
});

test('a refused save creates nothing and does not mark a good code invalid', async ({ page }) => {
  // stored before the refusal is installed
  await withMine(page);
  await page.addInitScript((key) => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === key) throw new DOMException('full', 'QuotaExceededError');
      set.call(this, k, v);
    };
  }, PRESETS_KEY);
  await page.goto('/custom');
  await expect(page.getByTestId('preset-row')).toHaveCount(3);
  await page.getByTestId('code').fill(encodePreset(MINE[0]));
  await page.getByRole('button', { name: 'import' }).click();
  await page.getByRole('button', { name: 'new', exact: true }).click();
  await row(page, 'reflex').getByRole('button', { name: 'duplicate' }).click();
  await expect(page.getByTestId('code')).toHaveAttribute('aria-invalid', 'false');
  await expect(page).toHaveURL(/\/custom$/);
  await expect(page.getByTestId('preset-row')).toHaveCount(3);
});

test('copy code with no clipboard at all falls back too', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, get: () => undefined });
  });
  await withMine(page);
  await page.goto('/custom');
  await row(page, 'warm-up').getByRole('button', { name: 'copy code' }).click();
  await expect(page.getByTestId('code-out')).toBeVisible();
});

test('play a custom preset to a result, see its best, edit a step to clear it, rename to keep it, delete it', async ({ page }) => {
  await newOne(page);
  const id = page.url().split('/').pop()!;
  await page.getByTestId('name').fill('mine');
  await page.getByTestId('step-0-seconds').fill('5');
  await expect(page.getByTestId('total')).toHaveText('0:05');
  await expect(page.getByRole('link', { name: 'play' })).toHaveAttribute('href', `/play/custom/${id}`);

  const [mine] = await stored(page);
  await page.goto(`/play/custom/${id}?e2e=1&seed=1&cd=200`);
  await expect(page.getByText(CLICK_TO_START)).toBeVisible();
  await page.getByTestId('overlay').click();
  await expect(page.getByTestId('overlay')).toBeHidden();
  await pastLockGuard(page);
  await page.evaluate((moves) => {
    const input = window.__aimverInput!;
    input.emitMove(performance.now(), 0, 0); // the first sample after the lock is dropped
    for (const [dx, dy] of moves) {
      input.emitMove(performance.now(), dx, dy);
      input.emitDown(performance.now());
    }
  }, firstStepHits(mine, 1, 3));
  await expect(page.getByTestId('hud-primary')).not.toHaveText('0');
  await expect(page.getByTestId('result')).toBeVisible({ timeout: 25000 });
  const total = (await page.getByTestId('result-total').textContent())!;
  expect(Number(total)).toBeGreaterThan(0);
  await expect(page.getByTestId('result-best')).toHaveText(total);

  await page.goto('/custom');
  await expect(row(page, 'mine').getByTestId('preset-best')).toHaveText(total);
  await expect(row(page, 'mine').getByTestId('preset-time')).toHaveText('0:05');

  await row(page, 'mine').getByRole('link', { name: 'edit' }).click();
  await page.getByTestId('step-0-seconds').fill('6');
  await page.getByTestId('step-0-seconds').blur();
  // Back to the list through home: the mark, then the tools menu's custom link.
  await page.locator('nav.nav a.logo').click();
  await expect(page).toHaveURL(/\/$/);
  await page.getByTestId('tools-menu-button').click();
  await page.getByTestId('tools-menu').getByRole('link', { name: 'custom', exact: true }).click();
  await expect(page).toHaveURL(/\/custom$/);
  await expect(row(page, 'mine').getByTestId('preset-best')).toHaveText('-');

  await row(page, 'mine').getByRole('link', { name: 'edit' }).click();
  await page.getByTestId('step-0-seconds').fill('5');
  await page.getByTestId('step-0-seconds').blur();
  await page.getByTestId('name').fill('renamed');
  await page.goto('/custom');
  await expect(row(page, 'renamed').getByTestId('preset-best')).toHaveText(total);

  const r = row(page, 'renamed');
  await r.getByRole('button', { name: 'delete', exact: true }).click();
  // asked as the finder's reset asks: the label in red, then yes and no (no question mark)
  await expect(r.getByTestId('preset-ask')).toHaveText('delete');
  await expect(r.getByTestId('preset-ask')).toHaveCSS('color', await paletteColour(page, '--red'));
  await noSentences(page);
  await r.getByRole('button', { name: 'no' }).click();
  await expect(page.getByTestId('preset-row')).toHaveCount(1);
  await r.getByRole('button', { name: 'delete', exact: true }).click();
  await r.getByRole('button', { name: 'yes' }).click();
  await expect(page.getByTestId('preset-row')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('preset-row')).toHaveCount(0);
});

test('at 50 presets new, duplicate and import are disabled and do nothing', async ({ page }) => {
  const list = Array.from({ length: MAX_PRESETS }, (_, i) => newPreset(`p${i}`, '2026-12-01T10:00:00.000Z'));
  await page.addInitScript((json) => localStorage.setItem('aimver.presets.v1', json), JSON.stringify(list));
  await page.goto('/custom');
  await expect(page.getByTestId('preset-row')).toHaveCount(MAX_PRESETS);
  const add = page.getByRole('button', { name: 'new', exact: true });
  await expect(add).toBeDisabled();
  // the disabled primary keeps its disabled look under the pointer: the quiet ink and edge, no fill
  const look = () => add.evaluate((e) => ({ color: getComputedStyle(e).color, fill: getComputedStyle(e).backgroundColor, edge: getComputedStyle(e).borderTopColor }));
  const resting = await look();
  expect([resting.color, resting.edge]).toEqual([await paletteColour(page, '--dim'), await paletteColour(page, '--line')]);
  await add.hover({ force: true });
  await expect(add).toHaveCSS('cursor', 'default');
  expect(await look()).toEqual(resting);
  await expect(page.getByRole('button', { name: 'import' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'duplicate' }).first()).toBeDisabled();
  await expect(page.getByRole('button', { name: 'duplicate' }).last()).toBeDisabled();
  await row(page, 'preset').first().getByRole('button', { name: 'delete', exact: true }).click();
  await row(page, 'preset').first().getByRole('button', { name: 'yes' }).click();
  await expect(page.getByRole('button', { name: 'new', exact: true })).toBeEnabled();
});

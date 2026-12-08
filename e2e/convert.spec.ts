import { expect, test, type Page } from '@playwright/test';
import { GAMES, formatSens, getGame, sensFromCm360 } from '../src/sens';
import { DEFAULT_SETTINGS, SETTINGS_KEY } from '../src/store';
import { expectPng, noSentences } from './helpers';

// The public converter at /convert: the server paints a linked conversion with its share tags, typing keeps
// the URL in step without history, and the player's own setup fills it when nothing is linked.

const CS2 = '/convert?game=cs2&sens=1.2&dpi=400';
const IMAGE_CACHE = 'public, max-age=0, s-maxage=86400';

const text = (page: Page, id: string) => page.getByTestId(id).innerText();

test('the server paints a linked conversion, with its title, description and share image', async ({ request }) => {
  // As a link unfurler asks: a bot that reads the head without running scripts.
  const html = await (await request.get(CS2, { headers: { 'user-agent': 'Twitterbot/1.0' } })).text();
  // an attribute's value as the HTML escapes it (`&amp;`), read back as a crawler does
  const unescape = (v: string | undefined) => v?.replaceAll('&amp;', '&') ?? null;
  const meta = (key: string) => unescape(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`).exec(html)?.[1]);
  expect(html).toContain('86.6');
  expect(html).toContain('0.377');
  expect(/<title>([^<]*)<\/title>/.exec(html)?.[1]).toBe('Sens converter · aimVer');
  expect(meta('description')).toContain('Counter-Strike 2');
  const og = meta('og:image');
  expect(og).toBe('http://localhost:3100/convert/image?game=cs2&sens=1.2&dpi=400');
  expect(meta('twitter:card')).toBe('summary_large_image');
  expect(/<link rel="canonical" href="([^"]*)"/.exec(html)?.[1]).toBe('http://localhost:3100/convert');
  await expectPng(request, og!, 'convert', IMAGE_CACHE);
  await expectPng(request, '/convert/image', 'convert-plain', IMAGE_CACHE);
  await expectPng(request, '/convert/image?game=valorant&sens=abc&dpi=800', 'convert-bad', IMAGE_CACHE);
  await expectPng(request, '/convert/image?game=valorant&sens=0.4&dpi=800', 'convert-provisional', IMAGE_CACHE);

  const odd = await (await request.get('/convert?game=%3Cb%3E&sens=1&dpi=800', { headers: { 'user-agent': 'Twitterbot/1.0' } })).text();
  expect(unescape(new RegExp('<meta property="og:image" content="([^"]*)"').exec(odd)?.[1])).toContain('game=valorant&sens=1&dpi=800');
});

test('typing replaces the URL without adding history, and a reload keeps it', async ({ page }) => {
  await page.goto(CS2);
  const length = await page.evaluate(() => history.length);
  await page.getByTestId('convert-dpi').fill('800');
  await expect(page).toHaveURL('/convert?game=cs2&sens=1.2&dpi=800');
  expect(await page.evaluate(() => history.length)).toBe(length);
  await expect(page.getByTestId('convert-cm360')).toHaveText('43.3');
  await page.getByTestId('convert-game').selectOption('apex');
  await expect(page).toHaveURL(/game=apex/);
  await page.reload();
  await expect(page.getByTestId('convert-game')).toHaveValue('apex');
  await expect(page.getByTestId('convert-sens')).toHaveValue('1.2');
  await expect(page.getByTestId('convert-dpi')).toHaveValue('800');
});

test("no parameters: Valorant 0.4 800 without settings, the player's own setup with them", async ({ page }) => {
  await page.goto('/convert');
  await expect(page.getByTestId('convert-game')).toHaveValue('valorant');
  await expect(page.getByTestId('convert-sens')).toHaveValue('0.4');
  await expect(page.getByTestId('convert-dpi')).toHaveValue('800');
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe('/convert');

  const mine = { ...DEFAULT_SETTINGS, gameId: 'apex', cm360: 30, mice: [{ id: 'm', name: 'm', dpi: 1600 }], activeMouseId: 'm' };
  await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [SETTINGS_KEY, JSON.stringify(mine)] as const);
  await page.goto('/convert');
  await expect(page.getByTestId('convert-game')).toHaveValue('apex');
  await expect(page.getByTestId('convert-dpi')).toHaveValue('1600');
  await expect(page.getByTestId('convert-sens')).toHaveValue(formatSens(sensFromCm360(getGame('apex')!, 30, 1600)));
  expect(new URL(page.url()).search).toBe('');
});

test('bad values show dashes', async ({ page }) => {
  for (const url of ['/convert?game=valorant&sens=abc&dpi=800', '/convert?game=cs2&sens=0.00000000000001&dpi=0.00000000000001']) {
    await page.goto(url);
    await expect(page.getByTestId('convert-cm360')).toHaveText('-');
    for (const g of GAMES) await expect(page.getByTestId(`convert-sens-${g.id}`)).toHaveText('-');
    expect(await page.locator('main').innerText()).not.toMatch(/NaN|Infinity|e[+-]\d/);
  }
});

test('provisional and source on each row', async ({ page }) => {
  await page.goto(CS2);
  const row = (id: string) => page.locator(`[data-testid="convert-row"][data-game="${id}"]`);
  await expect(page.getByTestId('convert-row')).toHaveCount(GAMES.length);
  await expect(row('valorant').getByTestId('convert-provisional')).toHaveCount(1);
  await expect(row('cs2').getByTestId('convert-provisional')).toHaveCount(0);
  for (const g of GAMES) {
    const link = row(g.id).getByRole('link', { name: 'Source' });
    await expect(link).toHaveAttribute('href', g.source);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    if (g.id === 'cs2') await expect(row(g.id)).toHaveAttribute('aria-current', 'true');
    else await expect(row(g.id)).not.toHaveAttribute('aria-current', 'true');
  }
});

test('the cm/360 figure is marked provisional when the source yaw is', async ({ page }) => {
  await page.goto('/convert?game=valorant&sens=0.4&dpi=800');
  await expect(page.getByTestId('convert-cm360-provisional')).toHaveText('Provisional');
  await page.goto(CS2);
  await expect(page.getByTestId('convert-cm360')).not.toHaveText('-');
  await expect(page.getByTestId('convert-cm360-provisional')).toHaveCount(0);
});

test('labels only', async ({ page }) => {
  await page.goto(CS2);
  await noSentences(page, 'convert', [], { strict: true });
  await expect(page.getByTestId('convert').locator('h1')).toHaveText('Sens converter');
  await expect(page.locator('.cv-f > span:first-child')).toHaveText(['Game', 'Sens', 'dpi']);
  await expect(page.getByLabel('Game', { exact: true })).toHaveValue('cs2');
  expect(await text(page, 'convert-in360')).toBe('34.09');
});

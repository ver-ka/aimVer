import { expect, test } from '@playwright/test';
import { fixtureState } from '../src/account/fake/fixtures';
import { dailyNumber } from '../src/daily/def';
import { easternDay } from '../src/time/eastern';
import { asPlayer, useFake, withLoggedRun } from './account';

// Every day boundary a player sees turns at midnight in New York, whatever the browser's zone. The
// browser here is in Tokyo; the clock is Dec 14 22:00 Eastern, which is already Dec 15 in UTC and in
// Tokyo, so a page reading either one would show another day.

test.use({ timezoneId: 'Asia/Tokyo' });

const NOW = Date.parse('2026-12-15T03:00:00.000Z');
const EPOCH = '2026-11-01';

test.describe('a browser in tokyo', () => {
  test('the daily page and its number are new york\'s day', async ({ page }) => {
    // the instant really tells the zones apart
    expect(easternDay(NOW)).toBe('2026-12-14');
    expect(new Date(NOW).toISOString().slice(0, 10)).toBe('2026-12-15');
    expect(await page.evaluate((ms) => new Date(ms).getDate(), NOW)).toBe(15);

    const eastern = dailyNumber('2026-12-14', EPOCH);
    await useFake(page, asPlayer(fixtureState(NOW), 'demo'));
    await page.clock.setFixedTime(NOW);
    await page.goto('/daily');
    await expect(page.getByTestId('daily').getByRole('heading', { level: 1 })).toHaveText(`daily #${eastern}`);
    await expect(page.getByTestId('dl-date')).toHaveText('today');
    await expect(page.getByRole('link', { name: 'next day' })).toHaveCount(0);
    // the day before is the number below, not the one the tokyo or utc date would give
    await expect(page.getByRole('link', { name: 'previous day' })).toHaveAttribute('href', `/daily?day=${eastern - 1}`);
  });

  test('the profile\'s dates are new york\'s days', async ({ page }) => {
    const base = fixtureState(NOW);
    const demo = base.profiles.find((p) => p.handle === 'demo')!;
    // 21:00 on the 14th in New York: the 15th in UTC and in Tokyo
    demo.createdAt = '2026-12-15T02:00:00.000Z';
    const { state } = withLoggedRun(base, demo.id, '2026-12-15T02:30:00.000Z');
    await useFake(page, asPlayer(state, 'demo'));
    await page.clock.setFixedTime(NOW);
    await page.goto('/u/demo');
    await expect(page.getByTestId('profile-joined')).toHaveText('joined 2026-12-14');
    const days = page.locator('td.pf-tday');
    await expect(days.first()).toHaveText('2026-12-14');
  });
});

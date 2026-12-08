import { expect, test, type Page } from '@playwright/test';
import { THEMES, textContrasts, withTheme, withoutDevIndicator } from './helpers';

// The contrast sweep: every screen of the clarity pass under every theme. Text must read at 4.5 or
// more. Each screen task adds its screens; Task 2 adds the icon check beside the text one. Skipped
// while the list is empty (it asserts nothing then).

const CLARITY_SCREENS: { name: string; path: string; ready: (page: Page) => Promise<void>; selector: string }[] = [];

for (const t of THEMES) {
  (CLARITY_SCREENS.length === 0 ? test.skip : test)(`contrast under ${t.theme}`, async ({ page }) => {
    await withoutDevIndicator(page);
    await withTheme(page, t);
    for (const s of CLARITY_SCREENS) {
      await page.goto(s.path);
      await s.ready(page);
      const reads = await textContrasts(page, s.selector);
      expect(reads.length, `${s.name} has text`).toBeGreaterThan(0);
      for (const r of reads) expect(r.ratio, `${s.name} ${t.theme}: ${r.text}`).toBeGreaterThanOrEqual(4.5);
    }
  });
}

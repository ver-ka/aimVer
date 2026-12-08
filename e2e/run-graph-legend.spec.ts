import { expect, test } from '@playwright/test';
import { readyRunPage } from './clarity-play';

// The run graph's legend on a phone: one line, clear of the axis label and inside the graph's box.
test.use({ viewport: { width: 390, height: 844 } });

test('the legend at 390 px stays on one line beside the axis label', async ({ page }) => {
  await readyRunPage(page);
  const r = await page.evaluate(() => {
    const b = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    return { legend: b('[data-testid=graph-legend]'), label: b('[data-testid=graph-label]'), graph: b('[data-testid=result-graph]') };
  });
  expect(r.legend.left).toBeGreaterThan(r.label.right);
  expect(r.legend.right).toBeLessThanOrEqual(r.graph.right);
  // one line: shorter than two lines of its 11 px text, so it never reaches the top gridline (28 px down)
  expect(r.legend.height).toBeLessThan(20);
});

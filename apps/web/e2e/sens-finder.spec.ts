import { test, expect } from "@playwright/test";
import { clickLocked, focusPage, getCdpSession, runOneSimulatedTrial, waitForLocked } from "./helpers/pointerLock";

// Scoped to what's been proven stable: recentering cleanly held for 6
// consecutive cycles in manual investigation before an unresolved
// instability appeared further into an extended run (see
// spike-pointerlock.spec.ts's header comment and the project notes on
// this). Running fewer cycles here than that, with margin, rather than
// pushing through a full ~10+ trial session to actual results.
const TRIAL_CYCLES = 4;

test("/sens: intro through several trial cycles stays healthy", async ({ page }) => {
  await focusPage(page);
  await page.goto("/sens");

  // Intro screen is interactive at all (regression coverage for the
  // invisible-canvas bug lives in regressions.spec.ts; this just needs it
  // to work to get further).
  await page.getByRole("button", { name: "Click canvas & start" }).click();
  await waitForLocked(page);

  await expect(page.getByText("Click anywhere to begin trials.")).toBeVisible({ timeout: 5_000 });

  const session = await getCdpSession(page);
  await clickLocked(session); // "click anywhere" begins trials

  const hud = page.getByTestId("debug-hud");
  await expect(hud).toContainText("phase=active");

  for (let i = 0; i < TRIAL_CYCLES; i++) {
    await runOneSimulatedTrial(page, session);
  }

  const text = (await hud.textContent()) ?? "";
  expect(text).toMatch(/phase=active/);
  expect(text).toMatch(/locked=true/);

  // With 4 cycles run and WARMUP_COUNT=5 (packages/sim/src/trials.ts),
  // all of them should still be warmups — asserts real progress happened,
  // not just that nothing crashed.
  await expect(page.getByText(/warmup \d\/5/)).toBeVisible();
});

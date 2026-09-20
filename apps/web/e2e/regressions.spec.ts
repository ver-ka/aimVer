import { test, expect } from "@playwright/test";
import { clickLocked, dispatchMouseEvent, focusPage, getCdpSession, recenter, waitForLocked } from "./helpers/pointerLock";

// One test per bug actually hit and fixed during development, so none of
// them can silently come back.

test("intro-screen inputs and button are clickable (regression: invisible canvas swallowing clicks)", async ({ page }) => {
  // The canvas is position:absolute the whole time; without the pointerEvents
  // fix and explicit z-index layering, it silently ate every click on the
  // intro form despite being visually invisible (same clear color as the page background).
  await focusPage(page);
  await page.goto("/sens");

  await page.getByLabel("Current cm/360").fill("25");
  await expect(page.getByLabel("Current cm/360")).toHaveValue("25");

  await page.getByLabel("Invert Y (vertical look)").check();
  await expect(page.getByLabel("Invert Y (vertical look)")).toBeChecked();

  await page.getByRole("button", { name: "Click canvas & start" }).click();
  await waitForLocked(page);
});

test("clicking anywhere (not a specific button) begins trials (regression: Pointer Lock click routing)", async ({ page }) => {
  // Under Pointer Lock the OS cursor is hidden, so a normal DOM button
  // click can never land on a specific visible element — clicks route to
  // the locked element regardless of where anything visually sits. The
  // "ready" screen has no clickable button for exactly this reason.
  await focusPage(page);
  await page.goto("/sens");
  await page.getByRole("button", { name: "Click canvas & start" }).click();
  await waitForLocked(page);
  await expect(page.getByText("Click anywhere to begin trials.")).toBeVisible({ timeout: 5_000 });

  const session = await getCdpSession(page);
  await clickLocked(session);

  await expect(page.getByTestId("debug-hud")).toContainText("phase=active", { timeout: 5_000 });
});

test("Invert Y flips the sign of accumulated pitch (regression: axis-inversion bug)", async ({ page }) => {
  await focusPage(page);
  await page.goto("/sens");
  await page.getByLabel("Invert Y (vertical look)").check();
  await page.getByRole("button", { name: "Click canvas & start" }).click();
  await waitForLocked(page);

  const session = await getCdpSession(page);
  await recenter(page, session); // establishes a clean (0,0) baseline regardless of lock-acquisition phantom delta

  await dispatchMouseEvent(session, { type: "mouseMoved", x: 640, y: 360, movementX: 0, movementY: -100 });
  await page.waitForTimeout(200); // DebugHud polls every 100ms — give it a cycle to pick up the dispatch

  const text = (await page.getByTestId("debug-hud").textContent()) ?? "";
  const pitch = Number(text.match(/pitch=(-?[\d.]+)/)?.[1]);
  // Default (not inverted): pitchDeg -= dy*degPerCount, so a negative dy
  // would normally increase pitch. With Invert Y checked, the sign flips —
  // a negative dy should decrease pitch instead.
  expect(pitch).toBeLessThan(0);
});

test("after an error, the lock is released and \"Try again\" is clickable (regression: error-screen click routing)", async ({
  page,
}) => {
  // SensSession.setState releases the lock on entering "error" or
  // "results" specifically so a real cursor comes back — otherwise "Try
  // again" has the exact same unclickable-button problem as the
  // "Begin trials" bug above. Force the error deterministically by
  // stubbing requestPointerLock to always reject (skipping focusPage() to
  // reproduce a real denial isn't reliable — whether the lock succeeds
  // without it depends on environmental focus timing, not something to
  // assert a test on). Exiting an already-granted lock mid-session
  // instead also removes the app's pointerdown listener (see
  // BrowserPointerLockProvider.handleLockChange), which would test a
  // different thing than intended here.
  await page.addInitScript(() => {
    HTMLElement.prototype.requestPointerLock = () => Promise.reject(new DOMException("forced for test", "NotSupportedError"));
  });
  await page.goto("/sens");
  await page.getByRole("button", { name: "Click canvas & start" }).click();

  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible({ timeout: 5_000 });
  await expect(page.getByRole("button", { name: "Try again" })).toBeEnabled();
  await page.getByRole("button", { name: "Try again" }).click();

  // Recovery: back to the intro screen's real button, not stuck.
  await expect(page.getByRole("button", { name: "Click canvas & start" })).toBeVisible();
});

import { test, expect } from "@playwright/test";
import { dispatchMouseEvent, focusPage, getCdpSession, waitForLocked } from "./helpers/pointerLock";

// Phase 0 feasibility spike: does a CDP-dispatched mouseMoved event with
// explicit movementX/movementY actually get picked up by the app's
// pointermove listener while Pointer Lock is active?
//
// Found along the way: Pointer Lock silently rejects with
// WrongDocumentError unless the page is actually the focused/foreground
// tab (Playwright doesn't guarantee this by default) — same root cause as
// the browser-extension-automation focus issue hit earlier. page.bringToFront()
// fixes it; every spec that needs Pointer Lock must call it first.

function parseDebugHud(text: string): { locked: boolean; yawDeg: number; pitchDeg: number } {
  return {
    locked: /locked=true/.test(text),
    yawDeg: Number(text.match(/yaw=(-?[\d.]+)/)?.[1] ?? NaN),
    pitchDeg: Number(text.match(/pitch=(-?[\d.]+)/)?.[1] ?? NaN),
  };
}

test("CDP-dispatched movementX/Y under Pointer Lock reaches the app", async ({ page }) => {
  await focusPage(page);
  await page.goto("/sens");
  await page.getByRole("button", { name: "Click canvas & start" }).click();
  await waitForLocked(page);

  const hud = page.getByTestId("debug-hud");
  const session = await getCdpSession(page);
  const before = parseDebugHud((await hud.textContent()) ?? "");
  expect(before.locked).toBe(true);

  for (let i = 0; i < 20; i++) {
    await dispatchMouseEvent(session, { type: "mouseMoved", x: 640, y: 360, movementX: 10, movementY: 5 });
  }

  await expect(async () => {
    const after = parseDebugHud((await hud.textContent()) ?? "");
    expect(Math.abs(after.yawDeg - before.yawDeg)).toBeGreaterThan(0.05);
    expect(Math.abs(after.pitchDeg - before.pitchDeg)).toBeGreaterThan(0.02);
  }).toPass({ timeout: 5_000 });
});

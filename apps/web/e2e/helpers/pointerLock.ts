import { expect, type CDPSession, type Page } from "@playwright/test";

// Pointer Lock silently rejects with WrongDocumentError unless the page is
// the focused/foreground tab — Playwright doesn't guarantee that by
// default. Call this before navigating, in every spec.
export async function focusPage(page: Page): Promise<void> {
  await page.bringToFront();
}

export async function waitForLocked(page: Page, timeout = 10_000): Promise<void> {
  const hud = page.getByTestId("debug-hud");
  await expect(async () => {
    expect(await hud.textContent()).toMatch(/locked=true/);
  }).toPass({ timeout });
}

export async function getCdpSession(page: Page): Promise<CDPSession> {
  return page.context().newCDPSession(page);
}

// Playwright's bundled CDP protocol types don't include movementX/movementY
// on Input.dispatchMouseEvent, even though the actual CDP command accepts
// them (confirmed working at runtime — this is exactly how Pointer-Lock
// deltas are dispatched here). Cast at this one shared boundary rather than
// at every call site.
interface DispatchMouseEventParams {
  type: "mouseMoved" | "mousePressed" | "mouseReleased";
  x: number;
  y: number;
  movementX?: number;
  movementY?: number;
  button?: "left" | "right" | "middle" | "none";
  clickCount?: number;
}

export async function dispatchMouseEvent(session: CDPSession, params: DispatchMouseEventParams): Promise<void> {
  await session.send("Input.dispatchMouseEvent", params as never);
}

async function dispatchMove(session: CDPSession, movementX: number, movementY: number): Promise<void> {
  await dispatchMouseEvent(session, { type: "mouseMoved", x: 640, y: 360, movementX, movementY });
}

export async function clickLocked(session: CDPSession): Promise<void> {
  await dispatchMouseEvent(session, { type: "mousePressed", x: 640, y: 360, button: "left", clickCount: 1 });
  await dispatchMouseEvent(session, { type: "mouseReleased", x: 640, y: 360, button: "left", clickCount: 1 });
}

async function readYawPitch(page: Page): Promise<{ yawDeg: number; pitchDeg: number }> {
  const text = (await page.getByTestId("debug-hud").textContent()) ?? "";
  return {
    yawDeg: Number(text.match(/yaw=(-?[\d.]+)/)?.[1] ?? 0),
    pitchDeg: Number(text.match(/pitch=(-?[\d.]+)/)?.[1] ?? 0),
  };
}

/** Matches @sens/sensmath's degPerCount(cm360, dpi) for the finder's default intro-form values (30 cm/360, 800 DPI). */
export const DEFAULT_DEG_PER_COUNT = 360 / ((30 / 2.54) * 800);

/**
 * Read the app's own reported yaw/pitch and correct to exactly (0,0),
 * rather than trusting locally dead-reckoned state. Pointer Lock
 * acquisition produces a one-time "phantom" first delta (reproducible,
 * not random real-mouse noise — confirmed by rerunning with a net-zero
 * dispatch sequence and getting the identical nonzero reading every
 * time), so open-loop tracking from an assumed (0,0) start silently
 * desyncs. Reading the HUD closes the loop instead.
 */
export async function recenter(page: Page, session: CDPSession, degPerCount = DEFAULT_DEG_PER_COUNT): Promise<void> {
  const { yawDeg, pitchDeg } = await readYawPitch(page);
  if (Math.abs(yawDeg) > 0.01 || Math.abs(pitchDeg) > 0.01) {
    // yawDeg formula (default, not inverted): yawDeg_new = yawDeg_old - dx*degPerCount → dx = yawDeg_old/degPerCount zeroes it.
    await dispatchMove(session, yawDeg / degPerCount, pitchDeg / degPerCount);
  }
  // RECENTER_STABLE_MS (150ms) + margin.
  await new Promise((r) => setTimeout(r, 250));
}

/**
 * Simulate one flick as a quick burst of discrete samples — deliberately
 * not the smooth half-sine profile packages/sensmath/test/segmentation.test.ts
 * uses; that realism matters for validating the segmentation thresholds
 * themselves (out of scope here), not for driving the app through its
 * states. This just needs to reliably clear the onset-velocity gate.
 *
 * dxCounts/dyCounts are raw device counts, matching what the app's
 * degPerCount conversion expects — NOT degrees. Accuracy against the
 * actual (randomly placed) target doesn't matter: neither the finder's
 * nor the sweep's trial validity depends on hitting it, only on reaction
 * timing.
 */
export async function flick(session: CDPSession, dxCounts: number, dyCounts: number): Promise<void> {
  const steps = 6;
  for (let i = 1; i <= steps; i++) {
    await dispatchMove(session, dxCounts / steps, dyCounts / steps);
    await new Promise((r) => setTimeout(r, 10));
  }
}

/**
 * Wait long enough that, regardless of the app's randomized 300-700ms
 * prespawn delay, movement starting now always lands in the app's
 * [120,600]ms valid reaction-time window (this fixed wait resolves to
 * [150,550]ms reaction time across the whole delay range — solid margin
 * on both bounds without needing to observe the actual spawn instant).
 */
export async function waitPastPrespawnDelay(): Promise<void> {
  await new Promise((r) => setTimeout(r, 850));
}

/** One full trial: recenter, wait out the prespawn delay, flick, click. */
export async function runOneSimulatedTrial(page: Page, session: CDPSession, dxCounts = 400, dyCounts = 0): Promise<void> {
  await recenter(page, session);
  await waitPastPrespawnDelay();
  await flick(session, dxCounts, dyCounts);
  await clickLocked(session);
  // POST_CLICK_BUFFER_MS + margin before the next trial's dot reappears.
  await new Promise((r) => setTimeout(r, 150));
}

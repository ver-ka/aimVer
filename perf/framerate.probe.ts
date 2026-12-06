import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { SETTINGS_KEY } from '../src/store';
import { installDriver, MARK_A_END, MARK_A_START, readProbe, startCounting, stopCounting, windowTimes } from './driver';
import { SCENARIOS, WARM_MS, type Scenario } from './scenarios';
import { compareTable, median, mergeRuns, table, type ScenarioResult } from './summary';
import { traceWindow, type TraceEvent } from './trace';

// The framerate probe (spec A3): each scenario on a fresh page of the production build, PROBE_REPEAT
// times. Window A is traced, window B heap-sampled; the draw hooks are sampled throughout. The table
// of medians goes to stdout, every run and the merged rows to perf/results/<PROBE_LABEL>.json.
//   PROBE_ONLY    scenario names, comma-separated (default: all seven)
//   PROBE_REPEAT  runs of each scenario (default 3)
//   PROBE_LABEL   the results' name (default probe)
//   PROBE_BASE    earlier labels, comma-separated, oldest first: the table then shows before → after,
//                 each scenario against the last of them that holds it

/**
 * The spec's three categories, plus the one this Chromium (1255) writes RunTask under: with the
 * three alone the trace has no task events (under `toplevel` they are ThreadControllerImpl::RunTask).
 */
const CATEGORIES = ['devtools.timeline', 'blink.user_timing', 'v8', 'disabled-by-default-devtools.timeline'];
/** Tracing starts this long before window A. */
const TRACE_LEAD_MS = 1500;
/** Window B stops this much before its planned end, so a window B that ends with the playlist's pause ends inside it. */
const B_EARLY_MS = 50;
const HEAP_SAMPLING = { samplingInterval: 1024, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true };
const RESULTS = path.join(__dirname, 'results');

function list(v: string | undefined): string[] {
  return (v ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter((x) => x !== '');
}

const ONLY = list(process.env.PROBE_ONLY);
const unknown = ONLY.filter((n) => !SCENARIOS.some((s) => s.name === n));
if (unknown.length > 0) throw new Error(`PROBE_ONLY: no scenario ${unknown.join(', ')} (${SCENARIOS.map((s) => s.name).join(', ')})`);
const CHOSEN = ONLY.length > 0 ? SCENARIOS.filter((s) => ONLY.includes(s.name)) : SCENARIOS;
const REPEAT = process.env.PROBE_REPEAT ? Number(process.env.PROBE_REPEAT) : 3;
if (!Number.isInteger(REPEAT) || REPEAT < 1) throw new Error(`PROBE_REPEAT: ${process.env.PROBE_REPEAT} is not a whole number from 1`);
const LABEL = process.env.PROBE_LABEL || 'probe';
const NAME = /^[\w.-]+$/;
if (!NAME.test(LABEL)) throw new Error(`PROBE_LABEL: ${LABEL} is not a file name`);

interface Results {
  label: string;
  commit: string;
  repeat: number;
  runs: ScenarioResult[][];
  rows: ScenarioResult[];
}

function readResults(label: string): Results {
  if (!NAME.test(label)) throw new Error(`PROBE_BASE: ${label} is not a file name`);
  const file = path.join(RESULTS, `${label}.json`);
  if (!fs.existsSync(file)) throw new Error(`PROBE_BASE: no ${path.relative(process.cwd(), file)}`);
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Results;
}

// Read up front, so a wrong label fails before minutes of runs.
const BASES = list(process.env.PROBE_BASE).map(readResults);

/** Each scenario's base row: from the last base label that holds it. */
function baseRows(): ScenarioResult[] {
  const rows = new Map<string, ScenarioResult>();
  for (const b of BASES) for (const r of b.rows) rows.set(r.name, r);
  return [...rows.values()];
}

/** Sleeps by the page's clock (performance.now there). */
async function pageClock(page: Page): Promise<(pageMs: number) => Promise<void>> {
  const before = performance.now();
  const at = await page.evaluate(() => performance.now());
  const offset = at - (before + performance.now()) / 2;
  return async (pageMs) => {
    const wait = pageMs - offset - performance.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  };
}

interface HeapNode {
  selfSize: number;
  children: HeapNode[];
}

function allocated(n: HeapNode): number {
  let sum = n.selfSize;
  for (const c of n.children) sum += allocated(c);
  return sum;
}

/** One run of a scenario; throws when it did not reach its state. */
async function measure(page: Page, browser: Browser, s: Scenario): Promise<ScenarioResult> {
  await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [SETTINGS_KEY, JSON.stringify(s.settings)] as const);
  await page.goto(s.path);
  await expect(page.getByText('click to start')).toBeVisible({ timeout: 30_000 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.enable');

  await page.evaluate(installDriver, s.plan);
  await page.waitForFunction(windowTimes, undefined, { polling: 100, timeout: 120_000 });
  const { aStart, aEnd } = (await page.evaluate(windowTimes))!;
  const sleepUntil = await pageClock(page);

  // Window A: traced between the driver's marks.
  await sleepUntil(aStart - TRACE_LEAD_MS);
  await browser.startTracing(page, { categories: CATEGORIES });
  await sleepUntil(aEnd);
  await page.waitForFunction(() => window.__probe!.marks[1] > 0, undefined, { polling: 5, timeout: 10_000 });
  const tracing = browser.stopTracing(); // collected while window B runs, which it does not trace

  // Window B: heap-sampled, its frames counted by the probe's own rAF callback.
  let b: { from: number; to: number } | null = null;
  let bytesPerFrame: number | null = null;
  if (s.windowB) {
    await cdp.send('HeapProfiler.startSampling', HEAP_SAMPLING);
    await page.evaluate(startCounting);
    await sleepUntil(aEnd + s.plan.windowMs - B_EARLY_MS);
    const counted = await page.evaluate(stopCounting);
    const { profile } = await cdp.send('HeapProfiler.stopSampling');
    if (counted.frames === 0) throw new Error(`${s.name}: no frames in window B`);
    b = { from: counted.from, to: counted.to };
    bytesPerFrame = allocated(profile.head) / counted.frames;
  }

  const events = (JSON.parse((await tracing).toString('utf8')) as { traceEvents: TraceEvent[] }).traceEvents;
  const a = traceWindow(events, MARK_A_START, MARK_A_END);
  const record = await page.evaluate(readProbe);
  await cdp.detach();

  // The draw hooks over the warm-up and the windows: medians while no ring is live, the most while one is.
  if (record.samplesFull) throw new Error(`${s.name}: the draw samples ran out`);
  const to = b ? b.to : record.marks[1];
  const idle: number[] = [];
  const ringLive: number[] = [];
  record.sampleT.forEach((t, i) => {
    if (t >= aStart - WARM_MS && t <= to) (record.pops[i] > 0 ? ringLive : idle).push(i);
  });
  if (idle.length === 0) throw new Error(`${s.name}: no draw sample without a ring live`);
  if (a.frames === 0) throw new Error(`${s.name}: no frames in window A`);
  const failed = s.check({ record, b });
  if (failed !== null) throw new Error(`${s.name}: ${failed}`);

  return {
    name: s.name,
    frames: a.frames,
    scriptP50: a.scriptP50,
    scriptP99: a.scriptP99,
    scriptMax: a.scriptMax,
    draws: median(idle.map((i) => record.calls[i])),
    drawsRingLive: ringLive.length > 0 ? Math.max(...ringLive.map((i) => record.calls[i])) : null,
    tris: median(idle.map((i) => record.tris[i])),
    bytesPerFrame,
    gcMs: a.gcMs,
    longestTaskMs: a.longestTaskMs,
  };
}

/** Per run, each scenario's result in the order run. */
const runs: ScenarioResult[][] = Array.from({ length: REPEAT }, () => []);

// A scenario that does not reach its state stops the probe: its numbers would not mean what they say.
test.describe.configure({ mode: 'serial' });

for (let r = 0; r < REPEAT; r++) {
  for (const s of CHOSEN) {
    test(`${s.name} (run ${r + 1} of ${REPEAT})`, async ({ page, browser }) => {
      runs[r].push(await measure(page, browser, s));
    });
  }
}

test.afterAll(() => {
  const rows = mergeRuns(runs);
  const complete = runs.every((run) => run.length === CHOSEN.length);
  const shown = BASES.length > 0 ? compareTable(baseRows(), rows) : table(rows);
  const against = BASES.length > 0 ? `, against ${BASES.map((x) => x.label).join(', ')}` : '';
  console.log(`\nframerate probe ${LABEL}: medians of ${REPEAT} runs at 1280 x 720, DPR 1${against}\n\n${shown}\n`);
  if (!complete) {
    console.log(`incomplete: perf/results/${LABEL}.json not written\n`);
    return;
  }
  const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD']).toString().trim();
  const results: Results = { label: LABEL, commit, repeat: REPEAT, runs, rows };
  fs.mkdirSync(RESULTS, { recursive: true });
  fs.writeFileSync(path.join(RESULTS, `${LABEL}.json`), `${JSON.stringify(results, null, 2)}\n`);
  console.log(`written: perf/results/${LABEL}.json\n`);
});

// The home cards' stills, drawn by aimVer's own arena and written to src/app/home/stills/<name>.webp:
//
//   npm run stills                     starts `next dev` on port 3100 (nothing else may be listening
//                                      there: not the browser suite, which uses the same port), opens
//                                      /dev/still/<name> for each name in headless Chromium, writes
//                                      each WebP, then stops the server. Fails if a file is over the cap.
//   STILLS_URL=<origin> npm run stills uses a dev server already running at <origin> instead.
//
// Run it by hand when the arena's look changes, view the files, and commit them.
//
// Node runs this file as it is (type stripping), so it imports no module of the app: the seven names
// and the byte cap are written out here, as src/app/dev/still/scene.ts has them (STILL_NAMES,
// STILL_BYTES_MAX); scene.test.ts holds them equal.

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const NAMES = ['gridshot', 'flicks', 'precision', 'tracking', 'clusters', 'finder', 'custom'] as const;
const BYTES_MAX = 24_576;

const PORT = 3100;
const OUT = 'src/app/home/stills';
const WEBP = 'data:image/webp;base64,';
/** A first compile of the page in dev can be slow. */
const PAGE_MS = 180_000;
const SERVER_MS = 120_000;

type StillWindow = Window & { __aimverStill?: () => string };

async function answers(origin: string): Promise<boolean> {
  try {
    await fetch(origin, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
}

/** `next dev` in its own process group, so stopping the group stops its workers too; keyless, as the browser suite runs it. */
function startServer(origin: string): { child: ChildProcess; log: string[] } {
  const child = spawn('npx', ['next', 'dev', '-p', String(PORT)], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, URL: origin, NEXT_PUBLIC_SUPABASE_URL: '', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '', SUPABASE_SECRET_KEY: '' },
  });
  const log: string[] = [];
  const keep = (b: Buffer) => log.push(b.toString());
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);
  return { child, log };
}

/** Stops the server's whole process group (npx, next and its workers). */
function stopServer(child: ChildProcess): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    // already gone
  }
}

async function waitUntilUp(origin: string, child: ChildProcess): Promise<void> {
  const until = Date.now() + SERVER_MS;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`next dev exited with ${child.exitCode}`);
    if (await answers(origin)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`next dev did not answer on ${origin} within ${SERVER_MS / 1000} s`);
}

async function capture(origin: string): Promise<number> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => console.error(`page error: ${e.message}`));
    const over: string[] = [];
    mkdirSync(OUT, { recursive: true });
    for (const name of NAMES) {
      await page.goto(`${origin}/dev/still/${name}`, { timeout: PAGE_MS });
      await page.waitForFunction(() => typeof (window as StillWindow).__aimverStill === 'function', null, { timeout: PAGE_MS });
      const url = await page.evaluate(() => (window as StillWindow).__aimverStill!());
      if (!url.startsWith(WEBP)) throw new Error(`${name}: the browser gave ${url.slice(0, 24)}, not a WebP`);
      const bytes = Buffer.from(url.slice(WEBP.length), 'base64');
      writeFileSync(`${OUT}/${name}.webp`, bytes);
      console.log(`${name}.webp ${bytes.length} bytes`);
      if (bytes.length > BYTES_MAX) over.push(name);
    }
    if (over.length > 0) {
      console.error(`over ${BYTES_MAX} bytes: ${over.join(', ')}`);
      return 1;
    }
    return 0;
  } finally {
    await browser.close();
  }
}

async function main(): Promise<number> {
  const given = process.env.STILLS_URL;
  if (given) return capture(given.replace(/\/$/, ''));
  const origin = `http://localhost:${PORT}`;
  if (await answers(origin)) {
    console.error(`something already answers on ${origin}: stop it, or set STILLS_URL to use it`);
    return 2;
  }
  const { child, log } = startServer(origin);
  const stop = () => {
    stopServer(child);
    process.exit(130);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    try {
      await waitUntilUp(origin, child);
    } catch (e) {
      console.error(log.join(''));
      throw e;
    }
    return await capture(origin);
  } finally {
    stopServer(child);
  }
}

process.exitCode = await main();

// The home cards' stills, drawn by aimVer's own arena and written to src/app/home/stills/<name>.webp,
// and the settings map tile's still beside them (map.webp: the gridshot scene in the game's own look):
//
//   npm run stills                     starts `next dev` on port 3100 (nothing else may be listening
//                                      there: not the browser suite, which uses the same port), opens
//                                      /dev/still/<name> for each name in headless Chromium, then the
//                                      map's /dev/still/<scene>?look=<look>, writes each WebP, then
//                                      stops the server. Fails if a file is over the cap.
//   STILLS_URL=<origin> npm run stills uses a dev server already running at <origin> instead.
//   npm run stills -- <name> ...       writes only the named stills (and not the map's), leaving the
//                                      other files as they are.
//
// Run it by hand when the arena's look changes, view the files, and commit them.
//
// Node runs this file as it is (type stripping), so it imports no module of the app: the nine names,
// the map's file, scene and look, and the byte cap are written out here, as src/app/dev/still/scene.ts
// has them (STILL_NAMES, MAP_STILL, STILL_BYTES_MAX); scene.test.ts holds them equal.

import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { PORT, answers, startServer, stopServer, waitUntilUp } from './devServer.mts';

const NAMES = ['gridshot', 'flicks', 'precision', 'tracking', 'clusters', 'switchtrack', 'switchflick', 'finder', 'custom'] as const;
const MAP = { file: 'map', scene: 'gridshot', look: 'default' } as const;
const BYTES_MAX = 24_576;

const OUT = 'src/app/home/stills';
const WEBP = 'data:image/webp;base64,';
/** A first compile of the page in dev can be slow. */
const PAGE_MS = 180_000;

type StillWindow = Window & { __aimverStill?: () => string };

async function capture(origin: string): Promise<number> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => console.error(`page error: ${e.message}`));
    const over: string[] = [];
    mkdirSync(OUT, { recursive: true });
    const all = [...NAMES.map((name) => ({ file: name as string, path: name as string })), { file: MAP.file, path: `${MAP.scene}?look=${MAP.look}` }];
    const shots = ONLY.length > 0 ? all.filter((s) => ONLY.includes(s.file)) : all;
    for (const { file, path } of shots) {
      await page.goto(`${origin}/dev/still/${path}`, { timeout: PAGE_MS });
      await page.waitForFunction(() => typeof (window as StillWindow).__aimverStill === 'function', null, { timeout: PAGE_MS });
      const url = await page.evaluate(() => (window as StillWindow).__aimverStill!());
      if (!url.startsWith(WEBP)) throw new Error(`${file}: the browser gave ${url.slice(0, 24)}, not a WebP`);
      const bytes = Buffer.from(url.slice(WEBP.length), 'base64');
      writeFileSync(`${OUT}/${file}.webp`, bytes);
      console.log(`${file}.webp ${bytes.length} bytes`);
      if (bytes.length > BYTES_MAX) over.push(file);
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

/** The names given on the command line, or none for all. */
const ONLY = process.argv.slice(2);

async function main(): Promise<number> {
  const unknown = ONLY.filter((n) => !(NAMES as readonly string[]).includes(n));
  if (unknown.length > 0) {
    console.error(`no still named ${unknown.join(', ')}`);
    return 2;
  }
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

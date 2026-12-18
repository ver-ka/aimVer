// The look check: lossless stills of aimVer's arena, and a pixel comparison of two sets, so that a
// change to how the arena is drawn can show it did not change how the arena looks.
//
//   npm run look -- capture <dir>             starts `next dev` on port 3100 (nothing else may be
//                                             listening there, and no Playwright or probe run may be
//                                             active), opens /dev/still/<name>?look=<look>[&detail=full]
//                                             for each of 9 names x 3 looks x 2 detail settings, and the 7
//                                             extra stills x 2, writes 68 PNGs of 640 x 360 to <dir>, then stops the server:
//                                               <name>-<look>.png         the app's own sphere detail
//                                               <name>-<look>-full.png    every sphere pinned at 48 x 32
//   LOOK_URL=<origin> npm run look -- capture <dir>   uses a dev server already running at <origin>.
//   npm run look -- compare <before> <after>  prints one line per still (changed pixels, largest channel
//                                             difference), writes a diff image per still to <after>/diff/
//                                             (changed pixels red over the after image at 30% brightness),
//                                             and exits 1 when a full-detail still has more than GATE
//                                             changed pixels, or any still is missing or differs in size.
//
// The full-detail set is the exact gate; the other set is for a reviewer to look at, as sphere detail
// changes it on purpose. A pixel changed when its largest channel difference is over CHANNEL_DELTA.
//
// Node runs this file as it is (type stripping), so it imports no module of the app: the names and
// looks are written out here, as src/app/dev/still/scene.ts has them (STILL_NAMES, STILL_LOOKS);
// scene.test.ts holds them equal.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { PORT, answers, startServer, stopServer, waitUntilUp } from './devServer.mts';

const NAMES = ['gridshot', 'flicks', 'precision', 'tracking', 'clusters', 'switchtrack', 'switchflick', 'finder', 'custom'] as const;
const LOOKS = ['default', 'outlined', 'flat'] as const;
/** Extra stills, `<name>:<scene>`: hit rings frozen at an age, and a light map theme (EXTRA_STILLS in scene.ts). */
const EXTRAS = ['ring-early:clusters', 'ring-late:clusters', 'ring-flat-early:clusters', 'ring-flat-late:clusters', 'ring-outlined:clusters', 'white-room:clusters', 'white-room-ring:clusters'];

const WIDTH = 640;
const HEIGHT = 360;
/** A pixel changes when its largest channel difference is over this. */
const CHANNEL_DELTA = 8;
/** The full-detail gate: 0.05% of the pixels. */
const GATE = Math.floor(WIDTH * HEIGHT * 0.0005);
const PNG = 'data:image/png;base64,';
/** A first compile of the page in dev can be slow. */
const PAGE_MS = 180_000;

type StillWindow = Window & { __aimverStillPng?: () => string };

interface Still {
  file: string;
  query: string;
  full: boolean;
  path: string;
}

function stills(): Still[] {
  const out: Still[] = [];
  for (const name of NAMES) {
    for (const look of LOOKS) {
      for (const full of [false, true]) {
        const file = `${name}-${look}${full ? '-full' : ''}.png`;
        out.push({ file, query: `?look=${look}${full ? '&detail=full' : ''}`, full, path: `/dev/still/${name}` });
      }
    }
  }
  for (const extra of EXTRAS) {
    const [name, scene] = extra.split(':');
    for (const full of [false, true]) {
      out.push({ file: `${name}${full ? '-full' : ''}.png`, query: `?extra=${name}${full ? '&detail=full' : ''}`, full, path: `/dev/still/${scene}` });
    }
  }
  return out;
}

async function capture(origin: string, dir: string): Promise<number> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => console.error(`page error: ${e.message}`));
    mkdirSync(dir, { recursive: true });
    for (const s of stills()) {
      await page.goto(`${origin}${s.path}${s.query}`, { timeout: PAGE_MS });
      await page.waitForFunction(() => typeof (window as StillWindow).__aimverStillPng === 'function', null, { timeout: PAGE_MS });
      const url = await page.evaluate(() => (window as StillWindow).__aimverStillPng!());
      if (!url.startsWith(PNG)) throw new Error(`${s.file}: the browser gave ${url.slice(0, 24)}, not a PNG`);
      const bytes = Buffer.from(url.slice(PNG.length), 'base64');
      writeFileSync(`${dir}/${s.file}`, bytes);
      console.log(`${s.file} ${bytes.length} bytes`);
    }
    return 0;
  } finally {
    await browser.close();
  }
}

interface Diff {
  width: number;
  height: number;
  changed: number;
  largest: number;
  png: string;
}

/** Decoded and compared in the page's own canvas, so no image library is needed; PNG is lossless both ways. */
async function diffInBrowser(before: string, after: string, delta: number): Promise<Diff> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    return await page.evaluate(
      async ([a, b, limit]) => {
        const decode = async (b64: string) => {
          const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
          const c = new OffscreenCanvas(bmp.width, bmp.height);
          const g = c.getContext('2d')!;
          g.drawImage(bmp, 0, 0);
          return { w: bmp.width, h: bmp.height, data: g.getImageData(0, 0, bmp.width, bmp.height).data };
        };
        const x = await decode(a as string);
        const y = await decode(b as string);
        if (x.w !== y.w || x.h !== y.h) return { width: -1, height: -1, changed: -1, largest: -1, png: '' };
        const out = new OffscreenCanvas(y.w, y.h);
        const og = out.getContext('2d')!;
        const img = og.createImageData(y.w, y.h);
        let changed = 0;
        let largest = 0;
        for (let i = 0; i < y.data.length; i += 4) {
          const d = Math.max(Math.abs(x.data[i] - y.data[i]), Math.abs(x.data[i + 1] - y.data[i + 1]), Math.abs(x.data[i + 2] - y.data[i + 2]), Math.abs(x.data[i + 3] - y.data[i + 3]));
          if (d > largest) largest = d;
          if (d > (limit as number)) {
            changed++;
            img.data[i] = 255;
            img.data[i + 1] = 0;
            img.data[i + 2] = 0;
          } else {
            img.data[i] = y.data[i] * 0.3;
            img.data[i + 1] = y.data[i + 1] * 0.3;
            img.data[i + 2] = y.data[i + 2] * 0.3;
          }
          img.data[i + 3] = 255;
        }
        og.putImageData(img, 0, 0);
        const blob = await out.convertToBlob({ type: 'image/png' });
        const buf = new Uint8Array(await blob.arrayBuffer());
        let s = '';
        for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        return { width: y.w, height: y.h, changed, largest, png: btoa(s) };
      },
      [readFileSync(before).toString('base64'), readFileSync(after).toString('base64'), delta] as const,
    );
  } finally {
    await browser.close();
  }
}

async function compare(before: string, after: string): Promise<number> {
  mkdirSync(`${after}/diff`, { recursive: true });
  let failed = 0;
  for (const s of stills()) {
    const a = `${before}/${s.file}`;
    const b = `${after}/${s.file}`;
    if (!existsSync(a) || !existsSync(b)) {
      console.log(`${s.file} missing ${existsSync(a) ? 'after' : 'before'}`);
      failed++;
      continue;
    }
    const d = await diffInBrowser(a, b, CHANNEL_DELTA);
    if (d.changed < 0 || d.width !== WIDTH || d.height !== HEIGHT) {
      console.log(`${s.file} size differs from ${WIDTH} x ${HEIGHT} or between the sets`);
      failed++;
      continue;
    }
    writeFileSync(`${after}/diff/${s.file}`, Buffer.from(d.png, 'base64'));
    const over = s.full && d.changed > GATE;
    if (over) failed++;
    console.log(`${s.file} changed ${d.changed} largest ${d.largest}${s.full ? ` gate ${GATE}${over ? ' FAIL' : ''}` : ''}`);
  }
  if (failed > 0) console.error(`${failed} still${failed === 1 ? '' : 's'} failed`);
  return failed > 0 ? 1 : 0;
}

async function withServer(run: (origin: string) => Promise<number>): Promise<number> {
  const given = process.env.LOOK_URL;
  if (given) return run(given.replace(/\/$/, ''));
  const origin = `http://localhost:${PORT}`;
  if (await answers(origin)) {
    console.error(`something already answers on ${origin}: stop it, or set LOOK_URL to use it`);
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
    return await run(origin);
  } finally {
    stopServer(child);
  }
}

async function main(): Promise<number> {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'capture' && args.length === 1) return withServer((origin) => capture(origin, args[0]));
  if (cmd === 'compare' && args.length === 2) return compare(args[0], args[1]);
  console.error('usage: npm run look -- capture <dir> | compare <before> <after>');
  return 2;
}

process.exitCode = await main();

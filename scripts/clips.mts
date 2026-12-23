// The home drill cards' hover clips, played by aimVer's own arena and written to public/previews/<drill>.mp4:
//
//   npm run clips                      starts `next dev` on port 3100 (nothing else may be listening
//                                      there: not the browser suite, which uses the same port), opens
//                                      /dev/clip/<drill> for each drill in headless Chromium, pipes
//                                      every frame to ffmpeg (H.264, BT.709 and tagged so), then stops
//                                      the server. Fails if a file is over the cap.
//   CLIPS_URL=<origin> npm run clips   uses a dev server already running at <origin> instead.
//   npm run clips -- <drill> ...       writes only the named drills' clips, leaving the others as they are.
//
// Needs ffmpeg with libx264 on the PATH. Run it by hand when the arena's look or a drill changes,
// watch the files, and commit them.
//
// Node runs this file as it is (type stripping), so it imports no module of the app: the seven drills
// and the byte cap are written out here, as src/sim (DRILL_IDS) and src/app/home/clips.ts
// (CLIP_BYTES_MAX) have them; src/app/dev/clip/scene.test.ts holds them equal.

import { spawn } from 'node:child_process';
import { mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { once } from 'node:events';
import { chromium } from '@playwright/test';
import { PORT, answers, startServer, stopServer, waitUntilUp } from './devServer.mts';

const DRILLS = ['gridshot', 'flicks', 'precision', 'tracking', 'clusters', 'switchtrack', 'switchflick'] as const;
const BYTES_MAX = 614_400;

const OUT = 'public/previews';
const FPS = 60;
/** Clip pixels per CSS pixel of the 640 × 360 page: home's stage is 760 wide, and its flat red targets lose half their colour detail to yuv420p. */
const SCALE = 2;
const PNG = 'data:image/png;base64,';
/** A first compile of the page in dev can be slow. */
const PAGE_MS = 180_000;

type ClipWindow = Window & { __aimverClip?: { frames: number; step(): string } };

/** Encodes PNG frames written to its stdin as an MP4 at `path`: written to a temp file and moved onto `path` only once ffmpeg has finished well, so a failed run leaves the committed clip as it was. */
function encoder(path: string, crf: number) {
  const tmp = `${path}.tmp.mp4`;
  const ff = spawn(
    'ffmpeg',
    // BT.709, converted to and tagged as such (the colr box and the stream's VUI): untagged, Chrome decodes
    // a 640 × 360 clip as BT.601 and Safari as BT.709, and the red marker comes out green-tinged in one of them,
    // so the card's tint filter (TintFilters.tsx) gives a paler colour than the still's
    [
      ...['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-', '-an'],
      ...['-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv'],
      ...['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'],
      ...['-c:v', 'libx264', '-crf', String(crf), '-preset', 'slow', '-movflags', '+faststart+write_colr', tmp],
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  );
  const done = new Promise<void>((resolve, reject) => {
    ff.on('error', reject);
    ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code} for ${path}`))));
  });
  // a failure of ffmpeg is reported by `done` (awaited in end, or by abort); a broken pipe must not crash the process on its own
  ff.stdin.on('error', () => {});
  done.catch(() => {});
  return {
    async write(png: Buffer) {
      if (!ff.stdin.write(png)) await once(ff.stdin, 'drain');
    },
    async end() {
      ff.stdin.end();
      await done;
      renameSync(tmp, path);
    },
    /** Gives up: ffmpeg is stopped and the temp file removed; `path` is not touched. */
    abort() {
      ff.kill('SIGKILL');
      rmSync(tmp, { force: true });
    },
  };
}

async function capture(origin: string): Promise<number> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 720, height: 440 }, deviceScaleFactor: SCALE });
    page.on('pageerror', (e) => console.error(`page error: ${e.message}`));
    const over: string[] = [];
    mkdirSync(OUT, { recursive: true });
    for (const drill of ONLY.length > 0 ? DRILLS.filter((d) => ONLY.includes(d)) : DRILLS) {
      await page.goto(`${origin}/dev/clip/${drill}`, { timeout: PAGE_MS });
      await page.waitForFunction(() => typeof (window as ClipWindow).__aimverClip?.step === 'function', null, { timeout: PAGE_MS });
      const frames = await page.evaluate(() => (window as ClipWindow).__aimverClip!.frames);
      const path = `${OUT}/${drill}.mp4`;
      // 28 keeps the wall's faint grid; clusters' many moving targets need 32 to fit the cap
      const enc = encoder(path, drill === 'clusters' ? 32 : 28);
      try {
        for (let k = 0; k < frames; k++) {
          const url = await page.evaluate(() => (window as ClipWindow).__aimverClip!.step());
          if (!url.startsWith(PNG)) throw new Error(`${drill}: the browser gave ${url.slice(0, 24)}, not a PNG`);
          await enc.write(Buffer.from(url.slice(PNG.length), 'base64'));
        }
        await enc.end();
      } catch (e) {
        enc.abort();
        throw e;
      }
      const bytes = statSync(path).size;
      console.log(`${drill}.mp4 ${frames} frames ${bytes} bytes`);
      if (bytes > BYTES_MAX) over.push(drill);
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

/** The drills given on the command line, or none for all. */
const ONLY = process.argv.slice(2);

async function main(): Promise<number> {
  const unknown = ONLY.filter((d) => !(DRILLS as readonly string[]).includes(d));
  if (unknown.length > 0) {
    console.error(`no drill named ${unknown.join(', ')}`);
    return 2;
  }
  const given = process.env.CLIPS_URL;
  if (given) return capture(given.replace(/\/$/, ''));
  const origin = `http://localhost:${PORT}`;
  if (await answers(origin)) {
    console.error(`something already answers on ${origin}: stop it, or set CLIPS_URL to use it`);
    return 2;
  }
  const { child, log } = startServer(origin);
  const stop = () => {
    stopServer(child);
    process.exit(130);
  };
  // any other way out (a throw that escapes, process.exit) still stops the server
  process.once('exit', () => stopServer(child));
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

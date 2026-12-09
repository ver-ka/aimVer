import { expect, type Page } from '@playwright/test';
import {
  FINDER_RULES,
  abandonStep,
  blockCm360,
  blockRecord,
  estimate,
  finishStep,
  firstPlan,
  newProgress,
  stepConfig,
  type BlockConfig,
  type FinderEstimate,
  type FinderLengths,
  type FinderProgress,
} from '../src/finder';
import { blockScript, peakedPlayer, type Ev as ScriptEvent, type ScriptedPlayer } from '../src/finder/scripted';
import { degPerCount } from '../src/sens';
import { LogWriter } from '../src/sim';
import { DEFAULT_SETTINGS, SETTINGS_KEY, type Settings } from '../src/store';

// Scripted sens finder sessions for the browser tests: every step's input built ahead of time from a
// local mirror (the same plan, seeds and sens as the page in test mode), sent by a driver inside the
// page as each step's session opens.

/** Short steps: a 300 ms warm-up, 150 ms countdowns, 12 flicks of which 2 unscored. */
export const LENGTHS: FinderLengths = { warmupMs: 300, flicks: 12, unscored: 2 };
export const CD = 150;
export const SEED = 4;
export const URL = `/finder?e2e=1&seed=${SEED}&wu=${LENGTHS.warmupMs}&cd=${CD}&flicks=${LENGTHS.flicks}&unscored=${LENGTHS.unscored}`;

/**
 * Players whose first session (seed SEED, centred on 34) gives each result state. A session's values run
 * from 12.5 to 92.6 cm/360 (RATIO 1.65), so the curvatures are gentle: a player 2.5 x (ln distance)^2 slower
 * moves at a tenth of its speed at the far value, and its session outlasts a test.
 */
export const PLAYERS: Record<'found' | 'edge' | 'flat', ScriptedPlayer> = {
  found: peakedPlayer(31, 1.5),
  edge: peakedPlayer(150, 0.6),
  flat: peakedPlayer(34, 0, 0.45, 0.25),
};

const dpc = (cm: number) => degPerCount(cm, DEFAULT_SETTINGS.mice[0].dpi);

export interface Scripted {
  /** Each step's events, in the order the steps open (a paused block's partial attempt included). */
  steps: ScriptEvent[][];
  progress: FinderProgress;
  /** The estimate the page should show. */
  expected: FinderEstimate | null;
}

/**
 * A first session at SEED played by `player`. `pause` cuts block `index` after `clicks` clicks (the
 * page is then paused by the test), and the block is played again on its fresh seed.
 */
export function scriptSession(player: ScriptedPlayer, pause: { index: number; clicks: number } | null = null, seed = SEED): Scripted {
  const p = newProgress(firstPlan(DEFAULT_SETTINGS.cm360, seed), DEFAULT_SETTINGS.cm360, LENGTHS);
  const steps: ScriptEvent[][] = [[]]; // the warm-up ends on its own time
  finishStep(p, { kind: 'warmup' }, new LogWriter<BlockConfig>(stepConfig(p, { kind: 'warmup' }, dpc)).finish(), true, true);
  for (let i = 0; i < p.logs.length; i++) {
    const step = { kind: 'block', index: i } as const;
    const cm = blockCm360(p.plan, i);
    if (pause && pause.index === i) {
      steps.push(cut(blockScript(stepConfig(p, step, dpc), cm, player, i), pause.clicks));
      abandonStep(p, step);
    }
    const cfg = stepConfig(p, step, dpc);
    const evs = blockScript(cfg, cm, player, i);
    const w = new LogWriter<BlockConfig>(cfg);
    for (const [t, kind, dx, dy] of evs) {
      if (kind === 0) w.move(t, dx, dy);
      else w.down(t);
    }
    finishStep(p, step, w.finish(), true, true);
    steps.push(evs);
  }
  const blocks = p.logs.map((log, i) => blockRecord(log!, i, blockCm360(p.plan, i), null));
  return { steps, progress: p, expected: estimate([{ rules: FINDER_RULES, blocks }], { seed: p.plan.seed }) };
}

/** The first `clicks` clicks of a script and the moves before them. */
export function cut(evs: readonly ScriptEvent[], clicks: number): ScriptEvent[] {
  const out: ScriptEvent[] = [];
  let n = 0;
  for (const e of evs) {
    if (e[1] === 1 && ++n > clicks) break;
    out.push(e);
  }
  return out;
}

/** Stores these settings (the countdown start, so every step opens on a countdown) before each load. */
export async function withSettings(page: Page, over: Partial<Settings> = {}): Promise<void> {
  const value = JSON.stringify({ ...DEFAULT_SETTINGS, start: 'countdown', ...over });
  await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [SETTINGS_KEY, value] as const);
}

/**
 * Installs the in-page driver: each time a step's session attaches to the input it sends that step's
 * events at once, stamped from the end of its countdown (`cd`), after the sample dropped after a lock. Steps
 * past the list get nothing.
 */
export async function drive(page: Page, steps: ScriptEvent[][], cd = CD): Promise<void> {
  await expect(page.getByTestId('finder-go')).toBeEnabled();
  await page.evaluate(
    ({ steps, cd }) => {
      const input = window.__aimverInput!;
      const setSink = input.setSink.bind(input);
      let k = 0;
      input.setSink = (sink) => {
        setSink(sink);
        if (!sink) return;
        const t0 = performance.now();
        const evs = steps[k++];
        if (!evs) return;
        // At once, while the sink is fresh: no frame can start the clock before the script's first event.
        input.emitMove(t0, 0, 0);
        for (const [t, kind, dx, dy] of evs) {
          if (kind === 0) input.emitMove(t0 + cd + t, dx, dy);
          else input.emitDown(t0 + cd + t);
        }
      };
    },
    { steps, cd },
  );
}

/** Saved finder sessions and block logs, read straight from the finder's database. */
export function savedFinder(page: Page): Promise<{ sessions: { rules: number; raw: boolean; seed: number; blocks: { seed: number; logId: string; mtMs: number[]; returns: { mtMs: number[] } }[]; result: { state: string } | null }[]; logs: number }> {
  return page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((d) => d.name === 'aimver-finder')) return { sessions: [], logs: 0 };
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('aimver-finder');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['sessions', 'logs']);
        const all = tx.objectStore('sessions').getAll();
        const count = tx.objectStore('logs').count();
        tx.oncomplete = () => {
          db.close();
          resolve({ sessions: all.result, logs: count.result });
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  });
}

/**
 * Stores these settings on the first load only, so a change made in the test (on the settings page)
 * holds across later loads, unlike withSettings.
 */
export async function settingsOnce(page: Page, over: Partial<Settings> = {}): Promise<void> {
  const value = JSON.stringify({ ...DEFAULT_SETTINGS, start: 'countdown', ...over });
  await page.addInitScript(([key, v]) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, v);
  }, [SETTINGS_KEY, value] as const);
}

/**
 * Stores copies of the newest saved session as sessions played before it: each `minutes` earlier, at
 * its own `dpi` (the copied one's when left out), its stored result scaled by `scale` (cm/360, range
 * and tested ends), so the dashboard has older sessions to list and plot. Reload the page to see them.
 */
export async function seedBefore(page: Page, copies: { minutes: number; dpi?: number; scale?: number }[]): Promise<void> {
  await page.evaluate(
    (copies) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('aimver-finder');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('sessions', 'readwrite');
          const store = tx.objectStore('sessions');
          const all = store.getAll();
          all.onsuccess = () => {
            const list = all.result as { id: string; at: string; dpi: number; result: Record<string, unknown> | null }[];
            const newest = list.reduce((a, b) => (b.at > a.at ? b : a));
            copies.forEach((c, i) => {
              const k = c.scale ?? 1;
              const r = newest.result;
              const scaled = r && { ...r, cm360: (r.cm360 as number) * k, low: (r.low as number) * k, high: (r.high as number) * k, testedMin: (r.testedMin as number) * k, testedMax: (r.testedMax as number) * k };
              store.put({ ...newest, id: `${newest.id}-${i}`, at: new Date(Date.parse(newest.at) - c.minutes * 60000).toISOString(), dpi: c.dpi ?? newest.dpi, result: scaled });
            });
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    copies,
  );
}

/**
 * Loses the lock and reads the pause as it first paints: each element's text and whether it is
 * disabled. Resume is offered RELOCK_MS after the pause opens, so a check made from the test after a
 * few round trips can miss the first state on a slow run; this one cannot.
 */
export function loseLockAndRead(page: Page, ids: readonly string[]): Promise<Record<string, { text: string; disabled: boolean }>> {
  return page.evaluate(async (ids) => {
    window.__aimverInput!.loseLock();
    for (;;) {
      const els = ids.map((id) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`));
      if (els.every((e) => e !== null)) {
        return Object.fromEntries(ids.map((id, i) => [id, { text: els[i]!.textContent ?? '', disabled: (els[i] as HTMLButtonElement).disabled === true }]));
      }
      await new Promise((r) => setTimeout(r, 5));
    }
  }, ids);
}

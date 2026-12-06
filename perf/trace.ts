import { percentile } from './summary';

// Window A's numbers from a Chromium trace (browser.startTracing): the page's main thread between
// two performance.mark calls.

/** A trace event as Chromium writes it; times in µs. */
export interface TraceEvent {
  name: string;
  ph: string;
  ts: number;
  dur?: number;
  pid: number;
  tid: number;
  args?: Record<string, unknown>;
}

/** Window A's numbers, in ms. */
export interface TraceWindow {
  /** FireAnimationFrame events: the rAF callbacks the page ran. */
  frames: number;
  scriptP50: number;
  scriptP99: number;
  scriptMax: number;
  /** The summed MinorGC and MajorGC time. */
  gcMs: number;
  /** The longest RunTask. */
  longestTaskMs: number;
}

const GC = new Set(['MinorGC', 'MajorGC']);

/**
 * The window from the event named `startMark` to the first event named `endMark` after it, on the
 * main thread (CrRendererMain) of the renderer that holds the start mark. An event counts when it
 * starts at or after the start mark and before the end mark; events of other threads and processes
 * are ignored. Throws when a mark or the main thread is missing.
 */
export function traceWindow(events: readonly TraceEvent[], startMark: string, endMark: string): TraceWindow {
  const start = events.find((e) => e.name === startMark && e.ph !== 'M');
  if (!start) throw new Error(`no ${startMark} in the trace`);
  const end = events.find((e) => e.name === endMark && e.ph !== 'M' && e.pid === start.pid && e.ts >= start.ts);
  if (!end) throw new Error(`no ${endMark} after ${startMark} in the trace`);
  const main = events.find((e) => e.ph === 'M' && e.name === 'thread_name' && e.pid === start.pid && e.args?.name === 'CrRendererMain');
  if (!main) throw new Error(`no CrRendererMain in process ${start.pid}`);

  const script: number[] = [];
  let gcMs = 0;
  let longestTaskMs = 0;
  for (const e of events) {
    if (e.pid !== main.pid || e.tid !== main.tid || e.ts < start.ts || e.ts >= end.ts || e.dur === undefined) continue;
    const ms = e.dur / 1000;
    if (e.name === 'FireAnimationFrame') script.push(ms);
    else if (GC.has(e.name)) gcMs += ms;
    else if (e.name === 'RunTask' && ms > longestTaskMs) longestTaskMs = ms;
  }
  return {
    frames: script.length,
    scriptP50: script.length ? percentile(script, 50) : 0,
    scriptP99: script.length ? percentile(script, 99) : 0,
    scriptMax: script.length ? Math.max(...script) : 0,
    gcMs,
    longestTaskMs,
  };
}

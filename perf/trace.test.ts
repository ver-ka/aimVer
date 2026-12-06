import { describe, expect, it } from 'vitest';
import { traceWindow, type TraceEvent } from './trace';

// A synthetic trace: the page's renderer is pid 1, its main thread tid 10; tid 11 is another thread
// of that renderer and pid 2 another renderer with a main thread of its own. Times in µs, as Chromium
// writes them. The window runs from 1 s to 7 s.
const PAGE = 1;
const MAIN = 10;
const START = 1_000_000;
const END = 7_000_000;

function meta(): TraceEvent[] {
  return [
    { name: 'thread_name', ph: 'M', ts: 0, pid: PAGE, tid: MAIN, args: { name: 'CrRendererMain' } },
    { name: 'thread_name', ph: 'M', ts: 0, pid: PAGE, tid: 11, args: { name: 'Compositor' } },
    { name: 'thread_name', ph: 'M', ts: 0, pid: 2, tid: 20, args: { name: 'CrRendererMain' } },
    { name: 'probe-a-start', ph: 'R', ts: START, pid: PAGE, tid: MAIN },
    { name: 'probe-a-end', ph: 'R', ts: END, pid: PAGE, tid: MAIN },
  ];
}

function x(name: string, ts: number, durMs: number, pid = PAGE, tid = MAIN): TraceEvent {
  return { name, ph: 'X', ts, dur: durMs * 1000, pid, tid };
}

/** 100 animation frames on the page's main thread inside the window, taking 1 to 100 ms. */
function frames(): TraceEvent[] {
  return Array.from({ length: 100 }, (_, i) => x('FireAnimationFrame', START + 10_000 + i * 50_000, i + 1));
}

describe('traceWindow', () => {
  it('script percentiles come from FireAnimationFrame on the main thread between the marks', () => {
    const w = traceWindow([...meta(), ...frames()], 'probe-a-start', 'probe-a-end');
    expect(w.frames).toBe(100);
    expect(w.scriptP50).toBe(50);
    expect(w.scriptP99).toBe(99);
    expect(w.scriptMax).toBe(100);
    expect(w.gcMs).toBe(0);
    expect(w.longestTaskMs).toBe(0);
    expect(() => traceWindow([...meta(), ...frames()], 'probe-b-start', 'probe-a-end')).toThrow(/probe-b-start/);
    expect(() => traceWindow([...meta(), ...frames()], 'probe-a-start', 'probe-b-end')).toThrow(/probe-b-end/);
  });

  it('events on other threads or outside the marks are ignored', () => {
    const noise = [
      x('FireAnimationFrame', START - 5_000, 900), // before the window
      x('FireAnimationFrame', END, 900), // at the end mark: outside
      x('FireAnimationFrame', END + 5_000, 900),
      x('FireAnimationFrame', START + 20_000, 900, PAGE, 11), // another thread
      x('FireAnimationFrame', START + 20_000, 900, 2, 20), // another renderer's main thread
      x('RunTask', START - 1_000, 900),
      x('RunTask', START + 20_000, 900, 2, 20),
      x('MajorGC', START + 20_000, 900, PAGE, 11),
      x('MinorGC', END + 1_000, 900),
    ];
    const w = traceWindow([...noise, ...meta(), ...frames()], 'probe-a-start', 'probe-a-end');
    expect(w).toEqual({ frames: 100, scriptP50: 50, scriptP99: 99, scriptMax: 100, gcMs: 0, longestTaskMs: 0 });
  });

  it('GC ms sums MinorGC and MajorGC in the window', () => {
    const gc = [
      x('MinorGC', START + 100_000, 1.5),
      x('MajorGC', START + 200_000, 10),
      x('MinorGC', START + 300_000, 0.25),
      x('MinorGC', START - 100_000, 50), // before the window
      x('MajorGC', START + 100_000, 50, PAGE, 11), // another thread
      x('V8.GCScavenger', START + 400_000, 50), // not one of the two
    ];
    expect(traceWindow([...meta(), ...gc], 'probe-a-start', 'probe-a-end').gcMs).toBeCloseTo(11.75, 9);
  });

  it('the longest task is the longest RunTask', () => {
    const tasks = [
      x('RunTask', START + 100_000, 5),
      x('RunTask', START + 200_000, 30),
      x('RunTask', START + 300_000, 12),
      x('FireAnimationFrame', START + 300_100, 40), // not a task: its own row
      x('RunTask', START - 500_000, 100), // before the window
      x('RunTask', START + 100_000, 200, PAGE, 11), // another thread
    ];
    expect(traceWindow([...meta(), ...tasks], 'probe-a-start', 'probe-a-end').longestTaskMs).toBe(30);
  });
});

// The probe's numbers per scenario, merged across runs and written as the spec's markdown tables
// (docs/superpowers/specs/2026-12-06-framerate-pass-design.md, "How success is judged").

/** One scenario's numbers from one run (or the medians of several). Times in ms. */
export interface ScenarioResult {
  name: string;
  /** Animation frames in window A. */
  frames: number;
  scriptP50: number;
  scriptP99: number;
  scriptMax: number;
  /** Draw calls, median while no hit ring is live. */
  draws: number;
  /** Draw calls, the most while a hit ring is live; null when none was. */
  drawsRingLive: number | null;
  /** Triangles, median while no hit ring is live. */
  tris: number;
  /** Bytes allocated per frame in window B; null without a window B (playlist-end). */
  bytesPerFrame: number | null;
  gcMs: number;
  longestTaskMs: number;
}

/** A run's raw window numbers, kept so later readers can recompute what the table derives. */
export interface WindowRaw {
  /** Window A as placed: the end mark less the start mark (a long task delays a mark). */
  windowAMs: number;
  /** Window B: the heap profile's summed selfSize, the frames counted and the length; null without a window B. */
  windowBBytes: number | null;
  windowBFrames: number | null;
  windowBMs: number | null;
}

/** One scenario's numbers from one run, with its raw windows. */
export interface RunResult extends ScenarioResult, WindowRaw {}

/** perf/results/<label>.json. */
export interface Results {
  label: string;
  /** HEAD's short hash; `dirty` when the working tree differed from it (a fix is probed before its commit). */
  commit: string;
  dirty: boolean;
  repeat: number;
  /** Per run, each scenario's result in the order run. */
  runs: RunResult[][];
  /** Each scenario's medians (mergeRuns). */
  rows: ScenarioResult[];
}

/** B/frame: window B's bytes over its frames; null without a window B. */
export function perFrame(raw: WindowRaw): number | null {
  return raw.windowBBytes === null || raw.windowBFrames === null ? null : raw.windowBBytes / raw.windowBFrames;
}

export function results(label: string, commit: string, dirty: boolean, repeat: number, runs: RunResult[][]): Results {
  return { label, commit, dirty, repeat, runs, rows: mergeRuns(runs) };
}

/** Whether `git status --porcelain` lists anything. */
export function isDirty(porcelain: string): boolean {
  return porcelain.trim() !== '';
}

/** The middle value, or the mean of the two middle values; NaN for none. */
export function median(xs: readonly number[]): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** The nearest-rank `p`th percentile (0 to 100): the smallest value with at least p% of them at or below it; NaN for none. */
export function percentile(xs: readonly number[], p: number): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * s.length));
  return s[Math.min(rank, s.length) - 1];
}

type Metric = Exclude<keyof ScenarioResult, 'name'>;

interface Column {
  label: string;
  key: Metric;
  write: (v: number) => string;
  /** exact: counted from the renderer, the same every run; varies: timing (and B/frame, over frames). */
  kind: 'exact' | 'varies';
  /** Which way is better, for the regression rule. */
  better: 'lower' | 'higher';
}

/** The columns in the spec's order. */
const COLUMNS: readonly Column[] = [
  { label: 'frames', key: 'frames', write: count, kind: 'varies', better: 'higher' },
  { label: 'script p50 ms', key: 'scriptP50', write: ms, kind: 'varies', better: 'lower' },
  { label: 'script p99 ms', key: 'scriptP99', write: ms, kind: 'varies', better: 'lower' },
  { label: 'script max ms', key: 'scriptMax', write: ms, kind: 'varies', better: 'lower' },
  { label: 'draws', key: 'draws', write: count, kind: 'exact', better: 'lower' },
  { label: 'draws, ring live', key: 'drawsRingLive', write: count, kind: 'exact', better: 'lower' },
  { label: 'tris', key: 'tris', write: count, kind: 'exact', better: 'lower' },
  { label: 'B/frame', key: 'bytesPerFrame', write: (v) => String(Math.round(v)), kind: 'varies', better: 'lower' },
  { label: 'GC ms', key: 'gcMs', write: ms, kind: 'varies', better: 'lower' },
  { label: 'longest task ms', key: 'longestTaskMs', write: ms, kind: 'varies', better: 'lower' },
];

/** Below this many frames in window A, the nearest-rank p99 is the slowest frame. */
const P99_FRAMES = 100;

/** Printed under the tables. */
export const LEGEND = [
  `exact, the same every run: ${COLUMNS.filter((c) => c.kind === 'exact').map((c) => c.label).join(' · ')}`,
  `varies run to run (timing): ${COLUMNS.filter((c) => c.kind === 'varies').map((c) => c.label).join(' · ')}`,
  `each cell: the median of the runs, then (min–max) where they differ; = max: a run had under ${P99_FRAMES} frames in window A, so its p99 is its slowest frame`,
].join('\n');

const NONE = '—';

function ms(v: number): string {
  return v.toFixed(2);
}

/** A count; a median of an even number of counts keeps its half. */
function count(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/** Each scenario's results across runs, in the order the scenarios first appear. */
export function byScenario(results: readonly ScenarioResult[]): Map<string, ScenarioResult[]> {
  const byName = new Map<string, ScenarioResult[]>();
  for (const r of results) byName.set(r.name, [...(byName.get(r.name) ?? []), r]);
  return byName;
}

function values(rs: readonly ScenarioResult[], key: Metric): number[] {
  return rs.map((r) => r[key]).filter((v): v is number => v !== null);
}

/** The median, its runs' range where they write differently, and = max on a p99 some run took from under 100 frames. */
function cell(rs: readonly ScenarioResult[] | undefined, c: Column): string {
  const xs = rs ? values(rs, c.key) : [];
  if (xs.length === 0) return NONE;
  const [lo, hi] = [c.write(Math.min(...xs)), c.write(Math.max(...xs))];
  const range = lo === hi ? '' : ` (${lo}–${hi})`;
  const atMax = c.key === 'scriptP99' && rs!.some((r) => r.frames < P99_FRAMES) ? ' = max' : '';
  return `${c.write(median(xs))}${range}${atMax}`;
}

/** Per scenario, in the order they first appear, each metric's median across the runs that hold it; a nullable metric's median of its non-null values, null when all are. */
export function mergeRuns(runs: readonly (readonly ScenarioResult[])[]): ScenarioResult[] {
  const byName = byScenario(runs.flat());
  const nullableMedian = (rs: readonly ScenarioResult[], key: 'drawsRingLive' | 'bytesPerFrame'): number | null => {
    const xs = rs.map((r) => r[key]).filter((v): v is number => v !== null);
    return xs.length === 0 ? null : median(xs);
  };
  return [...byName].map(([name, rs]) => ({
    name,
    frames: median(rs.map((r) => r.frames)),
    scriptP50: median(rs.map((r) => r.scriptP50)),
    scriptP99: median(rs.map((r) => r.scriptP99)),
    scriptMax: median(rs.map((r) => r.scriptMax)),
    draws: median(rs.map((r) => r.draws)),
    drawsRingLive: nullableMedian(rs, 'drawsRingLive'),
    tris: median(rs.map((r) => r.tris)),
    bytesPerFrame: nullableMedian(rs, 'bytesPerFrame'),
    gcMs: median(rs.map((r) => r.gcMs)),
    longestTaskMs: median(rs.map((r) => r.longestTaskMs)),
  }));
}

function head(): string[] {
  return [`| scenario | ${COLUMNS.map((c) => c.label).join(' | ')} |`, `|---|${COLUMNS.map(() => '---|').join('')}`];
}

/** The spec's table over every run's results: one row per scenario, — where a value is null. */
export function table(results: readonly ScenarioResult[]): string {
  const rows = [...byScenario(results)].map(([name, rs]) => `| ${name} | ${COLUMNS.map((c) => cell(rs, c)).join(' | ')} |`);
  return [...head(), ...rows].join('\n');
}

/** The spec's table for each scenario of `after`, each cell `before → after` against the base runs of the same name (— before where there are none). */
export function compareTable(base: readonly ScenarioResult[], after: readonly ScenarioResult[]): string {
  const before = byScenario(base);
  const rows = [...byScenario(after)].map(([name, rs]) => `| ${name} | ${COLUMNS.map((c) => `${cell(before.get(name), c)} → ${cell(rs, c)}`).join(' | ')} |`);
  return [...head(), ...rows].join('\n');
}

/** A metric that got worse: medians before and after, and the base runs' range. */
export interface Worse {
  name: string;
  metric: string;
  before: number;
  after: number;
  baseMin: number;
  baseMax: number;
}

/**
 * The pass's rule (global constraints, "Probe numbers"): a metric is worse when its median moves the
 * wrong way by more than 10% and lies outside the base's runs; the exact columns (draws, tris) have no
 * 10% bar, any move the wrong way outside the base's runs is worse. Metrics null on either side, and
 * scenarios with no base, are skipped.
 */
export function worse(base: readonly ScenarioResult[], after: readonly ScenarioResult[]): Worse[] {
  const before = byScenario(base);
  const found: Worse[] = [];
  for (const [name, rs] of byScenario(after)) {
    const bs = before.get(name);
    if (!bs) continue;
    for (const c of COLUMNS) {
      const [b, a] = [values(bs, c.key), values(rs, c.key)];
      if (b.length === 0 || a.length === 0) continue;
      const [m, now, lo, hi] = [median(b), median(a), Math.min(...b), Math.max(...b)];
      // exact columns never vary between runs, so they have no 10% bar: any move the wrong way is worse
      const [up, down] = c.kind === 'exact' ? [1, 1] : [1.1, 0.9];
      const bad = c.better === 'lower' ? now > m * up && now > hi : now < m * down && now < lo;
      if (bad) found.push({ name, metric: c.label, before: m, after: now, baseMin: lo, baseMax: hi });
    }
  }
  return found;
}

/** One line per scenario and metric that is worse, or `worse: none`. */
export function worseLines(found: readonly Worse[]): string {
  if (found.length === 0) return 'worse: none';
  return found
    .map((w) => {
      const write = COLUMNS.find((c) => c.label === w.metric)!.write;
      return `worse: ${w.name} · ${w.metric} · ${write(w.before)} → ${write(w.after)} · base runs ${write(w.baseMin)}–${write(w.baseMax)}`;
    })
    .join('\n');
}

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

/** The columns in the spec's order: header, metric, and how a value is written. */
const COLUMNS: readonly { label: string; key: Metric; write: (v: number) => string }[] = [
  { label: 'frames', key: 'frames', write: count },
  { label: 'script p50 ms', key: 'scriptP50', write: ms },
  { label: 'script p99 ms', key: 'scriptP99', write: ms },
  { label: 'script max ms', key: 'scriptMax', write: ms },
  { label: 'draws', key: 'draws', write: count },
  { label: 'draws, ring live', key: 'drawsRingLive', write: count },
  { label: 'tris', key: 'tris', write: count },
  { label: 'B/frame', key: 'bytesPerFrame', write: (v) => String(Math.round(v)) },
  { label: 'GC ms', key: 'gcMs', write: ms },
  { label: 'longest task ms', key: 'longestTaskMs', write: ms },
];

const NONE = '—';

function ms(v: number): string {
  return v.toFixed(2);
}

/** A count; a median of an even number of counts keeps its half. */
function count(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function cell(r: ScenarioResult | undefined, c: (typeof COLUMNS)[number]): string {
  const v = r ? r[c.key] : null;
  return v === null ? NONE : c.write(v);
}

/** Per scenario, in the order they first appear, each metric's median across the runs that hold it; a nullable metric's median of its non-null values, null when all are. */
export function mergeRuns(runs: readonly (readonly ScenarioResult[])[]): ScenarioResult[] {
  const byName = new Map<string, ScenarioResult[]>();
  for (const run of runs) for (const r of run) byName.set(r.name, [...(byName.get(r.name) ?? []), r]);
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

/** The spec's table: one row per scenario, — where a value is null. */
export function table(rows: readonly ScenarioResult[]): string {
  return [...head(), ...rows.map((r) => `| ${r.name} | ${COLUMNS.map((c) => cell(r, c)).join(' | ')} |`)].join('\n');
}

/** The spec's table for each row of `after`, each cell `before → after` against the base row of the same name (— before where there is none). */
export function compareTable(base: readonly ScenarioResult[], after: readonly ScenarioResult[]): string {
  const rows = after.map((r) => {
    const b = base.find((x) => x.name === r.name);
    return `| ${r.name} | ${COLUMNS.map((c) => `${cell(b, c)} → ${cell(r, c)}`).join(' | ')} |`;
  });
  return [...head(), ...rows].join('\n');
}

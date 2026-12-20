import { formatRating, formatScore, formatScoreFigure, ratePlaylist, ratedSteps, readAs } from '../../game/setup';
import { CLUSTERS_CAP_MS, DRILL_IDS, SWITCH_RULES, isSwitchDrill, type DrillId } from '../../sim';
import { bestKey, isCurrentPlaylist, isCurrentRun, isFunboxRun, isPlainRun, type PlaylistResult, type RunSummary } from '../../store';
import { TWIST_NAME } from '../../daily/twists';
import { formatCm360 } from '../settings/logic';
import { clockLabel, runLabel, scoreParts } from '../play/result/stats';
import { DASH } from '../components/dash';
import { playedLabel } from '../u/logic';
import { drillName } from '../copy';
import { BUILTIN_PRESETS } from '../../preset/builtin';
import { presetLabel } from '../custom/logic';
import { routineOf } from '../../preset/routines';
import { presetHash } from '../../preset/hash';

// The history page's numbers, from the stored summaries alone: series for the progress graph, bests,
// totals and the recent rows. Pure; no DOM, no store access.

/** Lengths every timed drill offers, whether played or not. Clusters offers its cap (its count) instead. */
export const BASE_LENGTHS: readonly number[] = [15000, 30000, 60000];
/** The rolling average's window, and the "avg 10" number. */
export const AVG_WINDOW = 10;
/** The progress graph draws at most this many runs: the newest. */
export const MAX_GRAPH_POINTS = 200;
/** Recent rows shown at first, and added by `more`. */
export const PAGE_ROWS = 20;

export type Tab = DrillId | 'playlists' | 'routines';

/** A tab as shown: a drill's name, `custom` for the presets' tab (its id stays `playlists`), or `routines`. */
export const historyTabLabel = (t: Tab): string => (t === 'playlists' ? 'custom' : t === 'routines' ? 'routines' : drillName(t));

/** Oldest first: by time, then id (the reverse of the store's newest-first order). */
function oldestFirst<T extends { at: string; id: string }>(a: T, b: T): number {
  return a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** At each index, the mean of the last `w` values up to it (fewer at the start). */
export function rollingAverage(values: readonly number[], w = AVG_WINDOW): number[] {
  const out: number[] = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= w) sum -= values[i - w];
    out.push(sum / Math.min(i + 1, w));
  }
  return out;
}

/** At each index, the highest value so far. */
export function runningBest(values: readonly number[]): number[] {
  const out: number[] = [];
  let best = -Infinity;
  for (const v of values) {
    if (v > best) best = v;
    out.push(best);
  }
  return out;
}

/**
 * For each value in play order: the best before it (null for the first) and whether it set a best
 * then, as the result screen said: the first always does, later ones only by beating it.
 */
export function bestsAtTime(values: readonly number[]): { previous: (number | null)[]; pb: boolean[] } {
  const previous: (number | null)[] = [];
  const pb: boolean[] = [];
  let best: number | null = null;
  for (const v of values) {
    previous.push(best);
    const set = best === null || v > best;
    pb.push(set);
    if (set) best = v;
  }
  return { previous, pb };
}

/** Mean of the last `n` values; null for none. */
export function averageOfLast(values: readonly number[], n = AVG_WINDOW): number | null {
  if (values.length === 0) return null;
  const tail = values.slice(-n);
  return tail.reduce((s, v) => s + v, 0) / tail.length;
}

/** Key of a drill and length. */
export function keyOf(drill: DrillId, durationMs: number): string {
  return `${drill}:${durationMs}`;
}

/** A playlist's total rated now from its stored raw scores; null if the stored result is unusable. */
export function totalOf(p: PlaylistResult): number | null {
  try {
    if (!Array.isArray(p.steps)) return null;
    // A switching step of before the new rules was scored on another scale: no rating from today's.
    if (p.switchRules !== SWITCH_RULES && p.steps.some((s) => isSwitchDrill(s?.drill))) return null;
    const t = ratePlaylist(ratedSteps(p)).total;
    return Number.isFinite(t) ? t : null;
  } catch {
    return null;
  }
}

export interface Series {
  /** Scores (or totals) of the current rules, oldest first. */
  ids: string[];
  values: number[];
}

/**
 * A stored playlist's preset name as shown: a built-in preset (by its id) under its current name,
 * whatever it was saved as; any other under the name it was saved with, which is the player's own text
 * (the sentence-case default, exactly `Preset`, as `preset`).
 */
export function presetNameOf(p: PlaylistResult): { name: string; player: boolean } {
  const builtin = BUILTIN_PRESETS.find((b) => b.id === p.presetId);
  if (builtin) return { name: builtin.name, player: false };
  return { name: typeof p.presetName === 'string' ? presetLabel(p.presetName) : '', player: true };
}

/**
 * A routine group's name: the plain level name at the routine's current hash; a group at an older
 * hash gets its step length (the most common non-warm-up step, ties to the larger), `core · level 1 · 45 s`.
 */
function routineGroupName(name: string, hash: string, newest: PlaylistResult): string {
  const found = routineOf(newest.presetId);
  if (!found || hash === presetHash(found.routine.levels[found.level - 1])) return name;
  const steps = newest.preset?.steps;
  if (!Array.isArray(steps)) return name;
  const counts = new Map<number, number>();
  for (const st of steps) {
    if (st?.warmup || typeof st?.durationMs !== 'number' || !(st.durationMs > 0)) continue;
    const sec = st.durationMs / 1000;
    counts.set(sec, (counts.get(sec) ?? 0) + 1);
  }
  let best = 0;
  let bestCount = 0;
  for (const [sec, c] of counts) if (c > bestCount || (c === bestCount && sec > best)) [best, bestCount] = [sec, c];
  return bestCount === 0 ? name : `${name} \u00b7 ${Number(best.toFixed(1))} s`;
}

export interface PlaylistGroup {
  hash: string;
  /** The newest result's preset name, numbered when another group has the same name. */
  name: string;
  /** The name is the player's own text (a custom preset), not the app's. */
  player: boolean;
  series: Series;
}

export interface PlayedEntry {
  /** Best of the same drill and length (or preset) before this one; null without one or under older rules. */
  previous: number | null;
  /** Set a best when it was played. Never under older rules. */
  pb: boolean;
}

export type Entry = { kind: 'run'; run: RunSummary } | { kind: 'playlist'; result: PlaylistResult; total: number | null };

export interface HistoryModel {
  /** Every saved run, playlist steps included. */
  runCount: number;
  /** Sum of each run's played time. */
  playedMs: number;
  /** Current-rules plain runs (isPlainRun) per drill and length (keyOf), oldest first. */
  byKey: Map<string, Series>;
  /** Current-rules totals per preset hash of the player's own presets and the retired built-ins, newest played first. */
  groups: PlaylistGroup[];
  /** The same for routines: a group per routine level, named by the preset (`core \u00b7 level 2`), newest played first. */
  routineGroups: PlaylistGroup[];
  /** Best at the time of play, per run or playlist id. */
  played: Map<string, PlayedEntry>;
  /** Current-rules funbox runs (isFunboxRun) per drill, length and twist (bestKey with the twist), oldest first: apart from the plain series. */
  funbox: Map<string, Series>;
  /** A funbox run's twist's best at the time of play, as its result screen showed it; never a row's best dot. */
  funboxPlayed: Map<string, PlayedEntry>;
  /** Single-drill runs and playlists, newest first. */
  recent: Entry[];
  /** The newest current-rules plain run, if any. */
  latest: RunSummary | null;
}


/** Everything the page shows, from one read of each store (both newest first, as the store gives them). */
export function buildModel(runs: readonly RunSummary[], playlists: readonly PlaylistResult[]): HistoryModel {
  const ended = new Map<string, number>();
  for (const p of playlists) {
    if (!Array.isArray(p.steps)) continue;
    for (const s of p.steps) if (Number.isFinite(s.endedAtMs)) ended.set(s.runId, s.endedAtMs);
  }
  let playedMs = 0;
  for (const r of runs) {
    const ms = ended.get(r.id) ?? (typeof r.endedAtMs === 'number' && Number.isFinite(r.endedAtMs) ? r.endedAtMs : r.durationMs);
    if (Number.isFinite(ms) && ms > 0) playedMs += ms;
  }

  // Every run outside a playlist is a row of its own; only plain ones (no twist, not a daily) make series and bests.
  const singles = runs.filter((r) => r.playlistId === undefined);
  const plain = singles.filter(isPlainRun);
  const byKey = new Map<string, Series>();
  for (const r of [...plain].sort(oldestFirst)) {
    if (!isCurrentRun(r)) continue;
    const k = keyOf(r.drill, r.durationMs);
    let s = byKey.get(k);
    if (!s) byKey.set(k, (s = { ids: [], values: [] }));
    s.ids.push(r.id);
    s.values.push(r.score);
  }

  const totals = new Map<string, number | null>();
  for (const p of playlists) totals.set(p.id, totalOf(p));
  const byHash = new Map<string, { series: Series; name: string; player: boolean; at: string; routine: boolean; hash: string; newest: PlaylistResult }>();
  for (const p of [...playlists].sort(oldestFirst)) {
    const total = totals.get(p.id);
    if (!isCurrentPlaylist(p) || typeof p.presetHash !== 'string' || total === null || total === undefined) continue;
    const routine = routineOf(p.presetId) !== null;
    const key = `${routine ? 'r' : 'c'}:${p.presetHash}`;
    let g = byHash.get(key);
    if (!g) byHash.set(key, (g = { series: { ids: [], values: [] }, name: '', player: true, at: '', routine, hash: p.presetHash, newest: p }));
    g.series.ids.push(p.id);
    g.series.values.push(total);
    ({ name: g.name, player: g.player } = presetNameOf(p));
    g.at = p.at;
    g.newest = p;
  }
  const sorted = [...byHash.entries()].sort((a, b) => (a[1].at < b[1].at ? 1 : a[1].at > b[1].at ? -1 : 0));
  const seen = new Map<string, number>();
  const routineGroups: PlaylistGroup[] = sorted
    .filter(([, g]) => g.routine)
    .map(([, g]) => ({ hash: g.hash, name: routineGroupName(g.name, g.hash, g.newest), player: false, series: g.series }));
  const groups: PlaylistGroup[] = sorted.filter(([, g]) => !g.routine).map(([, g]) => {
    const k = (seen.get(g.name) ?? 0) + 1;
    seen.set(g.name, k);
    return { hash: g.hash, name: k === 1 ? g.name : `${g.name} ${k}`, player: g.player, series: g.series };
  });

  const played = new Map<string, PlayedEntry>();
  for (const s of [...byKey.values(), ...groups.map((g) => g.series), ...routineGroups.map((g) => g.series)]) {
    const { previous, pb } = bestsAtTime(s.values);
    s.ids.forEach((id, i) => played.set(id, { previous: previous[i], pb: pb[i] }));
  }

  const recent: Entry[] = [
    ...singles.map((run): Entry => ({ kind: 'run', run })),
    ...playlists.map((result): Entry => ({ kind: 'playlist', result, total: totals.get(result.id) ?? null })),
  ].sort((a, b) => {
    const x = a.kind === 'run' ? a.run : a.result;
    const y = b.kind === 'run' ? b.run : b.result;
    return -oldestFirst(x, y);
  });

  const funbox = new Map<string, Series>();
  for (const r of singles.filter(isFunboxRun).sort(oldestFirst)) {
    if (!isCurrentRun(r)) continue;
    const k = bestKey(r.drill, r.durationMs, r.twist);
    let s = funbox.get(k);
    if (!s) funbox.set(k, (s = { ids: [], values: [] }));
    s.ids.push(r.id);
    s.values.push(r.score);
  }
  const funboxPlayed = new Map<string, PlayedEntry>();
  for (const s of funbox.values()) {
    const { previous, pb } = bestsAtTime(s.values);
    s.ids.forEach((id, i) => funboxPlayed.set(id, { previous: previous[i], pb: pb[i] }));
  }

  const latest = plain.find((r) => isCurrentRun(r)) ?? null;
  return { runCount: runs.length, playedMs, byKey, groups, routineGroups, played, funbox, funboxPlayed, recent, latest };
}

/**
 * The lengths offered for a drill: 15, 30 and 60 s and any other length played under the current
 * rules, ascending. Clusters: its cap (the one length it is played at) and any other it was played
 * at. `null`: the bests table's columns, over every timed drill (clusters has its own row).
 */
export function lengthOptions(model: HistoryModel, drill: DrillId | null): number[] {
  const set = new Set(drill === 'clusters' ? [CLUSTERS_CAP_MS] : BASE_LENGTHS);
  for (const k of model.byKey.keys()) {
    const [d, ms] = k.split(':');
    if (drill === null ? d !== 'clusters' : d === drill) set.add(Number(ms));
  }
  return [...set].sort((a, b) => a - b);
}

/** A length button's label: whole seconds, or for clusters at its cap its count (`150 kills`). */
export function lengthOptionLabel(drill: DrillId, ms: number): string {
  return drill === 'clusters' && ms === CLUSTERS_CAP_MS ? runLabel(drill, ms) : String(Number((ms / 1000).toFixed(1)));
}

/** What the page opens on: the newest single-drill run's drill and length, else gridshot at the settings' length. */
export function defaultSelection(model: HistoryModel, settingsMs: number): { tab: DrillId; ms: number } {
  if (model.latest) return { tab: model.latest.drill, ms: model.latest.durationMs };
  return { tab: 'gridshot', ms: settingsMs };
}

/**
 * The bests table: a row per timed drill, a column per length (lengthOptions over the timed drills),
 * then clusters' one best (at its cap) on a row of its own.
 */
export function bestsTable(model: HistoryModel): {
  lengths: number[];
  rows: { drill: DrillId; cells: (number | null)[] }[];
  clusters: { ms: number; best: number | null };
} {
  const lengths = lengthOptions(model, null);
  const best = (drill: DrillId, ms: number): number | null => {
    const s = model.byKey.get(keyOf(drill, ms));
    return s && s.values.length > 0 ? s.values.reduce((a, b) => (b > a ? b : a)) : null;
  };
  return {
    lengths,
    rows: DRILL_IDS.filter((d) => d !== 'clusters').map((drill) => ({ drill, cells: lengths.map((ms) => best(drill, ms)) })),
    clusters: { ms: CLUSTERS_CAP_MS, best: best('clusters', CLUSTERS_CAP_MS) },
  };
}

/** A time played as h:mm:ss: playedLabel, the one format the profile and home's week use too. */
export const timeLabel = playedLabel;

const pad = (n: number) => String(n).padStart(2, '0');

/** Local date and time, compact: `12-03 14:02` this year, `2025-12-03 14:02` before. */
export function dateLabel(iso: string, now: Date): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return DASH;
  const day = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.getFullYear() === now.getFullYear() ? day : `${d.getFullYear()}-${day}`;
}

/** A score in the bests table: the figure, tracking with its %. */
export function compactScore(drill: DrillId, score: number): string {
  return drill === 'tracking' ? formatScore(drill, score) : formatScoreFigure(drill, score);
}

export interface RowText {
  date: string;
  name: string;
  /** The name is the player's own text. */
  player: boolean;
  length: string;
  /** Score (or total) and its unit as the result screen prints them. */
  figure: string;
  unit: string;
  acc: string;
  cm360: string;
  pb: boolean;
  /** Played under older rules: shown dim, never a best. */
  old: boolean;
  /** A room, funbox or daily run's label (runTag), else null. */
  tag: string | null;
}

/** A room, funbox or daily run's label: `room`, `daily #12 · tiny targets`, `tiny targets`, or null for a plain run. */
export function runTag(r: RunSummary): string | null {
  if (r.room !== undefined) return 'room';
  // A twist id this build does not know (stored by another version) is no tag.
  const twist = r.twist === undefined ? null : (TWIST_NAME[r.twist] ?? null);
  if (r.daily !== undefined) return twist === null ? `daily #${r.daily}` : `daily #${r.daily} · ${twist}`;
  return twist;
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

/** The only clusters count played before summaries stored theirs. */
const SAVED_WITHOUT_TOTAL = 150;

/**
 * The kill count a stored clusters run was a race to: its own. Summaries saved before the count was
 * stored were all played at 150: a cleared one (ended before its cap) ended on its count, its hits.
 */
export function clustersTotalOf(r: RunSummary): number {
  if (typeof r.total === 'number' && Number.isFinite(r.total)) return r.total;
  return typeof r.endedAtMs === 'number' && Number.isFinite(r.endedAtMs) ? r.hits : SAVED_WITHOUT_TOTAL;
}

/**
 * A recent row's text. Accuracy: none for tracking; switchtrack's own (held on a target / held); a
 * playlist's, hits over shots of its clicking steps (not tracking, nor the switching drills, whose hits are
 * their kills and never miss).
 */
export function rowText(e: Entry, played: ReadonlyMap<string, PlayedEntry>, now: Date): RowText {
  if (e.kind === 'run') {
    const r = e.run;
    const { figure, unit } = scoreParts(readAs(r.drill, r.switchRules), r.score);
    return {
      date: dateLabel(r.at, now),
      name: drillName(r.drill),
      player: false,
      length: runLabel(r.drill, r.durationMs, clustersTotalOf(r)),
      figure,
      unit,
      acc: r.drill === 'tracking' || !Number.isFinite(r.accuracy) ? DASH : pct(r.accuracy),
      cm360: Number.isFinite(r.cm360) ? formatCm360(r.cm360) : DASH,
      pb: played.get(r.id)?.pb ?? false,
      old: !isCurrentRun(r),
      tag: runTag(r),
    };
  }
  const p = e.result;
  const presetName = presetNameOf(p);
  const steps = Array.isArray(p.steps) ? p.steps : [];
  let hits = 0;
  let shots = 0;
  for (const s of steps) {
    if (s.drill === 'tracking' || isSwitchDrill(s.drill)) continue;
    hits += s.hits;
    shots += s.shots;
  }
  return {
    date: dateLabel(p.at, now),
    name: presetName.name === '' ? DASH : presetName.name,
    player: presetName.player && presetName.name !== '',
    length: clockLabel(steps.reduce((sum, s) => sum + s.plannedMs, 0)),
    figure: e.total === null ? DASH : formatRating(e.total),
    unit: '',
    acc: shots > 0 ? pct(hits / shots) : DASH,
    cm360: Number.isFinite(p.cm360) ? formatCm360(p.cm360) : DASH,
    pb: played.get(p.id)?.pb ?? false,
    old: !isCurrentPlaylist(p),
    tag: null,
  };
}


/**
 * A y axis for values between lo and hi: the smallest step of 1, 2 or 5 times a power of ten giving at
 * most five intervals, bounds rounded out to it. A flat or empty range is widened around its value.
 */
export function niceRange(lo: number, hi: number): { min: number; max: number; ticks: number[]; digits: number } {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { min: 0, max: 1, ticks: [0, 1], digits: 0 };
  if (hi < lo) [lo, hi] = [hi, lo];
  let span = hi - lo;
  if (span === 0) span = Math.abs(hi) > 0 ? Math.abs(hi) * 0.1 : 1;
  const base = 10 ** Math.floor(Math.log10(span / 5));
  let step = base;
  for (const m of [1, 2, 5, 10]) {
    step = m * base;
    if (span / step <= 5) break;
  }
  const mid = (lo + hi) / 2;
  let min = Math.floor((hi === lo ? mid - step : lo) / step + 1e-9) * step;
  let max = Math.ceil((hi === lo ? mid + step : hi) / step - 1e-9) * step;
  if (lo >= 0 && min < 0) min = 0;
  if (max === min) max = min + step;
  const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const ticks: number[] = [];
  for (let v = min; v <= max + step / 2; v += step) ticks.push(Number(v.toFixed(digits)));
  min = ticks[0];
  max = ticks[ticks.length - 1];
  return { min, max, ticks, digits };
}

/** Run-number ticks from first to last, at most six, on a 1, 2, 5 x 10^k step. */
export function runTicks(first: number, last: number): number[] {
  if (!(last > first)) return [first];
  const span = last - first;
  let step = 1;
  for (let base = 1; ; base *= 10) {
    const found = [1, 2, 5].map((m) => m * base).find((s) => span / s <= 5);
    if (found !== undefined) {
      step = found;
      break;
    }
  }
  const out: number[] = [];
  for (let v = Math.ceil(first / step) * step; v <= last; v += step) out.push(v);
  if (out.length === 0 || out[0] !== first) {
    // Keep the first run's number when it is not too close to the next tick.
    if (out.length === 0 || out[0] - first >= step / 2) out.unshift(first);
  }
  return out;
}

export interface GraphPoint {
  /** Run number in play order, from 1. */
  n: number;
  value: number;
  avg: number;
  best: number;
}

/** The graph's points: every value with its rolling average and running best, the newest MAX_GRAPH_POINTS only. */
export function graphPoints(values: readonly number[], max = MAX_GRAPH_POINTS): GraphPoint[] {
  const avg = rollingAverage(values);
  const best = runningBest(values);
  const from = Math.max(0, values.length - max);
  const out: GraphPoint[] = [];
  for (let i = from; i < values.length; i++) out.push({ n: i + 1, value: values[i], avg: avg[i], best: best[i] });
  return out;
}

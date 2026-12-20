// The seeded world the fake's tests, the browser tests and the database's comparison (Task 8) read:
// players, verified runs over a year, and the few rows the boards must leave out.

import { CLUSTERS_CAP_MS, RULES_VERSION, SWITCH_RULES, clustersScore, isSwitchDrill, mulberry32, type DrillId } from '../../sim';
import type { RunSummary } from '../../store';
import { BOARDS, type Board } from '../boards';
import { periodStart } from '../periods';
import { easternMidnight, nextEasternMidnight } from '../../time/eastern';
import { dailyDate, dailyFor, dailyNumber, easternDate } from '../../daily/def';
import { awardAll } from './badges';
import type { FakeDaily, FakeRun, FakeState } from './state';
import { FIXTURE_DAILY_EPOCH, emptyState } from './state';

export const FIXTURE_NOW = Date.parse('2026-12-04T12:00:00.000Z');

const DAY_MS = 86_400_000;
const PLAYERS = 120;
const CLUSTERS_TOTAL = 150;
/** gzip of no bytes: a stored log that decodes to no run, so its run view shows the numbers alone. */
const EMPTY_GZIP_BASE64 = 'H4sIAAAAAAAAAwMAAAAAAAAAAAA=';

const FIRST = ['swift', 'lazy', 'calm', 'sharp', 'quick', 'silent', 'steady', 'frozen', 'neon', 'rapid', 'lucky', 'tiny', 'bold', 'wild', 'iron', 'pixel', 'cosmic', 'fuzzy', 'mellow', 'crisp'];
const SECOND = ['flick', 'aim', 'hawk', 'fox', 'wolf', 'owl', 'tap', 'shot', 'click', 'sniper', 'lynx', 'viper', 'raven', 'otter', 'panda', 'tiger', 'comet', 'orbit', 'spark', 'echo'];
const COUNTRIES = ['us', 'ca', 'gb', 'de', 'fr', 'se', 'fi', 'no', 'dk', 'nl', 'pl', 'br', 'au', 'jp', 'kr', 'ua', 'es', 'it', 'tr', 'mx', 'ar', 'nz', 'sg', 'ph', 'in', 'za', 'be', 'ch'];
const MICE = ['viper v3 pro', 'superlight 2', 'op1 8k', 'ec2-cw', 'xm2we', 'zowie s2', 'hati s2', 'outset ax'];
const DPIS = [400, 800, 1600, 3200];
const GAMES = [null, null, 'valorant', 'cs2'];
/** The named players `demo`, `empty` and `quiet` come first; the rest are generated. */
const NAMED = ['demo', 'empty', 'quiet'];
/** Generated players by index among them: the held run's owner, the hidden run's owner, the banned player. */
const HELD_OWNER = 0;
const HIDDEN_OWNER = 1;
const BANNED = 2;
/** A generated player who grinds gridshot 30 s: GRIND_RUNS more runs, each below their best there and played with it. */
const GRINDER = 3;
const GRIND_RUNS = 120;
/**
 * The daily's players, by index among the generated ones (none of the named players, nor the held,
 * hidden or banned owners or the grinder above): one on a 4-day streak ending yesterday, one with a held verdict, one
 * with a hidden daily run, one with two runs on a day, one who plays every day, then players who play
 * some days.
 */
const DAILY_STREAK = 10;
const DAILY_HELD = 11;
const DAILY_HIDDEN = 12;
const DAILY_TWICE = 13;
const DAILY_EVERY = 14;
const DAILY_PLAYERS = 12;
/** The days before today the fixtures have dailies on. */
const DAILY_DAYS = 10;
/**
 * The supporters, by index among the generated players: one whose time runs for years past `now`
 * (7 months, tier 2, name colour teal), one whose time lapsed a month before `now` (1 month, rose kept),
 * and one who never supported but stored a name colour (gold) through the column. Years and a month,
 * so the database's comparison, which reads at its own clock, agrees with the fake at `now`.
 */
const SUPPORTER_ACTIVE = 30;
const SUPPORTER_LAPSED = 31;
const NAME_COLOUR_ONLY = 32;

/** When a run was played, as drawn: placed against `now` only at the end. */
type When = { kind: 'today' | 'week' | 'old' | 'now'; v: number };
interface Draft { userId: string; summary: Omit<RunSummary, 'at'>; when: When; held: boolean; hidden: boolean }

interface Player {
  id: string;
  skill: number;
  cm360: number;
  dpi: number;
  mouse: string;
  gameId: string | null;
}

function uuidOf(rand: () => number): string {
  const b = Array.from({ length: 16 }, () => Math.floor(rand() * 256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const pick = <T>(rand: () => number, xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const round = (x: number, places: number) => Math.round(x * 10 ** places) / 10 ** places;

function handleOf(rand: () => number, taken: Set<string>): string {
  for (;;) {
    const a = pick(rand, FIRST);
    const b = pick(rand, SECOND);
    const n = 1 + Math.floor(rand() * 99);
    const h = [`${a}${b}`, `${a}_${b}`, `${b}${n}`, `${a}${b}${n}`][Math.floor(rand() * 4)];
    if (!taken.has(h)) {
      taken.add(h);
      return h;
    }
  }
}

/** Hits and misses that give a gridshot or precision `score` (a multiple of 50): 100 per hit, -50 per miss. */
function pointsNumbers(score: number, rand: () => number): Pick<RunSummary, 'hits' | 'shots' | 'accuracy'> {
  let misses = 2 + Math.floor(rand() * 12);
  if ((score / 50 + misses) % 2 !== 0) misses++;
  const hits = (score + 50 * misses) / 100;
  return { hits, shots: hits + misses, accuracy: hits / (hits + misses) };
}

/** A run's numbers for a player performing at `perf` (0 to 1): consistent with each drill's scoring. */
function numbersOf(board: Board, perf: number, rand: () => number): Pick<RunSummary, 'score' | 'hits' | 'shots' | 'accuracy' | 'endedAtMs' | 'total'> {
  const secs = board.durationMs / 1000;
  const acc = clamp01(0.7 + perf * 0.22 + (rand() - 0.5) * 0.06);
  switch (board.drill) {
    case 'gridshot':
    case 'precision': {
      const rate = board.drill === 'gridshot' ? 1.2 + perf * 1.8 : 0.6 + perf * 1.0;
      const hits = Math.round(rate * secs);
      const misses = Math.round(hits * (1 / acc - 1));
      return { score: Math.max(0, 100 * hits - 50 * misses), hits, shots: hits + misses, accuracy: hits / (hits + misses) };
    }
    case 'flicks': {
      const shots = Math.round((0.8 + perf * 0.8) * secs);
      const hits = Math.round(shots * acc);
      const throughput = 2 + perf * 3.5;
      return { score: round((throughput * hits) / shots, 4), hits, shots, accuracy: hits / shots };
    }
    case 'tracking':
      return { score: round(25 + perf * 60, 2), hits: 0, shots: 0, accuracy: 0 };
    case 'switchtrack': {
      // Kills; hits = shots = kills, accuracy the held-on share.
      const kills = Math.round((0.6 + perf * 1.0) * secs);
      return { score: kills, hits: kills, shots: kills, accuracy: acc };
    }
    case 'switchflick': {
      // Held like switchtrack: kills, one per holdMs at the very most (5 a second).
      const kills = Math.round((0.8 + perf * 1.2) * secs);
      return { score: kills, hits: kills, shots: kills, accuracy: acc };
    }
    case 'clusters': {
      const misses = Math.round((1 - perf) * 30 + rand() * 5);
      if (perf < 0.08) {
        const hits = 100 + Math.floor(rand() * 45);
        return { score: clustersScore(hits, misses, CLUSTERS_CAP_MS), hits, shots: hits + misses, accuracy: hits / (hits + misses), total: CLUSTERS_TOTAL };
      }
      const endedAtMs = Math.round(115_000 - perf * 65_000 + (rand() - 0.5) * 8_000);
      const hits = CLUSTERS_TOTAL;
      return { score: clustersScore(hits, misses, endedAtMs), hits, shots: hits + misses, accuracy: hits / (hits + misses), endedAtMs, total: CLUSTERS_TOTAL };
    }
  }
}

/** Today, this week or 1 day to 52 weeks back. Clusters is never played today, so one board is empty today at any `now`. */
function whenOf(rand: () => number, drill: DrillId): When {
  const u = rand();
  const v = rand();
  if (drill === 'clusters') return { kind: 'old', v };
  return { kind: u < 0.06 ? 'today' : u < 0.16 ? 'week' : 'old', v };
}

function draftOf(p: Player, board: Board, rand: () => number, perf = clamp01(p.skill + (rand() - 0.5) * 0.25)): Draft {
  const id = uuidOf(rand);
  const seed = Math.floor(rand() * 2 ** 31);
  const when = whenOf(rand, board.drill);
  return {
    userId: p.id,
    when,
    held: false,
    hidden: false,
    summary: {
      id,
      drill: board.drill,
      durationMs: board.durationMs,
      seed,
      ...numbersOf(board, perf, rand),
      mouseId: 'mouse-1',
      mouseName: p.mouse,
      dpi: p.dpi,
      cm360: p.cm360,
      gameId: p.gameId,
      raw: true,
      rules: RULES_VERSION,
      ...(isSwitchDrill(board.drill) && { switchRules: SWITCH_RULES }),
    },
  };
}

/** The boards before the switching ones (BOARDS' first 13): the crowd plays only these, so the fixture world is as it was. */
const CLASSIC_BOARDS = 13;

const onBoard = (d: Draft, b: Board) => d.summary.drill === b.drill && d.summary.durationMs === b.durationMs;

/** Each player's best score on `b`, highest first, leaving out the players in `except`. */
function bestScores(drafts: readonly Draft[], b: Board, except: readonly string[]): number[] {
  const best = new Map<string, number>();
  for (const d of drafts) if (onBoard(d, b) && !except.includes(d.userId)) best.set(d.userId, Math.max(best.get(d.userId) ?? -Infinity, d.summary.score));
  return [...best.values()].sort((x, y) => y - x);
}

/** demo's runs on a points board: the first scores `top`, the rest less. */
function pin(drafts: Draft[], userId: string, b: Board, top: number, rand: () => number): void {
  drafts
    .filter((d) => d.userId === userId && onBoard(d, b))
    .forEach((d, i) => {
      const score = i === 0 ? top : Math.max(0, top - 50 * (1 + Math.floor(rand() * 30)));
      Object.assign(d.summary, { score, ...pointsNumbers(score, rand) });
    });
}

function atOf(w: When, now: number): number {
  const today = Date.parse(periodStart('today', new Date(now))!);
  const week = Date.parse(periodStart('week', new Date(now))!);
  switch (w.kind) {
    case 'now':
      return now;
    case 'today':
      return today + Math.floor(w.v * (now - today));
    case 'week':
      return week + Math.floor(w.v * (now - week));
    case 'old':
      return now - DAY_MS - Math.floor(w.v * 362 * DAY_MS);
  }
}

/**
 * The daily runs over the DAILY_DAYS days before `now`'s (FIXTURE_DAILY_EPOCH numbering; days before day
 * 1 are left out), as the server stores them: each an unverified runs row labelled with its day and
 * twist, on that day's drill and length, and its verdict. Who plays which day, and each run's id and
 * seed, do not depend on `now`; the drill, numbers and dates do. No log (the server keeps none).
 */
function dailyRuns(players: readonly Player[], now: number): { runs: FakeRun[]; daily: FakeDaily[] } {
  const today = dailyNumber(easternDate(now), FIXTURE_DAILY_EPOCH);
  const runs: FakeRun[] = [];
  const daily: FakeDaily[] = [];
  for (let g = DAILY_STREAK; g < DAILY_STREAK + DAILY_PLAYERS; g++) {
    const p = players[NAMED.length + g];
    for (let back = 1; back <= DAILY_DAYS; back++) {
      // One generator per player and day, so who plays, and the ids and seeds, never move with `now`.
      const rand = mulberry32(1000 * g + back);
      const drawn = rand() < 0.5;
      const held = g === DAILY_HELD && back === 2;
      const hidden = g === DAILY_HIDDEN && back === 3;
      const twice = g === DAILY_TWICE && back === 1;
      const plays = g === DAILY_STREAK ? back <= 4 : g === DAILY_EVERY || held || hidden || twice || drawn;
      const day = today - back;
      const date = dailyDate(day, FIXTURE_DAILY_EPOCH);
      const def = date === null ? null : dailyFor(date, FIXTURE_DAILY_EPOCH);
      for (let i = 0; i < (twice ? 2 : 1); i++) {
        const id = uuidOf(rand);
        const seed = Math.floor(rand() * 2 ** 32);
        const v = rand();
        const perf = clamp01(p.skill + (rand() - 0.5) * 0.25);
        if (!plays || def === null) continue;
        const start = easternMidnight(def.date);
        const at = new Date(start + Math.floor(v * (nextEasternMidnight(start) - start))).toISOString();
        const summary: RunSummary = {
          id,
          at,
          drill: def.drill,
          durationMs: def.durationMs,
          seed,
          // The numbers from a generator of their own: what the day's drill draws moves nothing else.
          ...numbersOf({ drill: def.drill, durationMs: def.durationMs }, perf, mulberry32(seed)),
          mouseId: 'mouse-1',
          mouseName: p.mouse,
          dpi: p.dpi,
          cm360: p.cm360,
          gameId: p.gameId,
          raw: true,
          rules: RULES_VERSION,
          twist: def.twist,
          daily: def.number,
        };
        runs.push({ userId: p.id, summary, verified: false, held: false, hidden, logPath: null, updatedAt: at });
        daily.push({ userId: p.id, runId: id, day: def.number, at, score: summary.score, accuracy: summary.accuracy, cm360: summary.cm360, held });
      }
    }
  }
  return { runs, daily };
}

/**
 * Deterministic (mulberry32(7)): 120 players (handles and countries set, no avatar URLs; every id
 * UUID-shaped, drawn from the same generator), each also a user, none signed in. Among them `demo`
 * (every social, country 'us', a bio, setup, finder, runs on all 19 boards, ranked 3rd or better on
 * gridshot 30 s and 11th or worse on gridshot 60 s), `empty` (a profile, no runs) and `quiet`
 * (setup and finder set, show_setup and show_finder off).
 * Every player has a run on gridshot 30 s but `empty`, so 118 are counted there (all time) and rank 105 exists. Verified runs are spread
 * over the 52 weeks before `now`, with some today and this week on gridshot 30 s; clusters has none
 * today. One held run, one hidden run and one banned player, each of which would be #1
 * on gridshot 30 s, all played at `now`. One grinder plays 120 more runs of gridshot 30 s below
 * their best there and at its time (over 100 runs and an hour played). Every other player's all-time best on each board has a
 * stored log (an empty gzip: no run decodes from it), demo's among them. No player has changed their
 * handle (`handleChangedAt` null). Badges as the launch backfill awards them at `now` (awardAll: all
 * backfilled; no picks; no supporter badge: only a grant gives it, see e2e/account.ts withSupporter). Three players
 * hold supporter facts (SUPPORTER_ACTIVE and the two after it). About 1600 runs, under 1 MB as JSON. Players, scores and logs do
 * not depend on `now`; only the dates do (on a Monday, this week is today).
 */
export function fixtureState(now: number): FakeState {
  const rand = mulberry32(7);
  const taken = new Set(NAMED);
  const players: Player[] = Array.from({ length: PLAYERS }, () => ({
    id: uuidOf(rand),
    skill: rand() ** 0.8,
    cm360: round(15 + rand() * 50, 1),
    dpi: pick(rand, DPIS),
    mouse: pick(rand, MICE),
    gameId: pick(rand, GAMES),
  }));
  const handles = players.map((_, i) => NAMED[i] ?? handleOf(rand, taken));
  const countries = players.map((_, i) => (i === 0 ? 'us' : pick(rand, COUNTRIES)));
  const createdAgo = players.map(() => 365 + Math.floor(rand() * 60));
  const [demo, empty, quiet] = players;
  const crowd = players.slice(NAMED.length);
  demo.skill = 0.85;

  const drafts: Draft[] = [];
  const [grid30, grid60] = [BOARDS[1], BOARDS[2]];
  for (const p of players) {
    if (p === empty) continue;
    for (const b of BOARDS.slice(0, CLASSIC_BOARDS)) {
      const plays = p === demo || b === grid30 || rand() < 0.35;
      if (!plays) continue;
      const count = b === grid30 ? 1 + Math.floor(rand() * 6) : 1 + Math.floor(rand() * 3);
      for (let i = 0; i < Math.max(count, p === demo ? 2 : 0); i++) drafts.push(draftOf(p, b, rand));
    }
  }

  // demo: above the 3rd best on gridshot 30 s, below the 10th on gridshot 60 s, among the counted players.
  const bannedId = crowd[BANNED].id;
  const others30 = bestScores(drafts, grid30, [demo.id, bannedId]);
  const others60 = bestScores(drafts, grid60, [demo.id, bannedId]);
  pin(drafts, demo.id, grid30, others30[2] + 50, rand);
  pin(drafts, demo.id, grid60, Math.max(0, others60[Math.min(9, others60.length - 1)] - 50), rand);

  // Three runs that would top gridshot 30 s and must never show there.
  const top = bestScores(drafts, grid30, [bannedId])[0];
  const special = (p: Player, over: number, flags: Partial<Draft>) => {
    const d = draftOf(p, grid30, rand, 1);
    const score = top + over;
    Object.assign(d.summary, { score, ...pointsNumbers(score, rand) });
    drafts.push({ ...d, ...flags, when: { kind: 'now', v: 0 } });
  };
  special(crowd[HELD_OWNER], 500, { held: true });
  special(crowd[HIDDEN_OWNER], 400, { hidden: true });
  special(crowd[BANNED], 300, {});

  // demo on the six switching boards, from a generator of its own: the draws above, and so every other
  // player and board, are as they were before those boards. Two runs each, the first the best.
  const switching = mulberry32(9);
  // The first run is this week's, so every switching board has a place in the month of the fixture's now
  // (the seasons page lists a board only in a month with a run on it); the second is as the draw dates it.
  for (const [bi, b] of BOARDS.slice(CLASSIC_BOARDS).entries()) {
    for (let i = 0; i < 2; i++) {
      const d = draftOf(demo, b, switching);
      // distinct moments, so no two of demo's runs tie on the time
      if (i === 0) d.when = { kind: 'week', v: 0.3 + bi * 0.037 };
      drafts.push(d);
    }
  }

  // Logs: every other player's all-time best per board (by score, then the order drawn).
  const logs: Record<string, string> = {};
  const logged = new Set<Draft>();
  const order = new Map(players.map((p, i) => [p.id, i]));
  for (const b of BOARDS) {
    const best = new Map<string, Draft>();
    for (const d of drafts) {
      if (!onBoard(d, b) || d.held || d.hidden || order.get(d.userId)! % 2 !== 0) continue;
      const cur = best.get(d.userId);
      if (!cur || d.summary.score > cur.summary.score) best.set(d.userId, d);
    }
    for (const d of best.values()) logged.add(d);
  }

  // The grinder: 120 runs of 30 s (an hour, over 100 runs) beside their best on gridshot 30 s, at its
  // time and below its score, so no board, period, rank or log changes. Their own generator, so the
  // draws above are as before.
  const grinder = crowd[GRINDER];
  const best = drafts.filter((d) => d.userId === grinder.id && onBoard(d, grid30)).sort((a, b) => b.summary.score - a.summary.score)[0];
  const grind = mulberry32(8);
  for (let i = 0; i < GRIND_RUNS; i++) {
    const score = best.summary.score - 50 * (1 + (i % 20));
    drafts.push({ ...best, summary: { ...best.summary, id: uuidOf(grind), seed: Math.floor(grind() * 2 ** 31), score, ...pointsNumbers(score, grind) } });
  }

  const runs: FakeRun[] = drafts.map((d) => {
    const at = new Date(atOf(d.when, now)).toISOString();
    const logPath = logged.has(d) ? `${d.userId}/${d.summary.id}.avl.gz` : null;
    if (logPath !== null) logs[logPath] = EMPTY_GZIP_BASE64;
    return { userId: d.userId, summary: { ...d.summary, at }, verified: true, held: d.held, hidden: d.hidden, logPath, updatedAt: at };
  });

  const profiles: FakeState['profiles'] = players.map((p, i) => ({
    id: p.id,
    handle: handles[i],
    avatarUrl: null,
    bio: '',
    country: countries[i],
    socials: {},
    setup: null,
    finder: null,
    createdAt: new Date(now - createdAgo[i] * DAY_MS).toISOString(),
    showSetup: true,
    showFinder: true,
    handleChangedAt: null,
    banned: p === crowd[BANNED],
  }));
  const setupOf = (p: Player) => ({ mouse: p.mouse, dpi: p.dpi, cm360: p.cm360, gameId: p.gameId });
  Object.assign(profiles[0], {
    bio: 'low sens tracking main',
    socials: {
      x: 'demo_aim',
      twitch: 'demo_aim',
      youtube: 'demoaim',
      discord: 'demo.aim',
      tiktok: 'demo.aim',
      kovaaks: 'demo-aim',
      website: 'https://example.com/',
    },
    setup: { ...setupOf(demo), gameId: 'valorant' },
    finder: { state: 'found', cm360: demo.cm360 },
  });
  Object.assign(profiles[players.indexOf(quiet)], {
    setup: setupOf(quiet),
    finder: { state: 'edge', cm360: quiet.cm360 },
    showSetup: false,
    showFinder: false,
  });

  Object.assign(profiles[players.indexOf(crowd[SUPPORTER_ACTIVE])], { supporterUntil: new Date(now + 3650 * DAY_MS).toISOString(), supporterMonths: 7, nameColour: 'teal' });
  Object.assign(profiles[players.indexOf(crowd[SUPPORTER_LAPSED])], { supporterUntil: new Date(now - 30 * DAY_MS).toISOString(), supporterMonths: 1, nameColour: 'rose' });
  Object.assign(profiles[players.indexOf(crowd[NAME_COLOUR_ONLY])], { nameColour: 'gold' });

  // The dailies come last, so the first held and hidden runs are still the board's special rows.
  const dailies = dailyRuns(players, now);
  // The badges the launch backfill gives this world (awardAll), at `now`.
  return awardAll(
    {
      ...emptyState(),
      users: players.map((p) => ({ id: p.id, avatarUrl: null })),
      profiles,
      runs: [...runs, ...dailies.runs],
      logs,
      daily: dailies.daily,
      dailyEpoch: FIXTURE_DAILY_EPOCH,
    },
    now,
  );
}

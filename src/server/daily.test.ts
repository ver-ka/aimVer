import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { K } from '../../e2e/scripts';
import type { RunLog, RunResult } from '../sim';
import type { RunSummary } from '../store';
import type { SubmitResult, Ticket } from '../account/backend';
import { dailyRanked } from '../account/fake/daily';
import { SUBMIT_LEASE_MS } from '../account/fake/limits';
import { FAKE_DAILY_SECRET, fakeDeps } from '../account/fake/server';
import { counted, emptyState, FIXTURE_DAILY_EPOCH, ranked, type FakeState } from '../account/fake/state';
import { gzip } from '../account/gzip';
import { signTicket } from '../account/ticket';
import { humanRun, perfectRun, runCfg, summaryFor } from '../account/testing';
import { encodeLog } from '../account/wire';
import { dailyConfig, dailyFor, type DailyToday } from '../daily/def';
import { dailyKey, dailySeed } from '../daily/seed';
import { DAILY_GRACE_MS, dailyToday, handleDailyToday } from './daily';
import { handleSubmit } from './runs';
import type { ServerDeps } from './store';
import { handleTickets } from './tickets';

const ME = '00000000-0000-4000-8000-000000000001';
const EPOCH = FIXTURE_DAILY_EPOCH;
/** Daily 35 of the fixture epoch: precision 15 s, tiny targets. */
const DAY = '2026-12-05';
const NOW = Date.parse(`${DAY}T12:00:00.000Z`);

type Played = { log: RunLog; result: RunResult };
interface Submission { summary: RunSummary; ticket: Ticket; meta: unknown; logGz: Uint8Array }

let state: FakeState;
let deps: ServerDeps;
let today: DailyToday;

function profileOf(id: string, handle: string): FakeState['profiles'][number] {
  return {
    id,
    handle,
    avatarUrl: null,
    bio: '',
    country: null,
    socials: {},
    setup: null,
    finder: null,
    createdAt: new Date(NOW).toISOString(),
    showSetup: true,
    showFinder: true,
    handleChangedAt: null,
    banned: false,
  };
}

const clock = (ms: number) => vi.setSystemTime(ms);
const elapse = (ms: number) => clock(Date.now() + ms);

const cache = new Map<string, Played>();
function once(key: string, make: () => Played): Played {
  let run = cache.get(key);
  if (!run) cache.set(key, (run = make()));
  return run;
}
/** An honest run of today's daily. */
const honest = () => once(`h${today.seed}`, () => humanRun(dailyConfig(today, K), 3));

async function dailyTicket(): Promise<Ticket> {
  const reply = await handleTickets(deps, ME, { daily: true, count: 1 });
  expect(reply.status).toBe(200);
  return (reply.body as { tickets: Ticket[] }).tickets[0];
}

/** The submission of `run` on `ticket`, as the route receives it, labelled as today's daily unless `over` says otherwise. */
async function submitOf(run: Played, ticket: Ticket, over: Partial<RunSummary> = { daily: today.number, twist: today.twist }): Promise<Submission> {
  const summary = summaryFor(run, over);
  const logGz = await gzip(encodeLog(run.log)!);
  return { summary, ticket, meta: JSON.parse(JSON.stringify({ summary, ticket })), logGz };
}

/** A daily ticket now, the run played out, and its submission. */
async function played(run: Played = honest(), over?: Partial<RunSummary>): Promise<Submission> {
  const ticket = await dailyTicket();
  elapse(run.log.cfg.durationMs);
  return submitOf(run, ticket, over);
}

const submit = (s: Pick<Submission, 'meta' | 'logGz'>) => handleSubmit(deps, ME, s.meta, s.logGz, 'test-agent');
const unverified = (reason: SubmitResult['reason']) => ({ status: 200, body: { status: 'unverified', reason, rank: null, total: null, logStored: false, newBest: false } });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  clock(NOW);
  state = { ...emptyState(), dailyEpoch: EPOCH };
  state.users.push({ id: ME, avatarUrl: null });
  state.profiles.push(profileOf(ME, 'me'));
  deps = await fakeDeps(
    () => state,
    (s) => void (state = s),
  );
  today = (await dailyToday(deps.daily!, NOW))!;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("today's daily", () => {
  it("is the day's definition with its seed under the daily key", async () => {
    const seed = await dailySeed(await dailyKey(FAKE_DAILY_SECRET), DAY);
    expect(today).toEqual({ ...dailyFor(DAY, EPOCH), seed });
    expect(today).toMatchObject({ number: 35, drill: 'precision', durationMs: 15000, twist: 'tiny' });
    expect(await handleDailyToday(deps)).toEqual({ status: 200, body: today });
  });

  it('404 no_daily before day 1, 503 unconfigured without the daily secret', async () => {
    const future = { key: deps.daily!.key, epoch: '2027-01-01' };
    expect(await dailyToday(future, NOW)).toBeNull();
    expect(await handleDailyToday({ daily: future, now: () => NOW })).toEqual({ status: 404, body: { error: 'no_daily' } });
    expect(await handleDailyToday({ daily: null, now: () => NOW })).toEqual({ status: 503, body: { error: 'unconfigured' } });
  });

  it("is today's by the clock: one millisecond before midnight it is still today's", async () => {
    // the day turns at 00:00 eastern (05:00Z in winter)
    const last = Date.parse('2026-12-06T04:59:59.999Z');
    expect((await dailyToday(deps.daily!, last))!.number).toBe(35);
    expect((await dailyToday(deps.daily!, last + 1))!.number).toBe(36);
  });
});

describe('judgeDaily', () => {
  it('a verified daily: ranked on the daily board, its run unverified, no drill board changed', async () => {
    const s = await played();
    expect(await submit(s)).toEqual({ status: 200, body: { status: 'verified', reason: null, rank: 1, total: 1, logStored: false, newBest: true } });
    const run = state.runs.find((r) => r.summary.id === s.summary.id)!;
    expect(run).toMatchObject({ userId: ME, verified: false, held: false, logPath: null });
    expect(run.summary).toMatchObject({ daily: 35, twist: 'tiny', score: honest().result.score });
    expect(state.daily).toEqual([
      { userId: ME, runId: s.summary.id, day: 35, at: run.summary.at, score: honest().result.score, accuracy: run.summary.accuracy, cm360: run.summary.cm360, held: false },
    ]);
    expect(dailyRanked(state, 35).map((r) => [r.userId, r.rank])).toEqual([[ME, 1]]);
    expect(ranked(counted(state), { drill: 'precision', durationMs: 15000 }, null)).toEqual([]);
    expect(state.logs).toEqual({});
  });

  it('a second, lower run is verified but no new best; the board keeps the best', async () => {
    const low = once('low', () => humanRun(dailyConfig(today, K), 3, [1000, 8000]));
    expect(low.result.score).toBeLessThan(honest().result.score);
    expect((await submit(await played())).body).toMatchObject({ newBest: true });
    elapse(10_000);
    expect(await submit(await played(low))).toEqual({ status: 200, body: { status: 'verified', reason: null, rank: 1, total: 1, logStored: false, newBest: false } });
    expect(dailyRanked(state, 35).map((r) => r.score)).toEqual([honest().result.score]);
  });

  it('held counts as held: an inhuman log is held, its row held, no rank', async () => {
    const bot = once(`p${today.seed}`, () => perfectRun(dailyConfig(today, K), 50));
    const s = await played(bot);
    const reply = await submit(s);
    expect(reply).toMatchObject({ status: 200, body: { status: 'held', rank: null, total: null, logStored: false, newBest: false } });
    expect((reply.body as SubmitResult).reason).toMatch(/^inhuman:/);
    expect(state.daily).toMatchObject([{ runId: s.summary.id, day: 35, held: true }]);
    expect(dailyRanked(state, 35)).toEqual([]);
  });

  it('the midnight run: minted at 23:59:50 eastern, submitted at 00:00:20, counts for the day it was minted', async () => {
    clock(Date.parse('2026-12-06T04:59:50.000Z'));
    const ticket = await dailyTicket();
    expect(ticket.daily).toBe(35);
    clock(Date.parse('2026-12-06T05:00:20.000Z'));
    const s = await submitOf(honest(), ticket);
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'verified', rank: 1, total: 1 } });
    expect(state.daily).toMatchObject([{ runId: s.summary.id, day: 35 }]);
    // Dated on the new day: no closed day gets a new run.
    expect(state.daily![0].at.slice(0, 10)).toBe('2026-12-06');
    expect(dailyRanked(state, 35)).toHaveLength(1);
    expect(dailyRanked(state, 36)).toEqual([]);
  });

  it('a daily closes 15 minutes after its day: minted at 23:59, it counts at 00:10 and is refused at 00:20', async () => {
    clock(Date.parse('2026-12-06T04:59:00.000Z'));
    const early = await dailyTicket();
    const late = await dailyTicket();
    clock(Date.parse('2026-12-06T05:10:00.000Z'));
    const s = await submitOf(honest(), early);
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'verified', rank: 1, total: 1 } });
    // The grace's last millisecond still counts; one after, the day is closed.
    expect(DAILY_GRACE_MS).toBe(900_000);
    clock(Date.parse('2026-12-06T05:20:00.000Z'));
    const t = await submitOf(honest(), late);
    expect(await submit(t)).toEqual(unverified('daily_closed'));
    expect(state.daily!.map((d) => d.runId)).toEqual([s.summary.id]);
    expect(state.runs.find((r) => r.summary.id === t.summary.id)).toMatchObject({ verified: false });
    // A retry of the counted run past the grace answers from its stored verdict.
    state.submissions = state.submissions.map((x) => (x.ticketId === early.id ? { ...x, outcome: null } : x));
    elapse(SUBMIT_LEASE_MS);
    expect(await submit(s)).toEqual({ status: 200, body: { status: 'verified', reason: null, rank: 1, total: 1, logStored: false, newBest: false } });
  });

  it('the grace edge: 00:15:00.000 counts, 00:15:00.001 does not', async () => {
    clock(Date.parse('2026-12-06T04:59:40.000Z'));
    const a = await dailyTicket();
    const b = await dailyTicket();
    clock(Date.parse('2026-12-06T05:15:00.000Z'));
    expect(await submit(await submitOf(honest(), a))).toMatchObject({ body: { status: 'verified' } });
    // The submission gap aside (another device's, say): only the clock decides.
    state.submissions = [];
    clock(Date.parse('2026-12-06T05:15:00.001Z'));
    expect(await submit(await submitOf(honest(), b))).toEqual(unverified('daily_closed'));
  });

  it("an old daily run's id under a new day's ticket (its submission pruned) is refused, the old run untouched", async () => {
    const s = await played();
    expect((await submit(s)).body).toMatchObject({ status: 'verified' });
    const before = structuredClone({ runs: state.runs, daily: state.daily });
    // Nine days on (daily 44: precision 15 s, moving targets), the old submission pruned.
    state.submissions = [];
    clock(Date.parse('2026-12-14T12:00:00.000Z'));
    const ticket = await dailyTicket();
    expect(ticket).toMatchObject({ daily: 44, drill: 'precision', durationMs: 15000 });
    elapse(15_000);
    const reuse = await submitOf(honest(), ticket, { id: s.summary.id, daily: 44, twist: 'moving' });
    expect(await submit(reuse)).toEqual(unverified('ticket_used'));
    expect({ runs: state.runs, daily: state.daily }).toEqual(before);
  });

  it('forgeries: a changed seed, a removed twist, a mislabelled summary, and the wrong kind of ticket', async () => {
    // The log plays another seed than the ticket's.
    const otherSeed = once('seed', () => humanRun({ ...dailyConfig(today, K), seed: (today.seed + 1) >>> 0 }, 3));
    expect(await submit(await played(otherSeed))).toEqual(unverified('ticket_mismatch'));
    elapse(10_000);
    // The twist taken out of the config: the day's seed, drill and length, no tiny targets.
    const plain = once('plain', () => humanRun(runCfg('precision', 15000, today.seed), 3));
    expect(await submit(await played(plain))).toEqual(unverified('ineligible:daily'));
    elapse(10_000);
    // A summary labelled with another day.
    expect(await submit(await played(honest(), { daily: 36, twist: today.twist }))).toEqual({ status: 403, body: { error: 'ticket' } });
    // A regular ticket for the same game, the summary labelled as the daily.
    const regular = await signTicket(deps.key, { id: crypto.randomUUID(), uid: ME, drill: today.drill, durationMs: today.durationMs, seed: today.seed, iat: Date.now() });
    elapse(15_000);
    expect(await submit(await submitOf(honest(), regular))).toEqual({ status: 403, body: { error: 'ticket' } });
    // A daily ticket for a board run (no daily label).
    expect(await submit(await played(honest(), {}))).toEqual({ status: 403, body: { error: 'ticket' } });
    // The ticket's day stripped or changed: its signature fails.
    const t = await dailyTicket();
    elapse(15_000);
    for (const ticket of [{ ...t, daily: undefined }, { ...t, daily: 34 }]) {
      const s = await submitOf(honest(), ticket as Ticket);
      expect(await submit(s)).toEqual({ status: 400, body: { error: 'bad_request' } });
    }
    expect(state.daily ?? []).toEqual([]);
  });

  it("a retry after the ticket's time answers from the stored daily verdict", async () => {
    const s = await played();
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'verified' } });
    state.submissions[0].outcome = null;
    elapse(7_200_001);
    const before = structuredClone({ runs: state.runs, daily: state.daily });
    expect(await submit(s)).toEqual({ status: 200, body: { status: 'verified', reason: null, rank: 1, total: 1, logStored: false, newBest: false } });
    expect({ runs: state.runs, daily: state.daily }).toEqual(before);
    // Without a stored verdict the same retry is expired.
    state.submissions[0].outcome = null;
    state.daily = [];
    elapse(SUBMIT_LEASE_MS);
    expect(await submit(s)).toEqual(unverified('expired'));
  });

  it('a run id whose stored run is verified is never pointed at by a daily row: ticket_used', async () => {
    const s = await played();
    // As if a board run of this id had been verified (its submission since pruned).
    state.runs.push({ userId: ME, summary: { ...s.summary, daily: undefined, twist: undefined }, verified: true, held: false, hidden: false, logPath: null, updatedAt: new Date().toISOString() });
    expect(await submit(s)).toEqual(unverified('ticket_used'));
    expect(state.daily ?? []).toEqual([]);
    expect(state.runs.filter((r) => r.summary.id === s.summary.id)).toMatchObject([{ verified: true }]);
  });

  it('a daily row whose run has since been verified (a board run of that id) leaves the daily board, as in the SQL', async () => {
    const s = await played();
    expect((await submit(s)).body).toMatchObject({ status: 'verified' });
    state.runs = state.runs.map((r) => (r.summary.id === s.summary.id ? { ...r, verified: true } : r));
    expect(dailyRanked(state, 35)).toEqual([]);
    expect(await deps.store.dailyBest(ME, 35)).toBeNull();
    expect(await deps.store.dailyTop(35)).toEqual({ top: null, total: 0 });
  });

  it('503 unconfigured for a daily ticket while the daily secret is not set, nothing claimed', async () => {
    const s = await played();
    deps = { ...deps, daily: null };
    expect(await submit(s)).toEqual({ status: 503, body: { error: 'unconfigured' } });
    expect(state.submissions).toEqual([]);
  });
});

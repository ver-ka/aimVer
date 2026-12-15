import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunLog, RunResult } from '../sim';
import type { RunSummary } from '../store';
import type { SubmitResult, Ticket } from '../account/backend';
import type { Board } from '../account/boards';
import { FakeServerStore } from '../account/fake/server';
import { emptyState, type FakeRun, type FakeState } from '../account/fake/state';
import { SUBMIT_LEASE_MS } from '../account/fake/limits';
import { gzip } from '../account/gzip';
import { signTicket, ticketKey } from '../account/ticket';
import { humanRun, perfectRun, runCfg, summaryFor } from '../account/testing';
import { verifyRun } from '../account/verify';
import { MAX_SUBMIT_BYTES, encodeLog } from '../account/wire';
import { liveBadges } from '../account/fake/badges';
import { BADGES_TIMEOUT_MS, handleSubmit, handleSubmitAs, logPath, runAt } from './runs';
import type { ServerDeps } from './store';
import { Timings } from './timing';

const ME = '00000000-0000-4000-8000-000000000001';
const THEM = '00000000-0000-4000-8000-000000000002';
/** A Wednesday, noon UTC. */
const NOW = Date.parse('2026-12-02T12:00:00.000Z');
const G15: Board = { drill: 'gridshot', durationMs: 15000 };
const AGENT = 'test-agent';

type Played = { log: RunLog; result: RunResult };
interface Submission { summary: RunSummary; ticket: Ticket; meta: unknown; logGz: Uint8Array }

let state: FakeState;
let store: FakeServerStore;
let deps: ServerDeps;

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

const runs = new Map<string, Played>();
/** humanRun of gridshot 15 s on `seed` (seed 12 scores 4750, 11 4450 and 13 3700). */
function honest(seed = 12): Played {
  let run = runs.get(`h${seed}`);
  if (!run) runs.set(`h${seed}`, (run = humanRun(runCfg('gridshot', 15000, seed), seed)));
  return run;
}

const clock = (ms: number) => vi.setSystemTime(ms);
const elapse = (ms: number) => clock(Date.now() + ms);

async function ticketOf(cfg: { drill: Ticket['drill']; durationMs: number; seed: number }, over: Partial<Ticket> = {}): Promise<Ticket> {
  const { drill, durationMs, seed } = cfg;
  return signTicket(deps.key, { id: crypto.randomUUID(), uid: ME, drill, durationMs, seed, iat: Date.now(), ...over });
}

/** The submission of `run` on `ticket`, as the route receives it: meta through JSON, the log gzipped. */
async function submitOf(run: Played, ticket: Ticket, over: Partial<RunSummary> = {}, log: RunLog = run.log): Promise<Submission> {
  const summary = summaryFor(run, over);
  const logGz = await gzip(encodeLog(log)!);
  return { summary, ticket, meta: JSON.parse(JSON.stringify({ summary, ticket })), logGz };
}

/** A ticket for `run` now, the run played out (the clock moves on 15 s), and its submission. */
async function played(run: Played = honest(), over: Partial<RunSummary> = {}, ticketOver: Partial<Ticket> = {}): Promise<Submission> {
  const ticket = await ticketOf(run.log.cfg, ticketOver);
  elapse(run.log.cfg.durationMs);
  return submitOf(run, ticket, over);
}

const submit = (s: Pick<Submission, 'meta' | 'logGz'>, token: string | null = ME) => handleSubmit(deps, token, s.meta, s.logGz, AGENT);
const unverified = (reason: SubmitResult['reason']) => ({ status: 200, body: { status: 'unverified', reason, rank: null, total: null, logStored: false, newBest: false } });
const base64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const snapshot = () => structuredClone({ runs: state.runs, logs: state.logs, submissions: state.submissions, reuses: state.reuses });
const mine = (id: string) => state.runs.find((r) => r.userId === ME && r.summary.id === id);

/** What verifyRun makes of the submission: the summary the server stores, `at` aside. */
function replayed(s: Submission, run: Played = honest()): RunSummary {
  const v = verifyRun(s.summary, run.log);
  if (!v.ok) throw new Error('the run does not verify');
  return v.summary;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  clock(NOW);
  state = emptyState();
  state.users.push({ id: ME, avatarUrl: null }, { id: THEM, avatarUrl: null });
  state.profiles.push(profileOf(ME, 'me'), profileOf(THEM, 'them'));
  store = new FakeServerStore(
    () => state,
    (s) => void (state = s),
  );
  deps = { store, key: await ticketKey('test'), daily: null, now: () => Date.now(), seed: () => 0, uuid: () => crypto.randomUUID() };
});

afterEach(() => {
  vi.useRealTimers();
});

describe('handleSubmit', () => {
  it('an honest run is verified', async () => {
    const s = await played();
    expect(await submit(s)).toEqual({ status: 200, body: { status: 'verified', reason: null, rank: 1, total: 1, logStored: true, newBest: true } });
    const path = logPath(ME, s.summary.id);
    expect(path).toBe(`${ME}/${s.summary.id}.avl.gz`);
    expect(state.runs).toEqual([{ userId: ME, summary: replayed(s), verified: true, held: false, hidden: false, logPath: path, consistency: expect.any(Number), updatedAt: new Date(NOW + 15000).toISOString() }]);
    expect(state.runs[0].summary.score).toBe(honest().result.score);
    expect(state.logs).toEqual({ [path]: base64(s.logGz) });
    expect(state.submissions).toEqual([
      { ticketId: s.ticket.id, userId: ME, runId: s.summary.id, at: NOW + 15000, claimedAt: NOW + 15000, outcome: { status: 'verified', reason: null, rank: 1, total: 1, logStored: true, newBest: true }, detail: null },
    ]);
  });

  it('a board submit never touches the daily: no daily write or read', async () => {
    const daily = vi.fn(async () => {
      throw new Error('a board run reached the daily');
    });
    Object.assign(store, { writeDaily: daily, dailyTop: daily, dailyBest: daily, dailyVerdict: daily, dailyRankOf: daily });
    expect(await submit(await played())).toMatchObject({ status: 200, body: { status: 'verified' } });
    expect(await submit(await played(perfectRun(runCfg('gridshot', 15000, 50), 50)))).toMatchObject({ status: 200, body: { status: 'held' } });
    expect(daily).not.toHaveBeenCalled();
    expect(state.daily).toBeUndefined();
  });

  it('a lower second run is verified without a stored log', async () => {
    expect(honest(13).result.score).toBeLessThan(honest(12).result.score);
    expect((await submit(await played(honest(12)))).status).toBe(200);
    const s = await played(honest(13));
    expect(await submit(s)).toEqual({ status: 200, body: { status: 'verified', reason: null, rank: 1, total: 1, logStored: false, newBest: false } });
    expect(mine(s.summary.id)).toMatchObject({ verified: true, held: false, logPath: null });
    expect(Object.keys(state.logs)).toHaveLength(1);
  });

  it('newBest: a first counted run is a new best, a higher one is, an equal or lower one is not', async () => {
    const newBestOf = async (s: Submission) => ((await submit(s)).body as SubmitResult).newBest;
    const [low, mid, high] = [honest(13), honest(11), honest(12)];
    expect(low.result.score).toBeLessThan(mid.result.score);
    expect(mid.result.score).toBeLessThan(high.result.score);
    expect(await newBestOf(await played(mid))).toBe(true);
    expect(await newBestOf(await played(low))).toBe(false);
    expect(await newBestOf(await played(high, {}))).toBe(true);
    // The same seed again is a second ticket at an equal score.
    expect(await newBestOf(await played(high, { id: crypto.randomUUID() }))).toBe(false);
    expect(await newBestOf(await played(mid))).toBe(false);
  });

  it('newBest: held and unverified runs are not new bests', async () => {
    const held = await played(perfectRun(runCfg('gridshot', 15000, 50), 50));
    expect(await submit(held)).toMatchObject({ body: { status: 'held', newBest: false } });
    const bad = await played(honest(12), { score: 1 });
    expect(await submit(bad)).toMatchObject({ body: { status: 'unverified', newBest: false } });
    // Neither counts: the next honest run is still a first counted run.
    expect(await submit(await played(honest(13)))).toMatchObject({ body: { status: 'verified', newBest: true } });
  });

  it('a run above the week best but not the all-time best stores its log', async () => {
    // Last week's best is higher; this week has none yet.
    const old = verifyRun(summaryFor(honest(12), { at: new Date(NOW - 7 * 86_400_000).toISOString() }), honest(12).log);
    if (!old.ok) throw new Error('the run does not verify');
    state.runs.push({ userId: ME, summary: old.summary, verified: true, held: false, hidden: false, logPath: null, updatedAt: old.summary.at });
    const s = await played(honest(13));
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'verified', logStored: true } });
    expect(mine(s.summary.id)?.logPath).toBe(logPath(ME, s.summary.id));
  });

  it('a run below a held one stores its log when it is the counted best', async () => {
    // A held run counts for nothing: it is no best, so the lower verified run is the player's best.
    const held = verifyRun(summaryFor(honest(12), { at: new Date(NOW - 60_000).toISOString() }), honest(12).log);
    if (!held.ok) throw new Error('the run does not verify');
    const heldPath = logPath(ME, held.summary.id);
    state.runs.push({ userId: ME, summary: held.summary, verified: true, held: true, hidden: false, logPath: heldPath, updatedAt: held.summary.at });
    state.logs[heldPath] = 'AA==';
    expect(honest(13).result.score).toBeLessThan(honest(12).result.score);
    const s = await played(honest(13));
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'verified', logStored: true } });
    expect(mine(s.summary.id)?.logPath).toBe(logPath(ME, s.summary.id));
    // The cleanup keeps both: the counted best's, and the held run's own.
    expect(await store.staleLogs(new Date(NOW).toISOString(), 10)).toEqual([]);
  });

  it('a forged score is unverified', async () => {
    const s = await played(honest(), { score: 99999 });
    expect(await submit(s)).toEqual(unverified('mismatch'));
    const { score, hits, shots, accuracy } = honest().result;
    const submitted = { score: 99999, hits, shots, accuracy, endedAtMs: 15000 };
    const replayedNumbers = { score, hits, shots, accuracy, endedAtMs: 15000 };
    expect(state.submissions[0].detail).toEqual({ submitted, replayed: replayedNumbers, userAgent: AGENT });
    expect(state.submissions[0].outcome).toEqual(unverified('mismatch').body);
    expect(state.runs).toEqual([{ userId: ME, summary: s.summary, verified: false, held: false, hidden: false, logPath: null, consistency: null, updatedAt: new Date(NOW + 15000).toISOString() }]);
    expect(await store.rankOf(ME, G15)).toBeNull();
    expect(await store.boardTop(G15)).toEqual({ top: null, total: 0 });
    expect(state.logs).toEqual({});
  });

  it('an edited log is unverified', async () => {
    const run = honest();
    const ticket = await ticketOf(run.log.cfg);
    elapse(15000);
    // Every move made nothing: the replay no longer hits what the summary says.
    const edited: RunLog = { ...run.log, dx: new Int32Array(run.log.n), dy: new Int32Array(run.log.n) };
    const s = await submitOf(run, ticket, {}, edited);
    expect(await submit(s)).toEqual(unverified('mismatch'));
    expect(state.runs.map((r) => r.verified)).toEqual([false]);
  });

  it('a ticket for another seed is unverified: ticket_mismatch', async () => {
    const run = honest();
    for (const [ticketSeed, logSeed] of [
      [13, 12],
      // mulberry32 takes seed >>> 0, so these play the ticket's game; still not its seed.
      [12, 12 + 2 ** 32],
      [12, 12.5],
    ]) {
      const ticket = await ticketOf({ ...run.log.cfg, seed: ticketSeed });
      elapse(15000);
      const log = { ...run.log, cfg: { ...run.log.cfg, seed: logSeed } };
      const s = await submitOf(run, ticket, { seed: logSeed }, log);
      expect([ticketSeed, logSeed, await submit(s)]).toEqual([ticketSeed, logSeed, unverified('ticket_mismatch')]);
    }
    expect(state.runs.map((r) => r.verified)).toEqual([false, false, false]);
  });

  it('a ticket of another board for the log is unverified: ticket_mismatch', async () => {
    const run = honest();
    const ticket = await ticketOf({ ...run.log.cfg, durationMs: 30000 });
    elapse(30000);
    const s = await submitOf(run, ticket, { durationMs: 30000 });
    expect(await submit(s)).toEqual(unverified('ticket_mismatch'));
  });

  it('a ticket of another user, or of another board than the run, is refused: 403', async () => {
    const s = await played(honest(), {}, { uid: THEM });
    expect(await submit(s)).toEqual({ status: 403, body: { error: 'ticket' } });
    const run = honest();
    const other = await submitOf(run, await ticketOf({ ...run.log.cfg, drill: 'flicks' }));
    expect(await submit(other)).toEqual({ status: 403, body: { error: 'ticket' } });
    expect(snapshot()).toEqual({ runs: [], logs: {}, submissions: [], reuses: [] });
  });

  it('modified params are unverified: ineligible:params', async () => {
    const run = honest();
    const ticket = await ticketOf(run.log.cfg);
    elapse(15000);
    const log = { ...run.log, cfg: { ...run.log.cfg, params: { ...run.log.cfg.params, live: 4 } } };
    expect(await submit(await submitOf(run, ticket, {}, log))).toEqual(unverified('ineligible:params'));
  });

  it('a truncated blob and a gzip bomb are unverified: bad_log', async () => {
    const s = await played();
    expect(await submit({ meta: s.meta, logGz: s.logGz.slice(0, s.logGz.length >> 1) })).toEqual(unverified('bad_log'));
    const bomb = await played();
    const gz = await gzip(new Uint8Array(17 * 1024 * 1024));
    expect(gz.length).toBeLessThan(MAX_SUBMIT_BYTES);
    expect(await submit({ meta: bomb.meta, logGz: gz })).toEqual(unverified('bad_log'));
    const notLog = await played();
    expect(await submit({ meta: notLog.meta, logGz: await gzip(new TextEncoder().encode('AVL1 no')) })).toEqual(unverified('bad_log'));
    expect(state.runs.map((r) => r.verified)).toEqual([false, false, false]);
    expect(state.submissions.map((x) => x.outcome?.reason)).toEqual(['bad_log', 'bad_log', 'bad_log']);
  });

  it('an oversize blob is refused: 413, nothing written', async () => {
    const s = await played();
    expect(await submit({ meta: s.meta, logGz: new Uint8Array(MAX_SUBMIT_BYTES + 1) })).toEqual({ status: 413, body: { error: 'too_large' } });
    expect(snapshot()).toEqual({ runs: [], logs: {}, submissions: [], reuses: [] });
  });

  it('401 without a user, 403 without a handle, 400 for meta that is not a summary and a signed ticket', async () => {
    const s = await played();
    expect(await submit(s, null)).toEqual({ status: 401, body: { error: 'unauthorised' } });
    expect(await submit(s, '00000000-0000-4000-8000-000000000009')).toEqual({ status: 401, body: { error: 'unauthorised' } });
    state.profiles = state.profiles.filter((p) => p.id !== ME);
    expect(await submit(s)).toEqual({ status: 403, body: { error: 'no_handle' } });
    state.profiles.push(profileOf(ME, 'me'));
    const forged = { ...s.ticket, seed: s.ticket.seed + 1 };
    for (const meta of [
      null,
      'meta',
      [s.summary, s.ticket],
      { ticket: s.ticket },
      { summary: s.summary },
      { summary: { ...s.summary, score: 'high' }, ticket: s.ticket },
      { summary: s.summary, ticket: forged },
      { summary: s.summary, ticket: await signTicket(await ticketKey('other'), s.ticket) },
      // Played longer than the run.
      { summary: { ...s.summary, endedAtMs: 15001 }, ticket: s.ticket },
    ]) {
      expect([meta, await submit({ meta, logGz: s.logGz })]).toEqual([meta, { status: 400, body: { error: 'bad_request' } }]);
    }
    expect(snapshot()).toEqual({ runs: [], logs: {}, submissions: [], reuses: [] });
  });

  it('the same ticket and run again returns the first outcome', async () => {
    const s = await played();
    const first = await submit(s);
    const before = snapshot();
    elapse(5000);
    expect(await submit(s)).toEqual(first);
    expect(snapshot()).toEqual(before);
  });

  it('a retry of a submission stopped after the guard waits out the lease, then completes', async () => {
    const s = await played();
    // The first call claimed the ticket and stopped (a timeout, a crash) before finishing.
    expect(await store.guard(ME, s.ticket.id, s.summary.id)).toBe('ok');
    expect(await submit(s)).toEqual({ status: 503, body: { error: 'pending' } });
    elapse(SUBMIT_LEASE_MS - 1);
    expect(await submit(s)).toEqual({ status: 503, body: { error: 'pending' } });
    expect(state.runs).toEqual([]);
    elapse(1);
    const done = await submit(s);
    expect(done).toEqual({ status: 200, body: { status: 'verified', reason: null, rank: 1, total: 1, logStored: true, newBest: true } });
    expect(mine(s.summary.id)?.verified).toBe(true);
    expect(await submit(s)).toEqual(done);
  });

  it('a retry that overtakes a first call which verified the run but never finished records its own outcome', async () => {
    const s = await played();
    expect(await submit(s)).toMatchObject({ status: 200 });
    // As if the first call had stopped after its write: a retry past the lease judges again.
    state.submissions[0].outcome = null;
    elapse(SUBMIT_LEASE_MS);
    const before = snapshot();
    const retry = { status: 200, body: { status: 'verified', reason: null, rank: 1, total: 1, logStored: false, newBest: false } };
    expect(await submit(s)).toEqual(retry);
    // Nothing written or uploaded; the claim is finished, so the next retry is answered from the record.
    expect(state.runs).toEqual(before.runs);
    expect(state.logs).toEqual(before.logs);
    expect(state.submissions[0].outcome).toEqual(retry.body);
    expect(await submit(s)).toEqual(retry);
  });

  it('an overtaking retry past the ticket\'s time answers from the run its first call verified', async () => {
    const s = await played();
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'verified' } });
    state.submissions[0].outcome = null;
    // Past the ticket's 2 hours: the timing check would answer expired, but the stored run is verified.
    elapse(7_200_001);
    const before = snapshot();
    expect(await submit(s)).toEqual({ status: 200, body: { status: 'verified', reason: null, rank: 1, total: 1, logStored: false, newBest: false } });
    expect(state.runs).toEqual(before.runs);
    expect(state.logs).toEqual(before.logs);
    // Banned meanwhile: the same.
    state.submissions[0].outcome = null;
    state.profiles = state.profiles.map((p) => (p.id === ME ? { ...p, banned: true } : p));
    elapse(SUBMIT_LEASE_MS);
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'verified', logStored: false } });
    expect(mine(s.summary.id)?.verified).toBe(true);
  });

  it('a log path is forgotten only when this call\'s write landed and its upload never ran', async () => {
    // The write throws (it may or may not have landed): nothing is cleared.
    const write = store.writeRun.bind(store);
    store.writeRun = async (user, row) => {
      await write(user, row);
      if (row.verified) throw new Error('lost answer');
      return true;
    };
    const clear = vi.spyOn(store, 'clearLog');
    const s = await played();
    expect(await submit(s)).toEqual(unverified('error'));
    expect(clear).not.toHaveBeenCalled();
    store.writeRun = write;
    // The write lands, then the upload step throws before running: the path goes.
    state.runs = [];
    state.submissions = [];
    elapse(SUBMIT_LEASE_MS);
    store.putLog = () => {
      throw new Error('no upload');
    };
    const t = await played(honest(13));
    expect(await submit(t)).toEqual(unverified('error'));
    expect(clear).toHaveBeenCalledWith(ME, t.summary.id);
    expect(mine(t.summary.id)).toMatchObject({ verified: true, logPath: null });
  });

  it('a user agent is kept to 256 characters in a mismatch\'s detail', async () => {
    const s = await played(honest(), { score: 99999 });
    await handleSubmit(deps, ME, s.meta, s.logGz, 'a'.repeat(1000));
    expect((state.submissions[0].detail as { userAgent: string }).userAgent).toBe('a'.repeat(256));
  });

  it('a retry overtaken by its first call finishing answers the first outcome', async () => {
    const s = await played();
    const first = await submit(s);
    state.submissions[0].outcome = null;
    elapse(SUBMIT_LEASE_MS);
    // The slow first call finishes while the retry is judging.
    const write = store.writeRun.bind(store);
    store.writeRun = async (user, row) => {
      await store.finish(s.ticket.id, first.body as SubmitResult, null);
      return write(user, row);
    };
    expect(await submit(s)).toEqual(first);
  });

  it('an overtaking retry of a held run records held, and a rank read that throws gives no rank', async () => {
    const s = await played(perfectRun(runCfg('gridshot', 15000, 50), 50));
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'held' } });
    state.submissions[0].outcome = null;
    elapse(SUBMIT_LEASE_MS);
    expect(await submit(s)).toEqual({ status: 200, body: { status: 'held', reason: 'inhuman:reaction', rank: null, total: null, logStored: false, newBest: false } });
    const t = await played(honest(12));
    expect((await submit(t)).status).toBe(200);
    state.submissions[1].outcome = null;
    elapse(SUBMIT_LEASE_MS);
    store.rankOf = async () => {
      throw new Error('boom');
    };
    expect(await submit(t)).toEqual({ status: 200, body: { status: 'verified', reason: null, rank: null, total: null, logStored: false, newBest: false } });
  });

  it('a ticket reused for another run is refused and the first run is untouched', async () => {
    const s = await played();
    expect((await submit(s)).status).toBe(200);
    const before = structuredClone(state.runs);
    elapse(5000);
    const again = await submitOf(honest(), s.ticket);
    expect(again.summary.id).not.toBe(s.summary.id);
    expect(await submit(again)).toEqual({ status: 409, body: { error: 'ticket_used' } });
    expect(state.runs).toEqual(before);
    expect(state.submissions).toHaveLength(1);
    expect(state.reuses).toEqual([{ userId: ME, at: Date.now() }]);
    // A reuse counts toward the rate limit.
    const next = await submitOf(honest(), await ticketOf(honest().log.cfg, { iat: Date.now() - 15000 }));
    expect(await submit(next)).toEqual({ status: 429, body: { error: 'too_fast' } });
  });

  it('an unverified write never replaces a verified run: a run id under a new ticket is refused', async () => {
    const s = await played();
    expect((await submit(s)).status).toBe(200);
    const before = structuredClone(mine(s.summary.id));
    const forged = await played(honest(), { id: s.summary.id, score: 99999 });
    expect(await submit(forged)).toEqual({ status: 409, body: { error: 'ticket_used' } });
    expect(mine(s.summary.id)).toEqual(before);
    expect(state.runs).toHaveLength(1);
    expect(state.reuses).toEqual([{ userId: ME, at: Date.now() }]);
  });

  it("a verified run's id under a new ticket with a higher honest run is refused, its log untouched", async () => {
    expect(honest(12).result.score).toBeGreaterThan(honest(13).result.score);
    const x = await played(honest(13));
    expect(await submit(x)).toMatchObject({ status: 200, body: { status: 'verified', logStored: true } });
    const before = snapshot();
    const path = logPath(ME, x.summary.id);
    expect(before.logs[path]).toBe(base64(x.logGz));
    const higher = await played(honest(12), { id: x.summary.id });
    expect(await submit(higher)).toEqual({ status: 409, body: { error: 'ticket_used' } });
    expect(state.logs).toEqual(before.logs);
    expect(state.runs).toEqual(before.runs);
    expect(state.submissions).toEqual(before.submissions);
  });

  it('past the guard, a verified run id keeps its row and log, and nothing is claimed', async () => {
    const x = await played(honest(13));
    expect((await submit(x)).status).toBe(200);
    const before = snapshot();
    // Defence in depth: as if the guard had let the run id through under a new ticket.
    const guard = store.guard.bind(store);
    store.guard = async (user, ticketId) => (await guard(user, ticketId, crypto.randomUUID()), 'ok');
    const higher = await played(honest(12), { id: x.summary.id });
    expect(await submit(higher)).toMatchObject({ status: 200, body: { logStored: false } });
    expect(state.logs).toEqual(before.logs);
    expect(state.runs).toEqual(before.runs);
  });

  it('a rank read that throws after the write still answers verified, without a rank', async () => {
    store.rankOf = async () => {
      throw new Error('boom');
    };
    const s = await played();
    const done = { status: 200, body: { status: 'verified', reason: null, rank: null, total: null, logStored: true, newBest: true } };
    expect(await submit(s)).toEqual(done);
    expect(mine(s.summary.id)).toMatchObject({ verified: true, logPath: logPath(ME, s.summary.id) });
    expect(state.submissions[0].outcome).toEqual(done.body);
  });

  it('a path clear that throws after a failed upload still answers verified, the log not stored', async () => {
    store.putLog = async () => false;
    store.clearLog = async () => {
      throw new Error('boom');
    };
    const s = await played();
    expect(await submit(s)).toEqual({ status: 200, body: { status: 'verified', reason: null, rank: 1, total: 1, logStored: false, newBest: true } });
    expect(mine(s.summary.id)?.verified).toBe(true);
    expect(state.submissions[0].outcome?.status).toBe('verified');
  });

  it('a held run stays held when a step after its write throws', async () => {
    store.putLog = async () => false;
    store.clearLog = async () => {
      throw new Error('boom');
    };
    const s = await played(perfectRun(runCfg('gridshot', 15000, 50), 50));
    expect(await submit(s)).toEqual({ status: 200, body: { status: 'held', reason: 'inhuman:reaction', rank: null, total: null, logStored: false, newBest: false } });
  });

  it('a judge that throws leaves the run unverified (error) and the claim finished', async () => {
    store.boardTop = async () => {
      throw new Error('boom');
    };
    const s = await played();
    expect(await submit(s)).toEqual(unverified('error'));
    expect(state.runs.map((r) => [r.summary.id, r.verified])).toEqual([[s.summary.id, false]]);
    expect(state.submissions.map((x) => [x.outcome, x.detail])).toEqual([[unverified('error').body, { error: 'boom' }]]);
    expect(state.logs).toEqual({});
    elapse(SUBMIT_LEASE_MS);
    expect(await submit(s)).toEqual(unverified('error'));
  });

  it('a forged summary pushed first under the run id is overwritten by the verified run', async () => {
    const run = honest();
    const ticket = await ticketOf(run.log.cfg);
    elapse(15000);
    const s = await submitOf(run, ticket);
    // pushRuns stores what the client says, unverified: a forged score, length and settings.
    const forged: RunSummary = { ...s.summary, at: new Date(NOW - 3_600_000).toISOString(), durationMs: 60000, score: 99999, accuracy: 1, cm360: 99, endedAtMs: 1 };
    const pushedAt = new Date(NOW).toISOString();
    state.runs.push({ userId: ME, summary: forged, verified: false, held: false, hidden: false, logPath: null, updatedAt: pushedAt });
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'verified', rank: 1 } });
    expect(state.runs).toEqual([{ userId: ME, summary: replayed(s), verified: true, held: false, hidden: false, logPath: logPath(ME, s.summary.id), consistency: expect.any(Number), updatedAt: new Date(NOW + 15000).toISOString() }]);
    expect(await store.boardTop(G15)).toEqual({ top: run.result.score, total: 1 });
  });

  it('too soon and expired are unverified, written once and finished', async () => {
    const run = honest();
    const early = await ticketOf(run.log.cfg);
    elapse(5000);
    const s = await submitOf(run, early);
    expect(await submit(s)).toEqual(unverified('too_soon'));
    const late = await ticketOf(run.log.cfg);
    elapse(7_200_001);
    const t = await submitOf(run, late);
    expect(await submit(t)).toEqual(unverified('expired'));
    expect(state.runs.map((r) => [r.summary.id, r.verified])).toEqual([
      [s.summary.id, false],
      [t.summary.id, false],
    ]);
    expect(state.submissions.map((x) => x.outcome)).toEqual([unverified('too_soon').body, unverified('expired').body]);
    // Sent again, the same outcome and nothing more.
    expect(await submit(t)).toEqual(unverified('expired'));
    expect(state.runs).toHaveLength(2);
  });

  it('a clusters run that ends on its count is timed by its replayed end', async () => {
    const run = (runs.get('pc') as Played | undefined) ?? perfectRun(runCfg('clusters', 120000, 5), 120);
    runs.set('pc', run);
    expect(run.result.endedAtMs).toBeLessThan(120000);
    const ticket = await ticketOf(run.log.cfg);
    elapse(Math.ceil(run.result.endedAtMs));
    // The client's total is not trusted: the stored one is the cfg's.
    const s = await submitOf(run, ticket, { endedAtMs: run.result.endedAtMs, total: 99 });
    const reply = await submit(s);
    expect(reply.status).toBe(200);
    expect((reply.body as SubmitResult).status).not.toBe('unverified');
    expect(mine(s.summary.id)?.summary).toMatchObject({ endedAtMs: run.result.endedAtMs, total: 150, score: run.result.score });
  });

  it('rate limits write nothing', async () => {
    const a = await ticketOf(honest(12).log.cfg);
    const b = await ticketOf(honest(13).log.cfg);
    elapse(15000);
    expect((await submit(await submitOf(honest(12), a))).status).toBe(200);
    const before = snapshot();
    const second = await submitOf(honest(13), b);
    expect(await submit(second)).toEqual({ status: 429, body: { error: 'too_fast' } });
    expect(snapshot()).toEqual(before);
    elapse(2001);

    state.submissions = Array.from({ length: 1000 }, (_, i) => ({
      ticketId: crypto.randomUUID(),
      userId: ME,
      runId: crypto.randomUUID(),
      at: Date.now() - 10_000 - i * 60_000,
      claimedAt: Date.now() - 10_000 - i * 60_000,
      outcome: unverified('mismatch').body as SubmitResult,
      detail: null,
    }));
    const full = snapshot();
    expect(await submit(second)).toEqual({ status: 429, body: { error: 'daily_cap' } });
    expect(snapshot()).toEqual(full);
    // A day on, the oldest no longer counts.
    state.submissions[999].at -= 86_400_000;
    expect((await submit(second)).status).toBe(200);
  });

  /**
   * A board of `players` others: THEM at #1 with honest(13)'s score, the rest under them. Its top is
   * then honest(13)'s, and honest(11) beats it by more than 10%.
   */
  function boardOf(players: number): number {
    const low = honest(13);
    const at = new Date(NOW - 60_000).toISOString();
    const runOf = (userId: string, score: number): FakeRun => ({
      userId,
      summary: { ...summaryFor(low), id: crypto.randomUUID(), score, at },
      verified: true,
      held: false,
      hidden: false,
      logPath: null,
      updatedAt: at,
    });
    state.runs.push(runOf(THEM, low.result.score));
    for (let i = 1; i < players; i++) {
      const id = `00000000-0000-4000-8000-1${String(i).padStart(11, '0')}`;
      state.profiles.push(profileOf(id, `p${i}`));
      state.runs.push(runOf(id, 100 + i));
    }
    expect(honest(11).result.score).toBeGreaterThan(low.result.score * 1.1);
    return low.result.score;
  }

  it('holds a run far over the top only on a board of 20 or more', async () => {
    const top = boardOf(20);
    expect(await store.boardTop(G15)).toEqual({ top, total: 20 });
    const s = await played(honest(11));
    expect(await submit(s)).toEqual({ status: 200, body: { status: 'held', reason: 'over_top', rank: null, total: null, logStored: true, newBest: false } });
    expect(mine(s.summary.id)).toMatchObject({ verified: true, held: true });
    expect(await store.rankOf(ME, G15)).toBeNull();
    expect(await store.boardTop(G15)).toEqual({ top, total: 20 });
  });

  it('on a board of 19 a run far over the top counts: verified, ranked #1 and a new best', async () => {
    const top = boardOf(19);
    expect(await store.boardTop(G15)).toEqual({ top, total: 19 });
    const s = await played(honest(11));
    expect(await submit(s)).toEqual({ status: 200, body: { status: 'verified', reason: null, rank: 1, total: 20, logStored: true, newBest: true } });
    expect(mine(s.summary.id)).toMatchObject({ verified: true, held: false });
    expect(await store.boardTop(G15)).toEqual({ top: honest(11).result.score, total: 20 });
  });

  it('on a board of 1 an inhuman log is still held, and a run far over the top counts', async () => {
    const top = boardOf(1);
    const bot = await played(perfectRun(runCfg('gridshot', 15000, 50), 50));
    expect(await submit(bot)).toEqual({ status: 200, body: { status: 'held', reason: 'inhuman:reaction', rank: null, total: null, logStored: true, newBest: false } });
    expect(mine(bot.summary.id)).toMatchObject({ verified: true, held: true });
    // The held run counts for nothing: the board is still THEM's alone.
    expect(await store.boardTop(G15)).toEqual({ top, total: 1 });
    const s = await played(honest(11));
    expect(await submit(s)).toEqual({ status: 200, body: { status: 'verified', reason: null, rank: 1, total: 2, logStored: true, newBest: true } });
  });

  it('an inhuman log is held', async () => {
    const run = perfectRun(runCfg('gridshot', 15000, 50), 50);
    const s = await played(run);
    expect(await submit(s)).toEqual({ status: 200, body: { status: 'held', reason: 'inhuman:reaction', rank: null, total: null, logStored: true, newBest: false } });
    expect(mine(s.summary.id)).toMatchObject({ verified: true, held: true });
    expect(await store.boardTop(G15)).toEqual({ top: null, total: 0 });
  });

  it("a banned player's run is unverified", async () => {
    state.profiles[0].banned = true;
    const s = await played();
    expect(await submit(s)).toEqual(unverified('banned'));
    expect(state.runs.map((r) => r.verified)).toEqual([false]);
  });

  it('a failed log upload still verifies', async () => {
    store.putLog = async () => false;
    const s = await played();
    expect(await submit(s)).toEqual({ status: 200, body: { status: 'verified', reason: null, rank: 1, total: 1, logStored: false, newBest: true } });
    expect(mine(s.summary.id)).toMatchObject({ verified: true, logPath: null });
    expect(state.logs).toEqual({});
    store.putLog = async () => {
      throw new Error('storage down');
    };
    const t = await played(honest(11));
    state.runs = [];
    expect(await submit(t)).toMatchObject({ status: 200, body: { status: 'verified', logStored: false } });
    expect(state.logs).toEqual({});
  });

  it("a verified run's time is never before its ticket plus its replayed length, nor before today", async () => {
    // Backdated to the ticket's issue time: dated where its replayed play ends.
    const ticket = await ticketOf(honest().log.cfg);
    elapse(15000);
    const s = await submitOf(honest(), ticket, { at: new Date(ticket.iat).toISOString() });
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'verified' } });
    const v = verifyRun(s.summary, honest().log);
    if (!v.ok) throw new Error('the run does not verify');
    expect(mine(s.summary.id)?.summary.at).toBe(new Date(ticket.iat + v.result.endedAtMs).toISOString());

    // Played before midnight and sent after it, as it was played: dated 00:00 Eastern of the day it is sent.
    clock(Date.parse('2026-12-03T04:59:30.000Z'));
    const late = await ticketOf(honest(11).log.cfg);
    elapse(15000);
    const playedAt = new Date(Date.now()).toISOString();
    elapse(30_000);
    const t = await submitOf(honest(11), late, { at: playedAt });
    expect(await submit(t)).toMatchObject({ status: 200, body: { status: 'verified' } });
    expect(mine(t.summary.id)?.summary.at).toBe('2026-12-03T05:00:00.000Z');
  });

  it("an offline run sent later inside its ticket's 2 hours keeps its own time", async () => {
    const ticket = await ticketOf(honest().log.cfg);
    elapse(90 * 60_000);
    const at = new Date(ticket.iat + 15000 + 1000).toISOString();
    const s = await submitOf(honest(), ticket, { at });
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'verified' } });
    expect(mine(s.summary.id)?.summary.at).toBe(at);
  });
});

describe('badges on a submit', () => {
  const ids = () => liveBadges(state, ME).map((b) => b.badge);
  /** awardBadges watched: its calls, the fake's award still made. */
  const watch = () => vi.spyOn(store, 'awardBadges');

  it('a verified new best at #1 earns first; the profile shows it', async () => {
    const award = watch();
    const s = await played();
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'verified', rank: 1, newBest: true } });
    expect(award.mock.calls).toEqual([[ME, { runId: s.summary.id, rank: 1 }]]);
    expect(ids()).toEqual(expect.arrayContaining(['first', 'beta']));
    for (const b of liveBadges(state, ME).filter((x) => x.badge === 'first')) {
      expect(b.runs).toEqual([{ runId: s.summary.id, board: G15 }]);
      expect(b.at).toBe(new Date(NOW + 15000).toISOString());
    }
  });

  it('a verified run that is no new best awards the account and run badges only, no rank call', async () => {
    expect((await submit(await played(honest(12)))).status).toBe(200);
    const award = watch();
    const s = await played(honest(13));
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'verified', rank: 1, newBest: false } });
    expect(award.mock.calls).toEqual([[ME, null]]);
  });

  it('a held run: the account badges, no rank badges', async () => {
    const award = watch();
    const s = await played(perfectRun(runCfg('gridshot', 15000, 50), 50));
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'held' } });
    expect(award.mock.calls).toEqual([[ME, null]]);
    expect(ids()).toContain('beta');
    expect(ids()).not.toContain('first');
  });

  it("a verified run stores its replay's consistency for perfect; an unverified one stores none", async () => {
    const s = await played();
    expect(await submit(s)).toMatchObject({ body: { status: 'verified' } });
    const c = mine(s.summary.id)?.consistency;
    expect(typeof c).toBe('number');
    expect(c).toBeGreaterThanOrEqual(0);
    expect(c).toBeLessThanOrEqual(100);
    const bad = await played(honest(12), { score: 1 });
    expect(await submit(bad)).toMatchObject({ body: { status: 'unverified' } });
    expect(mine(bad.summary.id)?.consistency).toBeNull();
  });

  it('an unverified run awards nothing, nor a retry answered from the stored row', async () => {
    const award = watch();
    expect(await submit(await played(honest(12), { score: 1 }))).toMatchObject({ body: { status: 'unverified' } });
    expect(award).not.toHaveBeenCalled();
    expect(state.badges ?? []).toEqual([]);
    const s = await played();
    expect(await submit(s)).toMatchObject({ body: { status: 'verified' } });
    award.mockClear();
    state.submissions[1].outcome = null;
    elapse(7_200_001);
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'verified' } });
    expect(award).not.toHaveBeenCalled();
  });

  it('an award that throws changes nothing in the answer', async () => {
    const s = await played();
    const start = structuredClone(state);
    const ok = await submit(s);
    const okOutcome = state.submissions[0].outcome;
    state = structuredClone(start);
    store.awardBadges = async () => {
      throw new Error('boom');
    };
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const failed = await submit(s);
      expect(failed).toEqual(ok);
      expect(ok).toMatchObject({ status: 200, body: { status: 'verified', rank: 1, newBest: true } });
      expect(state.submissions[0].outcome).toEqual(okOutcome);
      expect(mine(s.summary.id)).toMatchObject({ verified: true, held: false });
      expect(state.badges ?? []).toEqual([]);
      expect(log).toHaveBeenCalledWith('badges', 'boom');
    } finally {
      log.mockRestore();
    }
  });

  it('a rank grant passed over for a locked run is tried once more, and only once', async () => {
    const award = vi.fn(async () => false);
    store.awardBadges = award;
    const s = await played();
    expect(await submit(s)).toMatchObject({ status: 200, body: { status: 'verified', rank: 1 } });
    expect(award.mock.calls).toEqual([
      [ME, { runId: s.summary.id, rank: 1 }],
      [ME, { runId: s.summary.id, rank: 1 }],
    ]);
    // With no place (no new best) false is never tried again: only a rank grant is.
    award.mockReset();
    award.mockResolvedValue(false);
    const t = await played(honest(11));
    expect(honest(11).result.score).toBeLessThan(honest(12).result.score);
    expect((await submit(t)).status).toBe(200);
    expect(award).toHaveBeenCalledTimes(1);
    expect(award.mock.calls[0]).toEqual([ME, null]);
  });

  it('a retry that throws is logged and changes nothing in the answer', async () => {
    let calls = 0;
    store.awardBadges = async () => {
      if (++calls > 1) throw new Error('again');
      return false;
    };
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await submit(await played())).toMatchObject({ status: 200, body: { status: 'verified', rank: 1, newBest: true } });
      expect(calls).toBe(2);
      expect(log).toHaveBeenCalledWith('badges', 'again');
    } finally {
      log.mockRestore();
    }
  });

  it('an award that never answers is given up after BADGES_TIMEOUT_MS: the answer is the same, the timeout logged', async () => {
    expect(BADGES_TIMEOUT_MS).toBe(2500);
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const s = await played();
    const start = structuredClone(state);
    const ok = await submit(s);
    const okOutcome = state.submissions[0].outcome;
    // An award that answers clears its timer: nothing is left to keep the function alive.
    expect(vi.getTimerCount()).toBe(0);
    state = structuredClone(start);
    store.awardBadges = () => new Promise<boolean>(() => {});
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let reply: Awaited<ReturnType<typeof submit>> | undefined;
      const pending = submit(s).then((r) => (reply = r));
      for (let waited = 0; reply === undefined && waited <= BADGES_TIMEOUT_MS * 2; waited += 100) await vi.advanceTimersByTimeAsync(100);
      await pending;
      expect(reply).toEqual(ok);
      expect(state.submissions[0].outcome).toEqual(okOutcome);
      expect(log).toHaveBeenCalledWith('badges', 'timeout');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      log.mockRestore();
    }
  });

  it('Server-Timing names a badges phase', async () => {
    const s = await played();
    const timings = new Timings();
    expect((await handleSubmitAs(deps, ME, s.meta, s.logGz, AGENT, timings)).status).toBe(200);
    expect(timings.header().split(', ').map((p) => p.split(';')[0])).toEqual(['guard', 'replay', 'write', 'log', 'rank', 'badges', 'total']);
  });
});

describe('runAt', () => {
  it('runAt dates a run within its ticket, its play and today', () => {
    const I = Date.parse('2027-01-10T12:00:00.000Z');
    const iso = (ms: number) => new Date(ms).toISOString();
    const rows: [claimedAt: string, iat: number, playedMs: number, now: number, at: string][] = [
      // The report's backdate: the ticket's issue time.
      [iso(I), I, 60_000, I + 600_000, iso(I + 60_000)],
      [iso(I - 86_400_000), I, 60_000, I + 600_000, iso(I + 60_000)],
      [iso(I + 86_400_000), I, 60_000, I + 600_000, iso(I + 600_000)],
      [iso(I + 300_000), I, 60_000, I + 600_000, iso(I + 300_000)],
      // A closed season: played in January, sent in February.
      ['2027-02-01T04:59:30.000Z', Date.parse('2027-02-01T04:58:00.000Z'), 60_000, Date.parse('2027-02-01T05:10:00.000Z'), '2027-02-01T05:00:00.000Z'],
      // Review Focus 5: today's floor is Eastern midnight. Played to 23:59 Eastern (04:59Z), judged at 00:10 Eastern on 5 Jan (05:10Z, already 5 Jan UTC for hours): dated 05:00Z, not 04:59:30Z.
      ['2027-01-05T04:59:30.000Z', Date.parse('2027-01-05T04:58:00.000Z'), 60_000, Date.parse('2027-01-05T05:10:00.000Z'), '2027-01-05T05:00:00.000Z'],
      // A claim at 19:30 Eastern the evening before is lifted to Eastern midnight (05:00Z), not UTC midnight.
      ['2027-01-05T00:30:00.000Z', Date.parse('2027-01-04T10:00:00.000Z'), 0, Date.parse('2027-01-05T12:00:00.000Z'), '2027-01-05T05:00:00.000Z'],
      // The ticket's issue plus the play is 1.5 s ahead of now (ticket timing allows 2 s).
      [iso(I), I, 61_500, I + 60_000, iso(I + 61_500)],
      ['not a time', I, 60_000, I + 600_000, iso(I + 600_000)],
    ];
    for (const [claimedAt, iat, playedMs, now, at] of rows) expect(runAt(claimedAt, iat, playedMs, now), claimedAt).toBe(at);
  });
});

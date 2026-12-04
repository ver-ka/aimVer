// The server's dependencies over the fake's state, so the fake backend answers with the server's own
// cores (src/server). The session token is the user id; the ticket key is ticketKey('fake').

import type { ServerDeps, ServerStore } from '../../server/store';
import type { RunRow, SubmitResult } from '../backend';
import type { Board } from '../boards';
import { ticketKey } from '../ticket';
import { MINTS_BOARD_HOUR_MAX, MINTS_DAY_MAX, SUBMITS_DAY_MAX, SUBMIT_GAP_MS, SUBMIT_LEASE_MS } from './limits';
import { counted, onBoard, ranked, type FakeState } from './state';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export class FakeServerStore implements ServerStore {
  constructor(
    private readonly read: () => FakeState,
    /** Writes the whole state back. */
    private readonly write: (s: FakeState) => void,
  ) {}

  async userOf(token: string): Promise<string | null> {
    return this.read().users.some((u) => u.id === token) ? token : null;
  }

  async profileOf(userId: string): Promise<{ handle: string; banned: boolean } | null> {
    const p = this.read().profiles.find((x) => x.id === userId);
    return p ? { handle: p.handle, banned: p.banned } : null;
  }

  /** As mint_guard: rows past 24 hours pruned, then the hour's board limit and the day's limit. */
  async mintAllowed(userId: string, board: Board, count: number): Promise<'ok' | 'too_fast'> {
    const s = this.read();
    const now = Date.now() + s.skewMs;
    const mints = s.mints.filter((m) => m.userId !== userId || m.at > now - DAY_MS);
    const mine = mints.filter((m) => m.userId === userId);
    const sum = (rows: typeof mints) => rows.reduce((t, m) => t + m.count, 0);
    const hour = mine.filter((m) => m.drill === board.drill && m.durationMs === board.durationMs && m.at > now - HOUR_MS);
    const allowed = sum(hour) + count <= MINTS_BOARD_HOUR_MAX && sum(mine) + count <= MINTS_DAY_MAX;
    if (allowed) mints.push({ userId, drill: board.drill, durationMs: board.durationMs, count, at: now });
    this.write({ ...s, mints });
    return allowed ? 'ok' : 'too_fast';
  }

  /** As submit_guard (20261204000005_run_once.sql): its 60 s lease on a pending claim, and one ticket per run. */
  async guard(userId: string, ticketId: string, runId: string): Promise<'ok' | 'done' | 'pending' | 'ticket_used' | 'too_fast' | 'daily_cap'> {
    const s = this.read();
    const now = Date.now() + s.skewMs;
    const sub = s.submissions.find((x) => x.ticketId === ticketId);
    if (sub && sub.userId === userId && sub.runId === runId) {
      if (sub.outcome !== null) return 'done';
      if (sub.claimedAt > now - SUBMIT_LEASE_MS) return 'pending';
      this.write({ ...s, submissions: s.submissions.map((x) => (x === sub ? { ...x, claimedAt: now } : x)) });
      return 'ok';
    }
    const reuses = s.reuses.filter((x) => x.userId !== userId || x.at > now - DAY_MS);
    const subs = s.submissions.filter((x) => x.userId === userId);
    const mine = reuses.filter((x) => x.userId === userId);
    let answer: 'ok' | 'ticket_used' | 'too_fast' | 'daily_cap';
    if ([...subs, ...mine].some((x) => x.at > now - SUBMIT_GAP_MS)) answer = 'too_fast';
    else if (subs.filter((x) => x.at > now - DAY_MS).length + mine.length >= SUBMITS_DAY_MAX) answer = 'daily_cap';
    else if (sub || s.submissions.some((x) => x.userId === userId && x.runId === runId && x.ticketId !== ticketId)) answer = 'ticket_used';
    else answer = 'ok';
    const submissions = [...s.submissions];
    if (answer === 'ticket_used') reuses.push({ userId, at: now });
    if (answer === 'ok') submissions.push({ ticketId, userId, runId, at: now, claimedAt: now, outcome: null, detail: null });
    this.write({ ...s, reuses, submissions });
    return answer;
  }

  async outcome(ticketId: string): Promise<SubmitResult | null> {
    return this.read().submissions.find((x) => x.ticketId === ticketId)?.outcome ?? null;
  }

  async finish(ticketId: string, result: SubmitResult, detail: unknown): Promise<void> {
    const s = this.read();
    const submissions = s.submissions.map((x) => (x.ticketId === ticketId && x.outcome === null ? { ...x, outcome: result, detail } : x));
    this.write({ ...s, submissions });
  }

  async topScore(board: Board): Promise<number | null> {
    return ranked(counted(this.read()), board, null)[0]?.score ?? null;
  }

  async bestOf(userId: string, board: Board, since: string | null): Promise<number | null> {
    const sinceMs = since === null ? -Infinity : Date.parse(since);
    const scores = this.read()
      .runs.filter((r) => r.userId === userId && onBoard(r, board) && r.verified && !r.hidden && Date.parse(r.summary.at) >= sinceMs)
      .map((r) => r.summary.score);
    return scores.length ? Math.max(...scores) : null;
  }

  /** As server_write_run: every column over a row that is not verified; `updatedAt` moves on, so pulls see it. */
  async writeRun(userId: string, row: RunRow): Promise<boolean> {
    const s = this.read();
    const i = s.runs.findIndex((r) => r.userId === userId && r.summary.id === row.summary.id);
    if (i >= 0 && s.runs[i].verified) return false;
    const { summary, verified, held, logPath } = row;
    const next = { userId, summary, verified, held, hidden: i >= 0 ? s.runs[i].hidden : false, logPath, updatedAt: new Date(Date.now() + s.skewMs).toISOString() };
    const runs = [...s.runs];
    if (i >= 0) runs[i] = next;
    else runs.push(next);
    this.write({ ...s, runs });
    return true;
  }

  async putLog(path: string, gz: Uint8Array): Promise<boolean> {
    const s = this.read();
    let bin = '';
    for (const b of gz) bin += String.fromCharCode(b);
    this.write({ ...s, logs: { ...s.logs, [path]: btoa(bin) } });
    return true;
  }

  /** As clear_log_paths; every write stamps updatedAt. */
  async clearLog(userId: string, runId: string): Promise<void> {
    const s = this.read();
    const updatedAt = new Date(Date.now() + s.skewMs).toISOString();
    const runs = s.runs.map((r) => (r.userId === userId && r.summary.id === runId && r.logPath !== null ? { ...r, logPath: null, updatedAt } : r));
    this.write({ ...s, runs });
  }

  async rankOf(userId: string, board: Board): Promise<{ rank: number; total: number } | null> {
    const all = ranked(counted(this.read()), board, null);
    const own = all.find((r) => r.userId === userId);
    return own ? { rank: own.rank, total: all.length } : null;
  }
}

export async function fakeDeps(read: () => FakeState, write: (s: FakeState) => void): Promise<ServerDeps> {
  return {
    store: new FakeServerStore(read, write),
    key: await ticketKey('fake'),
    now: () => Date.now() + read().skewMs,
    seed: () => crypto.getRandomValues(new Uint32Array(1))[0],
    uuid: () => crypto.randomUUID(),
  };
}

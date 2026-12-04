// The server's dependencies over the fake's state, so the fake backend answers with the server's own
// cores (src/server). The session token is the user id; the ticket key is ticketKey('fake').

import type { ServerDeps, ServerStore } from '../../server/store';
import type { Board } from '../boards';
import { ticketKey } from '../ticket';
import { MINTS_BOARD_HOUR_MAX, MINTS_DAY_MAX } from './limits';
import type { FakeState } from './state';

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

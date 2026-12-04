// The server's dependencies over the fake's state, so the fake backend answers with the server's own
// cores (src/server). The session token is the user id; the ticket key is ticketKey('fake').

import type { ServerDeps, ServerStore } from '../../server/store';
import { ticketKey } from '../ticket';
import type { FakeState } from './state';

export class FakeServerStore implements ServerStore {
  constructor(
    private readonly read: () => FakeState,
    /** Writes the whole state back (Task 10's writes). */
    private readonly write: (s: FakeState) => void,
  ) {}

  async userOf(token: string): Promise<string | null> {
    return this.read().users.some((u) => u.id === token) ? token : null;
  }

  async profileOf(userId: string): Promise<{ handle: string; banned: boolean } | null> {
    const p = this.read().profiles.find((x) => x.id === userId);
    return p ? { handle: p.handle, banned: p.banned } : null;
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

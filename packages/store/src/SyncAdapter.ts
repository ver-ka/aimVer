import type { Run } from "@sens/sim";

// The seam for phase-4 accounts: writing every local record in the shape
// the server will eventually want means turning on sync is implementing
// this interface, not migrating a year of history.
export interface SyncAdapter {
  push(run: Run): Promise<void>;
  pull(since: number): Promise<Run[]>;
}

export class NoopSyncAdapter implements SyncAdapter {
  async push(): Promise<void> {
    // local-first: no server in v1
  }
  async pull(): Promise<Run[]> {
    return [];
  }
}

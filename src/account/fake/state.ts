// The fake backend's whole state, kept as JSON in storage so a reload or a second page sees it.

import type { Doc, RunRow, SubmitResult } from '../backend';
import type { OwnProfile } from '../profile';

export interface FakeRun extends RunRow { userId: string; hidden: boolean; updatedAt: string }

export interface FakeState {
  /** The signed-in user's id. */
  session: string | null;
  users: { id: string; avatarUrl: string | null }[];
  profiles: (OwnProfile & { banned: boolean })[];
  runs: FakeRun[];
  docs: (Doc & { userId: string; updatedAt: string })[];
  /** path → base64 of the gzip bytes */
  logs: Record<string, string>;
  submissions: { ticketId: string; userId: string; runId: string; at: number; outcome: SubmitResult | null; detail: unknown }[];
  /** Tickets granted (the database's ticket_mints), `at` in ms. */
  mints: { userId: string; drill: string; durationMs: number; count: number; at: number }[];
  /** Every method that returns a result answers `offline`. */
  offline: boolean;
  /** Every answer waits this long. */
  delayMs: number;
  /** The fake's clock is Date.now() + skewMs. */
  skewMs: number;
  /** Rows per pull page. */
  pageCap: number;
}

export function emptyState(): FakeState {
  return { session: null, users: [], profiles: [], runs: [], docs: [], logs: {}, submissions: [], mints: [], offline: false, delayMs: 0, skewMs: 0, pageCap: 1000 };
}

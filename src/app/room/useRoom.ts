'use client';

// The room page's hook: RoomController (controller.ts) wired to React, for the signed-in player.
// Signed out, signed in with no handle yet (`claim`: room_state would answer `banned`), or with no
// backend, it reads, joins and subscribes nothing: `me` is null and `read` is `failed`, and the page
// shows the peek and `sign in to join` from useAccount itself.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Res, RoomJoinError } from '../../account/backend';
import { loadBackend } from '../../account/client';
import { ClockSync } from '../../rooms/clock';
import type { LiveArcade, Reaction } from '../../rooms/live';
import type { RoomAction, RoomActError } from '../../rooms/state';
import { useAccount, type Account } from '../components/useAccount';
import { INITIAL_VIEW, RoomController, type RoomHookRead, type RoomView } from './controller';

export type { RoomHookRead } from './controller';

export interface RoomHook {
  /** `too_fast` and `banned` are room_state's refusals, shown as they are; `failed` when no read answered (or signed out). */
  read: RoomHookRead;
  me: string | null;
  clock: ClockSync;
  online: ReadonlySet<string>;
  live: ReadonlyMap<string, number>;
  /** An arcade round's live hp (knockout) and ko by user id. */
  liveArcade: ReadonlyMap<string, LiveArcade>;
  reactions: ReadonlyMap<string, { r: Reaction; at: number }>;
  liveOff: boolean;
  otherTab: boolean;
  /** The round this tab forfeited on load by the reload rule: watch it, do not open the arena. */
  forfeited: number | null;
  /** The bus is joined now; pass it to startRule, hostButtons and presentPlayers (present is seenAt while it is not). */
  busUp: boolean;
  useHere(): void;
  /** A member call; an `ok` one reads once. No leave is ever sent as the page goes. */
  act(a: RoomAction): Promise<Res<null, RoomActError>>;
  /** room_join, then a read; marks this tab a member for the reload rejoin. */
  join(): Promise<Res<{ id: string }, RoomJoinError>>;
  refresh(): void;
  /** Tell the hook this tab has a result for `round` (its run submitted, or forfeited): pagehide then sends no forfeit for it. */
  roundDone(round: number): void;
  /** The run's live score; an arcade run's also carries its hp (knockout) and ko. */
  sendLive(score: number, arcade?: LiveArcade): void;
  sendReact(r: Reaction): void;
  /** Calls `f` on each attack ping aimed at this player (the arcade link reads its rows then); returns the unsubscribe. */
  onAttack(f: () => void): () => void;
}

/** The player the room is read for: signed in with a handle (or a profile that could not be read); null keeps the hook idle. */
export function roomPlayerOf(account: Account): string | null {
  return account.state === 'in' || account.state === 'offline' ? account.user.id : null;
}

const NO_BACKEND = { ok: false, error: 'failed' } as const;

const sessionOrNull = (): Storage | null => {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
};

export function useRoom(code: string): RoomHook {
  const account = useAccount();
  const me = roomPlayerOf(account);
  const [clock] = useState(() => new ClockSync());
  const [view, setView] = useState<{ key: string; view: RoomView } | null>(null);
  const ctl = useRef<RoomController | null>(null);
  // The attack pings' listeners, here rather than on a controller, so they outlive a controller made again.
  const [attackSubs] = useState(() => new Set<() => void>());
  const key = `${code}|${me ?? ''}`;

  useEffect(() => {
    if (me === null) return;
    let dead = false;
    let made: RoomController | null = null;
    loadBackend()
      .then((backend) => {
        if (dead) return;
        if (backend === null) {
          setView({ key, view: { ...INITIAL_VIEW, read: 'failed' } });
          return;
        }
        made = new RoomController({
          backend,
          code,
          me,
          clock,
          locks: typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null,
          session: sessionOrNull(),
          win: window,
          doc: document,
          now: () => Date.now(),
          setTimeout: (f, ms) => setTimeout(f, ms),
          clearTimeout: (t) => clearTimeout(t),
          emit: (v) => setView({ key, view: v }),
          attacked: () => {
            for (const f of attackSubs) f();
          },
        });
        ctl.current = made;
        made.start();
      })
      .catch(() => {
        if (!dead) setView({ key, view: { ...INITIAL_VIEW, read: 'failed' } });
      });
    return () => {
      dead = true;
      made?.stop();
      if (ctl.current === made) ctl.current = null;
    };
  }, [code, me, key, clock, attackSubs]);

  const useHere = useCallback(() => ctl.current?.useHere(), []);
  const act = useCallback((a: RoomAction) => ctl.current?.act(a) ?? Promise.resolve(NO_BACKEND), []);
  const join = useCallback(() => ctl.current?.join() ?? Promise.resolve(NO_BACKEND), []);
  const refresh = useCallback(() => ctl.current?.refresh(), []);
  const roundDone = useCallback((round: number) => ctl.current?.roundDone(round), []);
  const sendLive = useCallback((score: number, arcade?: LiveArcade) => ctl.current?.sendLive(score, arcade), []);
  const sendReact = useCallback((r: Reaction) => ctl.current?.sendReact(r), []);
  const onAttack = useCallback(
    (f: () => void) => {
      attackSubs.add(f);
      return () => {
        attackSubs.delete(f);
      };
    },
    [attackSubs],
  );

  // A view of another code or player (before this one's first emit) is not shown.
  const v = view !== null && view.key === key ? view.view : INITIAL_VIEW;
  const read: RoomHookRead = me === null ? (account.state === 'loading' ? 'loading' : 'failed') : v.read;
  return { ...v, read, me, clock, useHere, act, join, refresh, roundDone, sendLive, sendReact, onAttack };
}

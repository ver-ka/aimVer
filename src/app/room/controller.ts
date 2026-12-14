// The room page's engine without React: reads, the bus, the timers, the one-tab lock, the reload
// rule and the forfeit on pagehide. useRoom wires it to a component; it is tested on its own.
//
// Rules it keeps (the rooms spec and the controller's rulings F10, F11):
// - room_state is read again (poll, nudge, deadline) only after an `in` answer (roomStatePolls): a
//   signed-in visitor who has not joined is read once, as each read is a peek under their hourly limit.
//   `too_fast` and `banned` are answers to show, not errors to retry.
// - The bus subscribes only once a read says `in`, and only in the tab holding the room's Web Lock. A
//   subscription that never comes up (a refusal, or a connection error before the first join: the
//   Realtime bus cannot tell them apart) is tried again with a backoff; meanwhile, and while a joined
//   bus is down, the schedule polls. `outside` closes the bus; a kicked player is never resubscribed.
// - A member call's `not_found` means no such room (or never in it): the read becomes `none` and the
//   page stops acting. `not_member` means no longer in it: one read tells left from kicked.
// - No leave is sent as the page goes: a reload or a closed tab leaves the player a member, and the
//   server's presence, roster (PRESENT_MS), host (HOST_AWAY_MS) and removal (MEMBER_STALE_MS) rules do
//   the rest. On pagehide the lock holder sends only a keepalive forfeit of an open round it is on the
//   roster of and has no result for, synchronously inside the handler.
// - A member the server removed as stale rejoins once, by itself, when this tab's sessionStorage
//   marker (per code and player) says it was a member; the `leave` button and a kick clear it.
// - The reload rule (ReloadRule): only a round already open at this page load's first `in` read is
//   forfeited (this also covers a pagehide forfeit that never arrived).
// - The bus coming up (the first time and after every drop) reads once: Realtime replays no nudge.
// - While no read has answered (`loading` or `failed`), `failed` and `offline` are read again on the
//   backoff (FIRST_READ_MS doubling to RESUBSCRIBE_MAX_MS); never `too_fast` or `banned`.
// - Nudges read at most once per NUDGE_READ_MS, with a trailing read so the last nudge is never lost
//   (any member can broadcast `nudge`).
// - The SEEN_EVERY_MS ping is a room_state read (it marks the member seen too), so a lost nudge is
//   caught within it in every phase, at no extra request.
// - A read sent before a `leave` answered is dropped: it neither sets the marker nor restarts anything.

import type { Backend, Res, RoomJoinError } from '../../account/backend';
import { roomStatePolls } from '../../account/backend';
import type { RoomBus } from '../../rooms/bus';
import type { ClockSync } from '../../rooms/clock';
import { REACT_SHOW_MS } from '../../rooms/constants';
import { coalesce, liveAccepted, reactAccepted, ReactGate, type LiveArcade, type Reaction } from '../../rooms/live';
import type { RoomAction, RoomActError, RoomRead, RoomState } from '../../rooms/state';
import { ReloadRule } from './logic';
import { roomSchedule, type RoomSchedule } from './schedule';

/** The read as the page shows it: `failed` only when no read has answered yet (a later failure keeps the last). */
export type RoomHookRead = 'loading' | 'failed' | 'too_fast' | 'banned' | RoomRead;

export interface RoomView {
  read: RoomHookRead;
  online: ReadonlySet<string>;
  live: ReadonlyMap<string, number>;
  /** An arcade round's live hp (knockout) and ko by user id, from the same messages as `live`. */
  liveArcade: ReadonlyMap<string, LiveArcade>;
  reactions: ReadonlyMap<string, { r: Reaction; at: number }>;
  liveOff: boolean;
  otherTab: boolean;
  /** The round this tab forfeited by the reload rule (watch it), or null. */
  forfeited: number | null;
  /** The bus is joined now. False before it first comes up and while it is down: present is then seenAt (presentPlayers). */
  busUp: boolean;
}

export const INITIAL_VIEW: RoomView = { read: 'loading', online: new Set(), live: new Map(), liveArcade: new Map(), reactions: new Map(), liveOff: false, otherTab: false, forfeited: null, busUp: false };

/** sessionStorage key marking this tab's player as a member of the room (set on an `in` read, cleared by `leave`, a kick and a refused rejoin). */
export const roomMarkerKey = (code: string, me: string): string => `aimver.room.in.${code}.${me}`;

/** The first retry of a subscription that never came up, doubling to RESUBSCRIBE_MAX_MS. */
export const RESUBSCRIBE_MS = 2000;
export const RESUBSCRIBE_MAX_MS = 30000;
/**
 * A bus that was up and went down is left to rejoin by itself (supabase-js does) this long; still down
 * after it (a CLOSED, which supabase-js never rejoins), a fresh bus subscribes, then the backoff above.
 */
export const REJOIN_WAIT_MS = 30000;
/** The first retry of a first read that failed, doubling to RESUBSCRIBE_MAX_MS. */
export const FIRST_READ_MS = 2000;
/** Reads caused by nudges are at most one per this long. */
export const NUDGE_READ_MS = 1000;

type Timer = ReturnType<typeof setTimeout>;
type Lock = Pick<LockManager, 'request'>;

export interface RoomControllerDeps {
  backend: Backend;
  code: string;
  me: string;
  clock: ClockSync;
  /** navigator.locks, or null where there are none (the tab then counts as holding). */
  locks: Lock | null;
  /** sessionStorage, or null. */
  session: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** window, for pagehide and pageshow, or null. */
  win: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
  /** document, for visibilitychange, or null. */
  doc: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'> | null;
  /** Date.now. */
  now(): number;
  setTimeout(f: () => void, ms: number): Timer;
  clearTimeout(t: Timer): void;
  emit(view: RoomView): void;
  /** An attack broadcast aimed at this player arrived: the arcade link reads its rows now. */
  attacked?(): void;
}

export class RoomController {
  private view: RoomView = INITIAL_VIEW;
  private state: RoomState | null = null;
  private polls = false;
  /** No such room: nothing more is read or sent by the timers. */
  private gone = false;
  private stopped = false;
  private held = false;
  private release: (() => void) | null = null;
  private schedule: RoomSchedule | null = null;
  private bus: RoomBus | null = null;
  private busRoom: string | null = null;
  /** Each subscription's number; a callback of an older one is dropped. */
  private sub = 0;
  private everUp = false;
  private backoff = RESUBSCRIBE_MS;
  private resubTimer: Timer | null = null;
  private rejoinTried = false;
  /** The first read's retry: its wait, and its timer. */
  private firstWait = FIRST_READ_MS;
  private firstTimer: Timer | null = null;
  /** When a nudge last read, and the trailing read's timer. */
  private nudgeReadAt = -Infinity;
  private nudgeTimer: Timer | null = null;
  /** Bumped by a leave: a read sent before it is dropped. */
  private epoch = 0;
  /** Presence as the bus gave it; `online` is it with current members only. */
  private presence: readonly string[] = [];
  /** Rounds this tab has a result for (its run's submit, a forfeit): no pagehide forfeit for them. */
  private readonly done = new Set<number>();
  private readonly reload = new ReloadRule();
  private readonly gate = new ReactGate();
  private readonly reactTimers = new Set<Timer>();
  private readonly lockName: string;
  private readonly doRead: () => void;

  constructor(private readonly d: RoomControllerDeps) {
    this.lockName = `aimver-room-${d.code}-${d.me}`;
    this.doRead = coalesce(() => this.readOnce());
  }

  start(): void {
    this.d.win?.addEventListener('pagehide', this.onPageHide);
    this.d.win?.addEventListener('pageshow', this.onPageShow);
    this.d.doc?.addEventListener('visibilitychange', this.onVisible);
    this.doRead();
    if (this.d.locks === null) {
      this.gotLock();
      return;
    }
    this.d.locks
      .request(this.lockName, { ifAvailable: true }, (lock) => {
        if (lock === null) {
          this.set({ otherTab: true });
          return;
        }
        return this.holdLock();
      })
      .catch(() => this.lostLock());
  }

  stop(): void {
    this.stopped = true;
    this.d.win?.removeEventListener('pagehide', this.onPageHide);
    this.d.win?.removeEventListener('pageshow', this.onPageShow);
    this.d.doc?.removeEventListener('visibilitychange', this.onVisible);
    this.dropHeld();
    this.release?.();
    this.release = null;
    if (this.firstTimer !== null) this.d.clearTimeout(this.firstTimer);
    this.firstTimer = null;
    for (const t of this.reactTimers) this.d.clearTimeout(t);
    this.reactTimers.clear();
  }

  /** Takes the room over from another tab of this player. */
  useHere(): void {
    if (this.stopped || this.held || this.d.locks === null) return;
    this.d.locks.request(this.lockName, { steal: true }, () => this.holdLock()).catch(() => this.lostLock());
  }

  /** Reads room_state now (after a join, or by hand), whatever the last answer was. */
  refresh(): void {
    if (!this.stopped) this.doRead();
  }

  /** A member call. An `ok` act (not `seen`) reads once, so the page is right with the bus down too. */
  async act(a: RoomAction): Promise<Res<null, RoomActError>> {
    if (this.gone) return { ok: false, error: 'not_found' };
    const res = await this.d.backend.roomAct(this.d.code, a);
    if (this.stopped) return res;
    if (a.kind === 'leave' && (res.ok || res.error === 'not_member')) {
      this.epoch++;
      this.marker(false);
      this.polls = false;
      this.state = null;
      this.closeBus();
      this.stopSchedule();
      return res;
    }
    if (!res.ok && res.error === 'not_found') this.setGone();
    else if (!res.ok && res.error === 'not_member') this.doRead();
    else if (res.ok && a.kind !== 'seen' && a.kind !== 'leave') this.doRead();
    return res;
  }

  /** room_join, then a read; a member from now on (the marker). */
  async join(): Promise<Res<{ id: string }, RoomJoinError>> {
    const res = await this.d.backend.roomJoin(this.d.code);
    if (this.stopped) return res;
    if (res.ok) {
      this.marker(true);
      this.gone = false;
      this.doRead();
    }
    return res;
  }

  /** This tab has a result for `round` (its run submitted, or forfeited): pagehide sends nothing for it. */
  roundDone(round: number): void {
    this.done.add(round);
  }

  /** The run's live score; an arcade run's message also carries `hp` (knockout) and `ko`. */
  sendLive(score: number, arcade?: LiveArcade): void {
    const r = this.openRound();
    if (r === null || this.bus === null) return;
    const msg: Record<string, unknown> = { uid: this.d.me, round: r.round, score };
    if (arcade?.hp !== undefined) msg.hp = arcade.hp;
    if (arcade?.ko !== undefined) msg.ko = arcade.ko;
    this.bus.send('live', msg);
  }

  sendReact(r: Reaction): void {
    if (this.bus === null || !this.gate.allow(this.d.me, this.d.now())) return;
    this.bus.send('react', { uid: this.d.me, r });
    this.showReact(this.d.me, r);
  }

  // The lock.

  private holdLock(): Promise<void> {
    return new Promise<void>((resolve) => {
      if (this.stopped) return resolve();
      this.release = resolve;
      this.gotLock();
    });
  }

  private gotLock(): void {
    if (this.stopped) return;
    this.held = true;
    this.set({ otherTab: false });
    this.ensureSchedule();
    // The first read, still on its way, subscribes when it answers `in`; otherwise (a tab taking over,
    // or a lock granted after that read) a fresh read does. Not after `outside`: a visitor is read once
    // (each read is a peek against their hourly limit).
    const r = this.view.read;
    if (r !== 'loading' && !(typeof r === 'object' && r.kind === 'outside')) this.doRead();
  }

  private lostLock(): void {
    if (this.stopped) return;
    this.release?.();
    this.release = null;
    this.dropHeld();
    this.set({ otherTab: true });
  }

  private dropHeld(): void {
    this.held = false;
    this.closeBus();
    this.stopSchedule();
  }

  /** The schedule runs in the lock holder while it is a member; a kick, a leave or a gone room stop it. */
  private ensureSchedule(): void {
    if (this.schedule !== null || !this.held || this.stopped) return;
    this.clearNudge();
    this.schedule = roomSchedule({
      now: () => this.d.clock.now(this.d.now()),
      setTimeout: (f, ms) => this.d.setTimeout(f, ms),
      clearTimeout: (t) => this.d.clearTimeout(t),
      read: () => this.readIfPolling(),
      // room_state marks the member seen: the ping is a read, so a lost nudge is caught too
      seen: () => this.readIfPolling(),
    });
  }

  private stopSchedule(): void {
    this.schedule?.stop();
    this.schedule = null;
    this.clearNudge();
  }

  /** A nudge's read: at once when none read in the last NUDGE_READ_MS, else one trailing read when it has passed. */
  private nudged(): void {
    if (!this.polls || this.gone || this.stopped || this.nudgeTimer !== null) return;
    const wait = this.nudgeReadAt + NUDGE_READ_MS - this.d.now();
    if (wait <= 0) {
      this.nudgeReadAt = this.d.now();
      this.doRead();
      return;
    }
    this.nudgeTimer = this.d.setTimeout(() => {
      this.nudgeTimer = null;
      this.nudgeReadAt = this.d.now();
      this.readIfPolling();
    }, wait);
  }

  private clearNudge(): void {
    if (this.nudgeTimer !== null) this.d.clearTimeout(this.nudgeTimer);
    this.nudgeTimer = null;
  }

  // Reads.

  private readIfPolling(): void {
    if (this.polls && !this.gone && !this.stopped) this.doRead();
  }

  private async readOnce(): Promise<void> {
    if (this.stopped) return;
    const epoch = this.epoch;
    const sentAt = this.d.now();
    const res = await this.d.backend.roomState(this.d.code);
    const receivedAt = this.d.now();
    // stopped, or sent before a leave answered: its answer is not this page's any more
    if (this.stopped || epoch !== this.epoch) return;
    this.polls = roomStatePolls(res, this.polls);
    if (!res.ok) {
      if (res.error === 'too_fast' || res.error === 'banned') this.set({ read: res.error });
      else if (this.view.read === 'loading' || this.view.read === 'failed') {
        this.set({ read: 'failed' });
        this.retryFirst();
      }
      return;
    }
    this.firstWait = FIRST_READ_MS;
    const read = res.data;
    if (read.kind === 'none') {
      this.setGone();
      return;
    }
    this.gone = false;
    if (read.kind === 'outside') {
      this.state = null;
      this.closeBus();
      this.set({ read });
      if (read.kicked) {
        this.marker(false);
        this.stopSchedule();
      } else if (!this.rejoinTried && this.markerSet()) {
        this.rejoinTried = true;
        const j = await this.join();
        // A refusal ends it; a join that did not get through leaves the marker for the next load.
        if (!j.ok && j.error !== 'offline' && j.error !== 'failed') this.marker(false);
      }
      return;
    }
    const state = read.state;
    this.d.clock.sample(state.now, sentAt, receivedAt);
    this.marker(true);
    const prevRound = this.state?.round?.round ?? null;
    this.state = state;
    const same = (state.round?.round ?? null) === prevRound;
    const live = same ? this.view.live : new Map<string, number>();
    const liveArcade = same ? this.view.liveArcade : new Map<string, LiveArcade>();
    this.set({ read, live, liveArcade, online: this.onlineOf(this.presence) });
    this.updateSlow();
    if (!this.held) {
      this.reload.read(state, this.d.me, false);
      return;
    }
    this.ensureSchedule();
    if (this.busRoom !== state.id) this.subscribe(state.id);
    this.afterIn(state);
  }

  /** No read has answered yet and this one failed: read again after the backoff. */
  private retryFirst(): void {
    if (this.firstTimer !== null || this.stopped) return;
    const wait = this.firstWait;
    this.firstWait = Math.min(this.firstWait * 2, RESUBSCRIBE_MAX_MS);
    this.firstTimer = this.d.setTimeout(() => {
      this.firstTimer = null;
      if (!this.stopped && this.view.read === 'failed') this.doRead();
    }, wait);
  }

  /** Presence with current members only (a member may hold several presence keys of any name). */
  private onlineOf(uids: readonly string[]): Set<string> {
    const members = new Set((this.state?.members ?? []).map((m) => m.userId));
    return new Set(uids.filter((u) => members.has(u)));
  }

  /** The deadline timer and the reload rule, after an `in` read in the lock holder. */
  private afterIn(state: RoomState): void {
    const open = this.openRound();
    this.schedule?.deadline(open === null ? null : open.deadline);
    const forfeit = this.reload.read(state, this.d.me, true);
    if (forfeit === null) return;
    this.done.add(forfeit);
    this.set({ forfeited: forfeit });
    // A dnf already stored (a pagehide forfeit that did arrive) answers `done` as ok: the same answer.
    void this.d.backend.roomSubmit(this.d.code, forfeit, 'forfeit').then(() => this.refresh());
  }

  private setGone(): void {
    this.gone = true;
    this.polls = false;
    this.state = null;
    this.closeBus();
    this.stopSchedule();
    this.set({ read: { kind: 'none' } });
  }

  private openRound() {
    const r = this.state?.round ?? null;
    return r !== null && !r.closed ? r : null;
  }

  // The bus.

  private subscribe(roomId: string): void {
    this.closeBus();
    if (!this.held || this.stopped) return;
    const n = ++this.sub;
    const bus = this.d.backend.roomBus();
    this.bus = bus;
    this.busRoom = roomId;
    this.everUp = false;
    // Down until it says up: a bus that never answers is polled for after CHANNEL_DOWN_MS.
    this.schedule?.busUp(false);
    bus.subscribe(roomId, this.d.me, {
      nudge: () => {
        if (n === this.sub) this.nudged();
      },
      // An attack aimed at this player: the arcade link reads its rows now (its reads are coalesced).
      attack: (p) => {
        if (n === this.sub && p.to === this.d.me) this.d.attacked?.();
      },
      live: (p) => {
        if (n !== this.sub) return;
        const m = liveAccepted(p, this.openRound());
        if (m === null || m.uid === this.d.me) return;
        const patch: Partial<RoomView> = {};
        if (this.view.live.get(m.uid) !== m.score) {
          const live = new Map(this.view.live);
          live.set(m.uid, m.score);
          patch.live = live;
        }
        // An arcade message's hp and ko, each kept until a good one replaces it.
        if (m.hp !== undefined || m.ko !== undefined) {
          const was = this.view.liveArcade.get(m.uid);
          const hp = m.hp ?? was?.hp;
          const ko = m.ko ?? was?.ko;
          if (was?.hp !== hp || was?.ko !== ko) {
            const liveArcade = new Map(this.view.liveArcade);
            liveArcade.set(m.uid, { ...(hp !== undefined && { hp }), ...(ko !== undefined && { ko }) });
            patch.liveArcade = liveArcade;
          }
        }
        if (patch.live !== undefined || patch.liveArcade !== undefined) this.set(patch);
      },
      react: (p) => {
        if (n !== this.sub || this.state === null) return;
        const m = reactAccepted(p, this.state.members.map((x) => x.userId));
        if (m !== null && this.gate.allow(m.uid, this.d.now())) this.showReact(m.uid, m.r);
      },
      presence: (uids) => {
        if (n !== this.sub) return;
        this.presence = [...uids];
        this.set({ online: this.onlineOf(uids) });
        this.updateSlow();
      },
      status: (up) => {
        if (n !== this.sub) return;
        const wasUp = this.view.busUp;
        this.schedule?.busUp(up);
        this.set({ liveOff: !up, busUp: up });
        this.updateSlow();
        // Just down after being up: the fallback judges seenAt, so refresh it now, not at the first poll.
        if (!up && wasUp) this.readIfPolling();
        if (up) {
          this.everUp = true;
          this.backoff = RESUBSCRIBE_MS;
          this.clearResub();
          // Nudges sent while it joined or was down are lost: one read catches up.
          this.readIfPolling();
        } else if (!this.everUp) this.resubscribeLater(roomId, this.nextBackoff());
        else {
          this.backoff = RESUBSCRIBE_MS;
          this.resubscribeLater(roomId, REJOIN_WAIT_MS);
        }
      },
    });
  }

  /**
   * The slow read (SLOW_READ_MS) while the bus is up and a current member is missing from presence:
   * their Realtime may be down while their pings keep them present on the server, and only a read
   * brings their fresh `seenAt` here.
   */
  private updateSlow(): void {
    const s = this.state;
    this.schedule?.slow(this.view.busUp && s !== null && s.members.some((m) => !this.view.online.has(m.userId)));
  }

  private nextBackoff(): number {
    const wait = this.backoff;
    this.backoff = Math.min(this.backoff * 2, RESUBSCRIBE_MAX_MS);
    return wait;
  }

  private clearResub(): void {
    if (this.resubTimer !== null) this.d.clearTimeout(this.resubTimer);
    this.resubTimer = null;
  }

  /**
   * A fresh subscribe after `wait`: for a subscription that never came up (a refusal and a connection
   * error look alike), or one still down REJOIN_WAIT_MS after being up.
   */
  private resubscribeLater(roomId: string, wait: number): void {
    if (this.resubTimer !== null) return;
    const n = this.sub;
    this.resubTimer = this.d.setTimeout(() => {
      this.resubTimer = null;
      if (n === this.sub && this.held && !this.stopped && this.state?.id === roomId) this.subscribe(roomId);
    }, wait);
  }

  /** Never waits: a Realtime close can take seconds on a dead socket. */
  private closeBus(): void {
    this.sub++;
    this.clearResub();
    const bus = this.bus;
    this.bus = null;
    this.busRoom = null;
    bus?.close();
    this.presence = [];
    if (this.view.online.size > 0 || this.view.busUp) this.set({ online: new Set(), busUp: false });
    this.updateSlow();
  }

  private showReact(uid: string, r: Reaction): void {
    const at = this.d.now();
    const reactions = new Map(this.view.reactions);
    reactions.set(uid, { r, at });
    this.set({ reactions });
    const t = this.d.setTimeout(() => {
      this.reactTimers.delete(t);
      if (this.view.reactions.get(uid)?.at !== at) return;
      const next = new Map(this.view.reactions);
      next.delete(uid);
      this.set({ reactions: next });
    }, REACT_SHOW_MS);
    this.reactTimers.add(t);
  }

  // The page going and coming back.

  /** No leave. Only a keepalive forfeit of an open round on this player's roster with no result of this tab, called synchronously. */
  private readonly onPageHide = (): void => {
    if (!this.held || this.stopped) return;
    const open = this.openRound();
    if (open !== null && open.roster.includes(this.d.me) && !this.done.has(open.round)) {
      this.done.add(open.round);
      void this.d.backend.roomSubmit(this.d.code, open.round, 'forfeit', { keepalive: true });
    }
    this.closeBus();
  };

  private readonly onPageShow = (e: Event): void => {
    // Back from the back-forward cache: read (a stale removal meanwhile rejoins by the marker, once a load).
    if ((e as PageTransitionEvent).persisted) this.refresh();
  };

  /** Back to visible: a hidden tab's timers may have slept past PRESENT_MS, so read at once (room_state marks seen). */
  private readonly onVisible = (): void => {
    if (this.d.doc?.visibilityState !== 'visible' || !this.held || this.stopped || !this.polls || this.gone) return;
    this.doRead();
  };

  // State.

  private marker(on: boolean): void {
    try {
      if (on) this.d.session?.setItem(roomMarkerKey(this.d.code, this.d.me), '1');
      else this.d.session?.removeItem(roomMarkerKey(this.d.code, this.d.me));
    } catch {
      // No storage: no rejoin by itself.
    }
  }

  private markerSet(): boolean {
    try {
      return this.d.session?.getItem(roomMarkerKey(this.d.code, this.d.me)) === '1';
    } catch {
      return false;
    }
  }

  private set(patch: Partial<RoomView>): void {
    if (this.stopped) return;
    this.view = { ...this.view, ...patch };
    this.d.emit(this.view);
  }
}

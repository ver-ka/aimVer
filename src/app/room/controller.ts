// The room page's engine without React: reads, the bus, the timers, the one-tab lock, the reload
// rule and the leave on pagehide. useRoom wires it to a component; it is tested on its own.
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
// - The lock holder sends a keepalive leave on pagehide; a reload then rejoins once, by itself, when
//   this tab's sessionStorage marker says it was a member (the `leave` button clears the marker).
// - The reload rule (ReloadRule): only a round already open at this page load's first `in` read is
//   forfeited.

import type { Backend, Res, RoomJoinError } from '../../account/backend';
import { roomStatePolls } from '../../account/backend';
import type { RoomBus } from '../../rooms/bus';
import type { ClockSync } from '../../rooms/clock';
import { REACT_SHOW_MS } from '../../rooms/constants';
import { coalesce, liveAccepted, reactAccepted, ReactGate, type Reaction } from '../../rooms/live';
import type { RoomAction, RoomActError, RoomRead, RoomState } from '../../rooms/state';
import { ReloadRule } from './logic';
import { roomSchedule, type RoomSchedule } from './schedule';

/** The read as the page shows it: `failed` only when no read has answered yet (a later failure keeps the last). */
export type RoomHookRead = 'loading' | 'failed' | 'too_fast' | 'banned' | RoomRead;

export interface RoomView {
  read: RoomHookRead;
  online: ReadonlySet<string>;
  live: ReadonlyMap<string, number>;
  reactions: ReadonlyMap<string, { r: Reaction; at: number }>;
  liveOff: boolean;
  otherTab: boolean;
  /** The round this tab forfeited by the reload rule (watch it), or null. */
  forfeited: number | null;
}

export const INITIAL_VIEW: RoomView = { read: 'loading', online: new Set(), live: new Map(), reactions: new Map(), liveOff: false, otherTab: false, forfeited: null };

/** sessionStorage key marking this tab as a member of the room (set on an `in` read, cleared by `leave` and a kick). */
export const roomMarkerKey = (code: string): string => `aimver.room.in.${code}`;

/** The first retry of a subscription that never came up, doubling to RESUBSCRIBE_MAX_MS. */
export const RESUBSCRIBE_MS = 2000;
export const RESUBSCRIBE_MAX_MS = 30000;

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
  /** Date.now. */
  now(): number;
  setTimeout(f: () => void, ms: number): Timer;
  clearTimeout(t: Timer): void;
  emit(view: RoomView): void;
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
    this.dropHeld();
    this.release?.();
    this.release = null;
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

  async act(a: RoomAction, opts?: { keepalive?: boolean }): Promise<Res<null, RoomActError>> {
    if (this.gone) return { ok: false, error: 'not_found' };
    const res = await this.d.backend.roomAct(this.d.code, a, opts);
    if (this.stopped) return res;
    const leftByHand = a.kind === 'leave' && opts?.keepalive !== true;
    if (leftByHand && (res.ok || res.error === 'not_member')) {
      this.marker(false);
      this.polls = false;
      this.state = null;
      this.closeBus();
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

  sendLive(score: number): void {
    const r = this.openRound();
    if (r !== null && this.bus !== null) this.bus.send('live', { uid: this.d.me, round: r.round, score });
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
    this.schedule = roomSchedule({
      now: () => this.d.clock.now(this.d.now()),
      setTimeout: (f, ms) => this.d.setTimeout(f, ms),
      clearTimeout: (t) => this.d.clearTimeout(t),
      read: () => this.readIfPolling(),
      seen: () => {
        if (this.polls && !this.gone) void this.act({ kind: 'seen' });
      },
    });
    // The first read, still on its way, subscribes when it answers `in`; otherwise (a tab taking over,
    // or a lock granted after that read) a fresh read does.
    if (this.view.read !== 'loading') this.doRead();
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
    this.schedule?.stop();
    this.schedule = null;
  }

  // Reads.

  private readIfPolling(): void {
    if (this.polls && !this.gone && !this.stopped) this.doRead();
  }

  private async readOnce(): Promise<void> {
    const sentAt = this.d.now();
    const res = await this.d.backend.roomState(this.d.code);
    const receivedAt = this.d.now();
    if (this.stopped) return;
    this.polls = roomStatePolls(res, this.polls);
    if (!res.ok) {
      if (res.error === 'too_fast' || res.error === 'banned') this.set({ read: res.error });
      else if (this.view.read === 'loading') this.set({ read: 'failed' });
      return;
    }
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
      if (read.kicked) this.marker(false);
      else if (!this.rejoinTried && this.markerSet()) {
        this.rejoinTried = true;
        const j = await this.join();
        if (!j.ok) this.marker(false);
      }
      return;
    }
    const state = read.state;
    this.d.clock.sample(state.now, sentAt, receivedAt);
    this.marker(true);
    const prevRound = this.state?.round?.round ?? null;
    this.state = state;
    const live = (state.round?.round ?? null) === prevRound ? this.view.live : new Map<string, number>();
    this.set({ read, live });
    if (!this.held) {
      this.reload.read(state, this.d.me, false);
      return;
    }
    if (this.busRoom !== state.id) this.subscribe(state.id);
    this.afterIn(state);
  }

  /** The deadline timer and the reload rule, after an `in` read in the lock holder. */
  private afterIn(state: RoomState): void {
    const open = this.openRound();
    this.schedule?.deadline(open === null ? null : open.deadline);
    const forfeit = this.reload.read(state, this.d.me, true);
    if (forfeit === null) return;
    this.set({ forfeited: forfeit });
    void this.d.backend.roomSubmit(this.d.code, forfeit, 'forfeit').then(() => this.refresh());
  }

  private setGone(): void {
    this.gone = true;
    this.polls = false;
    this.state = null;
    this.closeBus();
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
        if (n === this.sub) this.readIfPolling();
      },
      live: (p) => {
        if (n !== this.sub) return;
        const m = liveAccepted(p, this.openRound());
        if (m === null || m.uid === this.d.me) return;
        const live = new Map(this.view.live);
        live.set(m.uid, m.score);
        this.set({ live });
      },
      react: (p) => {
        if (n !== this.sub || this.state === null) return;
        const m = reactAccepted(p, this.state.members.map((x) => x.userId));
        if (m !== null && this.gate.allow(m.uid, this.d.now())) this.showReact(m.uid, m.r);
      },
      presence: (uids) => {
        if (n === this.sub) this.set({ online: new Set(uids) });
      },
      status: (up) => {
        if (n !== this.sub) return;
        this.schedule?.busUp(up);
        this.set({ liveOff: !up });
        if (up) {
          this.everUp = true;
          this.backoff = RESUBSCRIBE_MS;
        } else if (!this.everUp) this.resubscribeLater(roomId);
      },
    });
  }

  /** A subscription that never came up is tried again (a refusal and a connection error look alike). */
  private resubscribeLater(roomId: string): void {
    if (this.resubTimer !== null) return;
    const wait = this.backoff;
    this.backoff = Math.min(this.backoff * 2, RESUBSCRIBE_MAX_MS);
    const n = this.sub;
    this.resubTimer = this.d.setTimeout(() => {
      this.resubTimer = null;
      if (n === this.sub && this.held && !this.stopped && this.state?.id === roomId) this.subscribe(roomId);
    }, wait);
  }

  /** Never waits: a Realtime close can take seconds on a dead socket. */
  private closeBus(): void {
    this.sub++;
    if (this.resubTimer !== null) this.d.clearTimeout(this.resubTimer);
    this.resubTimer = null;
    const bus = this.bus;
    this.bus = null;
    this.busRoom = null;
    bus?.close();
    if (this.view.online.size > 0) this.set({ online: new Set() });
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

  private readonly onPageHide = (): void => {
    if (!this.held || this.stopped || this.state === null) return;
    void this.d.backend.roomAct(this.d.code, { kind: 'leave' }, { keepalive: true });
    this.closeBus();
  };

  private readonly onPageShow = (e: Event): void => {
    // Back from the back-forward cache after the pagehide's leave: read, and rejoin by the marker.
    if ((e as PageTransitionEvent).persisted) {
      this.rejoinTried = false;
      this.refresh();
    }
  };

  // State.

  private marker(on: boolean): void {
    try {
      if (on) this.d.session?.setItem(roomMarkerKey(this.d.code), '1');
      else this.d.session?.removeItem(roomMarkerKey(this.d.code));
    } catch {
      // No storage: no rejoin by itself.
    }
  }

  private markerSet(): boolean {
    try {
      return this.d.session?.getItem(roomMarkerKey(this.d.code)) === '1';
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

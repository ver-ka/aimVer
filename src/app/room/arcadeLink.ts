// The room's side of an arcade run: RoomArena makes one per arcade session. It posts the run's sends
// as attack rows, feeds the rows aimed at this player to the session, keeps the attack target on the
// chosen mode, and ends a knockout survivor's run once everyone else is out.
//
// Rules it keeps (the arcade rooms spec, and its task 12 rulings):
// - Sends post in seq order, one at a time: room_attack refuses a seq not above the sender's highest,
//   so two in flight could commit the higher first and lose the lower. A refused or failed post is
//   dropped, never retried, and the next one goes.
// - Every fetched row is fed on every poll, sorted by sender then seq. The control drops a seq it has
//   already logged, and a row it ignored (the countdown) must be fed again once the clock runs.
// - The stop (last standing) only in knockout, alive, once every other roster player is out (has a
//   result), and only while the run is more than LAST_STAND_CUTOFF_MS from its end: near the end an
//   early-submitting survivor is listed out too, and the judge would void the stop. Alive at the end
//   ranks the same. stop() ends the session inside the call (its onEnd runs there), so the link does
//   nothing after it.
// - A live ko is any member's unsigned broadcast, so it hides a player from targeting for at most
//   KO_TRUST_MS, once per player; only room_arcade's `out` (stored results) hides them for good.
// - No read or post holds up the next for more than LINK_TIMEOUT_MS: one that hangs never blocks the
//   later ones. A read's late answer still applies when it comes (a player whose reads take 3 to 5 s
//   still logs the rows aimed at them in time), unless a newer read's answer was applied first: rows
//   are only ever added, so that one carried all of its rows. A timed-out post is a send lost, as a
//   failed one is (its answer carries nothing to apply).
// - The control is called from timers, the bus and a read's answer, never from inside a frame.
// - Once disposed every call is a no-op and late answers are ignored.

import type { AttackRow, Backend } from '../../account/backend';
import type { ArcadeControl } from '../../game/session';
import type { LiveArcade } from '../../rooms/live';
import { chooseTarget, type TargetMode } from '../../rooms/targeting';
import type { ArcadeWin, Send } from '../../sim';
import type { Arcade } from '../../sim/arcade/layer';

/** New sends are posted and the target kept current this often. */
export const PUMP_MS = 100;
/** The rows aimed at this player are read this often while the run's clock runs (and on each attack ping). */
export const ARCADE_POLL_MS = 1500;
/** settle() waits at most this long for the posts still queued. */
export const ATTACK_SETTLE_MS = 2000;
/** No last-standing stop this close to the run's end: the run plays out instead. */
export const LAST_STAND_CUTOFF_MS = 5000;
/** How long a live ko (unconfirmed by `out`) hides a player from targeting, at most, once per player. */
export const KO_TRUST_MS = 3000;
/** A room_arcade read or room_attack post with no answer by then no longer holds up the next: a post is given up; a read's answer still applies when it comes. */
export const LINK_TIMEOUT_MS = 3000;

/** `p`, or a rejection once LINK_TIMEOUT_MS passes first; the timer goes either way. */
function timed<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), LINK_TIMEOUT_MS);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** This player's own live arcade data: hp (knockout only, whole, never 0 while alive) and ko. */
export function liveArcadeOf(state: Pick<Arcade, 'health' | 'over'>, win: ArcadeWin): LiveArcade {
  return win === 'knockout' ? { hp: Math.ceil(state.health), ko: state.over } : { ko: state.over };
}

/** The others' live broadcasts as the room holds them now: scores, and hp and ko by user id. */
export interface ArcadeLiveData {
  live: ReadonlyMap<string, number>;
  liveArcade: ReadonlyMap<string, LiveArcade>;
}

export interface ArcadeLinkOptions {
  backend: Pick<Backend, 'roomAttack' | 'roomArcade'>;
  roomId: string;
  round: number;
  me: string;
  /** The round's roster, user ids by slot. */
  roster: readonly string[];
  win: ArcadeWin;
  /** The run's planned length. */
  durationMs: number;
  control: ArcadeControl;
  /** The roster players out so far (results stored), each time more are. */
  onOut(out: ReadonlySet<string>): void;
  /** The others' live data, read at each pump for targeting. */
  live?(): ArcadeLiveData;
  /** This player's own hp and ko, at the first pump and whenever they change, for the live broadcast. */
  onSelf?(a: LiveArcade): void;
  /** Math.random unless given (tests seed it). */
  random?(): number;
  /** Milliseconds for the live ko's trust window: performance.now unless given (tests set it). */
  clock?(): number;
}

const NO_LIVE: ArcadeLiveData = { live: new Map(), liveArcade: new Map() };

type ArcadeRead = Awaited<ReturnType<Backend['roomArcade']>>;

export class ArcadeLink {
  private readonly slot: number;
  private readonly random: () => number;
  private readonly clock: () => number;
  private dead = false;
  /** The link has called stop(): nothing more is read or fed. */
  private stopped = false;
  private timers: ReturnType<typeof setInterval>[] = [];
  private current: TargetMode = 'random';
  /** The draw random mode (and attackers with no attacker) picks with; drawn again after each new send. */
  private roll: number;
  /** How many of the run's sends have been queued; the queue; whether one is being posted. */
  private cursor = 0;
  private readonly queue: Send[] = [];
  private sending = false;
  /** settle() calls waiting for the queue to empty. */
  private readonly waiters = new Set<() => void>();
  /** The read in flight, and the one queued behind it. */
  private polling: Promise<void> | null = null;
  private queued: Promise<void> | null = null;
  private out: ReadonlySet<string> = new Set();
  /** Reads issued so far, and the latest one whose answer was applied: an older answer that comes after it is dropped. */
  private reads = 0;
  private applied = 0;
  private lastAttacker: number | null = null;
  private reported: LiveArcade | null = null;
  /** When the link first saw a live ko for each player not yet out: the start of their one trust window. */
  private readonly koSince = new Map<string, number>();
  /** The targeting sets, rebuilt only when `out` or the live arcade map changes, or a trusted live ko's window ends (`until`). */
  private sets: { out: ReadonlySet<string>; arcade: ReadonlyMap<string, LiveArcade>; until: number; skip: ReadonlySet<string>; hp: ReadonlyMap<string, number> } | null = null;

  constructor(private readonly o: ArcadeLinkOptions) {
    this.slot = o.roster.indexOf(o.me);
    this.random = o.random ?? Math.random;
    this.clock = o.clock ?? (() => performance.now());
    this.roll = this.random();
  }

  get mode(): TargetMode {
    return this.current;
  }

  /** The timers: a pump every PUMP_MS, and a read every ARCADE_POLL_MS while the run's clock runs; a read at once when it already runs. */
  start(): void {
    if (this.dead || this.timers.length > 0) return;
    this.timers.push(
      setInterval(() => this.pump(), PUMP_MS),
      // No row exists before go (room_attack refuses it), and none matters once the run is over.
      setInterval(() => {
        if (this.o.control.now() >= 0) void this.poll();
      }, ARCADE_POLL_MS),
    );
    this.pump();
    // A late lock-in opens after go: the rows aimed at it meanwhile are read at once, not a poll later.
    if (this.o.control.now() >= 0) void this.poll();
  }

  /** Queues the run's new sends and posts the next, reports this player's own live data, then keeps the target current. */
  pump(): void {
    if (this.dead) return;
    const fresh = this.collect();
    this.drain();
    this.report();
    // random picks again after each send
    if (fresh) this.roll = this.random();
    this.retarget();
  }

  /** Keys 1 to 4: the new mode's target at once. */
  setMode(m: TargetMode): void {
    if (this.dead) return;
    this.current = m;
    this.retarget();
  }

  /**
   * Reads the rows aimed at this player and who is out, feeds every row, and stops a last standing
   * knockout run. At most one read in flight and one queued: a call meanwhile shares the queued one.
   */
  poll(): Promise<void> {
    if (this.dead || this.stopped) return Promise.resolve();
    if (this.polling === null) {
      this.polling = this.read().finally(() => {
        this.polling = null;
      });
      return this.polling;
    }
    this.queued ??= this.polling.then(() => {
      this.queued = null;
      return this.poll();
    });
    return this.queued;
  }

  /** Waits for the posts still queued (the run's last sends included), at most ATTACK_SETTLE_MS. Call it before the submit. */
  settle(): Promise<void> {
    if (this.dead) return Promise.resolve();
    this.collect();
    this.drain();
    if (!this.sending && this.queue.length === 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        this.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ATTACK_SETTLE_MS);
      this.waiters.add(done);
    });
  }

  /** Stops the timers and drops the queue; late answers are ignored and every later call does nothing. A waiting settle resolves. */
  dispose(): void {
    if (this.dead) return;
    this.dead = true;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.queue.length = 0;
    this.idle();
  }

  // Sends.

  /** Queues the sends the run has made since the last look; true when there were any. */
  private collect(): boolean {
    const sends = this.o.control.state.sends;
    if (this.cursor >= sends.length) return false;
    while (this.cursor < sends.length) this.queue.push(sends[this.cursor++]);
    return true;
  }

  /** Posts the next queued send when none is in flight. */
  private drain(): void {
    while (!this.dead && !this.sending) {
      const s = this.queue.shift();
      if (s === undefined) {
        this.idle();
        return;
      }
      const to = this.o.roster[s.to];
      // the sim sends only to another roster slot; anything else is not posted
      if (to === undefined || s.to === this.slot) continue;
      this.sending = true;
      let p: Promise<unknown>;
      try {
        p = timed(this.o.backend.roomAttack(this.o.roomId, this.o.round, { to, seq: s.seq, kind: s.kind, level: s.level, sentMs: s.sentMs }));
      } catch (e) {
        p = Promise.reject(e);
      }
      // refused, failed or timed out: dropped, never retried; the next one goes either way
      void p
        .catch(() => undefined)
        .then(() => {
          this.sending = false;
          this.drain();
        });
    }
  }

  /** The queue is empty: every settle waiting resolves. */
  private idle(): void {
    for (const w of [...this.waiters]) w();
  }

  // This player's own live data.

  private report(): void {
    const st = this.o.control.state;
    const hp = this.o.win === 'knockout' ? Math.ceil(st.health) : undefined;
    const r = this.reported;
    if (r !== null && r.hp === hp && r.ko === st.over) return;
    this.reported = liveArcadeOf(st, this.o.win);
    this.o.onSelf?.(this.reported);
  }

  // Targeting.

  /**
   * Skipped: the out (stored results), for good, and a live ko inside its trust window (KO_TRUST_MS
   * from when the link first saw a ko for that player, once per player). Live hp by user id.
   */
  private targetSets(data: ArcadeLiveData): { skip: ReadonlySet<string>; hp: ReadonlyMap<string, number> } {
    const now = this.clock();
    const c = this.sets;
    if (c !== null && c.out === this.out && c.arcade === data.liveArcade && now < c.until) return c;
    const skip = new Set(this.out);
    const hp = new Map<string, number>();
    let until = Infinity;
    for (const [uid, a] of data.liveArcade) {
      if (a.ko === true && !this.out.has(uid)) {
        let since = this.koSince.get(uid);
        if (since === undefined) {
          since = now;
          this.koSince.set(uid, now);
        }
        const end = since + KO_TRUST_MS;
        if (now < end) {
          skip.add(uid);
          if (end < until) until = end;
        }
      }
      if (a.hp !== undefined) hp.set(uid, a.hp);
    }
    this.sets = { out: this.out, arcade: data.liveArcade, until, skip, hp };
    return this.sets;
  }

  /**
   * Aims at the mode's choice when it differs from the current target. The control ignores it before
   * the clock starts (state.target is unchanged), so the next pump tries again: that sets the first target.
   */
  private retarget(): void {
    const { control, roster, win } = this.o;
    const st = control.state;
    if (this.stopped || st.over || st.stopped) return;
    const data = this.o.live?.() ?? NO_LIVE;
    const { skip, hp } = this.targetSets(data);
    const roll = this.roll;
    const want = chooseTarget(this.current, { me: this.slot, roster, out: skip, live: data.live, hp, lastAttacker: this.lastAttacker, win, random: () => roll });
    if (want !== null && want !== st.target) control.target(want);
  }

  // Reads.

  /**
   * One room_arcade read; never rejects. It holds the poll until its answer is applied, or for at most
   * LINK_TIMEOUT_MS: past that the next read may go, and this one's answer still applies when it comes.
   */
  private async read(): Promise<void> {
    const id = ++this.reads;
    let answered: Promise<void>;
    try {
      answered = this.o.backend.roomArcade(this.o.roomId, this.o.round).then(
        (res) => this.answer(id, res),
        // a read that did not work out: the next one catches up
        () => undefined,
      );
    } catch {
      return;
    }
    try {
      await timed(answered);
    } catch {
      // no answer yet: the poll is released, and the answer applies when it comes
    }
  }

  /**
   * Read `id`'s answer, in time or late. Dropped once the link is disposed or stopped (no longer this
   * run's), and when a newer read's answer was applied first: rows are only ever added, so that one
   * carried every row of this one, and this one's last attacker is older. Answers therefore apply in
   * the order their reads went out.
   */
  private answer(id: number, res: ArcadeRead): void {
    if (this.dead || this.stopped || !res.ok || id < this.applied) return;
    this.applied = id;
    this.take(res.data.attacks, res.data.out);
  }

  private take(attacks: readonly AttackRow[], out: readonly string[]): void {
    const { control, roster, me } = this.o;
    // Every row from another roster player, by sender slot then seq; the latest to land is the last attacker.
    const rows: { from: number; a: AttackRow }[] = [];
    let latest: { from: number; atMs: number } | null = null;
    for (const a of attacks) {
      const from = roster.indexOf(a.from);
      if (from < 0 || from === this.slot) continue;
      rows.push({ from, a });
      if (latest === null || a.atMs >= latest.atMs) latest = { from, atMs: a.atMs };
    }
    rows.sort((x, y) => x.from - y.from || x.a.seq - y.a.seq);
    for (const { from, a } of rows) {
      control.incoming({ from, seq: a.seq, kind: a.kind, level: a.level, sentMs: a.sentMs });
      if (this.dead) return;
    }
    this.lastAttacker = latest === null ? null : latest.from;

    const more = out.filter((u) => u !== me && roster.includes(u) && !this.out.has(u));
    if (more.length > 0) {
      this.out = new Set([...this.out, ...more]);
      this.o.onOut(this.out);
      if (this.dead) return;
    }
    this.lastStanding();
  }

  /** Knockout, alive, every other roster player out, the clock running and the end more than LAST_STAND_CUTOFF_MS away: stop. */
  private lastStanding(): void {
    const { control, roster, me, win, durationMs } = this.o;
    const st = control.state;
    if (win !== 'knockout' || this.stopped || st.over || st.stopped) return;
    for (const u of roster) if (u !== me && !this.out.has(u)) return;
    const t = control.now();
    if (t < 0 || t >= durationMs - LAST_STAND_CUTOFF_MS) return;
    this.stopped = true;
    control.stop();
    // stop() has ended the session and run its onEnd inside this call: nothing more here.
  }
}

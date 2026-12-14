import { describe, expect, it } from 'vitest';
import { ATTACK_KINDS, EV_INCOMING, EV_STOP, LogWriter, replay, replayRun, unpackIncoming, type ArcadeWin, type Incoming, type Level, type RunLog, type RunResult } from '../sim';
import { STANDING_ALIVE } from '../sim/arcade/tuning';
import type { RoomAttackOf } from '../server/store';
import { STOP_SKEW_MS, VICTIM_EARLY_MS, VICTIM_WINDOW_MS, arcadeVerdict, type ArcadeRows } from './arcadeVerdict';
import { arcadeRunCfg, scriptedArcadeRun, type Arrival } from './testing';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';
/** Someone off the roster. */
const D = '00000000-0000-4000-8000-00000000000d';
const ROSTER = [A, B, C] as const;
const LEN = 30000;
/** How long after its send a sender's row is inserted. */
const INSERT_MS = 60;
/** How long before it is logged a victim's row was inserted. */
const FETCH_MS = 400;

type Played = { log: RunLog; result: RunResult };
type Results = ArcadeRows['results'];

/** When `play` changes the target: sends before it go to the next slot, after it to the slot after next. */
const RETARGET_AT = 10000;

/**
 * A live gridshot run of roster slot `slot` of ROSTER (scriptedArcadeRun) with `arrivals`, changing
 * the target at RETARGET_AT unless `retarget` is false, and stopping at `stopAt` if given.
 */
function play(o: { win?: ArcadeWin; slot?: number; arrivals?: readonly Arrival[]; stopAt?: number | null; retarget?: boolean } = {}): Played {
  const { win = 'score', slot = 0, arrivals = [], stopAt = null, retarget = true } = o;
  const targets = retarget ? [[RETARGET_AT, (slot + 2) % ROSTER.length] as const] : [];
  return scriptedArcadeRun(arcadeRunCfg('gridshot', LEN, 7, win, slot, ROSTER.length), { arrivals, targets, stopAt });
}

const meOf = (p: Played): string => ROSTER[p.log.cfg.arcade!.slot];

/** The incoming events `p` logged, with their times. */
function incomingsOf(p: Played): Arrival[] {
  const out: Arrival[] = [];
  for (let i = 0; i < p.log.n; i++) if (p.log.kind[i] === EV_INCOMING) out.push({ t: p.log.t[i], a: unpackIncoming(p.log.dx[i], p.log.dy[i])! });
  return out;
}

/** The rows an honest round holds for `p`'s player: one per send of its replay, inserted INSERT_MS after it, and one per incoming it logged, inserted FETCH_MS before. */
function rowsOf(p: Played): { sent: RoomAttackOf[]; received: RoomAttackOf[] } {
  const me = meOf(p);
  const sent = replayRun(p.log).arcade!.sends.map((s) => ({ from: me, to: ROSTER[s.to], seq: s.seq, kind: s.kind, level: s.level, sentMs: s.sentMs, atMs: s.sentMs + INSERT_MS }));
  const received = incomingsOf(p).map(({ t, a }) => ({ from: ROSTER[a.from], to: me, seq: a.seq, kind: a.kind, level: a.level, sentMs: a.sentMs, atMs: t - FETCH_MS }));
  return { sent, received };
}

const judge = (p: Played, attacks: readonly RoomAttackOf[], results: Results = []) => arcadeVerdict(p.log, meOf(p), ROSTER, { attacks: [...attacks], results }, p.result.endedAtMs);

const arrive = (t: number, from: number, seq: number, kind: Incoming['kind'], level: Level): Arrival => ({ t, a: { from, seq, kind, level, sentMs: t - 200 } });

/** A's attacks: from B and C; the last one lands within 5 s of the end, so its row is not required. */
const A_ARRIVALS: readonly Arrival[] = [arrive(3000, 1, 1, 'tiny', 1), arrive(9000, 2, 1, 'drift', 2), arrive(16000, 1, 2, 'rush', 1), arrive(29000, 2, 2, 'fog', 1)];
/** Rows between B and C, which A's judging never reads. B's seqs run across targets: 1 and 2 went to A. */
const OTHERS: readonly RoomAttackOf[] = [
  { from: B, to: C, seq: 3, kind: 'mirror', level: 2, sentMs: 5000, atMs: 5050 },
  { from: C, to: B, seq: 3, kind: 'shrink', level: 1, sentMs: 7000, atMs: 7050 },
];

describe('arcadeVerdict', { timeout: 60000 }, () => {
  const honest = play({ arrivals: A_ARRIVALS });
  const { sent, received } = rowsOf(honest);
  const all = [...sent, ...received, ...OTHERS];
  const endedAt = honest.result.endedAtMs;

  /** `all` with the row matching `pick` replaced by `f` of it (removed when `f` gives null). */
  const edited = (pick: (r: RoomAttackOf) => boolean, f: (r: RoomAttackOf) => RoomAttackOf | null): RoomAttackOf[] => {
    expect(all.filter(pick)).toHaveLength(1);
    return all.flatMap((r) => (pick(r) ? (f(r) === null ? [] : [f(r)!]) : [r]));
  };

  it('the honest run sends to both other players and logs every arrival', () => {
    expect(new Set(sent.map((r) => r.to))).toEqual(new Set([B, C]));
    expect(sent.length).toBeGreaterThanOrEqual(3);
    expect(received).toHaveLength(A_ARRIVALS.length);
    expect(endedAt).toBe(LEN);
  });

  it('honest sender and victim pass', () => {
    expect(judge(honest, all)).toBeNull();
    // In any order the rows come in.
    expect(judge(honest, [...all].reverse())).toBeNull();
  });

  it('a send with no row passes', () => {
    expect(judge(honest, edited((r) => r === sent[0], () => null))).toBeNull();
    expect(judge(honest, [...received, ...OTHERS])).toBeNull();
  });

  it("a row with no matching send voids 'attacks': a wrong kind, a wrong level, a wrong target and a wrong sentMs", () => {
    const row = sent[0];
    const mine = (r: RoomAttackOf) => r === row;
    expect(judge(honest, edited(mine, (r) => ({ ...r, kind: ATTACK_KINDS.find((k) => k !== r.kind)! })))).toBe('attacks');
    expect(judge(honest, edited(mine, (r) => ({ ...r, level: ((r.level % 4) + 1) as Level })))).toBe('attacks');
    expect(judge(honest, edited(mine, (r) => ({ ...r, to: r.to === B ? C : B })))).toBe('attacks');
    expect(judge(honest, edited(mine, (r) => ({ ...r, sentMs: r.sentMs + 1 })))).toBe('attacks');
    // A seq the replay never sent.
    const next = Math.max(...sent.map((r) => r.seq)) + 1;
    expect(judge(honest, [...all, { ...row, seq: next }])).toBe('attacks');
  });

  it("an incoming event with no matching row voids 'attacks'", () => {
    const row = received[0];
    const it0 = (r: RoomAttackOf) => r === row;
    expect(judge(honest, edited(it0, () => null))).toBe('attacks');
    expect(judge(honest, edited(it0, (r) => ({ ...r, kind: ATTACK_KINDS.find((k) => k !== r.kind)! })))).toBe('attacks');
    expect(judge(honest, edited(it0, (r) => ({ ...r, level: ((r.level % 4) + 1) as Level })))).toBe('attacks');
    expect(judge(honest, edited(it0, (r) => ({ ...r, sentMs: r.sentMs + 1 })))).toBe('attacks');
    // The row is another sender's, or the sender's row of that seq went to someone else.
    expect(judge(honest, edited(it0, (r) => ({ ...r, from: C, seq: 9 })))).toBe('attacks');
    expect(judge(honest, edited(it0, (r) => ({ ...r, to: C })))).toBe('attacks');
    // The late arrival, whose row is not required, must still match when it was logged.
    const late = received[received.length - 1];
    expect(late.atMs + VICTIM_WINDOW_MS).toBeGreaterThan(endedAt);
    expect(judge(honest, edited((r) => r === late, (r) => ({ ...r, level: ((r.level % 4) + 1) as Level })))).toBe('attacks');
    expect(judge(honest, edited((r) => r === late, () => null))).toBe('attacks');
  });

  it('one row never matches two incoming events', () => {
    const twice = play({ arrivals: [A_ARRIVALS[0], { ...A_ARRIVALS[0], t: 3800 }] });
    const rows = rowsOf(twice);
    expect(rows.received).toHaveLength(2);
    expect(judge(twice, [...rows.sent, rows.received[0]])).toBe('attacks');
  });

  it("a row aimed at me that never appears voids 'attacks' when atMs + 5000 ≤ endedAtMs, and passes when later", () => {
    const unseen = (atMs: number): RoomAttackOf => ({ from: C, to: A, seq: 7, kind: 'blackout', level: 3, sentMs: atMs - 50, atMs });
    expect(judge(honest, [...all, unseen(endedAt - VICTIM_WINDOW_MS)])).toBe('attacks');
    expect(judge(honest, [...all, unseen(1000)])).toBe('attacks');
    expect(judge(honest, [...all, unseen(endedAt - VICTIM_WINDOW_MS + 1)])).toBeNull();
    expect(judge(honest, [...all, unseen(endedAt + 2000)])).toBeNull();
    // A row aimed at someone else is never required of me.
    expect(judge(honest, [...all, { ...unseen(1000), to: B }])).toBeNull();
  });

  it('an incoming logged 4.9 s after its row passes, 5.1 s fails', () => {
    const row = received[2];
    const t = A_ARRIVALS[2].t;
    const at = (atMs: number) => edited((r) => r === row, (r) => ({ ...r, atMs }));
    expect(judge(honest, at(t - 4900))).toBeNull();
    expect(judge(honest, at(t - VICTIM_WINDOW_MS))).toBeNull();
    expect(judge(honest, at(t - 5100))).toBe('attacks');
  });

  it("an incoming logged more than VICTIM_EARLY_MS before its row was inserted voids 'attacks': 1001 ms voids, 1000 ms passes", () => {
    expect(VICTIM_EARLY_MS).toBe(1000);
    const row = received[2];
    const t = A_ARRIVALS[2].t;
    const at = (atMs: number) => edited((r) => r === row, (r) => ({ ...r, atMs }));
    expect(judge(honest, at(t + 1001))).toBe('attacks');
    expect(judge(honest, at(t + VICTIM_EARLY_MS))).toBeNull();
    expect(judge(honest, at(t + 999))).toBeNull();
    // The late arrival, whose row is not required, is held to the same lower bound.
    const late = received[received.length - 1];
    const lateT = A_ARRIVALS[A_ARRIVALS.length - 1].t;
    expect(judge(honest, edited((r) => r === late, (r) => ({ ...r, atMs: lateT + 1001 })))).toBe('attacks');
    expect(judge(honest, edited((r) => r === late, (r) => ({ ...r, atMs: lateT + 1000 })))).toBeNull();
  });

  it("a victim who logs every row aimed at them at the first tick, before the rows existed, voids 'attacks' (the cheat picked which six to queue)", () => {
    // The review's proof of concept: 12 rows aimed at A, sent 5 s to 49 s every 4 s, from B and C in turn.
    const cfg = arcadeRunCfg('gridshot', 60000, 7, 'knockout', 0, ROSTER.length);
    const rows: RoomAttackOf[] = Array.from({ length: 12 }, (_, i) => {
      const sentMs = 5000 + i * 4000;
      return { from: ROSTER[1 + (i % 2)], to: A, seq: Math.floor(i / 2) + 1, kind: 'fog', level: 4, sentMs, atMs: sentMs + INSERT_MS };
    });
    const incomingOf = (r: RoomAttackOf): Incoming => ({ from: ROSTER.indexOf(r.from as (typeof ROSTER)[number]), seq: r.seq, kind: r.kind, level: r.level, sentMs: r.sentMs });
    const honestRun = scriptedArcadeRun(cfg, { arrivals: rows.map((r) => ({ t: Math.ceil((r.atMs + FETCH_MS) / 8) * 8, a: incomingOf(r) })) });
    const early = scriptedArcadeRun(cfg, { arrivals: rows.map((r) => ({ t: 8, a: incomingOf(r) })) });
    const data = { attacks: rows, results: [] };
    expect(arcadeVerdict(honestRun.log, A, ROSTER, data, honestRun.result.endedAtMs)).toBeNull();
    expect(arcadeVerdict(early.log, A, ROSTER, data, early.result.endedAtMs)).toBe('attacks');
  });

  describe('stop', () => {
    const STOP_AT = 20000;
    const stopped = play({ win: 'knockout', arrivals: A_ARRIVALS.slice(0, 3), stopAt: STOP_AT });
    const rows = rowsOf(stopped);
    const attacks = [...rows.sent, ...rows.received];
    const stopT = stopped.log.t[stopped.log.n - 1];
    const ok = (userId: string, standing: number | null) => ({ userId, status: 'ok' as const, standing });
    const out = (userId: string, status: 'void' | 'dnf') => ({ userId, status, standing: null });

    it('the run ends with its stop, alive', () => {
      expect(stopped.log.kind[stopped.log.n - 1]).toBe(EV_STOP);
      expect(stopT).toBe(STOP_AT);
      expect(stopped.result.standing).toBeGreaterThanOrEqual(STANDING_ALIVE);
    });

    it('stop passes when every other roster player has a result, the knocked-out at or before the stop, void and dnf as out', () => {
      expect(judge(stopped, attacks, [ok(B, 12000), ok(C, 15000)])).toBeNull();
      expect(judge(stopped, attacks, [ok(B, stopT), out(C, 'void')])).toBeNull();
      expect(judge(stopped, attacks, [out(B, 'dnf'), out(C, 'void')])).toBeNull();
      expect(judge(stopped, attacks, [out(B, 'dnf'), ok(C, 0)])).toBeNull();
    });

    it('stop fails when one has no result, or one survived (standing ≥ STANDING_ALIVE), or one was knocked out after the stop', () => {
      // "After the stop" is past the clock-skew tolerance, STOP_SKEW_MS.
      expect(judge(stopped, attacks, [ok(B, 12000)])).toBe('stop');
      expect(judge(stopped, attacks, [])).toBe('stop');
      expect(judge(stopped, attacks, [ok(B, 12000), ok(C, STANDING_ALIVE + 4200)])).toBe('stop');
      expect(judge(stopped, attacks, [ok(B, 12000), ok(C, STANDING_ALIVE)])).toBe('stop');
      expect(judge(stopped, attacks, [ok(B, stopT + STOP_SKEW_MS + 1), out(C, 'dnf')])).toBe('stop');
    });

    it('a knockout up to 3 s after the stop passes (clock skew), 3.001 s fails; a survivor fails at any time', () => {
      expect(STOP_SKEW_MS).toBe(3000);
      expect(judge(stopped, attacks, [ok(B, stopT + 1), out(C, 'dnf')])).toBeNull();
      expect(judge(stopped, attacks, [ok(B, stopT + 3000), out(C, 'dnf')])).toBeNull();
      expect(judge(stopped, attacks, [ok(B, stopT + 3001), out(C, 'dnf')])).toBe('stop');
      // A survivor's standing is never a knockout time, however early it would read.
      for (const s of [STANDING_ALIVE, STANDING_ALIVE + 1, STANDING_ALIVE + 10_000]) expect(judge(stopped, attacks, [ok(B, s), out(C, 'dnf')])).toBe('stop');
    });

    it("stop fails on an ok result with no standing (a survivor's or a score race's) or a non-finite one", () => {
      expect(judge(stopped, attacks, [ok(B, null), out(C, 'dnf')])).toBe('stop');
      expect(judge(stopped, attacks, [ok(B, Number.NaN), out(C, 'dnf')])).toBe('stop');
      expect(judge(stopped, attacks, [ok(B, Number.NEGATIVE_INFINITY), out(C, 'dnf')])).toBe('stop');
    });

    it("my own result or a stranger's never stands in for a roster player's", () => {
      expect(judge(stopped, attacks, [ok(B, 12000), out(A, 'void'), out(D, 'dnf')])).toBe('stop');
    });

    it('a run with no stop is never checked for one', () => {
      const ko = play({ win: 'knockout', arrivals: A_ARRIVALS.slice(0, 3) });
      expect(ko.log.kind[ko.log.n - 1]).not.toBe(EV_STOP);
      const r = rowsOf(ko);
      expect(judge(ko, [...r.sent, ...r.received], [])).toBeNull();
    });

    it("the sender and victim checks still hold on a stopped run, 'attacks' before 'stop'", () => {
      expect(judge(stopped, [...attacks, { ...rows.sent[0], seq: 999 }], [ok(B, 12000), ok(C, 15000)])).toBe('attacks');
      expect(judge(stopped, [...attacks, { ...rows.sent[0], seq: 999 }], [])).toBe('attacks');
    });
  });

  it('a forged row voids its sender, not the victim who played under it', () => {
    // B never retargets: every send of B's goes to C, so B's only row aimed at A is the forged one.
    const b = play({ slot: 1, retarget: false });
    const bRows = rowsOf(b);
    expect(bRows.sent.length).toBeGreaterThan(0);
    expect(bRows.sent.every((r) => r.to === C)).toBe(true);
    const forged: RoomAttackOf = { from: B, to: A, seq: 900, kind: 'blackout', level: 4, sentMs: 12000, atMs: 12000 + INSERT_MS };
    // A fetched the forged row and played under it.
    const a = play({ arrivals: [{ t: 12400, a: { from: 1, seq: 900, kind: 'blackout', level: 4, sentMs: 12000 } }] });
    expect(rowsOf(a).received).toEqual([forged].map((r) => ({ ...r, atMs: 12400 - FETCH_MS })));
    // A's own sends have no rows here (allowed), so nothing else is aimed at B.
    const rows = [...bRows.sent, forged];
    expect(judge(a, rows)).toBeNull();
    expect(judge(b, rows)).toBe('attacks');
    // Without the forged row, B is honest too.
    expect(judge(b, bRows.sent)).toBeNull();
  });
});

describe('arcadeVerdict: a late lock-in', () => {
  /** B's row aimed at A, inserted at 3000 into the round. */
  const ROW: RoomAttackOf = { from: B, to: A, seq: 1, kind: 'tiny', level: 1, sentMs: 2900, atMs: 3000 };
  /**
   * A's score race run (slot 0) as a session logs a late lock-in: a waiting move at 0, the first event
   * after 0 at `startT` (none when null), and the incoming of `logged` (ROW unless given) at `loggedAt` (never when null).
   */
  const judgeLate = (startT: number | null, loggedAt: number | null, rows: readonly RoomAttackOf[] = [ROW], logged: RoomAttackOf = ROW) => {
    const w = new LogWriter(arcadeRunCfg('gridshot', LEN, 7, 'score', 0, ROSTER.length));
    w.move(0, 3, 1);
    const evs: [number, () => void][] = [];
    if (startT !== null) evs.push([startT, () => w.move(startT, 4, -2)]);
    if (loggedAt !== null) evs.push([loggedAt, () => w.incoming(loggedAt, { from: 1, seq: logged.seq, kind: logged.kind, level: logged.level, sentMs: logged.sentMs })]);
    for (const [, f] of evs.sort((x, y) => x[0] - y[0])) f();
    const log = w.finish();
    return arcadeVerdict(log, A, ROSTER, { attacks: [...rows], results: [] }, replay(log).endedAtMs);
  };

  it('a row sent before a late start has 5 s from the start: logged at 13000 after a start at 9000 passes, at 14001 voids', () => {
    expect(judgeLate(9000, 13000)).toBeNull();
    expect(judgeLate(9000, 14000)).toBeNull();
    expect(judgeLate(9000, 14001)).toBe('attacks');
    // every incoming must still match a row exactly
    expect(judgeLate(9000, 13000, [{ ...ROW, sentMs: 2800 }])).toBe('attacks');
  });

  it('an early start keeps the old deadline: a row at 3000 logged at 8001 voids when the start is at or before 3000', () => {
    expect(judgeLate(1000, 8001)).toBe('attacks');
    expect(judgeLate(3000, 8001)).toBe('attacks');
    expect(judgeLate(1000, 8000)).toBeNull();
  });

  it('a late start never moves the lower bound: a row inserted at 12000 logged at 10999 voids, at 11000 passes', () => {
    const later: RoomAttackOf = { ...ROW, sentMs: 11900, atMs: 12000 };
    expect(judgeLate(9000, 10999, [later], later)).toBe('attacks');
    expect(judgeLate(9000, 11000, [later], later)).toBeNull();
    // ROW itself, logged right at the late start, is far above its bound.
    expect(judgeLate(9000, 9000)).toBeNull();
  });

  it('a required row never logged still voids, however late the start', () => {
    expect(judgeLate(9000, null)).toBe('attacks');
    expect(judgeLate(20000, null)).toBe('attacks');
  });

  it('a log with no event after 0 voids when a required row is unlogged; a row too late to be required passes', () => {
    expect(judgeLate(null, null)).toBe('attacks');
    expect(judgeLate(null, null, [{ ...ROW, atMs: LEN - VICTIM_WINDOW_MS + 1, sentMs: LEN - VICTIM_WINDOW_MS }])).toBeNull();
  });
});

describe("forged rows at the RPC's per-target cap: the victim's sender gate", () => {
  /**
   * The review's proof of concept: one sender forges level-4 fog rows at A at 2/s (the RPC's cap per
   * target), arriving 100 ms after their sentMs, for a 90 s knockout. The judge voids only the forger,
   * so the victim's run is what the gate (SENDER_GAP_MS, src/sim/arcade/layer.ts) has to protect.
   * Knocked out at, before the gate: gridshot 10452, precision 12972, flicks 48756. With it: gridshot
   * 41196; precision and flicks survive the cap.
   */
  const griefed = (drill: 'gridshot' | 'precision' | 'flicks') => {
    const cfg = arcadeRunCfg(drill, 90000, 7, 'knockout', 0, 2);
    const arrivals: Arrival[] = [];
    for (let i = 0; i < 170; i++) {
      const t = 1000 + i * 504; // about 2/s, on the 8 ms grid
      if (t < 90000) arrivals.push({ t, a: { from: 1, seq: i + 1, kind: 'fog', level: 4, sentMs: t - 100 } });
    }
    return scriptedArcadeRun(cfg, { arrivals }).result;
  };

  it('gridshot holds out at least twice as long as before the gate (36 s floor); precision and flicks reach 80 s', () => {
    const g = griefed('gridshot');
    expect(g.endedAtMs).toBeGreaterThanOrEqual(2 * 10452);
    expect(g.endedAtMs).toBeGreaterThanOrEqual(36000);
    for (const drill of ['precision', 'flicks'] as const) {
      const r = griefed(drill);
      expect(r.endedAtMs, drill).toBeGreaterThanOrEqual(80000);
    }
  });
});

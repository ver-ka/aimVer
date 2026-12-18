import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../rng';
import { TICK_MS, type ClassicDrill, type DrillId } from '../types';
import { Arcade } from './layer';
import { goldTarget, personalSeed, trackingGoldWindows } from './streams';
import {
  DESPERATE_HEALTH,
  DRAIN_START_PER_SEC,
  DRAIN_STEP_MS,
  DRAIN_STEP_PER_SEC,
  HEALTH,
  KO_LIFETIME_MS,
  LAND_DAMAGE_PER_LEVEL,
  MIN_WARN_MS,
  MISS_DAMAGE,
  OVERTIME_DAMAGE_MUL,
  POWER_WEIGHTS,
  PRESSURE_HEALTH,
  RUSH_LIFETIME_MS,
  SEND_HEAL,
  SENDER_GAP_MS,
  SHRINK_LIFETIME_MS,
  STANDING_ALIVE,
  TELEGRAPH_MS,
  TRACK_OFF_DPS,
  TRACK_OFF_GRACE_MS,
} from './tuning';
import { ATTACK_KINDS, POWER_UPS, attacksFor, type ArcadeWin, type AttackKind, type Incoming, type Level, type PowerUp, type Send } from './types';

type ClickDrill = Exclude<ClassicDrill, 'tracking'>;
interface Opts { seed?: number; slot?: number; roster?: number; win?: ArcadeWin; durationMs?: number }

const make = (drill: DrillId, o: Opts = {}): Arcade =>
  new Arcade({
    drill,
    seed: o.seed ?? 7,
    durationMs: o.durationMs ?? 60000,
    degPerCount: 0.022,
    arcade: { v: 1, win: o.win ?? 'score', slot: o.slot ?? 0, roster: o.roster ?? 2 },
  });

const atk = (kind: AttackKind, level: Level, sentMs: number, seq = 1, from = 1): Incoming => ({ from, seq, kind, level, sentMs });
const K = (kind: AttackKind): number => ATTACK_KINDS.indexOf(kind);

/** The spec's charge for the hit that makes the combo `c`: 1 + bonus (0 below 5, 1 at 5–9, 2 at 10–19, 3 at 20+). */
const charge = (c: number): number => 1 + (c >= 20 ? 3 : c >= 10 ? 2 : c >= 5 ? 1 : 0);

/** The first gold target id of a clicking drill. */
function goldId(seed: number, drill: ClickDrill): number {
  let id = 1;
  while (!goldTarget(seed, drill, id)) id++;
  return id;
}

/** A gridshot layer (made with `o`) whose first gold hit, made after `setup`, rolled `p`. `setup` must not fill the meter. */
function withPowerUp(p: PowerUp, setup: (a: Arcade) => void = () => {}, o: Opts = {}): { a: Arcade; seed: number } {
  for (let seed = 1; seed < 1000; seed++) {
    const a = make('gridshot', { ...o, seed });
    setup(a);
    a.hit(goldId(seed, 'gridshot'));
    if (a.lastPowerUp === p) return { a, seed };
  }
  throw new Error(`no seed rolls ${p}`);
}

/** A knockout layer. */
const ko = (drill: DrillId, o: Opts = {}): Arcade => make(drill, { ...o, win: 'knockout' });

/** Health one off-target tracking tick past the grace costs, and one tick of the first overtime drain. */
const OFF_TICK = (TRACK_OFF_DPS * TICK_MS) / 1000;
const DRAIN_TICK = (DRAIN_START_PER_SEC * TICK_MS) / 1000;

/** How many misses of `drill` (before overtime) leave health at or above `floor`, by the layer's own subtraction, and the health then. */
function missesDownTo(drill: ClickDrill, floor: number): { n: number; health: number } {
  let health = HEALTH;
  let n = 0;
  while (health - MISS_DAMAGE[drill] >= floor) {
    health -= MISS_DAMAGE[drill];
    n++;
  }
  return { n, health };
}

/** Misses of `drill` that take enough health to show a SEND_HEAL in full. */
const roomToHeal = (drill: ClickDrill): number => Math.ceil((SEND_HEAL + 1) / MISS_DAMAGE[drill]);

/** Drives `a` in fixed 2 ms ticks after run time `from`: each tick is `begin(T)` then `tickEnd(on)`. */
function ticker(a: Arcade, from = 0): { run: (on: boolean | null, ms: number) => void; now: () => number } {
  let T = from;
  return {
    run(on, ms) {
      for (let i = 0; i < ms / 2; i++) {
        T += 2;
        a.begin(T);
        a.tickEnd(on);
      }
    },
    now: () => T,
  };
}

describe('Arcade', () => {
  it('combo counts hits and a miss breaks it but keeps the charge', () => {
    const a = make('gridshot');
    for (let i = 0; i < 6; i++) a.hit(null);
    expect(a.combo).toBe(6);
    expect(a.meter).toBe(1 + 1 + 1 + 1 + 2 + 2);
    a.miss();
    expect(a.combo).toBe(0);
    expect(a.meter).toBe(8);
    expect(a.bestCombo).toBe(6);
    for (let i = 0; i < 3; i++) a.hit(null);
    expect(a.combo).toBe(3);
    expect(a.meter).toBe(11);
    expect(a.bestCombo).toBe(6);
  });

  it('a full meter sends to the current target with overflow carried', () => {
    const a = make('gridshot', { slot: 2, roster: 3 });
    expect(a.threshold).toBe(36);
    a.begin(1234.75);
    let total = 0;
    for (let c = 1; total + charge(c) < 36; c++) {
      a.hit(null);
      total += charge(c);
    }
    expect(a.sends).toHaveLength(0);
    a.hit(null);
    total += charge(a.combo);
    expect(a.sends).toHaveLength(1);
    expect(a.meter).toBe(total - 36);
    const s = a.sends[0];
    expect(s.to).toBe((2 + 1) % 3);
    expect(s.sentMs).toBe(Math.floor(1234.75));
    expect(s.seq).toBe(1);
    expect(attacksFor('gridshot')).toContain(s.kind);
    expect(a.counts.sends).toBe(1);
  });

  it("the attack kind is the personal stream's draw", () => {
    const kinds = (slot: number): AttackKind[] => {
      const a = make('flicks', { slot, roster: 4 });
      while (a.sends.length < 20) a.hit(null);
      return a.sends.map((s) => s.kind);
    };
    expect(kinds(1)).toEqual(kinds(1));
    expect(kinds(2)).not.toEqual(kinds(1));
    // One draw per kind pick from mulberry32(personalSeed(seed, slot)), nothing else in between.
    const r = mulberry32(personalSeed(7, 1));
    const list = attacksFor('flicks');
    expect(kinds(1)).toEqual(Array.from({ length: 20 }, () => list[Math.floor(r() * list.length)]));
  });

  it('level = combo tier plus banked comeback, capped at 4', () => {
    /** The send made by the flicks hit (threshold 15) that brings the combo to `c`, with `bank` attacks landed just before it. */
    const sendAt = (c: number, bank = 0): { send: Send; a: Arcade } => {
      const a = make('flicks');
      let s = 0;
      for (let i = 1; i <= c; i++) s += charge(i);
      // Pre-charge with hit, miss pairs (1 each) so the meter crosses exactly on the c-th hit of the streak.
      for (let i = 0; i < (15 - (s % 15)) % 15; i++) {
        a.hit(null);
        a.miss();
      }
      for (let i = 1; i < c; i++) a.hit(null);
      for (let i = 0; i < bank; i++) a.incoming(atk('fog', 1, 0, i + 1));
      a.begin(3000);
      expect(a.bank).toBe(bank);
      const before = a.sends.length;
      a.hit(null);
      expect(a.combo).toBe(c);
      expect(a.sends).toHaveLength(before + 1);
      return { send: a.sends[before], a };
    };
    expect(sendAt(9).send.level).toBe(1);
    expect(sendAt(10).send.level).toBe(2);
    expect(sendAt(25).send.level).toBe(3);
    expect(sendAt(31).send.level).toBe(4);
    const banked = sendAt(25, 2);
    expect(banked.send.level).toBe(4);
    expect(banked.a.bank).toBe(0);
    expect(sendAt(9, 2).send.level).toBe(3);

    // Three at once: two from slot 1 (the sender gate's most per sentMs) and one from slot 2.
    const capped = make('flicks', { roster: 3 });
    for (let i = 0; i < 3; i++) capped.incoming(atk('fog', 1, 0, i + 1, i < 2 ? 1 : 2));
    capped.begin(3000);
    expect(capped.counts.lands).toBe(3);
    expect(capped.bank).toBe(2);
  });

  it('an incoming attack waits in the queue and lands TELEGRAPH_MS after sentMs, or MIN_WARN_MS after arrival if later', () => {
    const a = make('gridshot');
    a.begin(1000);
    a.incoming(atk('tiny', 1, 500));
    expect(a.queue).toHaveLength(1);
    expect(a.queue[0].landAt).toBe(3500);
    a.begin(3499);
    expect(a.queue).toHaveLength(1);
    expect(a.counts.lands).toBe(0);
    expect(a.activeUntil[K('tiny')]).toBe(0);
    a.begin(3500);
    expect(a.queue).toHaveLength(0);
    expect(a.counts.lands).toBe(1);
    expect(a.activeUntil[K('tiny')]).toBe(3500 + 3000);

    // Arriving after its telegraph: lands MIN_WARN_MS after arrival.
    a.begin(10000);
    a.incoming(atk('fog', 2, 2000, 2));
    expect(a.queue[0].landAt).toBe(10000 + MIN_WARN_MS);
    a.begin(11002);
    expect(a.counts.lands).toBe(2);
    expect(a.activeUntil[K('fog')]).toBe(11000 + 4000);

    // Several due at once land in landAt order, not arrival order: the third active wins, the fourth is shrugged.
    const b = make('gridshot', { roster: 3 });
    b.incoming(atk('tiny', 4, 0, 1));
    b.incoming(atk('mirror', 4, 0, 2));
    b.begin(3000);
    b.incoming(atk('fog', 1, 2500, 3)); // arrives first, lands at 5500
    b.incoming(atk('blackout', 1, 1500, 1, 2)); // arrives second (from slot 2), lands at 4500
    b.begin(6000);
    expect(b.activeUntil[K('blackout')]).toBe(4500 + 2250);
    expect(b.activeUntil[K('fog')]).toBe(0);
    expect(b.counts.shrugs).toBe(1);

    // Ties land in arrival order.
    const c = make('gridshot');
    c.incoming(atk('tiny', 4, 0, 1));
    c.incoming(atk('rush', 4, 0, 2));
    c.begin(3000);
    c.incoming(atk('fog', 1, 2000, 3));
    c.incoming(atk('blackout', 1, 2000, 4));
    c.begin(5000);
    expect(c.activeUntil[K('fog')]).toBe(5000 + 3000);
    expect(c.activeUntil[K('blackout')]).toBe(0);
    expect(c.counts.shrugs).toBe(1);
  });

  it('a full meter with anything queued blocks the oldest instead of sending', () => {
    const a = make('flicks');
    a.incoming(atk('drift', 1, 0, 1));
    a.begin(3000);
    expect(a.bank).toBe(1);
    a.incoming(atk('tiny', 1, 3000, 2));
    a.incoming(atk('fog', 2, 3000, 3));
    expect(a.queue).toHaveLength(2);
    let total = 0;
    for (let c = 1; total + charge(c) < 15; c++) {
      a.hit(null);
      total += charge(c);
    }
    a.hit(null);
    total += charge(a.combo);
    expect(a.counts.blocks).toBe(1);
    expect(a.sends).toHaveLength(0);
    expect(a.queue).toHaveLength(1);
    expect(a.queue[0].kind).toBe('fog');
    expect(a.meter).toBe(total - 15);
    expect(a.bank).toBe(1); // only a send empties the bank
  });

  it('landing opens the window for its level; the same kind extends to the later end', () => {
    const a = make('gridshot', { roster: 3 });
    a.begin(2000);
    a.incoming(atk('tiny', 2, 2000)); // lands at 5000, ends at 9000
    a.begin(2500);
    a.incoming(atk('tiny', 1, 2500, 1, 2)); // from slot 2: lands at 5500, would end at 8500
    a.begin(3000);
    a.incoming(atk('tiny', 4, 3000, 2)); // lands at 6000, ends at 12000
    a.begin(5000);
    expect(a.activeUntil[K('tiny')]).toBe(9000);
    a.begin(5500);
    expect(a.counts.lands).toBe(2);
    expect(a.activeUntil[K('tiny')]).toBe(9000);
    a.begin(6000);
    expect(a.activeUntil[K('tiny')]).toBe(12000);

    for (const [level, ms] of [[1, 3000], [2, 4000], [3, 5000], [4, 6000]] as const) {
      for (const [kind, scale] of [['drift', 1], ['mirror', 0.5], ['blackout', 0.75]] as const) {
        const b = make('gridshot');
        b.incoming(atk(kind, level, 0));
        b.begin(3000);
        expect(b.activeUntil[K(kind)]).toBe(3000 + ms * scale);
      }
    }

    const m = make('gridshot');
    m.incoming(atk('mirror', 1, 0));
    m.begin(3000);
    expect(m.activeUntil[K('mirror')]).toBe(3000 + 1500);
    expect(m.mirrored()).toBe(true);
    m.begin(4499);
    expect(m.mirrored()).toBe(true);
    m.begin(4500);
    expect(m.mirrored()).toBe(false);
    expect(m.activeUntil[K('mirror')]).toBe(0);
  });

  it('the fourth distinct active attack is shrugged; the seventh queued is shrugged on arrival; extending an active kind is not', () => {
    // Each from its own roster slot, so the sender gate lets every one through.
    const a = make('gridshot', { roster: 8 });
    a.incoming(atk('tiny', 4, 0, 1, 1));
    a.incoming(atk('mirror', 4, 0, 1, 2));
    a.incoming(atk('fog', 4, 0, 1, 3));
    a.begin(3000);
    expect(a.counts.lands).toBe(3);
    a.incoming(atk('drift', 1, 0, 1, 4)); // late: lands at 4000
    a.begin(4000);
    expect(a.counts.shrugs).toBe(1);
    expect(a.counts.lands).toBe(3);
    expect(a.activeUntil[K('drift')]).toBe(0);
    a.incoming(atk('tiny', 1, 0, 1, 5)); // late: lands at 5000
    a.begin(5000);
    expect(a.counts.shrugs).toBe(1);
    expect(a.counts.lands).toBe(4);

    for (let from = 1; from <= 6; from++) a.incoming(atk('rush', 1, 5000, 2, from));
    expect(a.queue).toHaveLength(6);
    expect(a.counts.shrugs).toBe(1);
    a.incoming(atk('rush', 1, 5000, 1, 7));
    expect(a.queue).toHaveLength(6);
    expect(a.counts.shrugs).toBe(2);
  });

  it('an attack arriving after its telegraph lands MIN_WARN_MS after it arrives, and can be blocked in that window', () => {
    expect(MIN_WARN_MS).toBe(1000);
    const a = make('flicks');
    a.begin(10000);
    a.incoming(atk('fog', 2, 2000));
    expect(a.queue[0].landAt).toBe(10000 + MIN_WARN_MS);
    a.begin(10999);
    expect(a.counts.lands).toBe(0);
    expect(a.queue).toHaveLength(1);
    // A full meter inside the warning blocks it.
    while (a.counts.blocks === 0) a.hit(null);
    expect(a.queue).toHaveLength(0);
    expect(a.sends).toHaveLength(0);
    a.begin(11000);
    expect(a.counts.lands).toBe(0);
    expect(a.activeUntil[K('fog')]).toBe(0);

    // Unblocked, it lands at arrival + MIN_WARN_MS.
    const b = make('gridshot');
    b.begin(10000);
    b.incoming(atk('fog', 2, 2000));
    b.begin(10999);
    expect(b.counts.lands).toBe(0);
    b.begin(11000);
    expect(b.counts.lands).toBe(1);
    expect(b.activeUntil[K('fog')]).toBe(11000 + 4000);
  });

  it('an attack arriving early still lands TELEGRAPH_MS after sentMs; the later of the two always wins', () => {
    const a = make('gridshot');
    a.begin(1000);
    a.incoming(atk('tiny', 1, 500, 1));
    expect(a.queue[0].landAt).toBe(500 + TELEGRAPH_MS);
    // Arriving exactly MIN_WARN_MS before its telegraph ends: both read the same.
    const b = make('gridshot');
    b.begin(4000);
    b.incoming(atk('tiny', 1, 2000, 1));
    expect(b.queue[0].landAt).toBe(5000);
    // One ms later, the warning wins.
    const c = make('gridshot');
    c.begin(4001);
    c.incoming(atk('tiny', 1, 2000, 1));
    expect(c.queue[0].landAt).toBe(5001);
  });

  it('the sender gate: two rows per sentMs, then nothing from that sender until SENDER_GAP_MS after the last one it let through', () => {
    expect(SENDER_GAP_MS).toBe(1000);
    // A third row at the same sentMs is shrugged on arrival (a double sends two).
    const a = make('gridshot');
    a.incoming(atk('tiny', 1, 0, 1));
    a.incoming(atk('fog', 1, 0, 2));
    expect(a.queue).toHaveLength(2);
    a.incoming(atk('drift', 1, 0, 3));
    expect(a.queue).toHaveLength(2);
    expect(a.counts.shrugs).toBe(1);

    // 999 ms after the last accepted one is shrugged; 1000 ms after is accepted.
    const b = make('gridshot');
    b.incoming(atk('tiny', 1, 2000, 1));
    b.incoming(atk('fog', 1, 2999, 2));
    expect(b.queue).toHaveLength(1);
    expect(b.counts.shrugs).toBe(1);
    b.incoming(atk('fog', 1, 3000, 3));
    expect(b.queue).toHaveLength(2);
    expect(b.queue[1].sentMs).toBe(3000);
    // The gate keys on the last accepted row, not the last shrugged one, and a row sent earlier than it is shrugged.
    b.incoming(atk('rush', 1, 3999, 4));
    b.incoming(atk('rush', 1, 2500, 5));
    expect(b.queue).toHaveLength(2);
    expect(b.counts.shrugs).toBe(3);
    b.incoming(atk('rush', 1, 4000, 6));
    expect(b.queue).toHaveLength(3);
    // A pair at one sentMs after a single one: the second at that sentMs is still allowed.
    b.incoming(atk('mirror', 1, 4000, 7));
    expect(b.queue).toHaveLength(4);
    b.incoming(atk('mirror', 1, 4000, 8));
    expect(b.queue).toHaveLength(4);
    expect(b.counts.shrugs).toBe(4);

    // Shrugged by the gate: never queued, never landed, no damage, no bank.
    const k = ko('gridshot');
    k.incoming(atk('tiny', 4, 0, 1));
    k.incoming(atk('fog', 4, 0, 2));
    k.incoming(atk('drift', 4, 0, 3));
    k.begin(3000);
    expect(k.counts.lands).toBe(2);
    expect(k.activeUntil[K('drift')]).toBe(0);
    expect(k.health).toBe(HEALTH - 2 * 4 * LAND_DAMAGE_PER_LEVEL);
  });

  it('the sender gate keeps each sender apart', () => {
    const a = make('gridshot', { roster: 3 });
    a.incoming(atk('tiny', 1, 1000, 1, 1));
    a.incoming(atk('fog', 1, 1000, 1, 2));
    a.incoming(atk('rush', 1, 1000, 2, 1));
    a.incoming(atk('drift', 1, 1000, 2, 2));
    expect(a.queue).toHaveLength(4);
    a.incoming(atk('mirror', 1, 1500, 3, 1));
    expect(a.counts.shrugs).toBe(1);
    // Slot 2's gate is untouched by slot 1's rows.
    a.incoming(atk('mirror', 1, 2000, 3, 2));
    expect(a.queue).toHaveLength(5);
    expect(a.queue[4].from).toBe(2);
    expect(a.counts.shrugs).toBe(1);
    // A sender off the roster is malformed (the log's shape rules refuse it): ignored, not counted.
    a.incoming(atk('mirror', 1, 9000, 1, 3));
    a.incoming(atk('mirror', 1, 9000, 1, -1));
    expect(a.queue).toHaveLength(5);
    expect(a.counts.shrugs).toBe(1);
  });

  it('shield absorbs the next landing; cleanse empties active and queued; double sends twice with consecutive seqs; focus keeps the combo through misses for FOCUS_MS', () => {
    // Shield: a shrug does not use it up; the next real landing (extending an active kind) does.
    // Each from its own roster slot, so the sender gate lets every one through.
    const { a: s } = withPowerUp(
      'shield',
      (a) => {
        a.incoming(atk('tiny', 4, 0, 1, 1));
        a.incoming(atk('mirror', 4, 0, 1, 2));
        a.incoming(atk('fog', 4, 0, 1, 3));
        a.begin(3000);
      },
      { roster: 8 },
    );
    expect(s.shield).toBe(true);
    s.incoming(atk('drift', 1, 0, 1, 4)); // late: lands at 4000
    s.begin(4000);
    expect(s.counts.shrugs).toBe(1);
    expect(s.shield).toBe(true);
    s.incoming(atk('tiny', 1, 0, 1, 5)); // lands at 5000
    s.begin(5000);
    expect(s.counts.absorbs).toBe(1);
    expect(s.counts.lands).toBe(3);
    expect(s.shield).toBe(false);
    s.incoming(atk('tiny', 4, 0, 1, 6)); // lands at 6000
    s.begin(6000);
    expect(s.counts.lands).toBe(4);
    expect(s.activeUntil[K('tiny')]).toBe(6000 + 6000); // landed MIN_WARN_MS after its arrival at 5000

    // Cleanse.
    const { a: c } = withPowerUp('cleanse', (a) => {
      a.incoming(atk('tiny', 2, 0, 1));
      a.incoming(atk('mirror', 2, 0, 2));
      a.begin(3000);
      a.incoming(atk('fog', 1, 3000, 3));
      expect(a.queue).toHaveLength(1);
      expect(a.mirrored()).toBe(true);
    });
    expect(c.queue).toHaveLength(0);
    expect(Array.from(c.activeUntil)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(c.mirrored()).toBe(false);

    // Double: an identical copy with the next seq, drawing nothing from the personal stream.
    const { a: d, seed } = withPowerUp('double');
    expect(d.doubleNext).toBe(true);
    d.begin(2500.5);
    while (d.sends.length === 0) d.hit(null);
    expect(d.sends).toHaveLength(2);
    expect(d.sends[0].seq).toBe(1);
    expect(d.sends[1]).toEqual({ ...d.sends[0], seq: 2 });
    expect(d.doubleNext).toBe(false);
    expect(d.counts.sends).toBe(2);
    while (d.sends.length === 2) d.hit(null);
    expect(d.sends).toHaveLength(3);
    expect(d.sends[2].seq).toBe(3);
    const r = mulberry32(personalSeed(seed, 0));
    r(); // the power-up roll
    const list = attacksFor('gridshot');
    expect(d.sends[0].kind).toBe(list[Math.floor(r() * list.length)]);
    expect(d.sends[2].kind).toBe(list[Math.floor(r() * list.length)]);

    // Focus.
    const { a: f } = withPowerUp('focus', (a) => a.begin(1000));
    expect(f.focusUntil).toBe(1000 + 6000);
    for (let i = 0; i < 11; i++) f.hit(null);
    expect(f.combo).toBe(12);
    f.begin(6999);
    f.miss();
    f.miss();
    expect(f.combo).toBe(12);
    expect(f.counts.breaks).toBe(0);
    f.begin(7000);
    f.miss();
    expect(f.combo).toBe(0);
    expect(f.counts.breaks).toBe(1);
  });

  it('a gold hit rolls a power-up from the personal stream with calm weights, or pressure weights after two lands in ten seconds', () => {
    const N = 2000;
    /** N gold hits at time `at`, after `lands` attacks landed at 3000. */
    const rolls = (drill: ClickDrill, win: ArcadeWin, lands: number, at: number): { n: Record<PowerUp, number>; a: Arcade } => {
      const seed = 11;
      const a = make(drill, { seed, win });
      for (let i = 0; i < lands; i++) a.incoming(atk(ATTACK_KINDS[i], 1, 0, i + 1));
      a.begin(3000);
      expect(a.counts.lands).toBe(lands);
      a.begin(at);
      const id = goldId(seed, drill);
      const n: Record<PowerUp, number> = { shield: 0, cleanse: 0, double: 0, focus: 0, big: 0, heal: 0 };
      for (let i = 0; i < N; i++) {
        a.hit(id);
        n[a.lastPowerUp as PowerUp]++;
      }
      return { n, a };
    };
    const near = (n: Record<PowerUp, number>, w: Record<PowerUp, number>): void => {
      let total = 0;
      for (const p of POWER_UPS) total += w[p];
      for (const p of POWER_UPS) expect(Math.abs(n[p] / N - w[p] / total), p).toBeLessThanOrEqual(0.03);
    };

    const calm = rolls('gridshot', 'score', 0, 3000);
    near(calm.n, POWER_WEIGHTS.calm);
    expect(calm.n.heal).toBe(0);
    // A gold hit still counts as a hit.
    expect(calm.a.combo).toBe(N);
    expect(calm.a.counts.golds).toBe(N);

    near(rolls('gridshot', 'knockout', 2, 3000).n, POWER_WEIGHTS.pressure);
    // Score race never rolls heal, even under pressure; clusters never rolls big.
    const scorePressure = rolls('gridshot', 'score', 2, 3000).n;
    near(scorePressure, { ...POWER_WEIGHTS.pressure, heal: 0 });
    expect(scorePressure.heal).toBe(0);
    const clusters = rolls('clusters', 'score', 0, 3000).n;
    near(clusters, { ...POWER_WEIGHTS.calm, big: 0 });
    expect(clusters.big).toBe(0);

    // Heal only rolls under pressure: two lands within the last 10 s, not one, not 10 s ago.
    expect(rolls('gridshot', 'knockout', 2, 12999).n.heal).toBeGreaterThan(0);
    expect(rolls('gridshot', 'knockout', 2, 13000).n.heal).toBe(0);
    expect(rolls('gridshot', 'knockout', 1, 3000).n.heal).toBe(0);
  });

  it('spawnRule reflects active attacks and big', () => {
    const land = (a: Arcade, kind: AttackKind): void => {
      a.incoming(atk(kind, 4, 0));
      a.begin(3000);
    };

    const none = make('gridshot');
    expect(none.spawnRule()).toEqual({ sizeMul: 1, shrinkTo: null, lifetimeMs: null, moveDegPerSec: null });
    expect(none.spawnRule()).toBe(none.spawnRule());

    const tiny = make('gridshot');
    land(tiny, 'tiny');
    expect(tiny.spawnRule()).toEqual({ sizeMul: 0.6, shrinkTo: null, lifetimeMs: null, moveDegPerSec: null });
    expect(tiny.liveSizeMul()).toBe(0.6);

    const { a: big } = withPowerUp('big', (a) => land(a, 'tiny'));
    expect(big.bigUntil).toBe(3000 + 5000);
    expect(big.spawnRule().sizeMul).toBe(0.6 * 1.35);
    expect(big.liveSizeMul()).toBe(0.6 * 1.35);
    big.begin(8000);
    expect(big.spawnRule().sizeMul).toBe(0.6);

    const shrink = make('gridshot');
    land(shrink, 'shrink');
    expect(shrink.spawnRule()).toEqual({ sizeMul: 1, shrinkTo: 0.4, lifetimeMs: 1500, moveDegPerSec: null });
    // Rush, arriving at 3000 past its telegraph, lands MIN_WARN_MS later.
    shrink.incoming(atk('rush', 4, 0, 2));
    shrink.begin(3999);
    expect(shrink.spawnRule().lifetimeMs).toBe(1500);
    shrink.begin(4000);
    expect(shrink.spawnRule()).toEqual({ sizeMul: 1, shrinkTo: 0.4, lifetimeMs: 1200, moveDegPerSec: null });

    const rush = make('gridshot');
    land(rush, 'rush');
    expect(rush.spawnRule()).toEqual({ sizeMul: 1, shrinkTo: null, lifetimeMs: 1200, moveDegPerSec: null });

    const drift = make('gridshot');
    land(drift, 'drift');
    expect(drift.spawnRule()).toEqual({ sizeMul: 1, shrinkTo: null, lifetimeMs: null, moveDegPerSec: 12 });
    drift.begin(9000);
    expect(drift.spawnRule()).toEqual({ sizeMul: 1, shrinkTo: null, lifetimeMs: null, moveDegPerSec: null });

    // Tracking and clusters scale live targets instead.
    for (const drill of ['tracking', 'clusters'] as const) {
      const a = make(drill);
      land(a, 'tiny');
      expect(a.spawnRule()).toEqual({ sizeMul: 1, shrinkTo: null, lifetimeMs: null, moveDegPerSec: null });
      expect(a.liveSizeMul()).toBe(0.6);
    }
  });

  it('tracking: 250 ms on target is one combo step; 400 ms off breaks it; a gold window collects after 600 ms on target', () => {
    const a = make('tracking', { durationMs: 60000 });
    let T = 0;
    const ticks = (on: boolean, ms: number): void => {
      for (let i = 0; i < ms / 2; i++) {
        T += 2;
        a.begin(T);
        a.tickEnd(on);
      }
    };
    ticks(true, 248);
    expect(a.combo).toBe(0);
    ticks(true, 2);
    expect(a.combo).toBe(1);
    expect(a.meter).toBe(1);
    // On-target time accumulates across short gaps.
    ticks(true, 150);
    ticks(false, 300);
    ticks(true, 98);
    expect(a.combo).toBe(1);
    ticks(true, 2);
    expect(a.combo).toBe(2);
    // 400 ms off in a row breaks the combo and resets the accumulator.
    ticks(true, 200);
    ticks(false, 398);
    expect(a.combo).toBe(2);
    ticks(false, 2);
    expect(a.combo).toBe(0);
    ticks(false, 1000);
    ticks(true, 248);
    expect(a.combo).toBe(0);
    ticks(true, 2);
    expect(a.combo).toBe(1);

    // The first gold window: isGold ignores the id, and 600 ms on target inside it collects it.
    const w = trackingGoldWindows(7, 60000);
    while (T + 2 < w[0]) ticks(false, 2);
    expect(a.isGold(1)).toBe(false);
    ticks(true, 300);
    expect(a.isGold(1)).toBe(true);
    expect(a.isGold(99)).toBe(true);
    ticks(false, 100);
    ticks(true, 298);
    expect(a.counts.golds).toBe(0);
    expect(a.lastPowerUp).toBeNull();
    expect(a.isGold(1)).toBe(true);
    ticks(true, 2);
    expect(a.counts.golds).toBe(1);
    expect(a.lastPowerUp).not.toBeNull();
    expect(a.isGold(1)).toBe(false);
    ticks(true, 1000);
    expect(a.counts.golds).toBe(1);
  });

  it('tracking under focus: an off stretch changes nothing while focus lasts, and breaks on the first tick at or after focusUntil', () => {
    // A tracking layer held on target from the start until its first gold window rolls focus.
    let a: Arcade | null = null;
    let T = 0;
    for (let seed = 1; seed < 200 && a === null; seed++) {
      const b = make('tracking', { seed, durationMs: 60000 });
      T = 0;
      while (b.counts.golds === 0) {
        T += 2;
        b.begin(T);
        b.tickEnd(true);
      }
      if (b.lastPowerUp === 'focus') a = b;
    }
    if (a === null) throw new Error('no seed rolls focus on tracking');
    const t = a;
    const ticks = (on: boolean, ms: number): void => {
      for (let i = 0; i < ms / 2; i++) {
        T += 2;
        t.begin(T);
        t.tickEnd(on);
      }
    };
    expect(t.focusUntil).toBe(T + 6000);

    // (b) Off for 500 ms inside focus, then back on: the combo and the step accumulator both survive.
    const combo0 = t.combo;
    while (t.combo === combo0) ticks(true, 2); // a step just landed: the accumulator is 0
    const combo = t.combo;
    ticks(true, 100);
    ticks(false, 500);
    expect(t.combo).toBe(combo);
    ticks(true, 148); // 248 ms on target since the last step
    expect(t.combo).toBe(combo);
    ticks(true, 2); // 250 ms
    expect(t.combo).toBe(combo + 1);
    expect(t.combo).toBeGreaterThanOrEqual(10);

    // (a) Off from here past focusUntil: no break before it, one break on the first tick at or after it.
    const breaks = t.counts.breaks;
    while (T + 2 < t.focusUntil) ticks(false, 2);
    expect(T + 2).toBe(t.focusUntil);
    expect(t.combo).toBe(combo + 1);
    expect(t.counts.breaks).toBe(breaks);
    ticks(false, 2); // T === focusUntil
    expect(t.combo).toBe(0);
    expect(t.counts.breaks).toBe(breaks + 1);
    ticks(false, 1000);
    expect(t.counts.breaks).toBe(breaks + 1);
  });

  it('setTarget() changes the slot; an own slot or one out of range is ignored', () => {
    const a = make('flicks', { slot: 1, roster: 4 });
    expect(a.target).toBe(2);
    a.setTarget(3);
    expect(a.target).toBe(3);
    for (const bad of [1, 4, -1, 1.5, NaN]) a.setTarget(bad);
    expect(a.target).toBe(3);
    a.setTarget(0);
    expect(a.target).toBe(0);
    while (a.sends.length === 0) a.hit(null);
    expect(a.sends[0].to).toBe(0);
  });

  it('counts.breaks counts a combo of 10+ breaking; counts.tierUps counts crossing 5, 10, 20, 30', () => {
    const a = make('gridshot');
    for (let i = 0; i < 4; i++) a.hit(null);
    expect(a.tier).toBe(0);
    a.hit(null);
    expect(a.tier).toBe(1);
    expect(a.counts.tierUps).toBe(1);
    for (let i = 0; i < 4; i++) a.hit(null);
    a.miss(); // combo 9
    expect(a.counts.breaks).toBe(0);
    expect(a.tier).toBe(0);
    for (let i = 0; i < 10; i++) a.hit(null);
    expect(a.tier).toBe(2);
    expect(a.counts.tierUps).toBe(3);
    a.miss(); // combo 10
    expect(a.counts.breaks).toBe(1);
    for (let i = 0; i < 30; i++) a.hit(null);
    expect(a.tier).toBe(4);
    expect(a.counts.tierUps).toBe(7);
    for (let i = 0; i < 10; i++) a.hit(null);
    expect(a.counts.tierUps).toBe(7);
    a.miss();
    expect(a.counts.breaks).toBe(2);
    a.miss();
    expect(a.counts.breaks).toBe(2);

    // A tracking break counts too.
    const t = make('tracking');
    let T = 0;
    for (let i = 0; i < 1250; i++) {
      T += 2;
      t.begin(T);
      t.tickEnd(true);
    }
    expect(t.combo).toBe(10);
    for (let i = 0; i < 200; i++) {
      T += 2;
      t.begin(T);
      t.tickEnd(false);
    }
    expect(t.combo).toBe(0);
    expect(t.counts.breaks).toBe(1);
  });
});

describe('Arcade knockout', () => {
  it("misses cost the drill's damage", () => {
    for (const drill of ['gridshot', 'precision', 'flicks'] as const) {
      const dmg = MISS_DAMAGE[drill];
      const a = ko(drill);
      expect(a.health).toBe(HEALTH);
      a.miss();
      expect(a.health).toBeCloseTo(HEALTH - dmg, 9);
      a.miss();
      expect(a.health).toBeCloseTo(HEALTH - 2 * dmg, 9);
      expect(a.over).toBe(false);
    }
    // Score race has no health to lose.
    const s = make('flicks');
    for (let i = 0; i < 20; i++) s.miss();
    expect(s.health).toBe(HEALTH);
    expect(s.over).toBe(false);
  });

  it('tracking off target costs TRACK_OFF_DPS after a TRACK_OFF_GRACE_MS grace', () => {
    const a = ko('tracking');
    const t = ticker(a);
    t.run(false, TRACK_OFF_GRACE_MS);
    expect(a.health).toBe(HEALTH);
    t.run(false, 1000);
    expect(Math.abs(a.health - (HEALTH - TRACK_OFF_DPS))).toBeLessThanOrEqual(OFF_TICK);
    // Back on target starts a new grace.
    t.run(true, 2);
    const h = a.health;
    t.run(false, TRACK_OFF_GRACE_MS);
    expect(a.health).toBe(h);
    t.run(false, 2);
    expect(a.health).toBeCloseTo(h - OFF_TICK, 9);

    const s = make('tracking');
    ticker(s).run(false, 5000);
    expect(s.health).toBe(HEALTH);
  });

  it('a landed attack costs 3 × level; a shrugged or absorbed one costs nothing', () => {
    for (const level of [1, 2, 3, 4] as const) {
      const a = ko('gridshot');
      a.incoming(atk('drift', level, 0));
      a.begin(3000);
      expect(a.health).toBe(100 - 3 * level);
    }

    // Each from its own roster slot, so the sender gate lets every one through.
    const s = ko('gridshot', { roster: 8 });
    s.incoming(atk('tiny', 4, 0, 1, 1));
    s.incoming(atk('mirror', 4, 0, 1, 2));
    s.incoming(atk('fog', 4, 0, 1, 3));
    s.begin(3000);
    expect(s.health).toBe(64);
    s.incoming(atk('drift', 4, 0, 1, 4)); // late: lands at 4000
    s.begin(4000);
    expect(s.counts.shrugs).toBe(1);
    expect(s.health).toBe(64);

    const { a: sh } = withPowerUp('shield', () => {}, { win: 'knockout' });
    sh.incoming(atk('tiny', 4, 0, 1));
    sh.begin(3000);
    expect(sh.counts.absorbs).toBe(1);
    expect(sh.health).toBe(100);
    sh.incoming(atk('tiny', 4, 3000, 2));
    sh.begin(6000);
    expect(sh.counts.lands).toBe(1);
    expect(sh.health).toBe(88);

    // Score race: landings cost nothing.
    const r = make('gridshot');
    r.incoming(atk('drift', 4, 0));
    r.begin(3000);
    expect(r.counts.lands).toBe(1);
    expect(r.health).toBe(100);
  });

  it('a send or a block heals SEND_HEAL; heal adds 25; health never exceeds 100', () => {
    const lost = roomToHeal('flicks') * MISS_DAMAGE.flicks;
    const s = ko('flicks');
    for (let i = 0; i < roomToHeal('flicks'); i++) s.miss();
    expect(s.health).toBeCloseTo(HEALTH - lost, 9);
    while (s.sends.length === 0) s.hit(null);
    expect(s.health).toBeCloseTo(HEALTH - lost + SEND_HEAL, 9);

    const b = ko('flicks');
    for (let i = 0; i < roomToHeal('flicks'); i++) b.miss();
    b.incoming(atk('tiny', 1, 0)); // waits for 3000; no begin, so it stays queued
    while (b.counts.blocks === 0) b.hit(null);
    expect(b.sends).toHaveLength(0);
    expect(b.health).toBeCloseTo(HEALTH - lost + SEND_HEAL, 9);

    const full = ko('flicks');
    while (full.sends.length === 0) full.hit(null);
    expect(full.health).toBe(100);

    // Heal rolls only under pressure: here, attacks landed within the last 10 s.
    // Each from its own roster slot, so the sender gate lets every one through.
    const { a: h } = withPowerUp('heal', (a) => {
      a.incoming(atk('tiny', 4, 0, 1, 1));
      a.incoming(atk('mirror', 4, 0, 1, 2));
      a.incoming(atk('fog', 4, 0, 1, 3));
      a.begin(3000);
      expect(a.health).toBe(64);
    }, { win: 'knockout', roster: 8 });
    expect(h.health).toBe(89);
    const { a: c } = withPowerUp('heal', (a) => {
      a.incoming(atk('tiny', 1, 0, 1));
      a.incoming(atk('fog', 1, 0, 2));
      a.begin(3000);
      expect(a.health).toBe(94);
    }, { win: 'knockout' });
    expect(c.health).toBe(100);
  });

  it('a fill heals once: a double sends twice and heals SEND_HEAL', () => {
    const misses = roomToHeal('gridshot');
    const lost = misses * MISS_DAMAGE.gridshot;
    const { a: d } = withPowerUp('double', (a) => {
      for (let i = 0; i < misses; i++) a.miss();
    }, { win: 'knockout' });
    expect(d.health).toBeCloseTo(HEALTH - lost, 9);
    while (d.sends.length === 0) d.hit(null);
    expect(d.sends).toHaveLength(2);
    expect(d.health).toBeCloseTo(HEALTH - lost + SEND_HEAL, 9);
  });

  it('focus: misses cost no health', () => {
    const { a: f } = withPowerUp('focus', (a) => a.begin(1000), { win: 'knockout' });
    f.begin(6999);
    for (let i = 0; i < 5; i++) f.miss();
    expect(f.health).toBe(HEALTH);
    f.begin(7000);
    f.miss();
    expect(f.health).toBeCloseTo(HEALTH - MISS_DAMAGE.gridshot, 9);
  });

  it('focus holds off tracking off-target damage, but not the overtime drain', () => {
    // A knockout tracking layer held on target from the start until its first gold window rolls focus.
    let a: Arcade | null = null;
    let T = 0;
    for (let seed = 1; seed < 200 && a === null; seed++) {
      const b = ko('tracking', { seed });
      T = 0;
      while (b.counts.golds === 0) {
        T += 2;
        b.begin(T);
        b.tickEnd(true);
      }
      if (b.lastPowerUp === 'focus') a = b;
    }
    if (a === null) throw new Error('no seed rolls focus on tracking');
    const t = a;
    const tk = ticker(t, T);
    expect(t.health).toBe(HEALTH);
    tk.run(false, 1000);
    expect(t.health).toBe(HEALTH);
    while (tk.now() + 2 < t.focusUntil) tk.run(false, 2);
    expect(t.health).toBe(HEALTH);
    tk.run(false, 100); // from focusUntil on: 50 off-target ticks
    expect(t.health).toBeCloseTo(HEALTH - 50 * OFF_TICK, 9);

    // Overtime from 1000 in a 2 s round: focus stops neither the drain (1 s of it) nor anything but misses.
    const { a: g } = withPowerUp('focus', (b) => b.begin(1000), { win: 'knockout', durationMs: 2000 });
    expect(g.focusUntil).toBe(7000);
    ticker(g, 1000).run(null, 1000);
    expect(g.health).toBeCloseTo(HEALTH - DRAIN_START_PER_SEC, 9);
    g.miss();
    expect(g.health).toBeCloseTo(HEALTH - DRAIN_START_PER_SEC, 9);
  });

  it('overtime from durationMs / 2 multiplies damage by OVERTIME_DAMAGE_MUL and drains, rising every DRAIN_STEP_MS', () => {
    const md = MISS_DAMAGE.gridshot;
    const m = ko('gridshot', { durationMs: 90000 });
    m.begin(44998);
    m.miss();
    expect(m.health).toBeCloseTo(HEALTH - md, 9);
    m.begin(45000);
    m.miss();
    expect(m.health).toBeCloseTo(HEALTH - md - md * OVERTIME_DAMAGE_MUL, 9);

    const land = 2 * LAND_DAMAGE_PER_LEVEL;
    const l = ko('gridshot', { durationMs: 90000, roster: 3 });
    l.incoming(atk('tiny', 2, 41998, 1)); // lands at 44998
    l.incoming(atk('fog', 2, 42000, 1, 2)); // from slot 2 (the sender gate keeps slot 1's rows 1 s apart): lands at 45000
    l.begin(44998);
    expect(l.health).toBeCloseTo(HEALTH - land, 9);
    l.begin(45000);
    expect(l.health).toBeCloseTo(HEALTH - land - land * OVERTIME_DAMAGE_MUL, 9);

    // Tracking in a 2 s round, off target from 1000: the grace drains only, then off-target damage (multiplied) and the drain each tick.
    const tr = ko('tracking', { durationMs: 2000 });
    const tt = ticker(tr, 998);
    const grace = (TRACK_OFF_GRACE_MS / TICK_MS) * DRAIN_TICK;
    tt.run(false, TRACK_OFF_GRACE_MS);
    expect(tr.health).toBeCloseTo(HEALTH - grace, 9);
    tt.run(false, 100);
    expect(tr.health).toBeCloseTo(HEALTH - grace - 50 * (OFF_TICK * OVERTIME_DAMAGE_MUL + DRAIN_TICK), 9);

    // The drain in a 90 s round, idle: none before 45 s, then DRAIN_START_PER_SEC, rising by DRAIN_STEP_PER_SEC each DRAIN_STEP_MS.
    const step = DRAIN_STEP_MS / 1000;
    const d = ko('gridshot', { durationMs: 90000 });
    const t = ticker(d);
    t.run(null, 44998);
    expect(d.health).toBe(HEALTH);
    t.run(null, DRAIN_STEP_MS);
    expect(Math.abs(d.health - (HEALTH - step * DRAIN_START_PER_SEC))).toBeLessThanOrEqual(0.05);
    t.run(null, DRAIN_STEP_MS);
    expect(Math.abs(d.health - (HEALTH - step * DRAIN_START_PER_SEC - step * (DRAIN_START_PER_SEC + DRAIN_STEP_PER_SEC)))).toBeLessThanOrEqual(0.05);

    // Score race: no doubling, no drain, never over.
    const s = make('gridshot', { durationMs: 90000 });
    const st = ticker(s);
    st.run(null, 89998);
    s.miss();
    expect(s.health).toBe(100);
    expect(s.over).toBe(false);
  });

  it('health 0 sets over', () => {
    const a = ko('flicks');
    const { n, health } = missesDownTo('flicks', Number.MIN_VALUE);
    for (let i = 0; i < n; i++) a.miss();
    expect(a.health).toBe(health);
    expect(a.health).toBeGreaterThan(0);
    expect(a.over).toBe(false);
    a.miss();
    expect(a.health).toBe(0);
    expect(a.over).toBe(true);

    // Tracking off target from the start: the grace, then all its health at TRACK_OFF_DPS.
    const at = TRACK_OFF_GRACE_MS + (HEALTH / TRACK_OFF_DPS) * 1000;
    const t = ko('tracking', { durationMs: 600000 });
    const tk = ticker(t);
    while (!t.over && tk.now() < at + 1000) tk.run(false, 2);
    expect(t.over).toBe(true);
    expect(t.health).toBe(0);
    expect(tk.now()).toBeGreaterThanOrEqual(at - 2);
    expect(tk.now()).toBeLessThanOrEqual(at + 2);
  });

  it('standing: knockout ranks the alive by health and the knocked out by time; score race has none', () => {
    // Seven misses, then 381 drained ticks: health in hundredths, rounded (a fraction of a hundredth is left over).
    const a = ko('gridshot', { durationMs: 90000 });
    for (let i = 0; i < 7; i++) a.miss();
    ticker(a, 44998).run(null, 762);
    const h = HEALTH - 7 * MISS_DAMAGE.gridshot - 381 * DRAIN_TICK;
    expect(a.health).toBeCloseTo(h, 9);
    expect(a.standing(90000)).toBe(STANDING_ALIVE + Math.round(h * 100));
    expect(ko('gridshot').standing(90000)).toBe(STANDING_ALIVE + HEALTH * 100);

    const k = ko('flicks');
    while (!k.over) k.miss();
    expect(k.standing(41234)).toBe(41234);

    const s = make('gridshot');
    for (let i = 0; i < 12; i++) s.miss();
    expect(s.standing(41234)).toBeUndefined();
  });

  it('knockout targets get KO_LIFETIME_MS; rush shortens it; score race has none', () => {
    for (const drill of ['gridshot', 'precision', 'flicks'] as const) {
      expect(ko(drill).spawnRule()).toEqual({ sizeMul: 1, shrinkTo: null, lifetimeMs: KO_LIFETIME_MS[drill], moveDegPerSec: null });
      expect(make(drill).spawnRule().lifetimeMs).toBeNull();
    }
    expect(RUSH_LIFETIME_MS).toBeLessThan(KO_LIFETIME_MS.gridshot);
    const r = ko('gridshot');
    r.incoming(atk('rush', 1, 0));
    r.begin(3000);
    expect(r.spawnRule().lifetimeMs).toBe(RUSH_LIFETIME_MS);
    r.begin(6000);
    expect(r.spawnRule().lifetimeMs).toBe(KO_LIFETIME_MS.gridshot);

    const s = ko('flicks');
    s.incoming(atk('shrink', 1, 0));
    s.begin(3000);
    expect(s.spawnRule()).toEqual({ sizeMul: 1, shrinkTo: 0.4, lifetimeMs: Math.min(SHRINK_LIFETIME_MS, KO_LIFETIME_MS.flicks), moveDegPerSec: null });

    // Tracking has no spawned targets to give a lifetime.
    expect(ko('tracking').spawnRule().lifetimeMs).toBeNull();
  });

  it('stop() sets stopped', () => {
    const a = ko('gridshot');
    expect(a.stopped).toBe(false);
    a.miss();
    a.stop();
    expect(a.stopped).toBe(true);
    expect(a.over).toBe(false);
    expect(a.standing(50000)).toBe(STANDING_ALIVE + Math.round((HEALTH - MISS_DAMAGE.gridshot) * 100));
  });

  it('under 35 health in knockout every send is +1 level, added with banked comeback before the cap', () => {
    /** The first send's level after `misses` misses, then `lands` level-1 attacks landing, then hits until the meter fills. */
    const firstSend = (drill: ClickDrill, win: ArcadeWin, misses: number, lands = 0): Level => {
      const a = make(drill, { win });
      for (let i = 0; i < misses; i++) a.miss();
      for (let i = 0; i < lands; i++) a.incoming(atk(ATTACK_KINDS[i], 1, 0, i + 1));
      a.begin(3000);
      expect(a.bank).toBe(lands);
      while (a.sends.length === 0) a.hit(null);
      return a.sends[0].level;
    };
    // Flicks fills on combo 10: level 2. `n` misses leave health at or above DESPERATE_HEALTH; one more is under.
    const { n } = missesDownTo('flicks', DESPERATE_HEALTH);
    expect(firstSend('flicks', 'knockout', 0)).toBe(2);
    expect(firstSend('flicks', 'knockout', n)).toBe(2);
    expect(firstSend('flicks', 'knockout', n + 1)).toBe(3);
    expect(firstSend('flicks', 'score', n + 1)).toBe(2);
    expect(firstSend('flicks', 'knockout', n + 1, 1)).toBe(4); // 2 + bank 1 + 1
    expect(firstSend('flicks', 'knockout', n + 1, 2)).toBe(4); // 2 + bank 2 + 1, capped
    // Strictly under: gridshot (fills on combo 17, level 2) at DESPERATE_HEALTH or just above gets nothing, under gets +1.
    const g = missesDownTo('gridshot', DESPERATE_HEALTH);
    expect(g.health).toBeLessThan(DESPERATE_HEALTH + MISS_DAMAGE.gridshot);
    expect(firstSend('gridshot', 'knockout', g.n)).toBe(2);
    expect(firstSend('gridshot', 'knockout', g.n + 1)).toBe(3);
  });

  it('under 40 health in knockout is under pressure: heal can roll with nothing landed', () => {
    const heals = (misses: number, win: ArcadeWin = 'knockout'): number => {
      let n = 0;
      for (let seed = 1; seed <= 300; seed++) {
        const a = make('gridshot', { seed, win });
        for (let i = 0; i < misses; i++) a.miss();
        a.hit(goldId(seed, 'gridshot'));
        if (a.lastPowerUp === 'heal') {
          n++;
          expect(a.health).toBeCloseTo(HEALTH - MISS_DAMAGE.gridshot * misses + 25, 9);
        }
      }
      return n;
    };
    // `n` misses leave health at or above PRESSURE_HEALTH; one more is under.
    const { n } = missesDownTo('gridshot', PRESSURE_HEALTH);
    expect(heals(n)).toBe(0);
    expect(heals(n + 1)).toBeGreaterThan(0);
    expect(heals(n + 1, 'score')).toBe(0);
  });

  it('once over or stopped, every input is ignored and the state freezes', () => {
    const snap = (a: Arcade): unknown => ({
      health: a.health,
      over: a.over,
      stopped: a.stopped,
      combo: a.combo,
      bestCombo: a.bestCombo,
      meter: a.meter,
      tier: a.tier,
      target: a.target,
      shield: a.shield,
      bank: a.bank,
      doubleNext: a.doubleNext,
      lastPowerUp: a.lastPowerUp,
      queue: a.queue.map((q) => ({ ...q })),
      sends: a.sends.map((s) => ({ ...s })),
      counts: { ...a.counts },
      activeUntil: Array.from(a.activeUntil),
      mirrored: a.mirrored(),
      spawnRule: { ...a.spawnRule() },
      standing: a.standing(5000),
    });
    /** Flicks in a 8 s round, in overtime at 4000, with mirror active to 6000, fog queued for 6000 and a combo of 3. */
    const setup = (): Arcade => {
      const a = ko('flicks', { durationMs: 8000, roster: 3 });
      a.incoming(atk('mirror', 4, 0, 1));
      a.begin(3000);
      a.incoming(atk('fog', 1, 3000, 2));
      a.begin(4000);
      for (let i = 0; i < 3; i++) a.hit(null);
      expect(a.health).toBe(88);
      expect(a.mirrored()).toBe(true);
      expect(a.queue).toHaveLength(1);
      return a;
    };
    /** Every input, each of which would change something on a live layer. */
    const poke = (a: Arcade): void => {
      a.begin(7000);
      for (let i = 0; i < 20; i++) a.hit(null);
      a.miss();
      a.tickEnd(null);
      a.tickEnd(false);
      a.incoming(atk('tiny', 1, 7000, 3));
      a.setTarget(2);
      a.stop();
    };

    const k = setup();
    while (!k.over) k.miss();
    expect(k.health).toBe(0);
    const frozen = snap(k);
    poke(k);
    expect(snap(k)).toEqual(frozen);
    expect(k.stopped).toBe(false);

    const s = setup();
    s.stop();
    expect(s.stopped).toBe(true);
    const held = snap(s);
    poke(s);
    expect(snap(s)).toEqual(held);
    expect(s.over).toBe(false);
    expect(s.health).toBe(88);

    // A landing that knocks out stops the landings due with it.
    const l = ko('flicks');
    while (l.health > 4 * LAND_DAMAGE_PER_LEVEL) l.miss();
    expect(l.over).toBe(false);
    l.incoming(atk('tiny', 4, 0, 1));
    l.incoming(atk('fog', 4, 0, 2));
    l.begin(3000);
    expect(l.over).toBe(true);
    expect(l.counts.lands).toBe(1);
    expect(l.queue).toHaveLength(1);
  });
});

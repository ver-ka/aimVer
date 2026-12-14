import { mulberry32 } from '../rng';
import { TICK_MS, type DrillId, type RunConfig } from '../types';
import { goldTarget, personalSeed, trackingGoldWindows } from './streams';
import {
  BANK_MAX,
  BIG_MS,
  BIG_MUL,
  BLACKOUT_SCALE,
  COMBO_BONUS_AT,
  DRIFT_DEG_PER_SEC,
  FOCUS_MS,
  GOLD_TRACK_COLLECT_MS,
  LEVEL_MS,
  MAX_ACTIVE,
  MAX_QUEUED,
  METER_FULL,
  MIRROR_SCALE,
  POWER_WEIGHTS,
  PRESSURE_LANDS,
  PRESSURE_WINDOW_MS,
  RUSH_LIFETIME_MS,
  SHRINK_LIFETIME_MS,
  SHRINK_TO,
  TELEGRAPH_MS,
  TIERS,
  TINY_MUL,
  TRACK_BREAK_MS,
  TRACK_STEP_MS,
} from './tuning';
import {
  ATTACK_KINDS,
  POWER_UPS,
  attacksFor,
  type ArcadeConfig,
  type ArcadeWin,
  type AttackKind,
  type Incoming,
  type Level,
  type PowerUp,
  type Send,
} from './types';

/** How a target spawned now is changed; null is off. Gridshot, flicks and precision read it at spawn. */
export interface SpawnRule { sizeMul: number; shrinkTo: number | null; lifetimeMs: number | null; moveDegPerSec: number | null }

/** An incoming attack waiting to land at `landAt`. */
export type QueuedAttack = Incoming & { landAt: number };

export interface ArcadeCounts {
  /** Attacks sent (a double counts two). */
  sends: number;
  /** Incoming attacks cancelled by a full meter. */
  blocks: number;
  /** Attacks that landed and opened or extended a window. */
  lands: number;
  /** Attacks shrugged off: a fourth distinct active kind, or a seventh queued. */
  shrugs: number;
  /** Landings the shield took instead. */
  absorbs: number;
  golds: number;
  /** Combos of BREAK_AT or more that broke. */
  breaks: number;
  /** Upward crossings of a TIERS entry. */
  tierUps: number;
}

/** The highest seq a send may carry: the log packs seq into 10 bits. */
export const SEQ_MAX = 1023;

/** A combo at least this long breaking is counted (the break sound): the second tier, 10. */
const BREAK_AT = TIERS[1];

const TINY = ATTACK_KINDS.indexOf('tiny');
const SHRINK = ATTACK_KINDS.indexOf('shrink');
const DRIFT = ATTACK_KINDS.indexOf('drift');
const RUSH = ATTACK_KINDS.indexOf('rush');
const MIRROR = ATTACK_KINDS.indexOf('mirror');
const BLACKOUT = ATTACK_KINDS.indexOf('blackout');

/** One weight per POWER_UPS entry: heal never rolls in score race, big never in clusters. */
function powerWeights(table: Readonly<Record<PowerUp, number>>, win: ArcadeWin, drill: DrillId): Float64Array {
  const w = new Float64Array(POWER_UPS.length);
  for (let i = 0; i < POWER_UPS.length; i++) {
    const p = POWER_UPS[i];
    w[i] = (p === 'heal' && win === 'score') || (p === 'big' && drill === 'clusters') ? 0 : table[p];
  }
  return w;
}

/**
 * The arcade layer of one run: combo, meter, sends and blocks, the incoming queue, attack windows,
 * gold targets and power-ups, and comeback. Deterministic: the same calls in the same order give the
 * same sends, kinds, power-ups and windows, which is what lets the server replay a run.
 *
 * `Run` calls, in time order: `begin(t)` before every down and every tick; `hit`/`miss` after a down
 * (and `miss` per expiry); `tickEnd` once per fixed tick after the drill's tick; and `incoming`,
 * `setTarget` and `stop` as their logged events come. Nothing in `begin` or `tickEnd` allocates,
 * except the record of a send.
 *
 * The personal stream draws one number per kind pick and one per power-up roll, in event order, and
 * nowhere else.
 */
export class Arcade {
  /** The charge that fills the meter. */
  readonly threshold: number;
  /** When each attack's window ends, indexed like ATTACK_KINDS; 0 once ended. Read-only outside. */
  readonly activeUntil = new Float64Array(ATTACK_KINDS.length);

  private readonly drill: DrillId;
  private readonly seed: number;
  private readonly slot: number;
  private readonly roster: number;
  /** The drill as `goldTarget` takes it; null for tracking, which has gold windows instead. */
  private readonly goldDrill: Exclude<DrillId, 'tracking'> | null;
  /** Whether spawn-time attacks apply (gridshot, flicks, precision); tracking and clusters scale live. */
  private readonly spawnAttacks: boolean;
  private readonly kinds: readonly AttackKind[];
  private readonly rand: () => number;
  private readonly calmWeights: Float64Array;
  private readonly pressureWeights: Float64Array;
  private readonly rule: SpawnRule = { sizeMul: 1, shrinkTo: null, lifetimeMs: null, moveDegPerSec: null };
  private readonly waiting: QueuedAttack[] = [];
  private readonly sent: Send[] = [];
  private readonly tally: ArcadeCounts = { sends: 0, blocks: 0, lands: 0, shrugs: 0, absorbs: 0, golds: 0, breaks: 0, tierUps: 0 };
  /** The last PRESSURE_LANDS landing times, a ring; `landNext` is the oldest. */
  private readonly landTimes = new Float64Array(PRESSURE_LANDS).fill(-Infinity);
  private landNext = 0;
  /** Tracking's gold windows as [start0, end0, …]; `goldAt` indexes the current one's start. */
  private readonly goldWindows: Float64Array;
  private goldAt = 0;
  /** On-target ms inside the current gold window. */
  private goldOn = 0;
  private goldTaken = false;
  /** Tracking: on-target ms toward the next combo step, and off-target ms in a row. */
  private trackOn = 0;
  private trackOff = 0;
  /** Tracking: this off-target stretch has already broken the combo. */
  private trackBroken = false;
  private nextSeq = 1;
  private now = 0;

  private _combo = 0;
  private _bestCombo = 0;
  private _meter = 0;
  private _tier = 0;
  private _target: number;
  private _shield = false;
  private _doubleNext = false;
  private _bank = 0;
  private _focusUntil = 0;
  private _bigUntil = 0;
  private _lastPowerUp: PowerUp | null = null;
  private _over = false;

  constructor(cfg: RunConfig & { arcade: ArcadeConfig }) {
    const { drill, seed } = cfg;
    const { slot, roster, win } = cfg.arcade;
    this.drill = drill;
    this.seed = seed;
    this.slot = slot;
    this.roster = roster;
    this.threshold = METER_FULL[drill];
    this.goldDrill = drill === 'tracking' ? null : drill;
    this.spawnAttacks = drill !== 'tracking' && drill !== 'clusters';
    this.kinds = attacksFor(drill);
    this.rand = mulberry32(personalSeed(seed, slot));
    this.calmWeights = powerWeights(POWER_WEIGHTS.calm, win, drill);
    this.pressureWeights = powerWeights(POWER_WEIGHTS.pressure, win, drill);
    this.goldWindows = drill === 'tracking' ? trackingGoldWindows(seed, cfg.durationMs) : new Float64Array(0);
    this._target = (slot + 1) % roster;
  }

  /** Consecutive hits (tracking: steps) without a miss. */
  get combo(): number {
    return this._combo;
  }
  /** The highest combo reached this run. */
  get bestCombo(): number {
    return this._bestCombo;
  }
  /** Charge toward the next send or block, below `threshold`. */
  get meter(): number {
    return this._meter;
  }
  /** How many of TIERS the current combo has reached, 0–4. */
  get tier(): number {
    return this._tier;
  }
  /** The roster slot the next send goes to. */
  get target(): number {
    return this._target;
  }
  /** True while a shield waits to absorb the next landing. */
  get shield(): boolean {
    return this._shield;
  }
  /** True when the next send goes out twice. */
  get doubleNext(): boolean {
    return this._doubleNext;
  }
  /** Banked comeback, 0–BANK_MAX: +1 level each on the next send. */
  get bank(): number {
    return this._bank;
  }
  /** Misses don't break the combo before this run time. */
  get focusUntil(): number {
    return this._focusUntil;
  }
  /** Targets are bigger before this run time. */
  get bigUntil(): number {
    return this._bigUntil;
  }
  get lastPowerUp(): PowerUp | null {
    return this._lastPowerUp;
  }
  /** True once the layer has ended the run. */
  get over(): boolean {
    return this._over;
  }
  /** Attacks waiting to land, in arrival order. */
  get queue(): readonly QueuedAttack[] {
    return this.waiting;
  }
  get sends(): readonly Send[] {
    return this.sent;
  }
  get counts(): Readonly<ArcadeCounts> {
    return this.tally;
  }

  /** The run is at `t`: lands every queued attack due by then, in landAt order (ties by arrival), and expires windows. */
  begin(t: number): void {
    this.now = t;
    const q = this.waiting;
    for (;;) {
      let next = -1;
      for (let i = 0; i < q.length; i++) {
        if (q[i].landAt <= t && (next < 0 || q[i].landAt < q[next].landAt)) next = i;
      }
      if (next < 0) break;
      const a = q[next];
      this.unqueue(next);
      this.land(a);
    }
    const until = this.activeUntil;
    for (let k = 0; k < until.length; k++) if (until[k] !== 0 && until[k] <= t) until[k] = 0;
    const w = this.goldWindows;
    while (this.goldAt < w.length && w[this.goldAt + 1] <= t) {
      this.goldAt += 2;
      this.goldOn = 0;
      this.goldTaken = false;
    }
  }

  /** A hit on target `id` (null when there is no id): charges the meter, and a gold target rolls a power-up. */
  hit(id: number | null): void {
    this.charge();
    if (id !== null && this.goldDrill !== null && goldTarget(this.seed, this.goldDrill, id)) this.gold();
  }

  /** A missed click or an expired target. */
  miss(): void {
    this.breakCombo();
  }

  /** The end of a fixed tick. Tracking passes whether the aim was on target; other drills pass null. */
  tickEnd(onTarget: boolean | null): void {
    if (onTarget === null) return;
    if (onTarget) {
      this.trackOff = 0;
      this.trackBroken = false;
      this.trackOn += TICK_MS;
      while (this.trackOn >= TRACK_STEP_MS) {
        this.trackOn -= TRACK_STEP_MS;
        this.charge();
      }
      if (this.inGoldWindow()) {
        this.goldOn += TICK_MS;
        if (this.goldOn >= GOLD_TRACK_COLLECT_MS) {
          this.goldTaken = true;
          this.gold();
        }
      }
    } else {
      if (this.trackOff < TRACK_BREAK_MS) this.trackOff += TICK_MS;
      // Focus holds the break off (nothing resets); it comes on the first tick after focus ends.
      if (this.trackOff >= TRACK_BREAK_MS && !this.trackBroken && this.now >= this._focusUntil) {
        this.trackBroken = true;
        this.trackOn = 0;
        this.breakCombo();
      }
    }
  }

  /** An attack row arrived: queue it to land TELEGRAPH_MS after it was sent, or now if that has passed. */
  incoming(a: Incoming): void {
    // A malformed row (the log's shape rules refuse these) must not write a NaN window.
    if (ATTACK_KINDS.indexOf(a.kind) < 0 || !Number.isInteger(a.level) || a.level < 1 || a.level > LEVEL_MS.length) return;
    if (this.waiting.length >= MAX_QUEUED) {
      this.tally.shrugs++;
      return;
    }
    const due = a.sentMs + TELEGRAPH_MS;
    this.waiting.push({ from: a.from, seq: a.seq, kind: a.kind, level: a.level, sentMs: a.sentMs, landAt: due > this.now ? due : this.now });
  }

  /** Sends go to roster slot `slot` from now on; the player's own slot or one off the roster is ignored. */
  setTarget(slot: number): void {
    if (Number.isInteger(slot) && slot >= 0 && slot < this.roster && slot !== this.slot) this._target = slot;
  }

  /** Last standing: the run ends here. The layer has nothing to settle. */
  stop(): void {}

  /** The rule for a target spawned now. One object, reused: read it before the next call. */
  spawnRule(): Readonly<SpawnRule> {
    const r = this.rule;
    if (!this.spawnAttacks) return r;
    const until = this.activeUntil;
    const now = this.now;
    r.sizeMul = (now < until[TINY] ? TINY_MUL : 1) * (now < this._bigUntil ? BIG_MUL : 1);
    r.shrinkTo = now < until[SHRINK] ? SHRINK_TO : null;
    let life: number | null = r.shrinkTo === null ? null : SHRINK_LIFETIME_MS;
    if (now < until[RUSH] && (life === null || RUSH_LIFETIME_MS < life)) life = RUSH_LIFETIME_MS;
    r.lifetimeMs = life;
    r.moveDegPerSec = now < until[DRIFT] ? DRIFT_DEG_PER_SEC : null;
    return r;
  }

  /** The live size multiplier for tracking's target and clusters' wave: tiny, and big (never in clusters). */
  liveSizeMul(): number {
    const big = this.drill !== 'clusters' && this.now < this._bigUntil;
    return (this.now < this.activeUntil[TINY] ? TINY_MUL : 1) * (big ? BIG_MUL : 1);
  }

  /** True while mirror is active. */
  mirrored(): boolean {
    return this.now < this.activeUntil[MIRROR];
  }

  /** Whether target `id` is gold. Tracking ignores `id`: true while inside a gold window not yet collected. */
  isGold(id: number): boolean {
    return this.goldDrill === null ? this.inGoldWindow() : goldTarget(this.seed, this.goldDrill, id);
  }

  /** One hit or tracking step: combo +1, charge 1 + bonus(combo), and a send or block per full meter. */
  private charge(): void {
    const combo = ++this._combo;
    if (combo > this._bestCombo) this._bestCombo = combo;
    while (this._tier < TIERS.length && combo >= TIERS[this._tier]) {
      this._tier++;
      this.tally.tierUps++;
    }
    let bonus = 0;
    while (bonus < COMBO_BONUS_AT.length && combo >= COMBO_BONUS_AT[bonus]) bonus++;
    this._meter += 1 + bonus;
    while (this._meter >= this.threshold) {
      this._meter -= this.threshold;
      this.fill();
    }
  }

  /** A full meter: blocks the oldest queued attack, else sends to the current target. */
  private fill(): void {
    if (this.waiting.length > 0) {
      this.unqueue(0);
      this.tally.blocks++;
      return;
    }
    if (this.nextSeq > SEQ_MAX) return;
    const level = this.sendLevel();
    this._bank = 0;
    const kind = this.kinds[Math.floor(this.rand() * this.kinds.length)];
    this.send(kind, level);
    if (this._doubleNext) {
      this._doubleNext = false;
      this.send(kind, level);
    }
  }

  private send(kind: AttackKind, level: Level): void {
    if (this.nextSeq > SEQ_MAX) return;
    this.sent.push({ seq: this.nextSeq++, to: this._target, kind, level, sentMs: Math.floor(this.now) });
    this.tally.sends++;
  }

  /**
   * The combo's level (below 10 → 1, 10–19 → 2, 20–29 → 3, 30+ → 4, which is the tier from the second
   * on) plus banked comeback, capped at the top level.
   */
  private sendLevel(): Level {
    const level = (this._tier > 1 ? this._tier : 1) + this._bank;
    return (level < LEVEL_MS.length ? level : LEVEL_MS.length) as Level;
  }

  /** A miss for combo purposes; under focus it changes nothing. */
  private breakCombo(): void {
    if (this.now < this._focusUntil) return;
    if (this._combo >= BREAK_AT) this.tally.breaks++;
    this._combo = 0;
    this._tier = 0;
  }

  /**
   * A queued attack reaches `landAt`. A fourth distinct active kind is shrugged; otherwise a shield
   * absorbs it; otherwise it opens its kind's window or extends it to the later end, and banks comeback.
   */
  private land(a: QueuedAttack): void {
    const k = ATTACK_KINDS.indexOf(a.kind);
    const at = a.landAt;
    const until = this.activeUntil;
    if (!(until[k] > at) && this.activeAt(at) >= MAX_ACTIVE) {
      this.tally.shrugs++;
      return;
    }
    if (this._shield) {
      this._shield = false;
      this.tally.absorbs++;
      return;
    }
    const end = at + LEVEL_MS[a.level - 1] * (k === MIRROR ? MIRROR_SCALE : k === BLACKOUT ? BLACKOUT_SCALE : 1);
    if (end > until[k]) until[k] = end;
    this.tally.lands++;
    if (this._bank < BANK_MAX) this._bank++;
    this.landTimes[this.landNext] = at;
    this.landNext = (this.landNext + 1) % PRESSURE_LANDS;
  }

  /** How many kinds are active at `t`. */
  private activeAt(t: number): number {
    let n = 0;
    for (let k = 0; k < this.activeUntil.length; k++) if (this.activeUntil[k] > t) n++;
    return n;
  }

  /** Removes queue entry `i`, keeping arrival order, without allocating. */
  private unqueue(i: number): void {
    const q = this.waiting;
    for (let j = i + 1; j < q.length; j++) q[j - 1] = q[j];
    q.length--;
  }

  /** Under pressure: PRESSURE_LANDS attacks landed within the last PRESSURE_WINDOW_MS. */
  private underPressure(): boolean {
    return this.now - this.landTimes[this.landNext] < PRESSURE_WINDOW_MS;
  }

  /** Tracking: `now` is inside a gold window not yet collected. */
  private inGoldWindow(): boolean {
    const w = this.goldWindows;
    const i = this.goldAt;
    return !this.goldTaken && i < w.length && w[i] <= this.now && this.now < w[i + 1];
  }

  /** A gold target hit or window collected: rolls a power-up, a cumulative-weight pick over POWER_UPS. */
  private gold(): void {
    this.tally.golds++;
    const w = this.underPressure() ? this.pressureWeights : this.calmWeights;
    let total = 0;
    for (let i = 0; i < w.length; i++) total += w[i];
    const r = this.rand() * total;
    let acc = 0;
    let pick = 0;
    for (let i = 0; i < w.length; i++) {
      if (w[i] <= 0) continue;
      pick = i;
      acc += w[i];
      if (r < acc) break;
    }
    this.power(POWER_UPS[pick]);
  }

  /** A power-up fires at once. */
  private power(p: PowerUp): void {
    this._lastPowerUp = p;
    switch (p) {
      case 'shield':
        this._shield = true;
        break;
      case 'cleanse':
        this.activeUntil.fill(0);
        this.waiting.length = 0;
        break;
      case 'double':
        this._doubleNext = true;
        break;
      case 'focus':
        this._focusUntil = this.now + FOCUS_MS;
        break;
      case 'big':
        this._bigUntil = this.now + BIG_MS;
        break;
      case 'heal':
        // Health is knockout's; nothing else to do here.
        break;
    }
  }
}

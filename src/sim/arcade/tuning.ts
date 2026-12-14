import { DEFAULT_SHRINK_LIFETIME_MS } from '../params';

// Every arcade number lives here. Tune freely unless marked (fixed).

/** Hits (or tracking steps) that fill the attack meter, per drill. */
export const METER_FULL = { gridshot: 36, clusters: 36, precision: 20, flicks: 15, tracking: 40 };
/** Combo at and above each entry earns bonus 1, 2, 3. */
export const COMBO_BONUS_AT = [5, 10, 20];
/** Tier-up sounds (fixed). */
export const TIERS = [5, 10, 20, 30];
export const TRACK_STEP_MS = 250;
export const TRACK_BREAK_MS = 400;

export const TELEGRAPH_MS = 3000; // (fixed)
/**
 * The least warning an attack gets: one that arrives after its telegraph (a late fetch, or a sender
 * holding its post) lands this long after it arrives, so it can still be blocked (fixed).
 */
export const MIN_WARN_MS = 1000;
/**
 * The sender gate (tune): after a row it lets through, the victim's layer shrugs that sender's rows sent
 * less than this later, except a second at the very same sentMs (a double). Keyed on sentMs, which
 * the RPC ties to the server's clock, so a forger cannot outrun it.
 */
export const SENDER_GAP_MS = 1000;
export const MAX_ACTIVE = 3;
export const MAX_QUEUED = 6;
export const SIZE_FLOOR = 0.5;
export const LEVEL_MS = [3000, 4000, 5000, 6000];
export const MIRROR_SCALE = 0.5;
export const BLACKOUT_SCALE = 0.75;
export const TINY_MUL = 0.6;
export const SHRINK_TO = 0.4;
export const SHRINK_LIFETIME_MS = DEFAULT_SHRINK_LIFETIME_MS;
export const DRIFT_DEG_PER_SEC = 12;
export const RUSH_LIFETIME_MS = 1200;

/** One gold target in this many, per clicking drill. Tracking uses gold windows. */
export const GOLD_EVERY = { gridshot: 25, flicks: 12, precision: 16, clusters: 100 };
export const GOLD_TRACK_MS = 2000;
export const GOLD_TRACK_GAP_MIN_MS = 8000;
export const GOLD_TRACK_GAP_MAX_MS = 14000;
export const GOLD_TRACK_COLLECT_MS = 600;

export const FOCUS_MS = 6000;
export const BIG_MS = 5000;
export const BIG_MUL = 1.35;
export const HEAL = 25;
export const POWER_WEIGHTS = {
  calm: { double: 30, big: 25, focus: 25, shield: 10, cleanse: 10, heal: 0 },
  pressure: { double: 10, big: 10, focus: 20, shield: 25, cleanse: 20, heal: 15 },
};
export const PRESSURE_LANDS = 2;
export const PRESSURE_WINDOW_MS = 10000;
export const PRESSURE_HEALTH = 40;
export const BANK_MAX = 2;
export const DESPERATE_HEALTH = 35;

/**
 * Knockout's damage, drain and healing leave an 85% player with nothing incoming near 60 health at a
 * 90 s cap and near 40 at 120 s (tuning.test.ts keeps every drill at 20 or more), so landed attacks
 * decide rounds rather than misses and the drain alone. Tracking's grace matches TRACK_BREAK_MS.
 */
export const HEALTH = 100;
export const MISS_DAMAGE = { gridshot: 0.5, clusters: 0.5, precision: 0.75, flicks: 1 };
export const TRACK_OFF_DPS = 8;
export const TRACK_OFF_GRACE_MS = 400;
export const LAND_DAMAGE_PER_LEVEL = 3;
export const SEND_HEAL = 3;
export const KO_LIFETIME_MS = { gridshot: 2500, precision: 5000, flicks: 3000 };
export const OVERTIME_DAMAGE_MUL = 2;
export const DRAIN_START_PER_SEC = 0.5;
export const DRAIN_STEP_PER_SEC = 0.25;
export const DRAIN_STEP_MS = 15000;
/** Standing score of a player still alive (fixed). */
export const STANDING_ALIVE = 1_000_000;

// The arcade HUD's pure parts (ArcadeHud.tsx draws them): the text of each list, the recap, the danger
// state and the knockout feed. All copy is lowercase.

import { ATTACK_KINDS, type ArcadeWin, type PowerUp } from '../../sim';
import type { QueuedAttack } from '../../sim/arcade/layer';
import { DESPERATE_HEALTH } from '../../sim/arcade/tuning';

/** The run's recap line, from the arcade state at its end. */
export function recapText(state: { bestCombo: number; counts: { sends: number; blocks: number; lands: number; golds: number } }): string {
  const c = state.counts;
  return `best combo ${state.bestCombo} · sent ${c.sends} · blocked ${c.blocks} · took ${c.lands} · golds ${c.golds}`;
}

/** Knockout below DESPERATE_HEALTH: sends hit harder, so the hp bar turns red and `+1` shows. */
export function hpDanger(win: ArcadeWin, health: number): boolean {
  return win === 'knockout' && health < DESPERATE_HEALTH;
}

const seconds = (ms: number): string => (Math.max(0, ms) / 1000).toFixed(1);

/** The incoming queue as `{handle} {kind}·{level} {s.s}`; `now` is the run time (ms). */
export function incomingText(queue: readonly QueuedAttack[], handleOf: (slot: number) => string, now: number): string[] {
  return queue.map((a) => `${handleOf(a.from)} ${a.kind}·${a.level} ${seconds(a.landAt - now)}`);
}

/** The active attacks as `{kind} {s.s}`: only windows still ahead (an end stays set after it passes, and after a knockout). */
export function activeText(activeUntil: Float64Array, now: number): string[] {
  const out: string[] = [];
  for (let k = 0; k < ATTACK_KINDS.length; k++) if (activeUntil[k] > now) out.push(`${ATTACK_KINDS[k]} ${seconds(activeUntil[k] - now)}`);
  return out;
}

/** Whether the targeting modes show: not in 1v1 (one opponent). */
export const modesShown = (roster: number): boolean => roster > 2;

const POWER_LABELS: Record<PowerUp, string> = {
  shield: 'shield',
  cleanse: 'cleanse',
  double: 'double',
  focus: 'focus',
  big: 'big targets',
  heal: 'heal',
};
export const powerLabel = (p: PowerUp): string => POWER_LABELS[p];

/** The feed's line life and its cap. */
export const FEED_MS = 2000;
export const FEED_MAX = 2;
export const POWER_MS = 1000;
export const FLASH_MS = 300;
export const TIER_MS = 400;

/** The uids in `candidates` not announced before (added to `seen`), never `me`. */
export function newOuts(seen: Set<string>, candidates: Iterable<string>, me: string): string[] {
  const out: string[] = [];
  for (const u of candidates) {
    if (u === me || seen.has(u)) continue;
    seen.add(u);
    out.push(u);
  }
  return out;
}

export interface FeedLine { text: string; at: number }

/** `line` added as the newest, keeping the FEED_MAX newest. */
export function feedAdd(feed: readonly FeedLine[], text: string, at: number): FeedLine[] {
  return [{ text, at }, ...feed].slice(0, FEED_MAX);
}

/** The texts still showing at `now`, newest first. */
export function feedLines(feed: readonly FeedLine[], now: number): string[] {
  return feed.filter((l) => now - l.at < FEED_MS).map((l) => l.text);
}

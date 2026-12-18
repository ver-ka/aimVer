import { PROVIDERS, type Provider } from '../account/backend';
import { PLATFORMS, type Platform } from '../account/socials';
import { GAMES, getGame } from '../sens/games';
import type { DrillId } from '../sim/types';

// The one source of the names the UI capitalizes. Labels are lowercase except proper nouns: the sign in
// providers, the social platforms, Steam, the games and the brand `aimVer` (with its capital V). Drill
// names, theme names, units (`ms`, `cm/360`, `dpi`) and `leaderboard` stay lowercase. Player content
// (handles, bios, mouse names, custom preset names) is the player's own text, exempt from the rule
// (marked `data-player` in the page), and no list here holds it.

export const PROVIDER_LABEL: Readonly<Record<Provider, string>> = { discord: 'Discord', google: 'Google', x: 'X' };

export const PLATFORM_LABEL: Readonly<Record<Platform, string>> = {
  x: 'X',
  twitch: 'Twitch',
  youtube: 'YouTube',
  discord: 'Discord',
  tiktok: 'TikTok',
  kovaaks: "KovaaK's",
  website: 'website',
};

/** Every name a label may capitalize, longest first (so `Counter-Strike 2` goes before any name inside it). */
export const PROPER_NOUNS: readonly string[] = [
  ...new Set([
    ...PROVIDERS.map((p) => PROVIDER_LABEL[p]),
    ...PLATFORMS.filter((p) => p !== 'website').map((p) => PLATFORM_LABEL[p]),
    'Steam',
    // The brand, written with a capital V.
    'aimVer',
    ...GAMES.map((g) => g.name),
  ]),
].sort((a, b) => b.length - a.length);

/** Drill names as shown. */
export const DRILL_NAME: Readonly<Record<DrillId, string>> = {
  gridshot: 'gridshot',
  flicks: 'flicks',
  precision: 'precision',
  tracking: 'tracking',
  clusters: 'clusters',
  switchtrack: 'switch tracking',
  switchflick: 'switch flicking',
};

export function drillName(d: DrillId): string {
  return DRILL_NAME[d];
}

/** A game's name as shown, or `no game` without a game (or an unknown one). */
export function gameLabel(gameId: string | null): string {
  const game = gameId === null ? undefined : getGame(gameId);
  return game ? game.name : 'no game';
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Lowercase: after the proper nouns (`PROPER_NOUNS` plus `extra`) are removed as whole words, no capital
 * letter is left.
 */
export function labelCaseOk(text: string, extra: readonly string[] = []): boolean {
  const names = [...extra, ...PROPER_NOUNS].sort((a, b) => b.length - a.length);
  let rest = text;
  for (const n of names) rest = rest.replace(new RegExp(`(?<![A-Za-z])${escape(n)}(?![A-Za-z])`, 'g'), ' ');
  return !/[A-Z]/.test(rest);
}

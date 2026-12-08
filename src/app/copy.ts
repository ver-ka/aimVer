import { PROVIDERS, type Provider } from '../account/backend';
import { PLATFORMS, type Platform } from '../account/socials';
import { GAMES, getGame } from '../sens/games';
import { DRILL_IDS, type DrillId } from '../sim/types';
import { DARK_THEMES, LIGHT_THEMES, themeLabel } from './mode';

// The one source of the names the UI capitalizes. Copy is sentence case: a label's first letter may be a
// capital, and after that only names are capitalized: the sign in providers, the social platforms,
// Steam, the games, the drill names, the theme names, and the fixed words (`aimVer` with its capital V,
// `Firefox`, `FPS`). Units (`ms`, `cm/360`, `dpi`) stay lowercase and may start a label. Player content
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
  website: 'Website',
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
  gridshot: 'Gridshot',
  flicks: 'Flicks',
  precision: 'Precision',
  tracking: 'Tracking',
  clusters: 'Clusters',
};

export function drillName(d: DrillId): string {
  return DRILL_NAME[d];
}

/** Words fixed in their case, besides the proper nouns. Add an acronym only with a one-line reason in the commit message. */
export const FIXED_WORDS: readonly string[] = ['aimVer', 'Firefox', 'FPS'];

/** Words a label may start with in lowercase. */
export const UNIT_WORDS: readonly string[] = ['ms', 's', 'cm/360', 'dpi', 'bits/s', 'kills', 'x'];

/** Every name a label may keep in its own case, longest first. */
export const CAPITALISED: readonly string[] = [
  ...new Set([...PROPER_NOUNS, ...DRILL_IDS.map((d) => DRILL_NAME[d]), ...[...DARK_THEMES, ...LIGHT_THEMES].map(themeLabel), ...FIXED_WORDS]),
].sort((a, b) => b.length - a.length);

/** A game's name as shown, or `No game` without a game (or an unknown one). */
export function gameLabel(gameId: string | null): string {
  const game = gameId === null ? undefined : getGame(gameId);
  return game ? game.name : 'No game';
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `text` with each name (`CAPITALISED` plus `extra`) as a whole word blanked out, same length. */
function blankNames(text: string, extra: readonly string[]): string {
  const names = [...extra, ...CAPITALISED].sort((a, b) => b.length - a.length);
  let rest = text;
  for (const n of names) rest = rest.replace(new RegExp(`(?<![A-Za-z])${escape(n)}(?![A-Za-z])`, 'g'), (m) => ' '.repeat(m.length));
  return rest;
}

/**
 * Sentence case: the text's first letter may be a capital; after `CAPITALISED` and `extra` are removed
 * as whole words, no other capital is left.
 */
export function labelCaseOk(text: string, extra: readonly string[] = []): boolean {
  const first = text.search(/[A-Za-z]/);
  const rest = blankNames(text, extra);
  return !/[A-Z]/.test(first < 0 ? rest : rest.slice(0, first) + rest.slice(first + 1));
}

/**
 * Whether a label starts the way sentence case wants: a capital letter, a digit or symbol, a name
 * (`CAPITALISED` or `extra`), or a unit word.
 */
export function startsCapital(label: string, extra: readonly string[] = []): boolean {
  const t = label.trim();
  if (t === '') return false;
  if (!/[A-Za-z]/.test(t[0])) return true;
  if (/[A-Z]/.test(t[0])) return true;
  return [...extra, ...CAPITALISED, ...UNIT_WORDS].some((w) => t.startsWith(w) && !/[A-Za-z]/.test(t[w.length] ?? ''));
}

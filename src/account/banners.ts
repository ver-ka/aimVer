// Profile banners: the wide strip across the top of /u/<handle>. Built-in ones anyone may pick; an
// unlockable one shows only while its player holds the placement that earns it, checked when the
// profile is read (profile_page in SQL, the fake's profile), so a stored choice cannot be forged.
// `custom` is the player's own upload (bannerUpload.ts): it shows while the server's stamp of it is
// set and the owner has not hidden it, which the profile read decides too. The art lives in src/app/u/parts/Banner.tsx.
//
// The database mirrors this list: the check on profiles.banner and public.banners() in
// supabase/migrations/20261204000007_banners.sql (a test holds them equal).

import type { DrillId } from '../sim';
import type { Board } from './boards';

export interface BannerUnlock {
  /** podium: an all-time rank of 3 or better on any board; top10: 10 or better; first: #1 on any board of `drill`. */
  kind: 'podium' | 'top10' | 'first';
  drill?: DrillId;
}
export interface BannerDef { id: string; kind: 'builtin' | 'unlock'; unlock?: BannerUnlock }

/** Built-ins first, then the unlockables, in the picker's order. */
export const BANNERS = [
  { id: 'grid', kind: 'builtin' },
  { id: 'flick', kind: 'builtin' },
  { id: 'scope', kind: 'builtin' },
  { id: 'trace', kind: 'builtin' },
  { id: 'swarm', kind: 'builtin' },
  { id: 'dusk', kind: 'builtin' },
  { id: 'contour', kind: 'builtin' },
  { id: 'pulse', kind: 'builtin' },
  { id: 'mosaic', kind: 'builtin' },
  { id: 'aurora', kind: 'builtin' },
  { id: 'podium', kind: 'unlock', unlock: { kind: 'podium' } },
  { id: 'top10', kind: 'unlock', unlock: { kind: 'top10' } },
  { id: 'first-gridshot', kind: 'unlock', unlock: { kind: 'first', drill: 'gridshot' } },
  { id: 'first-flicks', kind: 'unlock', unlock: { kind: 'first', drill: 'flicks' } },
  { id: 'first-precision', kind: 'unlock', unlock: { kind: 'first', drill: 'precision' } },
  { id: 'first-tracking', kind: 'unlock', unlock: { kind: 'first', drill: 'tracking' } },
  { id: 'first-clusters', kind: 'unlock', unlock: { kind: 'first', drill: 'clusters' } },
] as const satisfies readonly BannerDef[];

/** The player's own upload (bannerUpload.ts). */
export const CUSTOM_BANNER = 'custom';

/** A banner drawn in code. */
export type ArtBannerId = (typeof BANNERS)[number]['id'];
/** What profiles.banner may hold. */
export type BannerId = ArtBannerId | typeof CUSTOM_BANNER;

/** The best rank an unlock asks for. */
export const UNLOCK_RANK: Readonly<Record<BannerUnlock['kind'], number>> = { podium: 3, top10: 10, first: 1 };

const BY_ID: ReadonlyMap<string, BannerDef> = new Map(BANNERS.map((b) => [b.id, b]));

export function isBannerId(v: unknown): v is BannerId {
  return typeof v === 'string' && (v === CUSTOM_BANNER || BY_ID.has(v));
}

export function bannerDef(id: ArtBannerId): BannerDef {
  return BY_ID.get(id)!;
}

/** A player's all-time rank on a board: a BestRow is one. */
export interface Placement { board: Board; rank: number }

/** Whether these all-time placements earn the unlock. */
export function unlockHeld(u: BannerUnlock, placements: readonly Placement[]): boolean {
  const max = UNLOCK_RANK[u.kind];
  return placements.some((p) => p.rank >= 1 && p.rank <= max && (u.drill === undefined || p.board.drill === u.drill));
}

/**
 * Whether a drawn banner may be shown for a player with these placements: built-in always, an
 * unlockable while it is held. Never custom: whether an upload shows is not a matter of placements
 * (the profile read checks the server's stamp and the hidden flag).
 */
export function bannerAllowed(id: BannerId, placements: readonly Placement[]): boolean {
  if (id === CUSTOM_BANNER) return false;
  const def = bannerDef(id);
  return def.unlock === undefined || unlockHeld(def.unlock, placements);
}

/**
 * The drawn banner a profile shows: the stored choice when it is allowed, else none (the plain card).
 * A stored value that is no banner shows none, and so does custom: whether an upload shows is the
 * profile read's to decide.
 */
export function shownBanner(stored: string | null, placements: readonly Placement[]): BannerId | null {
  return stored !== null && isBannerId(stored) && bannerAllowed(stored, placements) ? stored : null;
}

/** The picker's label: `grid`, `podium`, `top 10`, `#1 gridshot`, `custom`. */
export function bannerLabel(id: BannerId): string {
  if (id === CUSTOM_BANNER) return 'custom';
  const u = bannerDef(id).unlock;
  if (u?.kind === 'top10') return 'top 10';
  if (u?.kind === 'first') return `#1 ${u.drill}`;
  return id;
}

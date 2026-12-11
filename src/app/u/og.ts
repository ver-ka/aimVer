import type { Metadata } from 'next';
import { COUNTRY_CODES } from '../../account/countries';
import { HANDLE_RE, normaliseHandle } from '../../account/handle';
import { NAME_COLOURS } from '../../account/nameColours';
import { formatScore } from '../../game/setup';
import type { OgData } from '../../server/og';
import type { DrillId } from '../../sim';
import { boardName } from '../leaderboards/logic';
import { formatCm360 } from '../settings/logic';

// The share card's text and the profile's share tags, from the profile's public data. Pure (the
// reads are passed in); the image (opengraph-image.tsx) lays the card out.

/** Bests a card has room for. */
const CELLS_MAX = 4;

export interface OgModel {
  handle: string;
  /** A code with a flag in `public/flags`, or null. */
  country: string | null;
  cm360: string | null;
  /** The handle's colour: a supporter's name colour as its dark value (the card is dark), else null (the card's own). */
  nameColour: string | null;
  /** `drill` colours the cell; `label` is the board as the pages name it. */
  cells: { drill: DrillId; label: string; figure: string; rank: string }[];
}

/** The four best-ranked boards, lowest rank first (equal ranks in the order given); label `gridshot 30 s`, figure by formatScore, rank `#12`. */
export function ogModel(d: OgData): OgModel {
  const cells = [...d.bests]
    .sort((a, b) => a.rank - b.rank)
    .slice(0, CELLS_MAX)
    .map((b) => ({ drill: b.board.drill, label: boardName(b.board), figure: formatScore(b.board.drill, b.score), rank: `#${b.rank}` }));
  return {
    handle: d.handle,
    country: d.country !== null && COUNTRY_CODES.includes(d.country) ? d.country : null,
    cm360: d.cm360 === null ? null : formatCm360(d.cm360),
    nameColour: NAME_COLOURS.find((c) => c.id === d.nameColour)?.dark ?? null,
    cells,
  };
}

const NOT_FOUND: Metadata = { title: 'not found · aimVer' };
/** A read failed: no claim either way about the player, and no share tags. */
const UNKNOWN: Metadata = { title: 'aimVer' };

/**
 * The tags of /u/<raw>: a shown player's title, Open Graph and Twitter card; `not found · aimVer` for
 * a malformed handle or no such player (never echoing the input); plain `aimVer` when the read fails.
 */
export async function profileMetadata(raw: string, load: (handle: string) => Promise<OgData | null>): Promise<Metadata> {
  const handle = normaliseHandle(raw);
  if (!HANDLE_RE.test(handle)) return NOT_FOUND;
  let data: OgData | null;
  try {
    data = await load(handle);
  } catch {
    return UNKNOWN;
  }
  if (data === null) return NOT_FOUND;
  const title = `${data.handle} · aimVer`;
  return {
    title,
    openGraph: { title, type: 'profile', url: `/u/${data.handle}` },
    twitter: { card: 'summary_large_image' },
  };
}

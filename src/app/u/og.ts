import { COUNTRY_CODES } from '../../account/countries';
import { formatScore } from '../../game/setup';
import type { OgData } from '../../server/og';
import { formatCm360 } from '../settings/logic';
import { boardLabel } from './logic';

// The share card's text, from the profile's public data. Pure; the image (opengraph-image.tsx) lays it out.

/** Bests a card has room for. */
const CELLS_MAX = 4;

export interface OgModel {
  handle: string;
  /** A code with a flag in `public/flags`, or null. */
  country: string | null;
  cm360: string | null;
  cells: { label: string; figure: string; rank: string }[];
}

/** The four best-ranked boards, lowest rank first (equal ranks in the order given); label `gridshot 30 s`, figure by formatScore, rank `#12`. */
export function ogModel(d: OgData): OgModel {
  const cells = [...d.bests]
    .sort((a, b) => a.rank - b.rank)
    .slice(0, CELLS_MAX)
    .map((b) => ({ label: boardLabel(b.board), figure: formatScore(b.board.drill, b.score), rank: `#${b.rank}` }));
  return {
    handle: d.handle,
    country: d.country !== null && COUNTRY_CODES.includes(d.country) ? d.country : null,
    cm360: d.cm360 === null ? null : formatCm360(d.cm360),
    cells,
  };
}

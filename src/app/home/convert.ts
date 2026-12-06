import { inGameLabel, inGameSens, playerContext } from '../../finder/view';
import type { Settings } from '../../store';
import { formatCm360 } from '../settings/logic';

// Home's convert card, as text: the settings' cm/360 and the sens that gives it in the settings' game. Pure.

export interface ConvertCardView {
  /** The settings' cm/360, to 0.1. */
  cm360: string;
  /** The settings' game's name; null without a game. */
  game: string | null;
  /** The sens in that game (`0.312`, `12.5` with unit `%`); null without a game. */
  inGame: string | null;
  /** `%` for a game that shows its sens as a percent, else empty. */
  unit: string;
}

export function convertCardView(s: Settings): ConvertCardView {
  const ctx = playerContext(s);
  const label = inGameLabel(ctx);
  const inGame = label ? inGameSens(ctx, s.cm360) : null;
  return { cm360: formatCm360(s.cm360), game: label?.game ?? null, inGame, unit: label?.unit ?? '' };
}

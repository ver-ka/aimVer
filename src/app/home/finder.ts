import type { EdgeSide, FinderState } from '../../finder/estimate';
import { currentEstimate, estimateValue, inGameLabel, playerContext, resultWords } from '../../finder/view';
import { currentSessions, type FinderSession, type Settings } from '../../store';

// Home's finder card, as text: the current estimate of the settings' setup as the finder's dashboard
// shows it (currentEstimate: the newest pooled session's stored result; nothing is refitted on home),
// and how many sessions of the current finder were played. Pure.

export interface FinderCardView {
  /** The value the result offers (estimateValue: found the estimate, flat the kept value, the estimate or the nearest end, edge the tested end), cm/360; null with no result. */
  value: string | null;
  state: FinderState | null;
  edge: EdgeSide | null;
  /** The result's headline, the one the finder's result and dashboard show (resultWords); null with no result. */
  headline: string | null;
  /** That value in the settings' game (`0.312`, `12.5%` for a game that shows its sens as a percent); null without a game or a value. */
  inGame: string | null;
  /** The game's name, the in-game value's label; null when there is no in-game value. */
  game: string | null;
  /** Sessions of the current rules played, at any dpi and game. */
  sessions: number;
}

/** The card from the stored sessions (oldest first, as listFinderSessions gives them) and the settings. */
export function finderCardView(sessions: readonly FinderSession[], s: Settings): FinderCardView {
  const played = currentSessions(sessions).length;
  const { pool, result: latest } = currentEstimate(sessions, s);
  if (!latest) return { value: null, state: null, edge: null, headline: null, inGame: null, game: null, sessions: played };
  const ctx = playerContext(s);
  const v = estimateValue(latest, ctx);
  const label = inGameLabel(ctx);
  const inGame = label && v.inGame !== null ? { inGame: `${v.inGame}${label.unit}`, game: label.game } : { inGame: null, game: null };
  return { value: v.value, state: latest.state, edge: latest.edge, headline: resultWords(latest.state, latest.edge, v.pick, pool.length).headline, ...inGame, sessions: played };
}

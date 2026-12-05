import type { EdgeSide, FinderState } from '../../finder/estimate';
import { pooledSessions } from '../../finder/flow';
import { poolKeyOf } from '../../finder/setup';
import { estimateValue } from '../../finder/view';
import { getGame } from '../../sens';
import { activeMouse, currentSessions, type FinderSession, type Settings } from '../../store';

// Home's finder card, as text: the current estimate of the settings' setup as the finder's dashboard
// shows it (the newest pooled session's stored result; nothing is refitted on home), and how many
// sessions of the current finder were played. Pure.

export interface FinderCardView {
  /** The value the result offers (estimateValue: found the estimate, flat the kept or nearest value), cm/360; null for an edge or with no result. */
  value: string | null;
  state: FinderState | null;
  edge: EdgeSide | null;
  /** That value in the settings' game (`0.312`, `12.5%` for a game that shows its sens as a percent); null without a game or a value. */
  inGame: string | null;
  /** The game's name, the in-game value's label; null when there is no in-game value. */
  game: string | null;
  /** Sessions of the current rules played, at any dpi and game. */
  sessions: number;
}

/** The card from the stored sessions (oldest first, as listFinderSessions gives them) and the settings. */
export function finderCardView(sessions: readonly FinderSession[], s: Settings): FinderCardView {
  const dpi = activeMouse(s).dpi;
  const played = currentSessions(sessions).length;
  const pool = pooledSessions(sessions, poolKeyOf({ dpi, gameId: s.gameId }));
  const latest = pool.length > 0 ? pool[pool.length - 1].result : null;
  if (!latest) return { value: null, state: null, edge: null, inGame: null, game: null, sessions: played };
  const v = estimateValue(latest, { gameId: s.gameId, dpi, cm360: s.cm360 });
  const game = s.gameId === null ? undefined : getGame(s.gameId);
  const inGame = game && v.inGame !== null ? { inGame: `${v.inGame}${game.sensIsPercent ? '%' : ''}`, game: game.name } : { inGame: null, game: null };
  return { value: v.value, state: latest.state, edge: latest.edge, ...inGame, sessions: played };
}

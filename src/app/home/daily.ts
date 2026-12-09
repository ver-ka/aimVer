import type { DailyMe } from '../../account/backend';
import type { DailyToday } from '../../daily/def';
import { currentStreak } from '../../daily/streak';
import { TWIST_NAME } from '../../daily/twists';
import { formatScoreFigure } from '../../game/setup';
import type { DrillId } from '../../sim';
import { DASH } from '../components/dash';
import { drillName } from '../copy';
import { runLabel } from '../play/result/stats';

// Home's daily card, as texts. Pure; no DOM.

export interface DailyCardView {
  /** `daily #12`; `daily` while today's is read. */
  title: string;
  /** The day's drill (the card's colour and still); null while read. */
  drill: DrillId | null;
  /** The drill, the length and the twist. */
  tags: string[];
  /** The player's best of the day: their board row's, else the device's; a dash for none. */
  best: string;
  bestLabel: string;
  /** `#3 of 41` on the day's board, read `rank 3 of 41`; null when not on it. */
  rank: string | null;
  rankLabel: string | null;
  podium: number | null;
  /** The streak alive today and the best one; dashes while read; null signed out (the prompt shows). */
  streak: { current: string; best: string } | null;
  prompt: string | null;
}

export const DAILY_PROMPT = 'sign in for the leaderboard and streak';
/** Signed in with no handle yet: the leaderboard and streak come with one. */
export const DAILY_CLAIM_PROMPT = 'claim a handle for the leaderboard and streak';

/**
 * The card for today's daily, `me` the player's own row and streak (null unread or failed), `localBest`
 * the device's best of the day, `signedIn` with a handle, `noHandle` signed in without one (its prompt
 * is to claim one). Null when there is no daily or it failed to read (the card is left out).
 */
export function dailyCardView(
  today: DailyToday | null | 'loading' | 'failed',
  me: DailyMe | null,
  localBest: number | null,
  signedIn: boolean,
  noHandle = false,
): DailyCardView | null {
  if (today === null || today === 'failed') return null;
  const streak = signedIn ? (me === null ? { current: DASH, best: DASH } : null) : null;
  const prompt = signedIn ? null : noHandle ? DAILY_CLAIM_PROMPT : DAILY_PROMPT;
  if (today === 'loading')
    return { title: 'daily', drill: null, tags: [], best: DASH, bestLabel: 'your best', rank: null, rankLabel: null, podium: null, streak, prompt };
  const own = me?.own ?? null;
  const score = own?.row.score ?? localBest;
  return {
    title: `daily #${today.number}`,
    drill: today.drill,
    tags: [drillName(today.drill), runLabel(today.drill, today.durationMs), TWIST_NAME[today.twist]],
    best: score === null ? DASH : formatScoreFigure(today.drill, score),
    bestLabel: 'your best',
    rank: own ? `#${own.row.rank} of ${own.total}` : null,
    rankLabel: own ? `rank ${own.row.rank} of ${own.total}` : null,
    podium: own && own.row.rank <= 3 ? own.row.rank : null,
    streak: me !== null && signedIn ? { current: String(currentStreak(me.streak, today.number)), best: String(me.streak.best) } : streak,
    prompt,
  };
}

import type { RunStatus } from '../../../sync/hooks';
import { runHref } from '../../leaderboards/logic';
import { formatScore } from '../../../game/setup';
import type { DrillId } from '../../../sim';
import { drillName } from '../../copy';
import { lengthLabel } from './stats';

// The result's share menu: the message, the X link and the share actions. Pure but for the navigator it is handed.

/** How long the label reads `copied`. */
export const COPIED_MS = 2000;

/** Share is offered on any verified run, a new best or not. */
export function shareShown(s: RunStatus | undefined): boolean {
  return s?.state === 'verified';
}

/** What the share message is built from; `handle` null means the viewer's own run. */
export interface ShareRun {
  drill: DrillId;
  durationMs: number;
  score: number;
  handle: string | null;
}

/** `i got 1234 in gridshot 30 s on aimVer` (a handle stays as typed); clusters has no time length, so none is named. */
export function shareMessage(run: ShareRun): string {
  const name = drillName(run.drill);
  const board = run.drill === 'clusters' ? name : `${name} ${lengthLabel(run.durationMs)}`;
  return `${run.handle ?? 'i'} got ${formatScore(run.drill, run.score)} in ${board} on aimVer`;
}

/** What the Discord item copies: the message, a colon, a space, the link. */
export function shareLine(run: ShareRun, url: string): string {
  return `${shareMessage(run)}: ${url}`;
}

/** X's post web intent (docs.x.com/x-for-websites/post-button/guides/web-intent), text and link encoded. */
export function xIntentUrl(message: string, url: string): string {
  const q = new URLSearchParams({ text: message, url });
  return `https://x.com/intent/tweet?${q.toString()}`;
}

/** The run page's absolute URL. */
export function runShareUrl(origin: string, userId: string, runId: string): string {
  return origin + runHref(userId, runId);
}

/** The slice of `navigator` the share actions use, so tests pass a fake. */
export type ShareNav = {
  share?: (d: { text?: string; url: string }) => Promise<void>;
  clipboard?: { writeText(t: string): Promise<void> };
};

export type ShareOutcome = 'done' | 'failed';

/** Copies `text`; `failed` with no clipboard or a refusal. Never rejects. */
export async function copyText(text: string, nav: ShareNav): Promise<ShareOutcome> {
  try {
    if (!nav.clipboard || typeof nav.clipboard.writeText !== 'function') return 'failed';
    await nav.clipboard.writeText(text);
    return 'done';
  } catch {
    return 'failed';
  }
}

export function canSystemShare(nav: ShareNav): boolean {
  return typeof nav.share === 'function';
}

/** The system sheet with the message and link. A cancelled sheet (AbortError) is `done`. Never rejects. */
export async function systemShare(message: string, url: string, nav: ShareNav): Promise<ShareOutcome> {
  try {
    if (typeof nav.share !== 'function') return 'failed';
    await nav.share({ text: message, url });
    return 'done';
  } catch (e) {
    return e instanceof Error && e.name === 'AbortError' ? 'done' : 'failed';
  }
}

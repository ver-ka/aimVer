'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactElement, type Ref } from 'react';
import { runLengthMs } from '../../game/setup';
import type { DrillId } from '../../sim';
import { cardStyle } from '../components/cardStyle';
import { drillName } from '../copy';
import { runLabel } from '../play/result/stats';
import { CardClip } from './CardClip';
import { STILLS } from './stills';

/** The chosen drill's live picture: its still, its looping clip where one may play; the whole of it a link to the drill. */
export function Stage({ drill, durationMs, ref }: { drill: DrillId; durationMs: number; ref?: Ref<HTMLAnchorElement> }): ReactElement {
  // the clip is the client's (CardClip reads matchMedia): not on the server render or the hydrating one
  const [mounted, setMounted] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the client's own read, after hydration
  useEffect(() => setMounted(true), []);
  return (
    <Link
      ref={ref}
      href={`/play/${drill}`}
      className="mode stage"
      data-testid="stage"
      data-drill={drill}
      aria-label={`play ${drillName(drill)} ${runLabel(drill, runLengthMs(drill, durationMs))}`}
      style={cardStyle('var(--accent)', STILLS[drill])}
    >
      <CardClip drill={drill} playing={mounted} />
    </Link>
  );
}

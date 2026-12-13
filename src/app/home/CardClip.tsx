'use client';

import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { DrillId } from '../../sim';
import { clipSrc } from './clips';
import { previewAllowed } from './preview';

/**
 * A home card's clip (a drill card's, or the daily's of its drill), in the card's art layer in place of
 * its still (ui.css `.mode > .clip`).
 * While `playing` (and where a preview is allowed: no reduced motion, a device that hovers) it puts a
 * muted looping `<video>` in the card, so nothing is fetched before the first preview. The still stays
 * until the video is actually playing, then the clip fades in over it; a `play()` the browser refuses
 * leaves the still. It wears the still's tint filter (TintFilters.tsx), so it is the card's colour in any theme.
 */
export function CardClip({ drill, playing }: { drill: DrillId; playing: boolean }): ReactElement | null {
  // read only once a preview starts, which is on the client: the server never renders a clip
  if (!playing || !previewAllowed((q) => window.matchMedia(q).matches)) return null;
  return <Clip key={drill} drill={drill} />;
}

function Clip({ drill }: { drill: DrillId }): ReactElement {
  const ref = useRef<HTMLVideoElement>(null);
  const [on, setOn] = useState(false);

  // The file is set here, not as a prop, so the clean-up can let it go (a half-read clip stops
  // downloading) and a remount (React's dev double run) sets it again.
  useEffect(() => {
    const v = ref.current;
    if (v === null) return;
    v.src = clipSrc(drill);
    // refused (an autoplay rule, a decode error): no `playing`, so the still stays
    v.play()?.catch(() => undefined);
    return () => {
      v.pause();
      v.removeAttribute('src');
      v.load();
    };
  }, [drill]);

  return (
    <video
      ref={ref}
      className={on ? 'clip on' : 'clip'}
      data-testid="clip"
      muted
      loop
      playsInline
      preload="none"
      aria-hidden="true"
      onPlaying={() => setOn(true)}
    />
  );
}

'use client';

import { useEffect, useRef, type ReactElement } from 'react';
import { SUPPORTER_SOUNDS, type SupporterSoundId } from '../../audio/library';
import { createSfx, type Sfx } from '../../audio/sfx';
import { Button } from '../components/Button';
import { PlayIcon } from '../components/icons';
import { useAccount } from '../components/useAccount';
import { getSettings } from '../components/useSettings';
import { SOUND_LABEL } from '../settings/labels';
import { statusLine } from './logic';

// The /supporter page's parts that need the browser: the viewer's own status, and the supporter sound previews.

/** The signed-in viewer's status (statusLine), or `not a supporter yet`; nothing signed out or while the account loads. */
export function SupporterStatus(): ReactElement | null {
  const a = useAccount();
  if (a.state !== 'in') return null;
  const s = statusLine(a.profile.supporterUntil, a.profile.supporterMonths, new Date());
  return (
    <p className="sp-status" data-testid="supporter-status" data-kind={s.kind}>
      {s.kind === 'none' ? 'not a supporter yet' : s.text}
    </p>
  );
}

/**
 * A play button per supporter sound, for anyone: the sound once, at this browser's sound volume and hit
 * level (silent while muted). The sounds are rendered in code (createSfx), at the loudness every sound
 * is matched to; no UI sound is fetched.
 */
export function SoundPreviews(): ReactElement {
  const audio = useRef<AudioContext | null>(null);
  const sfx = useRef<Promise<Sfx> | null>(null);

  useEffect(
    () => () => {
      const ctx = audio.current;
      audio.current = null;
      sfx.current = null;
      ctx?.close().catch(() => undefined);
    },
    [],
  );

  async function play(id: SupporterSoundId) {
    try {
      // Created inside the click so the browser allows it to start.
      if (audio.current === null) audio.current = new AudioContext();
      const ctx = audio.current;
      await ctx.resume();
      if (sfx.current === null) sfx.current = createSfx(ctx, { ui: [] });
      const attempt = sfx.current;
      let ready: Sfx;
      try {
        ready = await attempt;
      } catch (e) {
        if (sfx.current === attempt) sfx.current = null; // let the next click retry
        throw e;
      }
      ready.apply(getSettings().sound);
      ready.preview('hit', id); // tried in the hit slot, whoever is listening; nothing is picked
    } catch {
      // Audio unavailable or refused: stay silent.
    }
  }

  return (
    <div className="btns" role="group" aria-label="supporter sounds" data-testid="supporter-sounds">
      {SUPPORTER_SOUNDS.map((id) => (
        <Button key={id} icon={<PlayIcon size={14} />} onClick={() => void play(id)}>
          {SOUND_LABEL[id]}
        </Button>
      ))}
    </div>
  );
}

'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { createSfx, type Sfx, type SfxName } from '../../../audio/sfx';
import { HIT_SOUNDS, effectiveHit, isSupporterSound, type HitSound, type Settings } from '../../../store';
import { Button } from '../../components/Button';
import { PlayIcon } from '../../components/icons';
import { useAccount } from '../../components/useAccount';
import { getSettings, updateSettings } from '../../components/useSettings';
import { supporterOf, useSupporter } from '../../components/useSupporter';
import { HIT_SOUND_LABEL, SFX_LABEL, SUPPORTER_TAG } from '../labels';
import { hintId, Setting } from '../Setting';
import { setVolume } from '../logic';

// The sound tab. The supporter packs' hit sounds (perk 3) are listed tagged `supporter`. A click on any
// hit sound plays it; a supporter's click also picks it. A non-supporter's click on a tagged one only
// plays it, and the row shows `supporter perk`, a link to /supporter. A pack picked while a supporter
// stays picked (and stored) after a lapse, noted `plays while you're a supporter`: what plays, here and
// in a run, is effectiveHit.

const NAMES: readonly SfxName[] = ['hit', 'move', 'confirm', 'back'];

function apply(target: Sfx, cur: Settings, supporter: boolean): void {
  const v = cur.sound.volume;
  target.setVolume(Number.isFinite(v) ? v : 0);
  target.setMuted(cur.sound.muted === true);
  target.setHit(effectiveHit(cur.sound.hit, supporter));
}

export function SoundSection({ s }: { s: Settings }) {
  const audio = useRef<AudioContext | null>(null);
  const sfx = useRef<Sfx | null>(null);
  const pending = useRef<Promise<Sfx> | null>(null);
  const supporter = useSupporter();
  /** Whether the account has answered, so a supporter never sees the lapse note while it loads. */
  const settled = supporterOf(useAccount(), new Date()) !== null;
  /** Read by the previews, which finish after an await. */
  const supporterRef = useRef(supporter);
  /** A non-supporter has clicked a tagged hit sound: the row shows the link to /supporter. */
  const [tried, setTried] = useState(false);

  useEffect(() => {
    supporterRef.current = supporter;
  }, [supporter]);

  useEffect(
    () => () => {
      const ctx = audio.current;
      audio.current = null;
      pending.current = null;
      sfx.current = null;
      ctx?.close().catch(() => undefined);
    },
    [],
  );

  /** Plays `name` as the settings have it, or, with `trying`, that hit sound once in place of the chosen one. */
  async function preview(name: SfxName, trying?: HitSound) {
    try {
      // Created inside the click so the browser allows it to start.
      if (audio.current === null) audio.current = new AudioContext();
      const ctx = audio.current;
      await ctx.resume();
      if (pending.current === null) pending.current = createSfx(ctx);
      const attempt = pending.current;
      let ready: Sfx;
      try {
        ready = await attempt;
      } catch (e) {
        if (pending.current === attempt) pending.current = null; // let the next click retry
        throw e;
      }
      sfx.current = ready;
      apply(ready, getSettings(), supporterRef.current);
      if (trying !== undefined) ready.setHit(trying);
      ready.play(name);
      if (trying !== undefined) apply(ready, getSettings(), supporterRef.current);
    } catch {
      // Audio unavailable or refused: stay silent.
    }
  }

  function choose(hit: HitSound) {
    if (!supporter && isSupporterSound(hit)) {
      setTried(true);
      void preview('hit', hit);
      return;
    }
    setTried(false);
    updateSettings((cur) => (cur.sound.hit === hit ? cur : { ...cur, sound: { ...cur.sound, hit } }));
    void preview('hit'); // reads the choice back from the settings just saved
  }

  /** Under the hit sound row, for a non-supporter: the perk link after a tagged click, or while a tagged choice is stored (with the lapse note). */
  const kept = settled && isSupporterSound(s.sound.hit);
  const aux =
    supporter || (!tried && !kept) ? null : (
      <div className="snd-aux">
        <Link href="/supporter" data-testid="hit-perk">
          supporter perk
        </Link>
        {kept && (
          <span className="ac-dim" data-testid="hit-note">
            plays while you&apos;re a supporter
          </span>
        )}
      </div>
    );

  return (
    <div className="panel" data-testid="sound-panel">
      <Setting id="volume" name="volume" as="label">
        <input
          type="range"
          aria-label="volume"
          aria-describedby={hintId('volume')}
          min={0}
          max={100}
          step={1}
          data-testid="volume"
          value={Math.round(s.sound.volume * 100)}
          onChange={(e) => {
            const volume = e.target.valueAsNumber / 100;
            if (!Number.isFinite(volume) || volume < 0 || volume > 1) return;
            sfx.current?.setVolume(volume);
            updateSettings((cur) => setVolume(cur, volume));
          }}
        />
      </Setting>
      <Setting id="mute" name="mute" as="label">
        <input
          type="checkbox"
          aria-label="mute"
          aria-describedby={hintId('mute')}
          data-testid="mute"
          checked={s.sound.muted}
          onChange={(e) => {
            sfx.current?.setMuted(e.target.checked);
            updateSettings((cur) => ({ ...cur, sound: { ...cur.sound, muted: e.target.checked } }));
          }}
        />
      </Setting>
      <Setting id="hitSound" name="hit sound">
        <div className="snd-pick">
          <div className="seg" role="group" aria-label="hit sound" aria-describedby={hintId('hitSound')} data-testid="hit">
            {HIT_SOUNDS.map((h) => (
              <button key={h} type="button" aria-pressed={s.sound.hit === h} data-testid={`hit-${h}`} onClick={() => choose(h)}>
                {HIT_SOUND_LABEL[h]}
                {isSupporterSound(h) && (
                  <>
                    {' '}
                    <span className="snd-tag">{SUPPORTER_TAG}</span>
                  </>
                )}
              </button>
            ))}
          </div>
          {aux}
        </div>
      </Setting>
      <Setting id="soundPreview" name="preview">
        <div className="btns" role="group" aria-label="preview" aria-describedby={hintId('soundPreview')}>
          {NAMES.map((n) => (
            <Button key={n} icon={<PlayIcon size={14} />} data-testid={`sound-${n}`} onClick={() => void preview(n)}>
              {SFX_LABEL[n]}
            </Button>
          ))}
        </div>
      </Setting>
    </div>
  );
}


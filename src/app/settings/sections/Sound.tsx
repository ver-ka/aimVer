'use client';

import { useEffect, useRef } from 'react';
import { createSfx, type Sfx, type SfxName } from '../../../audio/sfx';
import { HIT_SOUNDS, type HitSound, type Settings } from '../../../store';
import { Button } from '../../components/Button';
import { PlayIcon } from '../../components/icons';
import { getSettings, updateSettings } from '../../components/useSettings';
import { HIT_SOUND_LABEL, SFX_LABEL } from '../labels';
import { hintId, Setting } from '../Setting';
import { setVolume } from '../logic';

const NAMES: readonly SfxName[] = ['hit', 'move', 'confirm', 'back'];

export function SoundSection({ s }: { s: Settings }) {
  const audio = useRef<AudioContext | null>(null);
  const sfx = useRef<Sfx | null>(null);
  const pending = useRef<Promise<Sfx> | null>(null);

  const apply = (target: Sfx, cur: Settings) => {
    const v = cur.sound.volume;
    target.setVolume(Number.isFinite(v) ? v : 0);
    target.setMuted(cur.sound.muted === true);
    target.setHit(cur.sound.hit);
  };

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

  async function preview(name: SfxName) {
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
      apply(ready, getSettings());
      ready.play(name);
    } catch {
      // Audio unavailable or refused: stay silent.
    }
  }

  function choose(hit: HitSound) {
    updateSettings((cur) => (cur.sound.hit === hit ? cur : { ...cur, sound: { ...cur.sound, hit } }));
    void preview('hit'); // reads the choice back from the settings just saved
  }

  return (
    <div className="panel" data-testid="sound-panel">
      <Setting id="volume" name="Volume" as="label">
        <input
          type="range"
          aria-label="Volume"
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
      <Setting id="mute" name="Mute" as="label">
        <input
          type="checkbox"
          aria-label="Mute"
          aria-describedby={hintId('mute')}
          data-testid="mute"
          checked={s.sound.muted}
          onChange={(e) => {
            sfx.current?.setMuted(e.target.checked);
            updateSettings((cur) => ({ ...cur, sound: { ...cur.sound, muted: e.target.checked } }));
          }}
        />
      </Setting>
      <Setting id="hitSound" name="Hit sound">
        <div className="seg" role="group" aria-label="Hit sound" aria-describedby={hintId('hitSound')} data-testid="hit">
          {HIT_SOUNDS.map((h) => (
            <button
              key={h}
              type="button"
              aria-pressed={s.sound.hit === h}
              data-testid={`hit-${h}`}
              onClick={() => choose(h)}
            >
              {HIT_SOUND_LABEL[h]}
            </button>
          ))}
        </div>
      </Setting>
      <Setting id="soundPreview" name="Preview">
        <div className="btns" role="group" aria-label="Preview" aria-describedby={hintId('soundPreview')}>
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

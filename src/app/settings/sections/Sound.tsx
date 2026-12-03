'use client';

import { useEffect, useRef } from 'react';
import { createSfx, type Sfx, type SfxName } from '../../../audio/sfx';
import { HIT_SOUNDS, type HitSound, type Settings } from '../../../store';
import { getSettings, updateSettings } from '../../components/useSettings';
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
      <label className="field">
        volume
        <input
          type="range"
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
      </label>
      <div className="field">
        mute
        <input
          type="checkbox"
          aria-label="mute"
          data-testid="mute"
          checked={s.sound.muted}
          onChange={(e) => {
            sfx.current?.setMuted(e.target.checked);
            updateSettings((cur) => ({ ...cur, sound: { ...cur.sound, muted: e.target.checked } }));
          }}
        />
      </div>
      <div className="field">
        hit
        <div className="btns" role="group" aria-label="hit" data-testid="hit">
          {HIT_SOUNDS.map((h) => (
            <button
              key={h}
              type="button"
              className={s.sound.hit === h ? 'btn on' : 'btn'}
              aria-pressed={s.sound.hit === h}
              data-testid={`hit-${h}`}
              onClick={() => choose(h)}
            >
              {h}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        preview
        <div className="btns">
          {NAMES.map((n) => (
            <button key={n} type="button" className="btn" data-testid={`sound-${n}`} onClick={() => void preview(n)}>
              {n}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

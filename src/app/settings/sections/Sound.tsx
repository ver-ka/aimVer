'use client';

import { useRef } from 'react';
import { createSfx, type Sfx, type SfxName } from '../../../audio/sfx';
import type { Settings } from '../../../store';
import { getSettings, updateSettings } from '../../components/useSettings';

const NAMES: readonly SfxName[] = ['hit', 'move', 'confirm', 'back'];

export function SoundSection({ s }: { s: Settings }) {
  const audio = useRef<AudioContext | null>(null);
  const sfx = useRef<Sfx | null>(null);
  const pending = useRef<Promise<Sfx> | null>(null);

  const apply = (target: Sfx, cur: Settings) => {
    const v = cur.sound.volume;
    target.setVolume(Number.isFinite(v) ? v : 0);
    target.setMuted(cur.sound.muted === true);
  };

  async function preview(name: SfxName) {
    // Created inside the click so the browser allows it to start.
    if (audio.current === null) audio.current = new AudioContext();
    const ctx = audio.current;
    await ctx.resume();
    if (pending.current === null) pending.current = createSfx(ctx);
    const ready = await pending.current;
    sfx.current = ready;
    apply(ready, getSettings());
    ready.play(name);
  }

  return (
    <div className="panel">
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
            const v = e.target.valueAsNumber;
            if (!Number.isFinite(v)) return;
            const volume = Math.min(1, Math.max(0, v / 100));
            sfx.current?.setVolume(volume);
            updateSettings((cur) => ({ ...cur, sound: { ...cur.sound, volume } }));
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
      <div className="btns">
        {NAMES.map((n) => (
          <button key={n} type="button" className="btn" data-testid={`sound-${n}`} onClick={() => void preview(n)}>
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}

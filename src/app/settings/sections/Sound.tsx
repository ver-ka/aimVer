'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { createSfx, type Sfx, type SfxName } from '../../../audio/sfx';
import { HIT_SOUNDS, MENU_SOUNDS, effectiveHit, effectiveMenu, isSupporterSound, type HitSound, type MenuSound, type Settings } from '../../../store';
import { Button } from '../../components/Button';
import { PlayIcon } from '../../components/icons';
import { useAccount } from '../../components/useAccount';
import { getSettings, updateSettings } from '../../components/useSettings';
import { supporterOf, useSupporter } from '../../components/useSupporter';
import { HIT_SOUND_LABEL, MENU_SOUND_LABEL, SFX_LABEL, SUPPORTER_TAG, type SettingId } from '../labels';
import { hintId, Setting } from '../Setting';
import { setVolume } from '../logic';

// The sound tab. The supporter packs (perk 3) are listed tagged `supporter` in the hit sound and menu
// sounds rows. A click on any choice plays it; a supporter's click also picks it. A non-supporter's
// click on a tagged choice only plays it, and the row shows `supporter perk`, a link to /supporter. A
// pack picked while a supporter stays picked (and stored) after a lapse, noted `plays while you're a
// supporter`: what plays, here and in a run, is effectiveHit / effectiveMenu.

const NAMES: readonly SfxName[] = ['hit', 'move', 'confirm', 'back'];

/** What a preview plays in place of the settings: a tagged choice a non-supporter is trying. */
interface Trying {
  hit?: HitSound;
  menu?: MenuSound;
}

function apply(target: Sfx, cur: Settings, supporter: boolean): void {
  const v = cur.sound.volume;
  target.setVolume(Number.isFinite(v) ? v : 0);
  target.setMuted(cur.sound.muted === true);
  target.setHit(effectiveHit(cur.sound.hit, supporter));
  target.setMenu(effectiveMenu(cur.sound.menu, supporter));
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
  /** The row a non-supporter last clicked a tagged choice in: it shows the link to /supporter. */
  const [tried, setTried] = useState<'hit' | 'menu' | null>(null);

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

  async function preview(name: SfxName, trying: Trying = {}) {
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
      if (trying.hit !== undefined) ready.setHit(trying.hit);
      if (trying.menu !== undefined) ready.setMenu(trying.menu);
      ready.play(name);
      if (trying.hit !== undefined || trying.menu !== undefined) apply(ready, getSettings(), supporterRef.current);
    } catch {
      // Audio unavailable or refused: stay silent.
    }
  }

  function chooseHit(hit: HitSound) {
    if (!supporter && isSupporterSound(hit)) {
      setTried('hit');
      void preview('hit', { hit });
      return;
    }
    setTried(null);
    updateSettings((cur) => (cur.sound.hit === hit ? cur : { ...cur, sound: { ...cur.sound, hit } }));
    void preview('hit'); // reads the choice back from the settings just saved
  }

  function chooseMenu(menu: MenuSound) {
    if (!supporter && isSupporterSound(menu)) {
      setTried('menu');
      void preview('confirm', { menu });
      return;
    }
    setTried(null);
    updateSettings((cur) => (cur.sound.menu === menu ? cur : { ...cur, sound: { ...cur.sound, menu } }));
    void preview('confirm');
  }

  /** The perk link and the lapse note under a row, for a non-supporter: after a tagged click there, or while a tagged choice is stored. */
  const aux = (row: 'hit' | 'menu', picked: HitSound | MenuSound) => {
    const kept = settled && isSupporterSound(picked);
    if (supporter || (tried !== row && !kept)) return null;
    return (
      <div className="snd-aux">
        <Link href="/supporter" data-testid={`${row}-perk`}>
          supporter perk
        </Link>
        {kept && (
          <span className="ac-dim" data-testid={`${row}-note`}>
            plays while you&apos;re a supporter
          </span>
        )}
      </div>
    );
  };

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
          <Choices id="hitSound" name="hit sound" testId="hit" values={HIT_SOUNDS} labels={HIT_SOUND_LABEL} picked={s.sound.hit} onPick={chooseHit} />
          {aux('hit', s.sound.hit)}
        </div>
      </Setting>
      <Setting id="menuSound" name="menu sounds">
        <div className="snd-pick">
          <Choices id="menuSound" name="menu sounds" testId="menu" values={MENU_SOUNDS} labels={MENU_SOUND_LABEL} picked={s.sound.menu} onPick={chooseMenu} />
          {aux('menu', s.sound.menu)}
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

/** A segmented row of sound choices, the supporter packs' tagged; `testId` names the group and, with each value, its buttons. */
function Choices<T extends HitSound | MenuSound>({
  id,
  name,
  testId,
  values,
  labels,
  picked,
  onPick,
}: {
  id: SettingId;
  name: string;
  testId: string;
  values: readonly T[];
  labels: Readonly<Record<T, string>>;
  picked: T;
  onPick: (v: T) => void;
}): ReactElement {
  return (
    <div className="seg" role="group" aria-label={name} aria-describedby={hintId(id)} data-testid={testId}>
      {values.map((v) => (
        <button key={v} type="button" aria-pressed={picked === v} data-testid={`${testId}-${v}`} onClick={() => onPick(v)}>
          {labels[v]}
          {isSupporterSound(v) && (
            <>
              {' '}
              <span className="snd-tag">{SUPPORTER_TAG}</span>
            </>
          )}
        </button>
      ))}
    </div>
  );
}

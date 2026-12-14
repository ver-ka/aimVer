'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { createSfx, type Sfx, type SfxName } from '../../../audio/sfx';
import { PUBLIC_SOUNDS, SOUND_CHOICES, SUPPORTER_SOUNDS, isSupporterSound, type LocalManifest, type SoundChoice } from '../../../audio/library';
import { loadLocalManifest } from '../../../audio/local';
import { SOUND_SLOTS, effectiveSounds, type Settings, type SoundSlot } from '../../../store';
import { Button, IconButton } from '../../components/Button';
import { PlayIcon } from '../../components/icons';
import { useAccount } from '../../components/useAccount';
import { getSettings, updateSettings } from '../../components/useSettings';
import { supporterOf, useSupporter } from '../../components/useSupporter';
import { SFX_LABEL, SLOT_LABEL, SOUND_LABEL, SUPPORTER_TAG, type SettingId } from '../labels';
import { hintId, Setting } from '../Setting';
import { setVolume } from '../logic';

// The sound tab. The supporter sounds (perk 3) are a group of each slot's select, labelled `supporter`;
// any slot can pick them. Choosing any sound plays it; a supporter's choice also picks it. A
// non-supporter's choice of a supporter sound only plays it (the select stays as it was), and the row
// shows `supporter perk`, a link to /supporter. A supporter sound picked while a supporter stays picked
// (and stored) after a lapse, noted `plays while you're a supporter`: what plays, here and in a run, is
// effectiveSound (the slot's default meanwhile).

const NAMES: readonly SfxName[] = ['hit', 'move', 'confirm', 'back'];
const SLOT_HINT: Readonly<Record<SoundSlot, SettingId>> = { hit: 'hitSound', kill: 'killSound', miss: 'missSound', track: 'trackSound' };
const PLAIN: readonly SoundChoice[] = [...PUBLIC_SOUNDS, ...SUPPORTER_SOUNDS, 'off'];
const isChoice = (v: string): v is SoundChoice => SOUND_CHOICES.some((c) => c === v);

export function SoundSection({ s }: { s: Settings }) {
  const audio = useRef<AudioContext | null>(null);
  const sfx = useRef<Sfx | null>(null);
  const pending = useRef<Promise<Sfx> | null>(null);
  const supporter = useSupporter();
  /** Whether the account has answered, so a supporter never sees the lapse note while it loads. */
  const settled = supporterOf(useAccount(), new Date()) !== null;
  /** Read by the previews, which finish after an await. */
  const supporterRef = useRef(supporter);
  /** The slots where a non-supporter has chosen a supporter sound: those rows show the link to /supporter. */
  const [tried, setTried] = useState<ReadonlySet<SoundSlot>>(() => new Set());

  useEffect(() => {
    supporterRef.current = supporter;
  }, [supporter]);

  const apply = (target: Sfx, cur: Settings) => {
    target.apply(effectiveSounds(cur.sound, supporterRef.current));
  };

  const markTried = (slot: SoundSlot, on: boolean) =>
    setTried((cur) => {
      if (cur.has(slot) === on) return cur;
      const next = new Set(cur);
      if (on) next.add(slot);
      else next.delete(slot);
      return next;
    });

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

  // The local sounds the manifest lists, for the select (they show before any sound has played).
  const [local, setLocal] = useState<LocalManifest | null>(null);
  useEffect(() => {
    let live = true;
    void loadLocalManifest().then((m) => {
      if (live) setLocal(m);
    });
    return () => {
      live = false;
    };
  }, []);

  // Plays once the sounds are ready, even when a click came while they were still loading.
  async function withSfx(play: (ready: Sfx) => void) {
    try {
      // Created inside the click so the browser allows it to start.
      if (audio.current === null) audio.current = new AudioContext();
      const ctx = audio.current;
      await ctx.resume();
      if (pending.current === null) pending.current = loadLocalManifest().then((m) => createSfx(ctx, { local: m }));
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
      play(ready);
    } catch {
      // Audio unavailable or refused: stay silent.
    }
  }

  function choose(slot: SoundSlot, choice: SoundChoice) {
    if (!supporter && isSupporterSound(choice)) {
      markTried(slot, true);
      void withSfx((ready) => ready.preview(slot, choice)); // heard once, not picked
      return;
    }
    markTried(slot, false);
    updateSettings((cur) => (cur.sound[slot] === choice ? cur : { ...cur, sound: { ...cur.sound, [slot]: choice } }));
    void withSfx((ready) => ready.preview(slot)); // reads the choice back from the settings just saved
  }

  function setLevel(slot: SoundSlot, level: number) {
    if (!Number.isFinite(level) || level < 0 || level > 1) return;
    updateSettings((cur) => ({ ...cur, sound: { ...cur.sound, levels: { ...cur.sound.levels, [slot]: level } } }));
    if (sfx.current) apply(sfx.current, getSettings());
  }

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
            updateSettings((cur) => setVolume(cur, volume));
            if (sfx.current) apply(sfx.current, getSettings());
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
            updateSettings((cur) => ({ ...cur, sound: { ...cur.sound, muted: e.target.checked } }));
            if (sfx.current) apply(sfx.current, getSettings());
          }}
        />
      </Setting>
      <Setting id="pitchClimb" name="pitch climbs with your streak" as="label">
        <input
          type="checkbox"
          aria-label="pitch climbs with your streak"
          aria-describedby={hintId('pitchClimb')}
          data-testid="pitch-climb"
          checked={s.sound.pitchClimb}
          onChange={(e) => {
            updateSettings((cur) => ({ ...cur, sound: { ...cur.sound, pitchClimb: e.target.checked } }));
            if (sfx.current) apply(sfx.current, getSettings());
          }}
        />
      </Setting>
      {SOUND_SLOTS.map((slot) => {
        const stored = s.sound[slot];
        const here = PLAIN.includes(stored) || (local?.sounds.some((l) => l.id === stored) ?? false);
        // For a non-supporter: the perk link after a supporter sound was chosen, or while one is stored (with the lapse note).
        const kept = settled && isSupporterSound(stored);
        const aux =
          supporter || (!tried.has(slot) && !kept) ? null : (
            <div className="snd-aux">
              <Link href="/supporter" data-testid={`${slot}-perk`}>
                supporter perk
              </Link>
              {kept && (
                <span className="ac-dim" data-testid={`${slot}-note`}>
                  plays while you&apos;re a supporter
                </span>
              )}
            </div>
          );
        return (
          <Setting key={slot} id={SLOT_HINT[slot]} name={SLOT_LABEL[slot]}>
            <div className="snd-pick">
              <div className="snd">
                <select
                  aria-label={SLOT_LABEL[slot]}
                  aria-describedby={hintId(SLOT_HINT[slot])}
                  data-testid={`choice-${slot}`}
                  value={stored}
                  onChange={(e) => {
                    if (isChoice(e.target.value)) choose(slot, e.target.value);
                  }}
                >
                  {PUBLIC_SOUNDS.map((id) => (
                    <option key={id} value={id}>
                      {SOUND_LABEL[id]}
                    </option>
                  ))}
                  <option value="off">{SOUND_LABEL.off}</option>
                  <optgroup label={SUPPORTER_TAG} data-testid={`supporter-${slot}`}>
                    {SUPPORTER_SOUNDS.map((id) => (
                      <option key={id} value={id}>
                        {SOUND_LABEL[id]}
                      </option>
                    ))}
                  </optgroup>
                  {local !== null && local.sounds.length > 0 && (
                    <optgroup label="local">
                      {local.sounds.map((l) => (
                        <option key={l.id} value={l.id}>
                          {SOUND_LABEL[l.id]}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {!here && (
                    <option value={stored} disabled>
                      {SOUND_LABEL[stored]} (local only)
                    </option>
                  )}
                </select>
                <IconButton label={`play ${SLOT_LABEL[slot]}`} icon={<PlayIcon size={14} />} data-testid={`play-${slot}`} onClick={() => void withSfx((ready) => ready.preview(slot))} />
                <input
                  type="range"
                  aria-label={`${SLOT_LABEL[slot]} level`}
                  aria-describedby={hintId(SLOT_HINT[slot])}
                  min={0}
                  max={100}
                  step={1}
                  data-testid={`level-${slot}`}
                  value={Math.round(s.sound.levels[slot] * 100)}
                  onChange={(e) => setLevel(slot, e.target.valueAsNumber / 100)}
                />
              </div>
              {aux}
            </div>
          </Setting>
        );
      })}
      <Setting id="soundPreview" name="preview">
        <div className="btns" role="group" aria-label="preview" aria-describedby={hintId('soundPreview')}>
          {NAMES.map((n) => (
            <Button key={n} icon={<PlayIcon size={14} />} data-testid={`sound-${n}`} onClick={() => void withSfx((ready) => ready.play(n))}>
              {SFX_LABEL[n]}
            </Button>
          ))}
        </div>
      </Setting>
      <p className="snd-credit" data-testid="sound-credit">
        <a href="https://github.com/ver-ka/aimVer/blob/main/public/sfx/README.md" target="_blank" rel="noopener noreferrer">
          osu sounds
        </a>
        : ppy,{' '}
        <a href="https://creativecommons.org/licenses/by-nc/4.0/" target="_blank" rel="noopener noreferrer">
          cc by-nc 4.0
        </a>
      </p>
    </div>
  );
}

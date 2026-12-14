'use client';

import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { REACTIONS, type Reaction } from '../../rooms/live';
import { Button } from '../components/Button';

// Quick reactions: the four buttons, keys 1–4 while `keys` is on (outside a run), and the viewer's
// `mute reactions` toggle, remembered on this device. While the bus is down (`disabled`) a reaction
// cannot go out, so the buttons and keys are off.

export const MUTE_KEY = 'aimver.room.mute';

function readMute(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

/** The viewer's mute, remembered in localStorage (the room page renders on the client only, so it is read at once). */
export function useMute(): [boolean, (on: boolean) => void] {
  const [muted, setMuted] = useState(readMute);
  const set = useCallback((on: boolean) => {
    setMuted(on);
    try {
      localStorage.setItem(MUTE_KEY, on ? '1' : '0');
    } catch {
      // no storage: kept for this page only
    }
  }, []);
  return [muted, set];
}

/** A key typed into a field, not a hotkey. */
export const typingIn = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');

export function Reactions({ onReact, muted, setMuted, keys, disabled = false }: { onReact(r: Reaction): void; muted: boolean; setMuted(on: boolean): void; keys: boolean; disabled?: boolean }): ReactElement {
  useEffect(() => {
    if (!keys || disabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || typingIn(e.target)) return;
      const i = ['1', '2', '3', '4'].indexOf(e.key);
      if (i >= 0) onReact(REACTIONS[i]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keys, disabled, onReact]);

  return (
    <div className="rm-reacts" data-testid="reactions">
      <div className="rm-react-btns" role="group" aria-label="reactions">
        {REACTIONS.map((r, i) => (
          <Button key={r} className="rm-react-btn" data-react={r} disabled={disabled} onClick={() => onReact(r)}>
            <span className="rm-key" aria-hidden="true">
              {i + 1}
            </span>
            {r}
          </Button>
        ))}
      </div>
      <Button aria-pressed={muted} className="rm-toggle" onClick={() => setMuted(!muted)}>
        mute reactions
      </Button>
    </div>
  );
}

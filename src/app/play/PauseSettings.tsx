'use client';

import { useEffect, useRef, type ReactElement } from 'react';
import { IconButton } from '../components/Button';
import { CrossIcon } from '../components/icons';
import { SettingsTabs } from '../settings/SettingsTabs';

/**
 * The settings over the start overlay, so a setting can change between runs without leaving the
 * drill: it opens when a run is cut short (Esc, or the lock lost another way) and from the overlay's
 * `settings` link. A change takes effect from the next run, which starts as ever: a click on the
 * overlay around the card, or R. A press inside the card never reaches the overlay. Esc (the page's
 * key handler) or the cross closes it.
 */
export function PauseSettings({ onClose }: { onClose: () => void }): ReactElement {
  const card = useRef<HTMLDivElement>(null);
  // Focus moves into the card, so the keyboard reaches the tabs at once.
  useEffect(() => card.current?.focus(), []);
  return (
    <div
      ref={card}
      tabIndex={-1}
      className="pause"
      data-testid="pause-settings"
      role="dialog"
      aria-label="settings"
      onClick={(ev) => ev.stopPropagation()}
      onPointerDown={(ev) => ev.stopPropagation()}
    >
      <header className="pause-head">
        <h2>settings</h2>
        <span className="pause-note">changes apply from your next run</span>
        <IconButton label="close settings" icon={<CrossIcon size={16} />} onClick={onClose} data-testid="pause-close" />
      </header>
      <SettingsTabs initial="general" embedded />
    </div>
  );
}

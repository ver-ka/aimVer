'use client';

import { MODE_LABEL, toggleMode } from '../mode';
import { useLight } from '../useMode';
import { MoonIcon, SunIcon } from './icons';

/**
 * The navbar's sun and moon: a moon while the page is dark, a sun while it is light; a press switches to
 * the other. One fixed name, `Light mode`, pressed while the page is light, so its state reads true.
 */
export function ModeToggle() {
  const light = useLight();
  // Until the browser's mode is known, a blank of the button's size, so nothing shifts.
  if (light === null) return <span className="modeph" aria-hidden="true" />;
  return (
    <button type="button" className="modebtn" aria-label={`${MODE_LABEL.light} mode`} aria-pressed={light} onClick={toggleMode}>
      <SunIcon size={18} />
      <MoonIcon size={18} />
    </button>
  );
}

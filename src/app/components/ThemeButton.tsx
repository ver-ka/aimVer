'use client';

import { useEffect, useRef, useState, type ReactElement } from 'react';
import { DARK_THEMES, LIGHT_THEMES, pickTheme, shownTheme, themeLabel } from '../mode';
import { ThemeFace } from '../settings/sections/ThemePicker';
import { useDarkTheme, useLight, useLightTheme } from '../useMode';
import { Button } from './Button';
import { PaletteIcon } from './icons';

const SIDE_LABEL = { dark: 'Dark', light: 'Light' } as const;

const SIDES = [
  ['dark', DARK_THEMES],
  ['light', LIGHT_THEMES],
] as const;

/**
 * The footer's palette button, at its bottom left: the palette and the name of the theme on screen. A
 * press opens a panel above it of every theme, the dark ones then the light, the one on screen checked;
 * a choice shows at once (it sets that side's mode too, `pickTheme`) and the panel stays open to try
 * another. Escape, a press outside the panel, or a second press on the button closes it.
 */
export function ThemeButton(): ReactElement {
  const light = useLight();
  const dark = useDarkTheme();
  const lightPick = useLightTheme();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPress = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onPress);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPress);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Until the browser's mode is known, a blank of the button's height, so nothing shifts (as ModeToggle).
  if (light === null) return <span className="theme-ph" aria-hidden="true" />;
  const shown = shownTheme(light, dark, lightPick);
  return (
    <div className="theme-wrap" ref={wrap}>
      <Button ref={button} className="theme-btn" icon={<PaletteIcon size={14} />} data-testid="footer-theme" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {themeLabel(shown)}
      </Button>
      {open && (
        <div className="theme-pop" role="dialog" aria-label="Theme" data-testid="theme-pop">
          {SIDES.map(([side, themes]) => (
            <div key={side} className="theme-group" role="group" aria-label={SIDE_LABEL[side]}>
              <span className="theme-side" aria-hidden="true">
                {SIDE_LABEL[side]}
              </span>
              {themes.map((t) => (
                <button key={t} type="button" className="opt theme-opt" aria-pressed={t === shown} data-testid={`theme-pop-${t}`} onClick={() => pickTheme(t)}>
                  <ThemeFace theme={t} />
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

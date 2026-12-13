'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { DARK_THEMES, LIGHT_THEMES, isSupporterTheme, pickTheme, shownTheme, themeLabel, type Theme } from '../mode';
import { ThemeFace } from '../settings/sections/ThemePicker';
import { useDarkTheme, useLight, useLightTheme, useSupporterHint, useThemePreview } from '../useMode';
import { Button } from './Button';
import { PaletteIcon } from './icons';
import { useSupporter } from './useSupporter';

const SIDE_LABEL = { dark: 'dark', light: 'light' } as const;

const SIDES = [
  ['dark', DARK_THEMES],
  ['light', LIGHT_THEMES],
] as const;

/**
 * The footer's palette button, at its bottom left: the palette and the name of the theme on screen. A
 * press opens a panel above it of every theme, the dark ones then the light, the one on screen checked;
 * a choice shows at once (it sets that side's mode too, `pickTheme`) and the panel stays open to try
 * another. Escape, a press outside the panel, or a second press on the button closes it. The supporter
 * themes, tagged `supporter`, pick only for a supporter: anyone else's press leaves the theme as it was
 * and the panel shows `supporter perk`, a link to /supporter.
 */
export function ThemeButton(): ReactElement {
  const light = useLight();
  const dark = useDarkTheme();
  const lightPick = useLightTheme();
  /** What the page's theme goes by (the hint, until the account answers): the name shown matches the page. */
  const shownSupporter = useSupporterHint();
  /** Who may pick a supporter theme: the account's answer. */
  const supporter = useSupporter();
  const [open, setOpen] = useState(false);
  const preview = useThemePreview();
  /** A non-supporter has pressed a supporter theme in the open panel. */
  const [tried, setTried] = useState(false);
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
  const shown = shownTheme(light, dark, lightPick, shownSupporter);
  const choose = (t: Theme) => {
    if (!supporter && isSupporterTheme(t)) {
      setTried(true);
      return;
    }
    setTried(false);
    pickTheme(t);
  };
  const toggle = () => {
    setTried(false);
    setOpen((o) => !o);
  };
  return (
    <div className="theme-wrap" ref={wrap}>
      <Button ref={button} className="theme-btn" icon={<PaletteIcon size={14} />} data-testid="footer-theme" aria-haspopup="dialog" aria-expanded={open} onClick={toggle}>
        {themeLabel(shown)}
      </Button>
      {open && (
        <div className="theme-pop" role="dialog" aria-label="theme" data-testid="theme-pop" onPointerLeave={preview.clear}>
          {SIDES.map(([side, themes]) => (
            <div key={side} className="theme-group" role="group" aria-label={SIDE_LABEL[side]}>
              <span className="theme-side" aria-hidden="true">
                {SIDE_LABEL[side]}
              </span>
              {themes.map((t) => (
                <button key={t} type="button" className="opt theme-opt" aria-pressed={t === shown} data-testid={`theme-pop-${t}`} onClick={() => choose(t)} onPointerEnter={(ev) => preview.show(t, ev)}>
                  <ThemeFace theme={t} />
                </button>
              ))}
            </div>
          ))}
          {tried && !supporter && (
            <Link href="/supporter" className="theme-perk" data-testid="theme-pop-perk">
              supporter perk
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

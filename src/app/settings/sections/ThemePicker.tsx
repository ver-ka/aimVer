'use client';

import type { ReactElement } from 'react';
import { CheckIcon } from '../../components/icons';
import { themeLabel, type Theme } from '../../mode';

/** The tokens a theme's strip shows, in order. */
const SWATCHES = ['--bg', '--fg', '--blue', '--red', '--green', '--yellow'] as const;

/**
 * A theme option's face, here and in the footer's palette panel (ThemeButton.tsx): its six swatches, each
 * a token in that theme's own palette (the strip carries its `data-theme`, globals.css), then its name,
 * then the check the chosen option shows.
 */
export function ThemeFace({ theme }: { theme: Theme }): ReactElement {
  return (
    <>
      <span className="theme-strip" data-theme={theme} aria-hidden="true">
        {SWATCHES.map((v) => (
          <i key={v} style={{ background: `var(${v})` }} />
        ))}
      </span>
      <span>{themeLabel(theme)}</span>
      <span className="opt-check">
        <CheckIcon size={14} />
      </span>
    </>
  );
}

/**
 * One side's theme pick (settings → display): a radio card per theme, `display-<id>-<theme>`, in the one
 * selected look (`.opt`). A pick changes that side's theme only, never the mode.
 */
export function ThemePicker<T extends Theme>({
  id,
  label,
  themes,
  value,
  onPick,
}: {
  id: 'dark-theme' | 'light-theme';
  label: 'Dark theme' | 'Light theme';
  themes: readonly T[];
  value: T;
  onPick: (t: T) => void;
}): ReactElement {
  return (
    <div className="theme-opts" role="radiogroup" aria-label={label}>
      {themes.map((t) => {
        const on = t === value;
        return (
          <label key={t} className={on ? 'opt theme-opt on' : 'opt theme-opt'} data-testid={`display-${id}-${t}`}>
            <input type="radio" name={id} className="theme-in" checked={on} onChange={() => onPick(t)} />
            <ThemeFace theme={t} />
          </label>
        );
      })}
    </div>
  );
}

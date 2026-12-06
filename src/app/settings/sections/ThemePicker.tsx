'use client';

import type { ReactElement } from 'react';
import { CheckIcon } from '../../components/icons';
import type { Theme } from '../../mode';

/** The tokens a theme's strip shows, in order. */
const SWATCHES = ['--bg', '--fg', '--blue', '--red', '--green', '--yellow'] as const;

/** A theme's six swatches, each a token in that theme's own palette: the strip carries its `data-theme` (globals.css). */
export function ThemeStrip({ theme }: { theme: Theme }): ReactElement {
  return (
    <span className="theme-strip" data-theme={theme} aria-hidden="true">
      {SWATCHES.map((v) => (
        <i key={v} style={{ background: `var(${v})` }} />
      ))}
    </span>
  );
}

/**
 * One side's theme pick (settings → display): a radio card per theme, `display-<id>-<theme>`, its strip
 * then its name, the chosen one in the one selected look (`.opt`). A pick changes that side's theme only.
 */
export function ThemePicker<T extends Theme>({
  id,
  label,
  themes,
  value,
  onPick,
}: {
  id: 'dark-theme' | 'light-theme';
  label: 'dark theme' | 'light theme';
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
            <ThemeStrip theme={t} />
            <span>{t}</span>
            <span className="opt-check">
              <CheckIcon size={14} />
            </span>
          </label>
        );
      })}
    </div>
  );
}

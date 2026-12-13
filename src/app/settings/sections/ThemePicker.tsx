'use client';

import Link from 'next/link';
import { useState, type ReactElement } from 'react';
import { CheckIcon } from '../../components/icons';
import { useAccount } from '../../components/useAccount';
import { supporterOf, useSupporter } from '../../components/useSupporter';
import { SUPPORTER_TAG, type SettingId } from '../labels';
import { hintId } from '../Setting';
import { isSupporterTheme, themeLabel, type Theme } from '../../mode';
import { useThemePreview } from '../../useMode';

/** The tokens a theme's strip shows, in order. */
const SWATCHES = ['--bg', '--fg', '--blue', '--red', '--green', '--yellow'] as const;

/**
 * A theme option's face, here and in the footer's palette panel (ThemeButton.tsx): its six swatches, each
 * a token in that theme's own palette (the strip carries its `data-theme`, globals.css), then its name
 * (a supporter theme's tagged `supporter`), then the check the chosen option shows. The strip shows a
 * supporter theme's palette to anyone: its preview.
 */
export function ThemeFace({ theme }: { theme: Theme }): ReactElement {
  return (
    <>
      <span className="theme-strip" data-theme={theme} aria-hidden="true">
        {SWATCHES.map((v) => (
          <i key={v} style={{ background: `var(${v})` }} />
        ))}
      </span>
      <span>
        {themeLabel(theme)}
        {isSupporterTheme(theme) && (
          <>
            {' '}
            <span className="theme-tag">{SUPPORTER_TAG}</span>
          </>
        )}
      </span>
      <span className="opt-check">
        <CheckIcon size={14} />
      </span>
    </>
  );
}

/**
 * One side's theme pick (settings → display): a radio card per theme, `display-<id>-<theme>`, in the one
 * selected look (`.opt`). A pick changes that side's theme only, never the mode. A supporter theme picks
 * only for a supporter: anyone else's click leaves the pick as it was, and the row shows `supporter perk`,
 * a link to /supporter. A supporter theme picked while a supporter stays picked (and stored) after a
 * lapse, noted `shows while you're a supporter`; meanwhile the page shows the side's default (mode.ts).
 */
export function ThemePicker<T extends Theme>({
  id,
  label,
  hint,
  themes,
  value,
  onPick,
}: {
  id: 'dark-theme' | 'light-theme';
  label: 'dark theme' | 'light theme';
  hint?: SettingId;
  themes: readonly T[];
  value: T;
  onPick: (t: T) => void;
}): ReactElement {
  const supporter = useSupporter();
  /** Whether the account has answered, so a supporter never sees the lapse note while it loads. */
  const settled = supporterOf(useAccount(), new Date()) !== null;
  /** A non-supporter has clicked a supporter theme: the row shows the link to /supporter. */
  const [tried, setTried] = useState(false);
  const preview = useThemePreview();

  function choose(t: T) {
    if (!supporter && isSupporterTheme(t)) {
      setTried(true);
      return;
    }
    setTried(false);
    onPick(t);
  }

  const kept = settled && isSupporterTheme(value);
  const aux =
    supporter || (!tried && !kept) ? null : (
      <div className="theme-aux">
        <Link href="/supporter" data-testid={`display-${id}-perk`}>
          supporter perk
        </Link>
        {kept && (
          <span className="ac-dim" data-testid={`display-${id}-note`}>
            shows while you&apos;re a supporter
          </span>
        )}
      </div>
    );

  return (
    <div className="theme-pick">
      <div className="theme-opts" role="radiogroup" aria-label={label} aria-describedby={hint === undefined ? undefined : hintId(hint)} onPointerLeave={preview.clear}>
        {themes.map((t) => {
          const on = t === value;
          return (
            <label key={t} className={on ? 'opt theme-opt on' : 'opt theme-opt'} data-testid={`display-${id}-${t}`} onPointerEnter={(ev) => preview.show(t, ev)}>
              <input type="radio" name={id} className="theme-in" checked={on} onChange={() => choose(t)} />
              <ThemeFace theme={t} />
            </label>
          );
        })}
      </div>
      {aux}
    </div>
  );
}

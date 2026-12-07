'use client';

import dynamic from 'next/dynamic';
import { resolveDisplay, TARGET_SWATCHES } from '../../../render/display';
import { COLOUR_BLIND, MAP_THEMES, RENDER_SCALES, resetPerformance, setPerformance, type Settings } from '../../../store';
import { updateSettings } from '../../components/useSettings';
import { resetDisplay, setColourBlind, setMapColour, setMapTheme, setOutlineColour, setOutlineWidth, setTargetColour, withMap, withTarget, type MapColour } from '../logic';
import { DARK_THEMES, LIGHT_THEMES, MODES, setDarkTheme, setLightTheme, setMode } from '../../mode';
import { useDarkTheme, useLightTheme, useMode } from '../../useMode';
import { usePerformance } from '../../usePerformance';
import { ThemePicker } from './ThemePicker';

// The preview draws with three.js: its code loads when this tab opens, never with the settings page,
// which every page's navbar links to (and so prefetches). Its empty box holds the place meanwhile.
const DisplayPreview = dynamic(() => import('./DisplayPreview').then((m) => m.DisplayPreview), { ssr: false, loading: () => <div className="dpreview" /> });

const MAP_COLOURS: readonly MapColour[] = ['walls', 'floor', 'grid', 'accent'];
const WIDTHS = [1, 2, 3, 4] as const;

const slug = (v: string) => v.replace('#', '').replace(/ /g, '-');

/** A row of option buttons, one pressed, each `display-<id>-<option>`. */
function Options<T extends string | number | boolean>({ id, label, options, value, onPick }: { id: string; label: string; options: readonly (readonly [T, string])[]; value: T; onPick: (v: T) => void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={text} type="button" aria-pressed={v === value} data-testid={`display-${id}-${slug(text)}`} onClick={() => onPick(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

const ON_OFF = [[true, 'on'], [false, 'off']] as const;
const OFF_ON = [[false, 'off'], [true, 'on']] as const;
const SCALES = RENDER_SCALES.map((r) => [r, `${r * 100}%`] as const);

/** The tab's reset: every display setting, and this device's performance settings (spec Call 29). */
function resetAll(): void {
  updateSettings(resetDisplay);
  resetPerformance();
}

export function DisplaySection({ s }: { s: Settings }) {
  const d = s.display;
  const { target, map } = d;
  const shown = resolveDisplay(d).map;
  const swatched = TARGET_SWATCHES.includes(target.colour);
  // The site's light or dark mode and each side's theme: this browser's, in their own keys (mode.ts), the
  // mode shared with the navbar's toggle.
  const mode = useMode();
  const darkTheme = useDarkTheme();
  const lightTheme = useLightTheme();
  // This device's, in their own key (store/performance.ts), never synced.
  const perf = usePerformance();
  return (
    <div className="panel display" data-testid="display-panel">
      <div className="field top">
        preview
        <DisplayPreview display={d} crosshair={s.crosshair} />
      </div>
      <div className="field">
        mode
        <Options id="mode" label="mode" options={MODES.map((m) => [m, m] as const)} value={mode} onPick={setMode} />
      </div>
      <div className="field base">
        dark theme
        <ThemePicker id="dark-theme" label="dark theme" themes={DARK_THEMES} value={darkTheme} onPick={setDarkTheme} />
      </div>
      <div className="field base">
        light theme
        <ThemePicker id="light-theme" label="light theme" themes={LIGHT_THEMES} value={lightTheme} onPick={setLightTheme} />
      </div>
      <div className="field">
        colour blind
        <Options id="colour-blind" label="colour blind" options={COLOUR_BLIND.map((m) => [m, m] as const)} value={d.colourBlind} onPick={(m) => updateSettings((cur) => setColourBlind(cur, m))} />
      </div>

      <div className="dhead">targets</div>
      <div className="field in">
        colour
        <div className="swatches">
          <div className="swatch-row" role="group" aria-label="colour" data-testid="display-colour">
            {TARGET_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                className="swatch"
                style={{ background: hex }}
                aria-label={hex}
                aria-pressed={target.colour === hex}
                data-testid={`display-colour-${slug(hex)}`}
                onClick={() => updateSettings((cur) => setTargetColour(cur, hex))}
              />
            ))}
          </div>
          <label className={swatched ? 'sub' : 'sub picked'}>
            custom
            <input type="color" data-testid="display-colour-custom" value={target.colour} onChange={(e) => updateSettings((cur) => setTargetColour(cur, e.target.value))} />
          </label>
        </div>
      </div>
      <div className="field in">
        shading
        <Options id="shading" label="shading" options={[['lit', 'lit'], ['flat', 'flat']] as const} value={target.shading} onPick={(shading) => updateSettings((cur) => withTarget(cur, { shading }))} />
      </div>
      <div className="field in">
        outline
        <div className="dline">
          <Options id="outline" label="outline" options={OFF_ON} value={target.outline.on} onPick={(on) => updateSettings((cur) => withTarget(cur, { outline: { ...cur.display.target.outline, on } }))} />
          <label className="sub">
            colour
            <input type="color" aria-label="outline colour" data-testid="display-outline-colour" value={target.outline.colour} onChange={(e) => updateSettings((cur) => setOutlineColour(cur, e.target.value))} />
          </label>
          <div className="sub">
            width
            <Options id="outline-width" label="width" options={WIDTHS.map((w) => [w, String(w)] as const)} value={target.outline.width} onPick={(w) => updateSettings((cur) => setOutlineWidth(cur, w))} />
          </div>
        </div>
      </div>
      <div className="field in">
        hit effect
        <Options id="hit-effect" label="hit effect" options={ON_OFF} value={target.hitEffect} onPick={(hitEffect) => updateSettings((cur) => withTarget(cur, { hitEffect }))} />
      </div>

      <div className="dhead">map</div>
      <div className="field in">
        theme
        <Options id="theme" label="theme" options={MAP_THEMES.map((t) => [t, t] as const)} value={map.theme} onPick={(theme) => updateSettings((cur) => setMapTheme(cur, theme))} />
      </div>
      <div className="field in base">
        colours
        <div className="dcolours">
          {MAP_COLOURS.map((key) => (
            <div key={key} className="sub">
              <label htmlFor={`display-${key}`}>{key}</label>
              <input
                id={`display-${key}`}
                type="color"
                aria-label={`${key} colour`}
                data-testid={`display-${key}`}
                value={shown[key]}
                onChange={(e) => updateSettings((cur) => setMapColour(cur, key, e.target.value))}
              />
              <button
                type="button"
                className="btn quiet"
                aria-label={`${key} theme`}
                aria-pressed={map[key] === null}
                data-testid={`display-${key}-theme`}
                onClick={() => updateSettings((cur) => setMapColour(cur, key, null))}
              >
                theme
              </button>
            </div>
          ))}
        </div>
      </div>
      <div className="field in">
        grid lines
        <Options id="grid-lines" label="grid lines" options={ON_OFF} value={map.gridOn} onPick={(gridOn) => updateSettings((cur) => withMap(cur, { gridOn }))} />
      </div>
      <div className="field in">
        scenery
        <Options id="scenery" label="scenery" options={ON_OFF} value={map.scenery} onPick={(scenery) => updateSettings((cur) => withMap(cur, { scenery }))} />
      </div>

      <div className="dhead">performance</div>
      <div className="field in">
        render scale
        <Options id="render-scale" label="render scale" options={SCALES} value={perf.renderScale} onPick={(renderScale) => setPerformance({ renderScale })} />
      </div>
      <div className="field in">
        anti-aliasing
        <Options id="anti-aliasing" label="anti-aliasing" options={ON_OFF} value={perf.antialias} onPick={(antialias) => setPerformance({ antialias })} />
      </div>
      <div className="field in">
        fps counter
        <Options id="fps-counter" label="fps counter" options={OFF_ON} value={perf.fpsCounter} onPick={(fpsCounter) => setPerformance({ fpsCounter })} />
      </div>
      <div className="field in">
        low latency
        <Options id="low-latency" label="low latency" options={OFF_ON} value={perf.lowLatency} onPick={(lowLatency) => setPerformance({ lowLatency })} />
      </div>

      <div className="dfoot">
        <button type="button" className="btn" data-testid="display-reset" onClick={resetAll}>
          reset
        </button>
      </div>
    </div>
  );
}

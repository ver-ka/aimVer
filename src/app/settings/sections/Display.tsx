'use client';

import dynamic from 'next/dynamic';
import { resolveDisplay, TARGET_SWATCHES } from '../../../render/display';
import { COLOUR_BLIND, MAP_THEMES, RENDER_SCALES, resetPerformance, setPerformance, type Settings } from '../../../store';
import { updateSettings } from '../../components/useSettings';
import { resetDisplay, setColourBlind, setMapColour, setMapTheme, setOutlineColour, setOutlineWidth, setTargetColour, withMap, withTarget, type MapColour } from '../logic';
import { DARK_THEMES, LIGHT_THEMES, MODES, MODE_LABEL, setDarkTheme, setLightTheme, setMode } from '../../mode';
import { useDarkTheme, useLightTheme, useMode } from '../../useMode';
import { usePerformance } from '../../usePerformance';
import { Button } from '../../components/Button';
import { COLOUR_BLIND_LABEL, MAP_THEME_LABEL, OFF_LABEL, ON_LABEL, SHADING_LABEL, type SettingId } from '../labels';
import { hintId, Setting } from '../Setting';
import { ThemePicker } from './ThemePicker';

// The preview draws with three.js: its code loads when this tab opens, never with the settings page,
// which every page's navbar links to (and so prefetches). Its empty box holds the place meanwhile.
const DisplayPreview = dynamic(() => import('./DisplayPreview').then((m) => m.DisplayPreview), { ssr: false, loading: () => <div className="dpreview" role="img" aria-label="Preview" aria-describedby={hintId('preview')} /> });

const MAP_COLOURS: readonly MapColour[] = ['walls', 'floor', 'grid', 'accent'];
const WIDTHS = [1, 2, 3, 4] as const;
const MAP_COLOUR_LABEL: Readonly<Record<MapColour, string>> = { walls: 'Walls', floor: 'Floor', grid: 'Grid', accent: 'Accent' };

const slug = (v: string) => v.replace('#', '').replace(/ /g, '-').toLowerCase();

/** A row of option buttons, one pressed, each `display-<id>-<option>`. */
function Options<T extends string | number | boolean>({ id, label, hint, options, value, onPick }: { id: string; label: string; hint?: SettingId; options: readonly (readonly [T, string])[]; value: T; onPick: (v: T) => void }) {
  return (
    <div className="seg" role="group" aria-label={label} aria-describedby={hint === undefined ? undefined : hintId(hint)}>
      {options.map(([v, text]) => (
        <button key={text} type="button" aria-pressed={v === value} data-testid={`display-${id}-${slug(text)}`} onClick={() => onPick(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

const ON_OFF = [[true, ON_LABEL], [false, OFF_LABEL]] as const;
const OFF_ON = [[false, OFF_LABEL], [true, ON_LABEL]] as const;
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
      <Setting id="preview" name="Preview" className="top">
        <DisplayPreview display={d} crosshair={s.crosshair} describedBy={hintId('preview')} />
      </Setting>
      <Setting id="mode" name="Mode">
        <Options hint="mode" id="mode" label="Mode" options={MODES.map((m) => [m, MODE_LABEL[m]] as const)} value={mode} onPick={setMode} />
      </Setting>
      <Setting id="darkTheme" name="Dark theme" className="base">
        <ThemePicker hint="darkTheme" id="dark-theme" label="Dark theme" themes={DARK_THEMES} value={darkTheme} onPick={setDarkTheme} />
      </Setting>
      <Setting id="lightTheme" name="Light theme" className="base">
        <ThemePicker hint="lightTheme" id="light-theme" label="Light theme" themes={LIGHT_THEMES} value={lightTheme} onPick={setLightTheme} />
      </Setting>
      <Setting id="colourBlind" name="Colour blind mode">
        <Options hint="colourBlind" id="colour-blind" label="Colour blind mode" options={COLOUR_BLIND.map((m) => [m, COLOUR_BLIND_LABEL[m]] as const)} value={d.colourBlind} onPick={(m) => updateSettings((cur) => setColourBlind(cur, m))} />
      </Setting>

      <div className="dhead">Targets</div>
      <Setting id="targetColour" name="Colour" className="in">
        <div className="swatches">
          <div className="swatch-row" role="group" aria-label="Colour" aria-describedby={hintId('targetColour')} data-testid="display-colour">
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
            Custom
            <input type="color" data-testid="display-colour-custom" value={target.colour} onChange={(e) => updateSettings((cur) => setTargetColour(cur, e.target.value))} />
          </label>
        </div>
      </Setting>
      <Setting id="shading" name="Shading" className="in">
        <Options hint="shading" id="shading" label="Shading" options={[['lit', SHADING_LABEL.lit], ['flat', SHADING_LABEL.flat]] as const} value={target.shading} onPick={(shading) => updateSettings((cur) => withTarget(cur, { shading }))} />
      </Setting>
      <Setting id="targetOutline" name="Outline" className="in">
        <div className="dline">
          <Options hint="targetOutline" id="outline" label="Outline" options={OFF_ON} value={target.outline.on} onPick={(on) => updateSettings((cur) => withTarget(cur, { outline: { ...cur.display.target.outline, on } }))} />
          <label className="sub">
            Colour
            <input type="color" aria-label="Outline colour" aria-describedby={hintId('targetOutline')} data-testid="display-outline-colour" value={target.outline.colour} onChange={(e) => updateSettings((cur) => setOutlineColour(cur, e.target.value))} />
          </label>
          <div className="sub">
            Width
            <Options hint="targetOutline" id="outline-width" label="Width" options={WIDTHS.map((w) => [w, String(w)] as const)} value={target.outline.width} onPick={(w) => updateSettings((cur) => setOutlineWidth(cur, w))} />
          </div>
        </div>
      </Setting>
      <Setting id="hitEffect" name="Hit effect" className="in">
        <Options hint="hitEffect" id="hit-effect" label="Hit effect" options={ON_OFF} value={target.hitEffect} onPick={(hitEffect) => updateSettings((cur) => withTarget(cur, { hitEffect }))} />
      </Setting>

      <div className="dhead">Map</div>
      <Setting id="mapTheme" name="Theme" className="in">
        <Options hint="mapTheme" id="theme" label="Map theme" options={MAP_THEMES.map((t) => [t, MAP_THEME_LABEL[t]] as const)} value={map.theme} onPick={(theme) => updateSettings((cur) => setMapTheme(cur, theme))} />
      </Setting>
      <Setting id="mapColours" name="Colours" className="in base">
        <div className="dcolours">
          {MAP_COLOURS.map((key) => (
            <div key={key} className="sub">
              <label htmlFor={`display-${key}`}>{MAP_COLOUR_LABEL[key]}</label>
              <input
                id={`display-${key}`}
                type="color"
                aria-label={`${MAP_COLOUR_LABEL[key]} colour`}
                aria-describedby={hintId('mapColours')}
                data-testid={`display-${key}`}
                value={shown[key]}
                onChange={(e) => updateSettings((cur) => setMapColour(cur, key, e.target.value))}
              />
              <Button
                className="quiet"
                aria-label={`${MAP_COLOUR_LABEL[key]} theme`}
                aria-pressed={map[key] === null}
                data-testid={`display-${key}-theme`}
                onClick={() => updateSettings((cur) => setMapColour(cur, key, null))}
              >
                Theme
              </Button>
            </div>
          ))}
        </div>
      </Setting>
      <Setting id="gridLines" name="Grid lines" className="in">
        <Options hint="gridLines" id="grid-lines" label="Grid lines" options={ON_OFF} value={map.gridOn} onPick={(gridOn) => updateSettings((cur) => withMap(cur, { gridOn }))} />
      </Setting>
      <Setting id="scenery" name="Scenery" className="in">
        <Options hint="scenery" id="scenery" label="Scenery" options={ON_OFF} value={map.scenery} onPick={(scenery) => updateSettings((cur) => withMap(cur, { scenery }))} />
      </Setting>

      <div className="dhead">Performance</div>
      <Setting id="renderScale" name="Render scale" className="in">
        <Options hint="renderScale" id="render-scale" label="Render scale" options={SCALES} value={perf.renderScale} onPick={(renderScale) => setPerformance({ renderScale })} />
      </Setting>
      <Setting id="antiAliasing" name="Anti-aliasing" className="in">
        <Options hint="antiAliasing" id="anti-aliasing" label="Anti-aliasing" options={ON_OFF} value={perf.antialias} onPick={(antialias) => setPerformance({ antialias })} />
      </Setting>
      <Setting id="fpsCounter" name="FPS counter" className="in">
        <Options hint="fpsCounter" id="fps-counter" label="FPS counter" options={OFF_ON} value={perf.fpsCounter} onPick={(fpsCounter) => setPerformance({ fpsCounter })} />
      </Setting>
      <Setting id="lowLatency" name="Low latency" className="in">
        <Options hint="lowLatency" id="low-latency" label="Low latency" options={OFF_ON} value={perf.lowLatency} onPick={(lowLatency) => setPerformance({ lowLatency })} />
      </Setting>

      <div className="dfoot">
        <Button data-testid="display-reset" onClick={resetAll}>
          Reset
        </Button>
      </div>
    </div>
  );
}

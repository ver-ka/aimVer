'use client';

import { useState } from 'react';
import { isHex, type CrosshairSettings, type Settings } from '../../../store';
import { updateSettings } from '../../components/useSettings';
import { NumberField } from '../NumberField';
import type { SettingId } from '../labels';
import { hintId, Setting } from '../Setting';
import { CROSSHAIR_SIZE_MAX, CROSSHAIR_SIZE_MIN, UNIT_MAX, UNIT_MIN } from '../bounds';
import { parseBounded, parseHex } from '../logic';
import { resolveDisplay } from '../../../render/display';
import { CrosshairPreviews } from './CrosshairPreviews';

type Part = 'outline' | 'dot' | 'inner';

const fmt = (n: number) => String(Number(n.toFixed(3)));

function edit(fn: (c: CrosshairSettings) => CrosshairSettings): void {
  updateSettings((cur) => ({ ...cur, crosshair: fn(cur.crosshair) }));
}

function setField(part: Part, key: string, value: number | boolean): void {
  edit((c) => ({ ...c, [part]: { ...c[part], [key]: value } }));
}

const PART_NAME: Record<Part, string> = { inner: 'inner lines', dot: 'dot', outline: 'outline' };

/** A number row: its name, the number field and a slider with the field's bounds, kept in step. */
function Row({ part, label, setting, testId, value, kind, onCommit, off }: { part: Part; label: string; setting: SettingId; testId: string; value: number; kind: 'size' | 'unit'; onCommit: (n: number) => void; off: boolean }) {
  const [min, max, step] = kind === 'size' ? [CROSSHAIR_SIZE_MIN, CROSSHAIR_SIZE_MAX, 1] : [UNIT_MIN, UNIT_MAX, 0.01];
  return (
    <Setting id={setting} name={label} as="label" className="in xh-row">
      <span className="xh-ctl">
        <NumberField ariaLabel={label} describedBy={hintId(setting)} testId={testId} value={value} format={fmt} parse={(v) => parseBounded(v, min, max)} onCommit={onCommit} disabled={off} />
        <input type="range" aria-label={`${part} ${label} slider`} data-testid={`${testId}-slider`} min={min} max={max} step={step} value={value} disabled={off} onChange={(e) => onCommit(Number(e.target.value))} />
      </span>
    </Setting>
  );
}

type Rows = readonly { key: string; label: string; setting: SettingId; kind: 'size' | 'unit' }[];
const ROWS: Record<Part, Rows> = {
  inner: [
    { key: 'length', label: 'length', setting: 'innerLength', kind: 'size' },
    { key: 'thickness', label: 'thickness', setting: 'innerThickness', kind: 'size' },
    { key: 'offset', label: 'offset', setting: 'innerOffset', kind: 'size' },
    { key: 'opacity', label: 'opacity', setting: 'innerOpacity', kind: 'unit' },
  ],
  dot: [
    { key: 'size', label: 'size', setting: 'dotSize', kind: 'size' },
    { key: 'opacity', label: 'opacity', setting: 'dotOpacity', kind: 'unit' },
  ],
  outline: [
    { key: 'thickness', label: 'thickness', setting: 'outlineThickness', kind: 'size' },
    { key: 'opacity', label: 'opacity', setting: 'outlineOpacity', kind: 'unit' },
  ],
};

/** A part: a head with its name, info mark and switch (the checkbox, as a switch), then its number rows. */
function PartGroup({ c, part }: { c: CrosshairSettings; part: Part }) {
  const on = c[part].on;
  return (
    <div className="xh-part" data-part={part} data-off={on ? undefined : ''}>
      <Setting id={part} name={PART_NAME[part]} as="label" className="xh-head">
        <input type="checkbox" role="switch" aria-checked={on} aria-label={PART_NAME[part]} aria-describedby={hintId(part)} data-testid={`${part}-on`} checked={on} onChange={(e) => setField(part, 'on', e.target.checked)} />
      </Setting>
      {ROWS[part].map((r) => {
        const part_ = c[part] as unknown as Record<string, number>;
        return <Row key={r.key} part={part} label={r.label} setting={r.setting} testId={`${part}-${r.key}`} value={part_[r.key]} kind={r.kind} off={!on} onCommit={(n) => setField(part, r.key, n)} />;
      })}
    </div>
  );
}

/** The colour: the swatch (the colour input) and a hex field that applies a valid #rrggbb and shows the colour again otherwise. */
function ColourRow({ color }: { color: string }) {
  const [text, setText] = useState<string | null>(null);
  const shown = isHex(color) ? color : '#98c379';
  const apply = () => {
    const h = text === null || text === shown ? null : parseHex(text);
    if (h !== null) edit((x) => ({ ...x, color: h }));
    setText(null);
  };
  return (
    <Setting id="crosshairColour" name="colour" as="label" className="xh-colour">
      <span className="xh-ctl">
        <input type="color" aria-label="colour" aria-describedby={hintId('crosshairColour')} data-testid="color" value={shown} onChange={(e) => edit((x) => ({ ...x, color: e.target.value }))} />
        <input
          type="text"
          aria-label="hex"
          spellCheck={false}
          autoComplete="off"
          data-testid="hex"
          value={text ?? shown}
          onFocus={() => setText(shown)}
          onChange={(e) => setText(e.target.value)}
          onBlur={apply}
          onKeyDown={(e) => {
            if (e.key === 'Enter') apply();
          }}
        />
      </span>
    </Setting>
  );
}

export function CrosshairSection({ s }: { s: Settings }) {
  const c = s.crosshair;
  return (
    <div className="panel crosshair" data-testid="crosshair-panel">
      <CrosshairPreviews c={c} target={resolveDisplay(s.display).target} />
      <div className="xh-controls">
        <ColourRow color={c.color} />
        <PartGroup c={c} part="inner" />
        <PartGroup c={c} part="dot" />
        <PartGroup c={c} part="outline" />
      </div>
    </div>
  );
}

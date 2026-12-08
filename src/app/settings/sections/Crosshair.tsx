'use client';

import { useEffect, useRef } from 'react';
import { mountCrosshair } from '../../../render/crosshair';
import type { CrosshairSettings, Settings } from '../../../store';
import { updateSettings } from '../../components/useSettings';
import { NumberField } from '../NumberField';
import type { SettingId } from '../labels';
import { hintId, Setting } from '../Setting';
import { CROSSHAIR_SIZE_MAX, CROSSHAIR_SIZE_MIN, UNIT_MAX, UNIT_MIN } from '../bounds';
import { parseBounded } from '../logic';

type Part = 'outline' | 'dot' | 'inner';

const fmt = (n: number) => String(Number(n.toFixed(3)));
const unit = (v: string) => parseBounded(v, UNIT_MIN, UNIT_MAX);
const size = (v: string) => parseBounded(v, CROSSHAIR_SIZE_MIN, CROSSHAIR_SIZE_MAX);

function edit(fn: (c: CrosshairSettings) => CrosshairSettings): void {
  updateSettings((cur) => ({ ...cur, crosshair: fn(cur.crosshair) }));
}

function setField(part: Part, key: string, value: number | boolean): void {
  edit((c) => ({ ...c, [part]: { ...c[part], [key]: value } }));
}

function Num({ label, setting, testId, value, parse, onCommit }: { label: string; setting: SettingId; testId: string; value: number; parse: (v: string) => number | null; onCommit: (n: number) => void }) {
  return <NumberField label={label} setting={setting} className="in" testId={testId} value={value} format={fmt} parse={parse} onCommit={onCommit} />;
}

const PART_NAME: Record<Part, string> = { inner: 'Inner lines', dot: 'Dot', outline: 'Outline' };

function Toggle({ c, part }: { c: CrosshairSettings; part: Part }) {
  return (
    <Setting id={part} name={PART_NAME[part]} as="label">
      <input type="checkbox" aria-label={PART_NAME[part]} aria-describedby={hintId(part)} data-testid={`${part}-on`} checked={c[part].on} onChange={(e) => setField(part, 'on', e.target.checked)} />
    </Setting>
  );
}

export function CrosshairSection({ s }: { s: Settings }) {
  const c = s.crosshair;
  const preview = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (preview.current) mountCrosshair(preview.current, c);
  }, [c]);
  return (
    <div className="panel crosshair" data-testid="crosshair-panel">
      <div ref={preview} className="preview" data-testid="preview" />
      <Setting id="crosshairColour" name="Colour" as="label">
        <input type="color" aria-label="Colour" aria-describedby={hintId('crosshairColour')} data-testid="color" value={/^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#98c379'} onChange={(e) => edit((x) => ({ ...x, color: e.target.value }))} />
      </Setting>
      <Toggle c={c} part="inner" />
      <Num label="Length" setting="innerLength" testId="inner-length" value={c.inner.length} parse={size} onCommit={(n) => setField('inner', 'length', n)} />
      <Num label="Thickness" setting="innerThickness" testId="inner-thickness" value={c.inner.thickness} parse={size} onCommit={(n) => setField('inner', 'thickness', n)} />
      <Num label="Offset" setting="innerOffset" testId="inner-offset" value={c.inner.offset} parse={size} onCommit={(n) => setField('inner', 'offset', n)} />
      <Num label="Opacity" setting="innerOpacity" testId="inner-opacity" value={c.inner.opacity} parse={unit} onCommit={(n) => setField('inner', 'opacity', n)} />
      <Toggle c={c} part="dot" />
      <Num label="Size" setting="dotSize" testId="dot-size" value={c.dot.size} parse={size} onCommit={(n) => setField('dot', 'size', n)} />
      <Num label="Opacity" setting="dotOpacity" testId="dot-opacity" value={c.dot.opacity} parse={unit} onCommit={(n) => setField('dot', 'opacity', n)} />
      <Toggle c={c} part="outline" />
      <Num label="Thickness" setting="outlineThickness" testId="outline-thickness" value={c.outline.thickness} parse={size} onCommit={(n) => setField('outline', 'thickness', n)} />
      <Num label="Opacity" setting="outlineOpacity" testId="outline-opacity" value={c.outline.opacity} parse={unit} onCommit={(n) => setField('outline', 'opacity', n)} />
    </div>
  );
}

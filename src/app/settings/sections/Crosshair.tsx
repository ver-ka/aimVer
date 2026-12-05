'use client';

import { useEffect, useRef } from 'react';
import { mountCrosshair } from '../../../render/crosshair';
import type { CrosshairSettings, Settings } from '../../../store';
import { updateSettings } from '../../components/useSettings';
import { NumberField } from '../NumberField';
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

function Num({ label, testId, value, parse, onCommit }: { label: string; testId: string; value: number; parse: (v: string) => number | null; onCommit: (n: number) => void }) {
  return <NumberField label={label} testId={testId} value={value} format={fmt} parse={parse} onCommit={onCommit} />;
}

function Toggle({ c, part }: { c: CrosshairSettings; part: Part }) {
  return (
    <div className="field">
      {part}
      <input type="checkbox" aria-label={part} data-testid={`${part}-on`} checked={c[part].on} onChange={(e) => setField(part, 'on', e.target.checked)} />
    </div>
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
      <label className="field">
        color
        <input type="color" data-testid="color" value={/^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#98c379'} onChange={(e) => edit((x) => ({ ...x, color: e.target.value }))} />
      </label>
      <Toggle c={c} part="inner" />
      <Num label="length" testId="inner-length" value={c.inner.length} parse={size} onCommit={(n) => setField('inner', 'length', n)} />
      <Num label="thickness" testId="inner-thickness" value={c.inner.thickness} parse={size} onCommit={(n) => setField('inner', 'thickness', n)} />
      <Num label="offset" testId="inner-offset" value={c.inner.offset} parse={size} onCommit={(n) => setField('inner', 'offset', n)} />
      <Num label="opacity" testId="inner-opacity" value={c.inner.opacity} parse={unit} onCommit={(n) => setField('inner', 'opacity', n)} />
      <Toggle c={c} part="dot" />
      <Num label="size" testId="dot-size" value={c.dot.size} parse={size} onCommit={(n) => setField('dot', 'size', n)} />
      <Num label="opacity" testId="dot-opacity" value={c.dot.opacity} parse={unit} onCommit={(n) => setField('dot', 'opacity', n)} />
      <Toggle c={c} part="outline" />
      <Num label="thickness" testId="outline-thickness" value={c.outline.thickness} parse={size} onCommit={(n) => setField('outline', 'thickness', n)} />
      <Num label="opacity" testId="outline-opacity" value={c.outline.opacity} parse={unit} onCommit={(n) => setField('outline', 'opacity', n)} />
    </div>
  );
}

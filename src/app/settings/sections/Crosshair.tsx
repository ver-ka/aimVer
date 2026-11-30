'use client';

import { useEffect, useRef } from 'react';
import { mountCrosshair } from '../../../render/crosshair';
import type { CrosshairSettings, Settings } from '../../../store';
import { updateSettings } from '../../components/useSettings';
import { NumberField } from '../NumberField';
import { parseBounded } from '../logic';

type Part = 'outline' | 'dot' | 'inner';

const fmt = (n: number) => String(Number(n.toFixed(3)));
const unit = (v: string) => parseBounded(v, 0, 1);
const size = (v: string) => parseBounded(v, 0, 100);

function edit(fn: (c: CrosshairSettings) => CrosshairSettings): void {
  updateSettings((cur) => ({ ...cur, crosshair: fn(cur.crosshair) }));
}

function setField(part: Part, key: string, value: number | boolean): void {
  edit((c) => ({ ...c, [part]: { ...c[part], [key]: value } }));
}

function Num({ c, part, field, label, parse }: { c: CrosshairSettings; part: Part; field: string; label: string; parse: (v: string) => number | null }) {
  const group = c[part] as unknown as Record<string, number>;
  return (
    <NumberField
      label={label}
      testId={`${part}-${field}`}
      value={group[field]}
      format={fmt}
      parse={parse}
      onCommit={(n) => setField(part, field, n)}
    />
  );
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
    <div className="panel">
      <div ref={preview} className="preview" data-testid="preview" />
      <label className="field">
        color
        <input type="color" data-testid="color" value={/^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#98c379'} onChange={(e) => edit((x) => ({ ...x, color: e.target.value }))} />
      </label>
      <Toggle c={c} part="inner" />
      <Num c={c} part="inner" field="length" label="length" parse={size} />
      <Num c={c} part="inner" field="thickness" label="thickness" parse={size} />
      <Num c={c} part="inner" field="offset" label="offset" parse={size} />
      <Num c={c} part="inner" field="opacity" label="opacity" parse={unit} />
      <Toggle c={c} part="dot" />
      <Num c={c} part="dot" field="size" label="size" parse={size} />
      <Num c={c} part="dot" field="opacity" label="opacity" parse={unit} />
      <Toggle c={c} part="outline" />
      <Num c={c} part="outline" field="thickness" label="thickness" parse={size} />
      <Num c={c} part="outline" field="opacity" label="opacity" parse={unit} />
    </div>
  );
}

'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { DRILL_IDS, type DrillId } from '../../../sim';
import { NAME_MAX, type Preset } from '../../../preset';
import { addStep, formatDuration, moveStep, removeStep, renamePreset, resetStepParam, setStepDrill, setStepDuration, setStepModifier, setStepParam, totalMs, upsertPreset } from '../logic';
import { StepCard } from '../components/StepCard';
import { nowIso, updatePresets, usePresets } from '../components/usePresets';
import { DASH } from '../../components/dash';

/** Applies one pure edit to the stored preset and saves it. */
function edit(id: string, fn: (p: Preset, now: string) => Preset): void {
  updatePresets((list) => {
    const cur = list.find((p) => p.id === id);
    if (!cur) return list as Preset[];
    const next = fn(cur, nowIso());
    return next === cur ? (list as Preset[]) : upsertPreset(list, next);
  });
}

function NameField({ id, name }: { id: string; name: string }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <label className="field">
      name
      <input
        type="text"
        data-testid="name"
        maxLength={NAME_MAX}
        value={text ?? name}
        onFocus={() => setText(name)}
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value.trim() !== '') edit(id, (p, now) => (p.name === e.target.value.trim() ? p : renamePreset(p, e.target.value, now)));
        }}
        onBlur={() => setText(null)}
      />
    </label>
  );
}

export default function EditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const mine = usePresets();
  const [drill, setDrill] = useState<DrillId>('gridshot');
  if (mine === null) return <main className="page"><div className="panel">{DASH}</div></main>;
  const preset = mine.find((p) => p.id === id);
  if (!preset) return <main className="page"><div className="panel">not found</div></main>;
  const last = preset.steps.length - 1;
  return (
    <main className="page">
      <div className="panel editor">
        <NameField id={id} name={preset.name} />
        <ol className="steps" data-testid="steps">
          {preset.steps.map((step, i) => (
            <StepCard
              key={i}
              step={step}
              index={i}
              last={i === last}
              actions={{
                setDrill: (d) => edit(id, (p, now) => setStepDrill(p, i, d, now)),
                setSeconds: (n) => edit(id, (p, now) => setStepDuration(p, i, n, now)),
                setParam: (k, v) => edit(id, (p, now) => setStepParam(p, i, k, v, now)),
                resetParam: (k) => edit(id, (p, now) => resetStepParam(p, i, k, now)),
                setModifier: (patch) => edit(id, (p, now) => setStepModifier(p, i, patch, now)),
                up: () => edit(id, (p, now) => moveStep(p, i, -1, now)),
                down: () => edit(id, (p, now) => moveStep(p, i, 1, now)),
                remove: () => edit(id, (p, now) => removeStep(p, i, now)),
              }}
            />
          ))}
        </ol>
        <div className="foot">
          <select aria-label="drill" data-testid="add-drill" value={drill} onChange={(e) => setDrill(e.target.value as DrillId)}>
            {DRILL_IDS.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
          <button type="button" className="btn" onClick={() => edit(id, (p, now) => addStep(p, drill, now))}>add step</button>
          <span className="sp" />
          <span className="total" data-testid="total">{formatDuration(totalMs(preset))}</span>
          <Link className="btn" href={`/play/custom/${id}`}>play</Link>
        </div>
      </div>
    </main>
  );
}

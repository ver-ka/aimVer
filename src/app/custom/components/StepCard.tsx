'use client';

import { DRILL_IDS, MODIFIER_BOUNDS, PARAM_BOUNDS, type ClustersParams, type DrillId, type Modifiers, type ParamBound } from '../../../sim';
import { STEP_MAX_MS, STEP_MIN_MS, type Step } from '../../../preset';
import { Button, IconButton } from '../../components/Button';
import { DeleteIcon } from '../../components/icons';
import { drillName } from '../../copy';
import { NumberField } from '../../settings/NumberField';
import { parseBounded } from '../../settings/logic';
import { clustersFieldMax, modifierOnValue } from '../logic';

/** Plain labels in sentence case, one per parameter key. */
const LABELS: Record<string, string> = {
  cols: 'Columns',
  rows: 'Rows',
  spacingX: 'Spacing x',
  spacingY: 'Spacing y',
  radius: 'Radius',
  distance: 'Distance',
  live: 'Live targets',
  minDeg: 'Min angle',
  maxDeg: 'Max angle',
  maxPitchDeg: 'Max pitch',
  spreadYawDeg: 'Spread x',
  spreadPitchDeg: 'Spread y',
  minSepDeg: 'Min gap',
  speedDegPerSec: 'Speed',
  rangeYawDeg: 'Range x',
  rangePitchDeg: 'Range y',
  minHoldMs: 'Min hold',
  maxHoldMs: 'Max hold',
  total: 'Kills',
  radius1: 'Wave 1 radius',
  radius2: 'Wave 2 radius',
  radius3: 'Wave 3 radius',
};

const fmt = (n: number): string => String(Number(n.toFixed(3)));
const pct = (v: number): number => Number((v * 100).toFixed(6));

/** Accepts a finite number inside the bound (whole, and a multiple, where the bound needs it), else null. */
function parseIn(input: string, b: ParamBound): number | null {
  const n = parseBounded(input, b.min, b.max);
  if (n === null || (b.integer && !Number.isInteger(n)) || (b.multipleOf && n % b.multipleOf !== 0)) return null;
  return n;
}

export interface StepActions {
  setDrill: (d: DrillId) => void;
  setSeconds: (n: number) => void;
  setParam: (key: string, v: number) => void;
  resetParam: (key: string) => void;
  setModifier: (patch: Partial<Modifiers>) => void;
  up: () => void;
  down: () => void;
  remove: () => void;
}

function Toggle({ label, on, onChange, testId, disabled }: { label: string; on: boolean; onChange: (on: boolean) => void; testId: string; disabled?: boolean }) {
  return (
    <label className="toggle">
      {label}
      <input type="checkbox" data-testid={testId} checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export function StepCard({ step, index, last, actions }: { step: Step; index: number; last: boolean; actions: StepActions }) {
  const params = step.params as unknown as Record<string, number>;
  const bounds = PARAM_BOUNDS[step.drill] as Record<string, ParamBound>;
  const m = step.modifiers;
  const id = `step-${index}`;
  const L = MODIFIER_BOUNDS.lifetimeMs;
  const S = MODIFIER_BOUNDS.shrinkTo;
  const V = MODIFIER_BOUNDS.moveDegPerSec;
  return (
    <li className="step" data-testid="step">
      <div className="step-head">
        <span className="pos" data-testid="step-pos">{index + 1}</span>
        <select aria-label="Drill" data-testid={`${id}-drill`} value={step.drill} onChange={(e) => actions.setDrill(e.target.value as DrillId)}>
          {DRILL_IDS.map((d) => (
            <option key={d} value={d}>{drillName(d)}</option>
          ))}
        </select>
        {/* Clusters plays to its kill count: its length is its cap, shown but fixed. */}
        <NumberField
          label="Seconds"
          testId={`${id}-seconds`}
          value={step.durationMs / 1000}
          format={fmt}
          parse={(v) => {
            const n = parseBounded(v, STEP_MIN_MS / 1000, STEP_MAX_MS / 1000);
            return n !== null && Number.isInteger(n) ? n : null;
          }}
          onCommit={actions.setSeconds}
          disabled={step.drill === 'clusters'}
        />
        <Button disabled={index === 0} onClick={actions.up}>Up</Button>
        <Button disabled={last} onClick={actions.down}>Down</Button>
        <IconButton label="Remove step" icon={<DeleteIcon />} onClick={actions.remove} />
      </div>
      <div className="params">
        {Object.keys(bounds).map((key) => (
          <div className="prm" key={key} data-testid={`${id}-${key}-row`}>
            <NumberField
              label={LABELS[key]}
              testId={`${id}-${key}`}
              value={params[key]}
              format={fmt}
              parse={(v) => parseIn(v, bounds[key])}
              onCommit={(n) => actions.setParam(key, n)}
              {...(step.drill === 'clusters' ? { min: bounds[key].min, max: clustersFieldMax(step.params as ClustersParams, key as keyof ClustersParams) } : {})}
            />
            <Button aria-label={`Reset ${LABELS[key].toLowerCase()}`} data-testid={`${id}-${key}-reset`} onClick={() => actions.resetParam(key)}>Reset</Button>
          </div>
        ))}
      </div>
      {step.drill !== 'tracking' && step.drill !== 'clusters' && (
        <div className="mods">
          <div className="mod">
            {/* Shrinking needs a lifetime: while shrink is on, lifetime stays on (the simulation would switch it back on at its default). */}
            <Toggle label="Lifetime" testId={`${id}-lifetime-on`} on={m.lifetimeMs !== null} disabled={m.shrinkTo !== null} onChange={(on) => actions.setModifier({ lifetimeMs: on ? modifierOnValue('lifetimeMs') : null })} />
            <NumberField ariaLabel="Lifetime ms" testId={`${id}-lifetime`} value={m.lifetimeMs} format={fmt} parse={(v) => parseBounded(v, L.min, L.max)} onCommit={(n) => actions.setModifier({ lifetimeMs: n })} />
          </div>
          <div className="mod">
            <Toggle label="Shrink" testId={`${id}-shrink-on`} on={m.shrinkTo !== null} onChange={(on) => actions.setModifier({ shrinkTo: on ? modifierOnValue('shrinkTo') : null })} />
            <NumberField
              ariaLabel="Shrink percent"
              testId={`${id}-shrink`}
              value={m.shrinkTo === null ? null : pct(m.shrinkTo)}
              format={fmt}
              parse={(v) => parseBounded(v, pct(S.min), pct(S.max))}
              onCommit={(percent) => actions.setModifier({ shrinkTo: percent / 100 })}
            />
          </div>
          <div className="mod">
            <Toggle label="Moving" testId={`${id}-moving-on`} on={m.moveDegPerSec !== null} onChange={(on) => actions.setModifier({ moveDegPerSec: on ? modifierOnValue('moveDegPerSec') : null })} />
            <NumberField ariaLabel="Moving speed" testId={`${id}-moving`} value={m.moveDegPerSec} format={fmt} parse={(v) => parseBounded(v, V.min, V.max)} onCommit={(n) => actions.setModifier({ moveDegPerSec: n })} />
          </div>
          <div className="mod">
            <Toggle label="Sudden death" testId={`${id}-sudden-on`} on={m.suddenDeath} onChange={(on) => actions.setModifier({ suddenDeath: on })} />
          </div>
        </div>
      )}
    </li>
  );
}

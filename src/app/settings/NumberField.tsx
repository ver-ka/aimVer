'use client';

import { useState } from 'react';
import { DASH } from '../components/dash';
import type { SettingId } from './labels';
import { hintId, Setting } from './Setting';

/**
 * Text input for a number. Valid input is committed as it is typed; invalid input is not,
 * and on blur the field shows the last committed value again.
 */
export function NumberField({
  label,
  setting,
  className,
  ariaLabel,
  describedBy,
  testId,
  value,
  format,
  parse,
  onCommit,
  disabled = false,
  min,
  max,
}: ({ label: string; /** The row's hint: a settings row. Without it the label is a plain one (the preset editor). */ setting?: SettingId; className?: string } | { label?: undefined; setting?: undefined; className?: undefined }) & {
  /** The range the field takes, as the input's min and max attributes. */
  min?: number;
  max?: number;
  /** Shown but fixed (a value that cannot change here). */
  disabled?: boolean;
  /** Accessible name for a field with no visible label. */
  ariaLabel?: string;
  /** The id of the hint describing a bare field (a labelled settings row describes itself). */
  describedBy?: string;
  testId: string;
  value: number | null;
  format: (n: number) => string;
  parse: (input: string) => number | null;
  onCommit: (n: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value === null ? DASH : format(value));
  const input = (
      <input
        type="text"
        inputMode="decimal"
        data-testid={testId}
        value={shown}
        disabled={disabled || value === null}
        min={min}
        max={max}
        onFocus={() => setText(value === null ? '' : format(value))}
        onChange={(e) => {
          setText(e.target.value);
          const n = parse(e.target.value);
          if (n !== null) onCommit(n);
        }}
        onBlur={() => setText(null)}
        aria-label={label ?? ariaLabel ?? testId}
        aria-describedby={setting === undefined ? describedBy : hintId(setting)}
      />
  );
  if (label === undefined) return input;
  if (setting === undefined) return <label className="field">{label}{input}</label>;
  return <Setting id={setting} name={label} as="label" className={className}>{input}</Setting>;
}

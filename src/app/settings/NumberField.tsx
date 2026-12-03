'use client';

import { useState } from 'react';

/**
 * Text input for a number. Valid input is committed as it is typed; invalid input is not,
 * and on blur the field shows the last committed value again.
 */
export function NumberField({
  label,
  ariaLabel,
  testId,
  value,
  format,
  parse,
  onCommit,
  disabled = false,
}: {
  label?: string;
  /** Shown but fixed (a value that cannot change here). */
  disabled?: boolean;
  /** Accessible name for a field with no visible label. */
  ariaLabel?: string;
  testId: string;
  value: number | null;
  format: (n: number) => string;
  parse: (input: string) => number | null;
  onCommit: (n: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value === null ? '–' : format(value));
  const input = (
      <input
        type="text"
        inputMode="decimal"
        data-testid={testId}
        value={shown}
        disabled={disabled || value === null}
        onFocus={() => setText(value === null ? '' : format(value))}
        onChange={(e) => {
          setText(e.target.value);
          const n = parse(e.target.value);
          if (n !== null) onCommit(n);
        }}
        onBlur={() => setText(null)}
        aria-label={label === undefined ? (ariaLabel ?? testId) : undefined}
      />
  );
  return label === undefined ? input : <label className="field">{label}{input}</label>;
}

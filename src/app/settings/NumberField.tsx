'use client';

import { useState } from 'react';

/**
 * Text input for a number. Valid input is committed as it is typed; invalid input is not,
 * and on blur the field shows the last committed value again.
 */
export function NumberField({
  label,
  testId,
  value,
  format,
  parse,
  onCommit,
}: {
  label?: string;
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
        disabled={value === null}
        onFocus={() => setText(value === null ? '' : format(value))}
        onChange={(e) => {
          setText(e.target.value);
          const n = parse(e.target.value);
          if (n !== null) onCommit(n);
        }}
        onBlur={() => setText(null)}
        aria-label={label === undefined ? testId : undefined}
      />
  );
  return label === undefined ? input : <label className="field">{label}{input}</label>;
}

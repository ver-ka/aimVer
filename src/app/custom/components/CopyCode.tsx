'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { encodePreset, type Preset } from '../../../preset';

type State = 'idle' | 'copied' | 'manual';

/** `copy code`: clipboard when it works, else the code selected in a read-only field to copy by hand. */
export function CopyCode({ preset }: { preset: Preset }) {
  const [state, setState] = useState<State>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);
  useEffect(() => {
    if (state === 'manual') {
      field.current?.focus();
      field.current?.select();
    }
  }, [state]);

  async function copy(): Promise<void> {
    let ok = false;
    try {
      await navigator.clipboard.writeText(encodePreset(preset));
      ok = true;
    } catch {
      ok = false;
    }
    if (!ok) {
      setState('manual');
      return;
    }
    setState('copied');
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), 1500);
  }

  if (state === 'manual') {
    return <input ref={field} type="text" readOnly className="code-out" data-testid="code-out" aria-label="code" value={encodePreset(preset)} onBlur={() => setState('idle')} />;
  }
  return (
    <Button className="copy-code" onClick={() => void copy()}>
      {state === 'copied' ? 'copied' : 'copy code'}
    </Button>
  );
}

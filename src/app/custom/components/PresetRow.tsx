'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { Preset } from '../../../preset';
import { formatDuration, totalMs } from '../logic';
import { CopyCode } from './CopyCode';
import { formatBest } from './useBests';

export function PresetRow({
  preset,
  best,
  canDuplicate,
  onDuplicate,
  onDelete,
}: {
  preset: Preset;
  best: number | null | undefined;
  canDuplicate: boolean;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const editable = preset.builtin !== true;
  return (
    <li className="prow" data-testid="preset-row" data-id={preset.id}>
      <span className="pname" data-testid="preset-name">{preset.name}</span>
      <span className="pnum" data-testid="preset-steps">{preset.steps.length}</span>
      <span className="pnum" data-testid="preset-time">{formatDuration(totalMs(preset))}</span>
      <span className="pnum" data-testid="preset-best">{formatBest(best)}</span>
      <span className="pact">
        <Link className="btn" href={`/play/custom/${preset.id}`}>play</Link>
        {editable && <Link className="btn" href={`/custom/${preset.id}`}>edit</Link>}
        <button type="button" className="btn" disabled={!canDuplicate} onClick={onDuplicate}>duplicate</button>
        <CopyCode preset={preset} />
        {editable &&
          (asking ? (
            <>
              <span className="ask" data-testid="preset-ask">delete</span>
              <button type="button" className="btn" onClick={onDelete}>yes</button>
              <button type="button" className="btn" onClick={() => setAsking(false)}>no</button>
            </>
          ) : (
            <button type="button" className="btn" onClick={() => setAsking(true)}>delete</button>
          ))}
      </span>
    </li>
  );
}

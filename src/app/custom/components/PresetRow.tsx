'use client';

import { useState } from 'react';
import type { Preset } from '../../../preset';
import { Button, IconButton, IconLink } from '../../components/Button';
import { CopyIcon, DeleteIcon, EditIcon, PlayIcon } from '../../components/icons';
import { formatDuration, presetLabel, totalMs } from '../logic';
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
      <span className="pname" data-testid="preset-name" {...(editable ? { 'data-player': '' } : {})}>{presetLabel(preset.name)}</span>
      <span className="pnum" data-testid="preset-steps">{preset.steps.length}</span>
      <span className="pnum" data-testid="preset-time">{formatDuration(totalMs(preset))}</span>
      <span className="pnum" data-testid="preset-best">{formatBest(best)}</span>
      <span className="pact">
        <IconLink label="play" icon={<PlayIcon />} href={`/play/custom/${preset.id}`} />
        {editable ? <IconLink label="edit" icon={<EditIcon />} href={`/custom/${preset.id}`} /> : <span className="btn-icon" aria-hidden="true" />}
        <IconButton label="duplicate" icon={<CopyIcon />} disabled={!canDuplicate} onClick={onDuplicate} />
        <CopyCode preset={preset} />
        {!editable ? (
          <span className="btn-icon" aria-hidden="true" />
        ) : (
          asking ? (
            <>
              <span className="ask" data-testid="preset-ask">delete</span>
              <Button onClick={onDelete}>yes</Button>
              <Button onClick={() => setAsking(false)}>no</Button>
            </>
          ) : (
            <IconButton label="delete" icon={<DeleteIcon />} onClick={() => setAsking(true)} />
          )
        )}
      </span>
    </li>
  );
}

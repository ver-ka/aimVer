'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { BUILTIN_PRESETS, decodePreset, presetHash, type Preset } from '../../preset';
import { canAdd, deletePreset, duplicatePreset, newPreset, upsertPreset } from './logic';
import { PresetRow } from './components/PresetRow';
import { newId, nowIso, updatePresets, usePresets } from './components/usePresets';
import { useBests } from './components/useBests';
import { DASH } from '../components/dash';

export default function CustomPage() {
  const router = useRouter();
  const mine = usePresets();
  const all = useMemo(() => (mine === null ? null : [...BUILTIN_PRESETS, ...mine]), [mine]);
  const hashes = useMemo(() => (all === null ? [] : all.map(presetHash)), [all]);
  const bests = useBests(hashes);
  const [code, setCode] = useState('');
  const [bad, setBad] = useState(false);
  const room = mine !== null && canAdd(mine);

  /** Saves a new preset and opens it in the editor; does nothing at the limit or when storage refuses. */
  function add(p: Preset): void {
    if (updatePresets((list) => upsertPreset(list, p))) router.push(`/custom/${p.id}`);
  }

  function doImport(): void {
    if (!room) return;
    const p = decodePreset(code, newId(), nowIso());
    // Only a code that does not decode marks the field; a refused save says nothing about the code.
    if (p === null) setBad(true);
    else add(p);
  }

  return (
    <main className="page">
      <div className="toolbar">
        <button type="button" className="btn" disabled={!room} onClick={() => add(newPreset(newId(), nowIso()))}>new</button>
        <span className="importer">
          <input
            type="text"
            data-testid="code"
            aria-label="paste code"
            placeholder="paste code"
            aria-invalid={bad}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setBad(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') doImport();
            }}
          />
          <button type="button" className="btn" disabled={!room} onClick={doImport}>import</button>
        </span>
      </div>
      {all === null ? (
        <div className="panel">{DASH}</div>
      ) : (
        <>
          <div className="prow phead" data-testid="preset-head">
            <span>name</span>
            <span className="pnum">steps</span>
            <span className="pnum">time</span>
            <span className="pnum">best</span>
          </div>
          <ul className="plist" data-testid="preset-list">
            {all.map((p, i) => (
              <PresetRow
                key={p.id}
                preset={p}
                best={bests[hashes[i]]}
                canDuplicate={room}
                onDuplicate={() => add(duplicatePreset(p, newId(), nowIso()))}
                onDelete={() => updatePresets((list) => deletePreset(list, p.id))}
              />
            ))}
          </ul>
        </>
      )}
    </main>
  );
}

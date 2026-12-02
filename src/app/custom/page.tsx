'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { BUILTIN_PRESETS, decodePreset, presetHash } from '../../preset';
import { canAdd, deletePreset, duplicatePreset, newPreset, upsertPreset } from './logic';
import { PresetRow } from './components/PresetRow';
import { newId, nowIso, updatePresets, usePresets } from './components/usePresets';
import { useBests } from './components/useBests';

export default function CustomPage() {
  const router = useRouter();
  const mine = usePresets();
  const all = mine === null ? null : [...BUILTIN_PRESETS, ...mine];
  const bests = useBests(all);
  const [code, setCode] = useState('');
  const [bad, setBad] = useState(false);
  const room = mine !== null && canAdd(mine);

  /** Saves a new preset and opens it in the editor; does nothing at the limit. */
  function add(make: (id: string, now: string) => ReturnType<typeof newPreset> | null): boolean {
    const id = newId();
    const p = make(id, nowIso());
    if (p === null || !updatePresets((list) => upsertPreset(list, p))) return false;
    router.push(`/custom/${id}`);
    return true;
  }

  function doImport(): void {
    if (!room) return;
    if (!add((id, now) => decodePreset(code, id, now))) setBad(true);
  }

  return (
    <main className="page">
      <div className="toolbar">
        <button type="button" className="btn" disabled={!room} onClick={() => add(newPreset)}>new</button>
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
        <div className="panel">–</div>
      ) : (
        <ul className="plist" data-testid="preset-list">
          {all.map((p) => (
            <PresetRow
              key={p.id}
              preset={p}
              best={bests[presetHash(p)]}
              canDuplicate={room}
              onDuplicate={() => add((id, now) => duplicatePreset(p, id, now))}
              onDelete={() => updatePresets((list) => deletePreset(list, p.id))}
            />
          ))}
        </ul>
      )}
    </main>
  );
}
